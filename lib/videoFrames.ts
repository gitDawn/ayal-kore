'use client';

// Prepares a phone video for book recognition in the browser: evenly spaced JPEG frames
// and the sound as a small mono WAV, kept under the size the site's server accepts.
import { supabase } from './supabase';
import type { BookHit } from './recommendations';
import { toSmallImage } from './covers';
import { findCornersIn } from '@/components/CoverCropper';

const BUDGET = 3.8 * 1024 * 1024; // bytes sent to the server in one request

function waitFor(el: HTMLVideoElement, event: string) {
  return new Promise<void>((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const bad = () => { cleanup(); reject(new Error('video')); };
    const cleanup = () => { el.removeEventListener(event, ok); el.removeEventListener('error', bad); };
    el.addEventListener(event, ok, { once: true });
    el.addEventListener('error', bad, { once: true });
  });
}

/** Frames spread over the whole video. */
export async function videoFrames(file: File, count: number, width = 720, quality = 0.7, onStep?: (i: number, n: number) => void): Promise<Blob[]> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await waitFor(v, 'loadeddata');
    const d = v.duration;
    if (!Number.isFinite(d) || d <= 0) throw new Error('duration');
    const scale = Math.min(1, width / (v.videoWidth || width));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((v.videoWidth || width) * scale);
    canvas.height = Math.round((v.videoHeight || width) * scale);
    const ctx = canvas.getContext('2d')!;
    const out: Blob[] = [];
    for (let i = 0; i < count; i++) {
      v.currentTime = Math.min(d - 0.05, (d * (i + 0.5)) / count);
      await waitFor(v, 'seeked');
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
      if (blob) out.push(blob);
      onStep?.(i + 1, count);
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function videoDuration(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.preload = 'metadata'; v.src = url;
  try { await waitFor(v, 'loadedmetadata'); return v.duration; } finally { URL.revokeObjectURL(url); }
}

/** The sound as mono 16-bit WAV at the given rate, at most `maxSeconds` long. Null if the browser cannot read it. */
export async function videoAudio(file: File, rate: number, maxSeconds: number): Promise<Blob | null> {
  try {
    const buf = await file.arrayBuffer();
    const ctx = new AudioContext();
    const audio = await ctx.decodeAudioData(buf);
    void ctx.close();
    const seconds = Math.min(audio.duration, maxSeconds);
    const off = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate);
    const src = off.createBufferSource();
    src.buffer = audio;
    src.connect(off.destination);
    src.start(0, 0, seconds);
    const mono = (await off.startRendering()).getChannelData(0);
    const data = new DataView(new ArrayBuffer(44 + mono.length * 2));
    const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); data.setUint32(4, 36 + mono.length * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
    data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
    str(36, 'data'); data.setUint32(40, mono.length * 2, true);
    for (let i = 0; i < mono.length; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mono[i])) * 0x7fff, true);
    return new Blob([data.buffer], { type: 'audio/wav' });
  } catch {
    return null;
  }
}

export interface ScanMatch extends BookHit { score: number; }
export interface ScanBook {
  title: string; author?: string; featured: boolean; source?: string; copies?: number; matches: ScanMatch[];
  cover_image?: number; cover_box?: number[];                 // where Gemini saw the front cover (shelf mode)
  boxes?: { image: number; box: number[] }[];                 // where each copy is (spine or cover), when asked for
  condition?: number; worn_copies?: number;                    // Simania's level: 1 to 3 when a copy looks clearly worn (and how many do), 5 when all look brand new
  cover?: Blob; coverHq?: boolean; coverArea?: number;        // that cover, cut from the staff's own photo or video
  coverOdd?: boolean;                                          // the cut looks wrong (likely two books, or part of one)
  coverSource?: Blob;                                          // a wider cut around the cover, to fix the corners by hand
  coverCorners?: { x: number; y: number }[] | null;            // the corners found in it (0 to 1), clockwise from top left
  coverSourceSize?: [number, number];                          // that wider cut's width and height in pixels
  coverCut?: { x: number; y: number }[];                       // the rough cut used when no corners were found (0 to 1 of the wider cut)
  coverPhoto?: Blob;                                           // the photo (or video frame) the cover was cut from
}

const scanWords = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase().split(' ').filter((w) => w.length > 1);

/** Two words are the same allowing one letter of spelling difference ("לקסנס" / "לכסנס"). */
function nearScanWord(a: string, b: string) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** The same book read twice: both matched to one book on the site, or the same title (a letter of spelling allowed)
 *  with no other author. A title with an extra word ("שוב עומדים בטור") is another book. */
function sameScanBook(a: ScanBook, b: ScanBook): boolean {
  const ma = a.matches?.[0], mb = b.matches?.[0];
  if (ma && mb && ma.score >= 0.75 && mb.score >= 0.75) return ma.id === mb.id;
  const ta = scanWords(a.title), tb = scanWords(b.title);
  if (!ta.length || ta.length !== tb.length) return false;
  if (!ta.every((w) => tb.some((v) => nearScanWord(w, v))) || !tb.every((w) => ta.some((v) => nearScanWord(w, v)))) return false;
  const aa = scanWords(a.author || ''), ab = scanWords(b.author || '');
  return !aa.length || !ab.length || aa.some((w) => ab.some((v) => nearScanWord(w, v)));
}

/** One row per book: every sighting of the same book counts as a copy (5 sightings = 5 copies to add). */
export function mergeScanBooks(books: ScanBook[]): ScanBook[] {
  const out: ScanBook[] = [];
  for (const b of books) {
    const had = out.find((o) => sameScanBook(o, b));
    if (!had) { out.push({ ...b, copies: b.copies || 1 }); continue; }
    had.copies = (had.copies || 1) + (b.copies || 1);
    if (!had.author && b.author) had.author = b.author;
    {
      // The worst reading wins. A missing condition means like new (4), so brand new (5) stays only when every photo says so.
      const lvl = (x: ScanBook) => (typeof x.condition === 'number' ? x.condition : 4);
      const worst = Math.min(lvl(had), lvl(b));
      if (typeof b.condition === 'number' && b.condition < 4) had.worn_copies = (had.worn_copies || 0) + (b.worn_copies || 1);
      had.condition = worst === 4 ? undefined : worst;
      if (worst >= 4) had.worn_copies = undefined;
    }
    if (b.featured) had.featured = true;
    if ((b.matches?.[0]?.score ?? 0) > (had.matches?.[0]?.score ?? 0)) had.matches = b.matches;
    if (b.cover && (!had.cover || (b.coverArea ?? 0) > (had.coverArea ?? 0))) { had.cover = b.cover; had.coverHq = b.coverHq; had.coverArea = b.coverArea; had.coverOdd = b.coverOdd; had.coverSource = b.coverSource; had.coverCorners = b.coverCorners; had.coverSourceSize = b.coverSourceSize; had.coverCut = b.coverCut; had.coverPhoto = b.coverPhoto; }
  }
  return out;
}

/** The image region (in the original picture) that each sent image shows. */
type Rect = [number, number, number, number];

/** The part of `img` that a box [ymin, xmin, ymax, xmax] (0 to 1000 within `rect`) covers, with a margin. */
function region(img: ImageBitmap, rect: Rect, box: number[], pad: number) {
  const [y0, x0, y1, x1] = box;
  const [sx, sy, sw, sh] = rect;
  const left = Math.max(0, sx + (x0 / 1000 - pad) * sw), top = Math.max(0, sy + (y0 / 1000 - pad) * sh);
  const right = Math.min(img.width, sx + (x1 / 1000 + pad) * sw), bottom = Math.min(img.height, sy + (y1 / 1000 + pad) * sh);
  return { left: Math.round(left), top: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
}

/** Draw a part of the picture on a canvas. Drawn this way, and not with a crop rectangle passed to
 *  createImageBitmap, which some phones read before the photo's rotation (cutting the wrong place). */
function drawPart(img: ImageBitmap, r: { left: number; top: number; w: number; h: number }, maxSide = Infinity) {
  const scale = Math.min(1, maxSide / Math.max(r.w, r.h));
  const c = document.createElement('canvas');
  c.width = Math.round(r.w * scale); c.height = Math.round(r.h * scale);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, r.left, r.top, r.w, r.h, 0, 0, c.width, c.height);
  return c;
}

/** Ask where the four corners of the cover are in a rough crop: [y, x] from 0 to 1000, clockwise from top left. */
async function findCorners(crop: HTMLCanvasElement): Promise<number[][] | null> {
  const blob = await new Promise<Blob | null>((ok) => crop.toBlob(ok, 'image/jpeg', 0.85));
  if (!blob) return null;
  const form = new FormData();
  form.append('frames', blob, 'cover.jpg');
  form.append('mode', 'corners');
  const { data } = await supabase().auth.getSession();
  const res = await fetch('/video-scan', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` }, body: form });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  return Array.isArray(json?.corners) ? json.corners : null;
}

/**
 * Straighten the cover: map the four corners (pixels in `src`, clockwise from top left) onto a flat rectangle,
 * like a scanner app does. Returns null when the corners do not make a sensible cover shape.
 */
function straighten(src: HTMLCanvasElement, q: [number, number][], maxSide = 1000): HTMLCanvasElement | null {
  const [p0, p1, p2, p3] = q;
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  const turns = [cross(p0, p1, p2), cross(p1, p2, p3), cross(p2, p3, p0), cross(p3, p0, p1)];
  if (!(turns.every((t) => t > 0) || turns.every((t) => t < 0))) return null; // not a convex four-sided shape
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = (dist(p0, p1) + dist(p3, p2)) / 2, H = (dist(p0, p3) + dist(p1, p2)) / 2;
  const area = Math.abs(turns[0] + turns[2]) / 2;
  if (area < src.width * src.height * 0.3 || H / W > 2.2 || H / W < 0.5) return null;
  const k = Math.min(1, maxSide / Math.max(W, H));
  W = Math.max(1, Math.round(W * k)); H = Math.max(1, Math.round(H * k));

  // The projective map from the unit square onto the four corners (Heckbert).
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) < 1e-9) return null;
    g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;

  const sw = src.width, sh = src.height;
  const from = src.getContext('2d')!.getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const octx = out.getContext('2d')!;
  const img = octx.createImageData(W, H);
  const to = img.data;
  for (let j = 0; j < H; j++) {
    const v = (j + 0.5) / H;
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / W;
      const z = g * u + h * v + 1;
      const x = Math.min(sw - 1.001, Math.max(0, (a * u + b * v + c) / z - 0.5));
      const y = Math.min(sh - 1.001, Math.max(0, (d * u + e * v + f) / z - 0.5));
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
      const o = (j * W + i) * 4, s00 = (yi * sw + xi) * 4, s01 = s00 + 4, s10 = s00 + sw * 4, s11 = s10 + 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = from[s00 + ch] + (from[s01 + ch] - from[s00 + ch]) * fx;
        const bot = from[s10 + ch] + (from[s11 + ch] - from[s10 + ch]) * fx;
        to[o + ch] = top + (bot - top) * fy;
      }
      to[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/**
 * Cut the front cover that Gemini boxed out of the staff's own picture. `rect` is the part of
 * `img` that the sent image showed; `box` is [ymin, xmin, ymax, xmax] from 0 to 1000 within it.
 * The cover is then straightened by its four corners when they can be found, else the rough cut is kept.
 */
async function cutCover(img: ImageBitmap, rect: Rect, box: number[] | undefined): Promise<{ blob: Blob; hq: boolean; area: number; ratio: number; straight: boolean; source: Blob | null; sourceSize: [number, number]; corners: { x: number; y: number }[] | null; cut: { x: number; y: number }[] } | null> {
  if (!box || box.length !== 4 || box.some((v) => typeof v !== 'number' || v < 0 || v > 1000)) return null;
  const [y0, x0, y1, x1] = box;
  if (y1 - y0 < 30 || x1 - x0 < 20) return null;
  const rough = region(img, rect, box, 0.015);
  if (rough.w < 40 || rough.h < 60) return null;

  // A wider cut, so the whole cover with its corners is inside it, at full resolution.
  const wide = drawPart(img, region(img, rect, box, 0.06), 2000);
  let flat: HTMLCanvasElement | null = null;
  let corners: { x: number; y: number }[] | null = null;
  const wideR = region(img, rect, box, 0.06);
  const small = drawPart(img, wideR, 1600);
  const tryCorners = (pts: { x: number; y: number }[] | null) => {
    if (!pts || pts.length !== 4) return false;
    const f = straighten(wide, pts.map((p) => [p.x * wide.width, p.y * wide.height] as [number, number]));
    if (!f) return false;
    corners = pts; flat = f;
    return true;
  };
  try {
    const pts = await findCorners(small);
    tryCorners(pts ? pts.map(([y, x]) => ({ x: x / 1000, y: y / 1000 })) : null);
  } catch { /* try in the browser */ }
  // Gemini busy or unsure: find the corners in the browser, from the cover's colours and edges.
  if (!corners) { try { tryCorners(findCornersIn(small)); } catch { /* keep the rough cut */ } }
  // Where the rough cut lies in the wider one, to show it when no corners were found.
  const fx = (x: number) => (x - wideR.left) / wideR.w, fy = (y: number) => (y - wideR.top) / wideR.h;
  const cut = [{ x: fx(rough.left), y: fy(rough.top) }, { x: fx(rough.left + rough.w), y: fy(rough.top) },
    { x: fx(rough.left + rough.w), y: fy(rough.top + rough.h) }, { x: fx(rough.left), y: fy(rough.top + rough.h) }];
  const source = await new Promise<Blob | null>((ok) => small.toBlob(ok, 'image/jpeg', 0.9));

  const canvas = flat ?? drawPart(img, rough);
  const part = await createImageBitmap(canvas);
  const hq = canvas.width >= 450;
  try {
    return { blob: await toSmallImage(part, hq ? 600 : 300), hq, area: canvas.width * canvas.height, ratio: canvas.height / canvas.width, straight: !!flat, source, sourceSize: [small.width, small.height], corners, cut };
  } finally { part.close(); }
}

/**
 * A box that also takes in another book's cover (two covers that touch, boxed as one) is trimmed back to
 * the side away from that cover. Boxes are [ymin, xmin, ymax, xmax] from 0 to 1000.
 */
function trimBoxes(books: ScanBook[]) {
  const ok = (r?: number[]) => !!r && r.length === 4 && r[2] > r[0] && r[3] > r[1];
  for (const a of books) {
    if (!ok(a.cover_box)) continue;
    for (const b of books) {
      if (a === b || b.cover_image !== a.cover_image || !ok(b.cover_box)) continue;
      const A = a.cover_box!, B = b.cover_box!;
      const ih = Math.min(A[2], B[2]) - Math.max(A[0], B[0]), iw = Math.min(A[3], B[3]) - Math.max(A[1], B[1]);
      if (ih <= 0 || iw <= 0) continue;
      const areaA = (A[2] - A[0]) * (A[3] - A[1]), areaB = (B[2] - B[0]) * (B[3] - B[1]);
      // Only when most of B lies inside A, and A is clearly the larger box.
      if ((ih * iw) / areaB < 0.6 || areaA < areaB * 1.4) continue;
      // Keep the largest part of A that is on one side of B.
      const sides: [number, number[]][] = [
        [(B[0] - A[0]) * (A[3] - A[1]), [A[0], A[1], B[0], A[3]]], // above B
        [(A[2] - B[2]) * (A[3] - A[1]), [B[2], A[1], A[2], A[3]]], // below B
        [(B[1] - A[1]) * (A[2] - A[0]), [A[0], A[1], A[2], B[1]]], // beside B (one side)
        [(A[3] - B[3]) * (A[2] - A[0]), [A[0], B[3], A[2], A[3]]], // beside B (the other side)
      ];
      sides.sort((x, y) => y[0] - x[0]);
      if (sides[0][0] > 0) a.cover_box = sides[0][1];
    }
  }
}

/** Attach the cut covers to the books found, from the images that were sent (four at a time). */
async function addCovers(books: ScanBook[], sources: { img: ImageBitmap; rect: Rect; photo?: Blob }[]) {
  trimBoxes(books);
  const todo = books.filter((b) => typeof b.cover_image === 'number' && sources[b.cover_image!]);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const b = todo[next++];
      const src = sources[b.cover_image!];
      const cut = await cutCover(src.img, src.rect, b.cover_box).catch(() => null);
      if (!cut) continue;
      b.cover = cut.blob; b.coverHq = cut.hq; b.coverArea = cut.area;
      b.coverSource = cut.source ?? undefined; b.coverCorners = cut.corners; b.coverSourceSize = cut.sourceSize; b.coverCut = cut.cut; b.coverPhoto = src.photo;
      // Most covers are 1.2 to 1.7 times taller than wide. Much taller is usually two books cut as one;
      // much wider than tall is usually part of a cover or two side by side.
      b.coverOdd = cut.ratio > 2.1 || cut.ratio < 0.6;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}
/** What the recognition returned for one photo, before the photos are merged: where each book was boxed, for checking. */
export interface ScanPhoto {
  name: string; width: number; height: number;
  books: { title: string; author: string; copies: number; condition: number | null; worn: number; box: number[] | null; boxes: number[][]; match: { title: string; author: string; score: number; inStock: boolean } | null }[];
}
/** Sent on window after a photo scan, with { photos: ScanPhoto[], files: File[] }. */
export const SCAN_PHOTOS_EVENT = 'cover-scan-photos';

/** Ask the recognition for a box around every copy in the photo (spines too), to mark the books on it.
 *  On for every photo scan; ?boxes=0 in the page address turns it off. */
const BOXES_DEFAULT = true;
function wantBoxes() {
  if (typeof window === 'undefined') return BOXES_DEFAULT;
  const q = new URLSearchParams(window.location.search).get('boxes');
  return q === null ? BOXES_DEFAULT : q !== '0';
}
export interface ScanResult { model: string; frames: number; audio: boolean; books: ScanBook[]; photos?: ScanPhoto[]; }

/** Which instructions the recognition uses: 'video' for recommendation videos, 'shelf' for books to add to stock. */
export type ScanMode = 'video' | 'shelf';

/** Prepare the video, send it, and return the books found with their matches in stock. */
export async function scanVideo(file: File, onProgress: (text: string) => void, mode: ScanMode = 'video'): Promise<ScanResult> {
  onProgress('קורא את הסרטון…');
  const d = await videoDuration(file);
  // Shelf frames are larger, so fewer of them keep the answer within the time limit.
  const frameCount = Math.max(8, Math.min(mode === 'shelf' ? 16 : 40, Math.ceil(d / 1.5)));
  onProgress('מחלץ את הקול…');
  const audio = await videoAudio(file, d <= 120 ? 16000 : 8000, 180);
  // Books on shelves need sharper frames to read the spines.
  const frames = await videoFrames(file, frameCount, mode === 'shelf' ? 1280 : 720, mode === 'shelf' ? 0.8 : 0.7, (i, n) => onProgress(`חותך תמונות מהסרטון: ${i} מתוך ${n}`));

  // Keep within the request size: drop the sound first, then every other frame.
  let parts = [...frames];
  let sound: Blob | null = audio;
  const size = () => parts.reduce((a, b) => a + b.size, 0) + (sound?.size ?? 0);
  if (size() > BUDGET) sound = null;
  while (size() > BUDGET && parts.length > 8) parts = parts.filter((_, i) => i % 2 === 0);

  const form = new FormData();
  parts.forEach((b, i) => form.append('frames', b, `f${i}.jpg`));
  if (sound) form.append('audio', sound, 'audio.wav');
  if (mode !== 'video') form.append('mode', mode);
  const res = await sendScan(form, onProgress);
  if (mode === 'shelf') {
    onProgress('חותך כריכות מהסרטון…');
    const imgs = await Promise.all(parts.map((b) => createImageBitmap(b)));
    await addCovers(res.books, imgs.map((img, i) => ({ img, rect: [0, 0, img.width, img.height] as Rect, photo: parts[i] })));
    imgs.forEach((i) => i.close());
    // One row per book, with every reading of it counted as a copy.
    res.books = mergeScanBooks(res.books);
  }
  return res;
}

/** Draw part of an image (sx, sy, sw, sh) at most maxSide pixels on its long side, as JPEG. */
async function crop(img: ImageBitmap, sx: number, sy: number, sw: number, sh: number, maxSide: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), 'image/jpeg', quality));
}

/**
 * Photos of books: each photo is sent whole, followed by two overlapping close-up halves
 * (left and right, or top and bottom), so spines and small print stay readable.
 */
export async function scanImages(files: File[], onProgress: (text: string) => void): Promise<ScanResult> {
  // One request per picture keeps each answer fast; two run at a time and the lists are merged.
  const one = async (file: File, halves: boolean) => {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const rects: Rect[] = [[0, 0, img.width, img.height]];
    if (halves) {
      const wide = img.width >= img.height;
      const w = wide ? Math.round(img.width * 0.55) : img.width, h = wide ? img.height : Math.round(img.height * 0.55);
      rects.push([0, 0, w, h], [img.width - w, img.height - h, w, h]);
    }
    const out: Blob[] = [];
    for (const [x, y, w, h] of rects) out.push(await crop(img, x, y, w, h, 1600, 0.8));
    const form = new FormData();
    out.forEach((b, i) => form.append('frames', b, `f${i}.jpg`));
    form.append('mode', 'shelf');
    if (wantBoxes()) form.append('boxes', '1');
    // Staff tests: ?model=... in the page address asks one model (the server takes only models from its own list).
    const testModel = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('model');
    if (testModel) form.append('model', testModel);
    const testThink = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('think');
    if (testThink) form.append('think', testThink);
    try {
      const res = await sendScan(form, () => {});
      // Covers are cut from the original photo at full resolution.
      await addCovers(res.books, rects.map((rect) => ({ img, rect, photo: file })));
      // Each box in the whole photo's pixels (Gemini gives it within the image sent: the photo or one of its halves).
      const photo: ScanPhoto = {
        name: file.name, width: img.width, height: img.height,
        books: res.books.map((b) => {
          const r = typeof b.cover_image === 'number' ? rects[b.cover_image] : undefined;
          // A box [ymin, xmin, ymax, xmax] (0 to 1000 within the image sent) as [x0, y0, x1, y1] in the photo's pixels.
          const px = (q: Rect, v: number[]) => [q[0] + (v[1] / 1000) * q[2], q[1] + (v[0] / 1000) * q[3], q[0] + (v[3] / 1000) * q[2], q[1] + (v[2] / 1000) * q[3]].map(Math.round);
          const box = r && b.cover_box?.length === 4 ? px(r, b.cover_box) : null;
          const boxes = (b.boxes ?? []).filter((x) => rects[x.image] && x.box?.length === 4).map((x) => px(rects[x.image], x.box));
          const perCopy = boxes.length > 0; // boxes the model gave for each copy (not the cover box alone)
          if (!boxes.length && box) boxes.push(box);
          // The same copy given twice (in the whole photo and in a close-up) keeps one box.
          const iou = (p: number[], q: number[]) => {
            const w = Math.min(p[2], q[2]) - Math.max(p[0], q[0]), h = Math.min(p[3], q[3]) - Math.max(p[1], q[1]);
            if (w <= 0 || h <= 0) return 0;
            const a = (v: number[]) => (v[2] - v[0]) * (v[3] - v[1]);
            return (w * h) / (a(p) + a(q) - w * h);
          };
          for (let i = boxes.length - 1; i > 0; i--) if (boxes.slice(0, i).some((q) => iou(q, boxes[i]) > 0.5)) boxes.splice(i, 1);
          // Each box is one copy on the photo, so the copies are the number of boxes (the list's copies field follows).
          // The model's own copies number is used only when it gave no box for each copy.
          b.copies = perCopy ? boxes.length : Math.max(b.copies || 1, boxes.length);
          const m = b.matches?.[0];
          return { title: b.title, author: b.author || '', copies: b.copies, condition: b.condition ?? null, worn: b.worn_copies ?? 0, box, boxes, match: m ? { title: m.title, author: m.author || '', score: m.score, inStock: m.inStock } : null };
        }),
      };
      return { ...res, photos: [photo] };
    } finally { img.close(); }
  };
  let done = 0;
  const results: ScanResult[] = new Array(files.length);
  const report = () => onProgress(`מזהה ספרים בתמונות: ${done} מתוך ${files.length} הושלמו (${wantFast() ? 'בדרך כלל כמה שניות' : 'המודל החזק, בדרך כלל דקה עד שתיים'} לכל תמונה)`);
  report();
  let next = 0;
  let failure: Error | null = null;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      // The server already retries while Gemini is busy, so a failure here is final for this picture.
      try { results[i] = await one(files[i], true); } catch (e) { failure = e as Error; }
      done++; report();
    }
  };
  // The background scans take longer each, so more of them run at a time.
  await Promise.all(Array.from({ length: wantFast() ? 2 : 4 }, () => worker()));
  const ok = results.filter(Boolean);
  if (!ok.length) throw failure ?? new Error('הזיהוי לא הצליח.');
  const photos = ok.flatMap((r) => r.photos ?? []);
  // The staff check panel (ScanPhotosCheck) shows where each book was boxed in each photo.
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SCAN_PHOTOS_EVENT, { detail: { photos, files } }));
  return { model: ok[0].model, frames: ok.reduce((a, r) => a + r.frames, 0), audio: false, books: mergeScanBooks(ok.flatMap((r) => r.books)), photos };
}

/** The quick model, answering within the request, instead of the stronger one in the background: ?fast=1 in the page address. */
function wantFast() {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('fast') === '1';
}

const BACKGROUND_WAIT_MS = 330_000; // how long the page waits for a background scan before giving up

/** Send the pictures to be read. By default the stronger model reads them in the background, and the page
 *  asks every few seconds whether the answer is ready (so a slow, careful answer is not cut off). */
async function sendScan(form: FormData, onProgress: (text: string) => void): Promise<ScanResult> {
  onProgress('שולח ל-Gemini ומזהה ספרים…');
  const token = async () => (await supabase().auth.getSession()).data.session?.access_token ?? '';
  const background = !wantFast() && form.get('mode') !== 'corners';
  if (background) form.append('async', '1');
  const res = await fetch('/video-scan', {
    method: 'POST',
    headers: { Authorization: `Bearer ${await token()}` },
    body: form,
  });
  let json = await res.json().catch(() => ({}));
  if (res.ok && json.job) {
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 3_000));
      const s = Math.round((Date.now() - t0) / 1000);
      onProgress(`המודל החזק קורא את הספרים ברקע (${s} שניות עד עכשיו, בדרך כלל דקה עד שתיים)…`);
      if (Date.now() - t0 > BACKGROUND_WAIT_MS) throw new Error('הזיהוי ברקע לא הסתיים בזמן. נסו שוב, או השתמשו במודל המהיר: הוסיפו ?fast=1 לכתובת הדף.');
      const r = await fetch(`/video-scan?job=${encodeURIComponent(json.job)}`, { headers: { Authorization: `Bearer ${await token()}` }, cache: 'no-store' });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || j.pending) continue; // not ready yet (or a passing network error)
      json = j;
      break;
    }
    if (json.error) return failed(json.error, 502);
    return json as ScanResult;
  }
  if (!res.ok) return failed(json.error, res.status);
  return json as ScanResult;
}

function failed(error: string | undefined, status: number): never {
  if (error === 'missing key') throw new Error('עדיין לא הוגדר מפתח של Gemini בהגדרות של Codata.');
  if (error === 'not staff') throw new Error('צריך להיות מחובר כצוות.');
  if (error === 'busy' || status === 504) throw new Error('Gemini עמוס או איטי כרגע. נסו שוב בעוד כמה דקות.');
  throw new Error(`הזיהוי לא הצליח: ${error || status}`);
}
