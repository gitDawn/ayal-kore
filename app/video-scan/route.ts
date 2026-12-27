// Staff only: find the books in a recommendation video with Gemini, and match them to the stock.
// The browser sends frames (JPEG) and, when it can, the sound (WAV) as form data.
import { getCatalog, type Book, type Catalog } from '@/lib/server-catalog';
import { norm } from '@/lib/inventory';
import { BUCKET, SUPABASE_KEY, SUPABASE_URL } from '@/lib/supabase';
import { nearWord, pairedHits } from '@/lib/nearWord';
import { after } from 'next/server';

export const dynamic = 'force-dynamic';
// A background scan keeps working after the answer is sent, up to this long.
export const maxDuration = 300;

const PROMPT = `These are frames, in order, from a short video filmed in a second-hand bookstore in Israel, and possibly its sound track.
Find every book that the video shows or talks about and whose title you can actually read or hear.
- Most titles are in Hebrew. Write each title exactly as printed on the book (in Hebrew when it is Hebrew), without quotes.
- Add the author when it is printed or said.
- The same book seen in several frames, or several copies or editions of it, is one entry.
- featured = true for a book the presenter holds, shows up close or talks about; false for a book that is only visible in the background on a shelf.
- source: "cover" (front cover), "spine", or "speech" (only mentioned in the sound).
- Do not guess: leave out any title you cannot read with confidence.`;

// Photos or a video of books to add to the store's stock: piles, tables and shelves (spines).
const SHELF_PROMPT = `These are photos, or frames in order from a short video, of books in Israel: on a table, in a pile or on shelves (spines),
and possibly the video's sound track. Some photos are followed by close-up crops of the same photo, to make small print readable.
List every distinct book whose title you can actually read.
- Most titles are in Hebrew. Write the title exactly as printed (in Hebrew when it is Hebrew), without quotes.
- Put the author in "author" only, never inside the title. Write the author's name as printed on the book.
- Keep a subtitle or a volume / part number that is printed on the book (for example "חלק ב").
- Ignore library labels and stickers (shelf marks such as "פנטזיה 3 מרטי").
- The same book seen in several photos, frames or crops is one entry. copies = how many copies of that same book you see.
- featured = true for a book shown from the front (its cover); false for a book seen only by its spine.
- source: "cover", "spine", or "speech" (only mentioned in the sound).
- Do not guess: leave out any title you cannot read with confidence.
- For a book whose FRONT COVER is visible: cover_image = the number of the image (0 = the first image sent) where that front cover
  is seen best (largest, sharpest, least hidden), and cover_box = [ymin, xmin, ymax, xmax] of the whole front cover in that image,
  each from 0 to 1000 relative to that image's height and width. Box the full cover edge to edge, not the title alone, and not a spine.
  Each box holds exactly ONE book: when covers touch, lie one above the other or overlap, stop the box at this book's own edge.
  Leave both out for a book seen only by its spine, or when its cover is mostly hidden.`;

// Asked when the staff want every book marked on the photo: a box around each copy, spines too.
const BOXES_RULES = `
- boxes: where each copy of this book is, so it can be marked on the photo. Give one entry for EVERY copy you see
  (so a book with copies = 3 has 3 entries). Each entry: image = the number of the image (0 = the first image sent),
  and box = [ymin, xmin, ymax, xmax] around that one copy in that image, each from 0 to 1000 relative to that image's
  height and width. Box the whole visible book: its spine when only the spine shows (in a pile of books lying flat,
  each spine is a long thin strip across the photo), or its front cover. Each box holds exactly ONE book, from its own
  edge to its own edge, never two neighbouring books. Give each copy once, in image 0 (the whole photo or frame)
  whenever it is visible there; use a close-up image only for a copy that image 0 does not show.
- condition: leave it out when the copies of this book look "like new" (the usual case). Give it only in two cases:
  a) A copy plainly looks worse than like new (a torn, creased or stained cover or spine, a broken or split spine, missing
     pieces, strong fading, water damage). Then give the condition of the most worn copy you see: 3 = good (light wear),
     2 = fair (clear wear), 1 = poor (damaged). worn_copies = how many copies of this book look that way.
  b) Every copy of this book you see plainly looks brand new, never read: still in its shrink wrap, or crisp sharp corners
     and edges, a glossy unmarked cover with no fading, and no crease or rub on the spine at all. Then give 5 = brand new.
  Small shelf wear, or anything you cannot see well enough to judge, is like new: leave it out.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    books: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          author: { type: 'STRING' },
          featured: { type: 'BOOLEAN' },
          source: { type: 'STRING', enum: ['cover', 'spine', 'speech'] },
          copies: { type: 'INTEGER' },
        },
        required: ['title', 'featured'],
      },
    },
  },
  required: ['books'],
};

const SHELF_SCHEMA = {
  ...SCHEMA,
  properties: {
    books: {
      ...SCHEMA.properties.books,
      items: {
        ...SCHEMA.properties.books.items,
        properties: {
          ...SCHEMA.properties.books.items.properties,
          cover_image: { type: 'INTEGER' },
          cover_box: { type: 'ARRAY', items: { type: 'INTEGER' } },
        },
      },
    },
  },
};

// The shelf answer with a box for every copy.
const BOXES_SCHEMA = {
  ...SHELF_SCHEMA,
  properties: {
    books: {
      ...SHELF_SCHEMA.properties.books,
      items: {
        ...SHELF_SCHEMA.properties.books.items,
        properties: {
          ...SHELF_SCHEMA.properties.books.items.properties,
          condition: { type: 'INTEGER' },
          worn_copies: { type: 'INTEGER' },
          boxes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { image: { type: 'INTEGER' }, box: { type: 'ARRAY', items: { type: 'INTEGER' } } },
              required: ['image', 'box'],
            },
          },
        },
        // Required, or a fast model may leave every box out.
        required: [...SHELF_SCHEMA.properties.books.items.required, 'boxes'],
      },
    },
  },
};

// One book's rough cut (with some margin): where exactly are its four corners, to straighten it.
const CORNERS_PROMPT = `This picture is a rough crop around ONE book's front cover, photographed at an angle, with some background and
maybe edges of other books around it. Find the four corners of the front cover of the main (central, largest) book only.
- Give each corner as [y, x], from 0 to 1000 relative to this picture's height and width.
- Name the corners as the cover is meant to be read (its title upright): top_left, top_right, bottom_right, bottom_left,
  even when the book lies rotated or upside down in the picture.
- Use the real outer edge of the cover, including its border, and not the edge of a neighbouring book.
- found = false when no full front cover is visible (only a spine, or most of the cover is cut off).`;

const CORNERS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    found: { type: 'BOOLEAN' },
    top_left: { type: 'ARRAY', items: { type: 'INTEGER' } },
    top_right: { type: 'ARRAY', items: { type: 'INTEGER' } },
    bottom_right: { type: 'ARRAY', items: { type: 'INTEGER' } },
    bottom_left: { type: 'ARRAY', items: { type: 'INTEGER' } },
  },
  required: ['found'],
};

/** The four corners of the cover in one cropped picture, or null. Tries a fast model, then the next, within 20 seconds. */
async function askCorners(key: string, image: File): Promise<{ corners: number[][] | null; model: string }> {
  const parts = [{ text: CORNERS_PROMPT }, { inlineData: { mimeType: 'image/jpeg', data: await toBase64(image) } }];
  const until = Date.now() + 45_000;
  let last = '';
  const models: [string, string][] = [['gemini-3.5-flash', 'low'], ['gemini-3.5-flash-lite', 'low'], ['gemini-flash-latest', 'low'], ['gemini-flash-lite-latest', 'low']];
  // Gemini often answers "high demand" at once: keep trying the models in turn until the time limit.
  for (let n = 0; ; n++) {
    const [model, think] = models[n % models.length];
    const left = until - Date.now();
    if (left < 3_000) break;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(12_000, left));
    try {
      const generationConfig = { responseMimeType: 'application/json', responseSchema: CORNERS_SCHEMA, temperature: 0, thinkingConfig: { thinkingLevel: think } };
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { last = data?.error?.message || `Gemini ${res.status}`; await sleep(Math.min(300 * (n + 1), 1_500)); continue; }
      const text: string = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
      const a = JSON.parse(text || '{}') as Record<string, unknown>;
      const pts = [a.top_left, a.top_right, a.bottom_right, a.bottom_left] as number[][];
      const valid = a.found === true && pts.every((q) => Array.isArray(q) && q.length === 2 && q.every((v) => typeof v === 'number' && v >= 0 && v <= 1000));
      return { corners: valid ? pts : null, model };
    } catch (e) {
      last = (e as Error).message;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(/abort|demand|overload|unavailable|quota|rate/i.test(last) || !last ? 'busy' : last);
}

/** One request to Gemini, for the staff's log of Google's answers (no pictures, no key). */
interface Call {
  at: string; model: string; think: string; ms: number; status: number | null; ok: boolean; books?: number; error?: string; timeout?: boolean;
  /** What Google says it used: the model version that answered, and the tokens it counted (pictures and text sent, answer, thinking). */
  version?: string; inTok?: number; outTok?: number; thinkTok?: number; totalTok?: number;
  /** Estimated cost in US dollars at the paid tier's list price, when the model's price is known. */
  usd?: number;
}
type Calls = Call[];

// Paid tier list prices, US dollars per million tokens (input: pictures and text; output: answer and thinking).
// From Google's price page on Dec 26, 2026; the 3.6 and 3.8 Flash prices double on Jan 1, 2027.
// gemini-3.5-flash is not on that page; its price is from its launch (May 2026).
function price(model: string, at: string): [number, number] | null {
  const m = model.replace(/^models\//, '');
  if (/^gemini-3\.(6|8)-flash(?!-lite)/.test(m)) return at < '2027-01-01' ? [0.75, 3.75] : [1.5, 7.5];
  if (/^gemini-3\.5-flash-lite/.test(m)) return [0.3, 2.5];
  if (/^gemini-3\.5-flash(?!-lite)/.test(m)) return [1.5, 9];
  return null;
}

/** Record the tokens Google counted for one answer, and its estimated cost. */
function usage(call: Call, data: { usageMetadata?: Record<string, number>; modelVersion?: string } | null) {
  const u = data?.usageMetadata;
  if (data?.modelVersion) call.version = data.modelVersion;
  if (!u) return;
  call.inTok = u.promptTokenCount ?? 0;
  call.outTok = u.candidatesTokenCount ?? 0;
  call.thinkTok = u.thoughtsTokenCount ?? 0;
  call.totalTok = u.totalTokenCount ?? call.inTok + call.outTok + call.thinkTok;
  const p = price(call.version || call.model, call.at);
  if (p) call.usd = Math.round(((call.inTok * p[0] + (call.outTok + call.thinkTok) * p[1]) / 1e6) * 1e6) / 1e6;
}

interface Found { title: string; author?: string; featured: boolean; source?: string; copies?: number; condition?: number; worn_copies?: number; cover_image?: number; cover_box?: number[]; boxes?: { image: number; box: number[] }[]; }

async function isStaff(token: string): Promise<boolean> {
  if (!token) return false;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_staff`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return res.ok && (await res.json()) === true;
}

const toBase64 = async (f: File) => Buffer.from(await f.arrayBuffer()).toString('base64');

// Fast models first; a busy or missing model falls through to the next one, within the time limit.
const DEADLINE_MS = 52_000;

// Staff timing tests may ask for one model and thinking level (from this list only).
const TEST_MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest'];

async function askGemini(key: string, parts: unknown[], schema: unknown = SCHEMA, opts: { model?: string; think?: string; deadlineMs?: number } = {}, calls?: Calls): Promise<{ model: string; books: Found[] }> {
  const models = [opts.model, process.env.GEMINI_MODEL, 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest']
    .filter((m, i, a): m is string => !!m && a.indexOf(m) === i);
  const until = Date.now() + (opts.deadlineMs ?? DEADLINE_MS);
  let last = '';
  const attempts = models.flatMap((m) => [{ model: m, think: true }, { model: m, think: false }]);
  for (let i = 0; i < attempts.length; i++) {
    const { model, think } = attempts[i];
    if (!think && !/thinking/i.test(last)) continue; // the plain retry is only for a model that rejects the thinking setting
    const left = until - Date.now();
    if (left < 5_000) break;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), left);
    const t0 = Date.now();
    const call: Call = { at: new Date().toISOString(), model, think: 'default', ms: 0, status: null, ok: false };
    calls?.push(call);
    try {
      const generationConfig: Record<string, unknown> = { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.1 };
      // Reading titles needs little reasoning; keeping it low makes the answer much faster.
      // 'off' and 'default' send no thinking setting, so the model thinks as much as it normally does.
      if (think && opts.think !== 'off' && opts.think !== 'default') generationConfig.thinkingConfig = { thinkingLevel: opts.think || 'low' };
      call.think = String((generationConfig.thinkingConfig as { thinkingLevel?: string } | undefined)?.thinkingLevel || 'default');
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
      });
      call.status = res.status;
      const data = await res.json().catch(() => null);
      usage(call, data);
      if (!res.ok) {
        last = data?.error?.message || `Gemini ${res.status}`;
        call.error = `${data?.error?.status || ''} ${last}`.trim().slice(0, 1200);
        if ([404, 429, 500, 503].includes(res.status) || /thinking|no longer available|not found|not supported/i.test(last)) continue; // try again or the next model
        throw new Error(last);
      }
      const text: string = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
      const parsed = JSON.parse(text || '{"books":[]}') as { books?: Found[] };
      const books = (parsed.books || []).filter((b) => b && b.title && b.title.trim());
      call.ok = true;
      call.books = books.length;
      return { model, books };
    } catch (e) {
      if ((e as Error).name === 'AbortError') { last = 'timeout'; call.timeout = true; call.error ||= 'no answer before the time limit'; break; }
      call.error ||= String((e as Error).message).slice(0, 1200);
      throw e;
    } finally {
      clearTimeout(timer);
      call.ms = Date.now() - t0;
    }
  }
  throw new Error(last === 'timeout' || /demand|overload|unavailable|quota|rate/i.test(last) ? 'busy' : last || 'no model');
}

/** One request to one model. `think` null means no thinking setting. Throws on failure or when `signal` aborts. */
async function callModel(key: string, model: string, parts: unknown[], schema: unknown, think: string | null, signal: AbortSignal, calls?: Calls): Promise<{ model: string; books: Found[] }> {
  const generationConfig: Record<string, unknown> = { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.1 };
  if (think) generationConfig.thinkingConfig = { thinkingLevel: think };
  const t0 = Date.now();
  const call: Call = { at: new Date().toISOString(), model, think: think || 'default', ms: 0, status: null, ok: false };
  calls?.push(call);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
    });
    call.status = res.status;
    const data = await res.json().catch(() => null);
    usage(call, data);
    if (!res.ok) {
      const msg = data?.error?.message || `Gemini ${res.status}`;
      call.error = `${data?.error?.status || ''} ${msg}`.trim().slice(0, 1200);
      // A model that does not take this thinking setting: ask again without it.
      if (think && /thinking/i.test(msg)) return callModel(key, model, parts, schema, null, signal, calls);
      throw new Error(msg);
    }
    const text: string = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
    const parsed = JSON.parse(text || '{"books":[]}') as { books?: Found[] };
    const books = (parsed.books || []).filter((b) => b && b.title && b.title.trim());
    call.ok = true;
    call.books = books.length;
    return { model, books };
  } catch (e) {
    if (signal.aborted) {
      // Cut off by its own time limit (no answer), or cancelled because another request already answered.
      const cancelled = signal.reason === 'cancelled';
      call.timeout = !cancelled;
      call.error ||= cancelled ? 'cancelled: another request answered first' : 'no answer before the time limit';
      const a = new Error(cancelled ? 'cancelled' : 'timeout');
      a.name = 'AbortError';
      throw a;
    }
    call.error ||= String((e as Error).message).slice(0, 1200);
    throw e;
  } finally {
    call.ms = Date.now() - t0;
  }
}

/** How alike two titles are, by shared words (0 to 1). Two readings of one cover often differ by a letter or a word. */
function alike(x: string, y: string): number {
  const a = new Set(norm(x).split(' ').filter((w) => w.length > 1)), b = new Set(norm(y).split(' ').filter((w) => w.length > 1));
  if (!a.size || !b.size) return 0;
  let hits = 0;
  for (const w of a) if (b.has(w)) hits++;
  return (2 * hits) / (a.size + b.size);
}

/** Overlap of two cover boxes [ymin, xmin, ymax, xmax] (0 to 1). */
function overlap(p?: number[], q?: number[]): number {
  if (!p || !q || p.length !== 4 || q.length !== 4) return 0;
  const h = Math.min(p[2], q[2]) - Math.max(p[0], q[0]), w = Math.min(p[3], q[3]) - Math.max(p[1], q[1]);
  if (h <= 0 || w <= 0) return 0;
  const inter = h * w, area = (r: number[]) => (r[2] - r[0]) * (r[3] - r[1]);
  return inter / (area(p) + area(q) - inter);
}

/** The same book in two answers: a similar title, or the same cover box in the same picture. */
function sameBook(a: Found, b: Found): boolean {
  if (alike(a.title, b.title) >= 0.5) return true;
  if (a.author && b.author && alike(a.author, b.author) >= 0.5 && alike(a.title, b.title) >= 0.25) return true;
  return a.cover_image === b.cover_image && overlap(a.cover_box, b.cover_box) >= 0.5;
}

/** Several answers for the same pictures, as one list: the first answer, plus books only a later one found. */
function mergeFound(answers: Found[][]): Found[] {
  const out = answers[0].map((f) => ({ ...f }));
  for (const more of answers.slice(1)) {
    for (const f of more) {
      const same = out.find((o) => sameBook(o, f));
      if (!same) { out.push({ ...f }); continue; }
      if (!same.author && f.author) same.author = f.author;
      if (!same.cover_box && f.cover_box) { same.cover_box = f.cover_box; same.cover_image = f.cover_image; }
      if (!same.boxes?.length && f.boxes?.length) same.boxes = f.boxes;
      // The worst reading wins; a missing condition means like new (4), so brand new (5) stays only when every answer says so.
      const lvl = (x: Found) => (typeof x.condition === 'number' ? x.condition : 4);
      if (lvl(f) < lvl(same)) { same.condition = f.condition; same.worn_copies = f.worn_copies; }
    }
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Books to add to stock. Gemini often answers "high demand" within a second or two, and a good answer
 * takes about 3 to 6 seconds, so two requests are kept running at all times: whenever one fails, it is sent
 * again at once (to the next model in turn), until the time limit. Each request is cut off after 15 seconds.
 * The first answer is used, together with the other one if it arrives within 2.5 seconds (two readings find more books).
 */
const SHELF_MODELS: [string, string][] = [
  ['gemini-3.5-flash-lite', 'minimal'], ['gemini-flash-lite-latest', 'minimal'],
  ['gemini-3.5-flash-lite', 'minimal'], ['gemini-3.5-flash', 'minimal'],
];

async function askShelf(key: string, parts: unknown[], schema: unknown, trace: string[] = [], calls?: Calls): Promise<{ model: string; books: Found[] }> {
  const t0 = Date.now(), until = t0 + DEADLINE_MS;
  const ctrls: AbortController[] = [];
  const answers: { model: string; books: Found[] }[] = [];
  let running = 0, last = '';
  const worker = async (first: number) => {
    running++;
    try {
      for (let n = 0; !answers.length && until - Date.now() > 3_000; n++) {
        const [model, think] = SHELF_MODELS[(first + n) % SHELF_MODELS.length];
        const ctrl = new AbortController();
        ctrls.push(ctrl);
        const timer = setTimeout(() => ctrl.abort(), Math.min(15_000, until - Date.now()));
        const s0 = Date.now() - t0;
        try {
          const r = await callModel(key, model, parts, schema, think, ctrl.signal, calls);
          answers.push(r);
          trace.push(`${model} ${s0}-${Date.now() - t0}ms ok ${r.books.length}`);
          return;
        } catch (e) {
          last = (e as Error).message;
          trace.push(`${model} ${s0}-${Date.now() - t0}ms ${/demand/i.test(last) ? 'busy' : last.slice(0, 60)}`);
          await sleep(Math.min(400 * (n + 1), 1_500));
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      running--;
    }
  };
  try {
    void worker(0);
    await sleep(250);
    void worker(1);
    while (!answers.length && running > 0) await sleep(100);
    if (answers.length) {
      const grace = Date.now() + 2_500;
      while (Date.now() < grace && running > 0 && answers.length < 2) await sleep(100);
      return { model: answers[0].model, books: mergeFound(answers.map((x) => x.books)) };
    }
  } finally {
    ctrls.forEach((c) => c.abort('cancelled'));
  }
  throw new Error(!last || /abort|demand|overload|unavailable|quota|rate|timeout/i.test(last) ? 'busy' : last);
}

/**
 * Background scan with the stronger model. One answer usually takes 30 to 60 seconds, but now and then a request
 * hangs. So each request is cut off after 2 minutes, a second request starts if the first has not answered after
 * 45 seconds, and the first answer is used. If the strong model gives no answer within 3.5 minutes, the fast models read the photo.
 */
async function askStrong(key: string, parts: unknown[], schema: unknown, trace: string[], model: string, think: string | null, calls?: Calls): Promise<{ model: string; books: Found[] }> {
  const t0 = Date.now(), until = t0 + 210_000;
  const ctrls: AbortController[] = [];
  let answer: { model: string; books: Found[] } | null = null, running = 0;
  const worker = async () => {
    running++;
    try {
      for (let n = 0; !answer && until - Date.now() > 10_000; n++) {
        const ctrl = new AbortController();
        ctrls.push(ctrl);
        const timer = setTimeout(() => ctrl.abort(), Math.min(120_000, until - Date.now()));
        const s0 = Date.now() - t0;
        try {
          const r = await callModel(key, model, parts, schema, think, ctrl.signal, calls);
          if (!answer) answer = r;
          trace.push(`${model} ${s0}-${Date.now() - t0}ms ok ${r.books.length}`);
          return;
        } catch (e) {
          const msg = (e as Error).name === 'AbortError' ? 'timeout' : (e as Error).message;
          trace.push(`${model} ${s0}-${Date.now() - t0}ms ${/demand/i.test(msg) ? 'busy' : msg.slice(0, 60)}`);
          if (!answer) await sleep(Math.min(2_000 * (n + 1), 8_000));
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      running--;
    }
  };
  try {
    void worker();
    const second = Date.now() + 45_000;
    while (!answer && running > 0 && Date.now() < second) await sleep(250);
    if (!answer && Date.now() < until - 10_000) void worker();
    while (!answer && running > 0) await sleep(250);
  } finally {
    ctrls.forEach((c) => c.abort('cancelled'));
  }
  if (answer) return answer;
  trace.push(`fallback ${Date.now() - t0}ms`);
  return askShelf(key, parts, schema, trace, calls);
}

const words = (s: string) => norm(s).split(' ').filter((w) => w.length > 1);

/** True when the two authors share a name word; null when either author is missing. */
function sameAuthor(x?: string, y?: string): boolean | null {
  const a = words(x || ''), b = words(y || '');
  if (!a.length || !b.length) return null;
  return a.some((w) => b.some((v) => nearWord(w, v)));
}

/** Books in the catalog whose title matches the found title best (Dice score on words, small spelling mistakes allowed).
 *  Same author adds a little. Another author, or a catalog title with a word the found title lacks
 *  ("שוב עומדים בטור" for "עומדים בטור"), means another book: it stays a weak candidate, below the
 *  0.75 that the add tab reads as "already on the site". */
function match(c: Catalog, title: string, author?: string) {
  const tw = words(title);
  if (!tw.length) return [];
  const mainOf = (t: string) => t.split(/\s[:\-–]\s|:/)[0];
  const tm = words(mainOf(title));
  const has = (w: string, list: string[]) => list.some((v) => nearWord(w, v));
  const dice = (xw: string[], bw: string[]) => {
    const hits = pairedHits(xw, bw);
    return hits ? (2 * hits) / (xw.length + bw.length) : 0;
  };
  const out: { b: Book; score: number }[] = [];
  for (const b of c.books) {
    const bw = words(b.title);
    if (!bw.length) continue;
    // Also compare main titles alone, before a subtitle ("החופש לבחור : עיקרי הכלכלה החופשית").
    const bm = words(mainOf(b.title));
    let score = Math.max(dice(tw, bw), dice(tm, bw), dice(tw, bm), dice(tm, bm));
    if (!score) continue;
    const extra = bm.some((w) => !/^\d+$/.test(w) && !has(w, tw));
    const same = sameAuthor(author, b.author);
    if (same === true) score += 0.15;
    if (same === false || extra) score = Math.min(score, 0.6);
    if (score >= 0.5) out.push({ b, score: Math.min(1, score) });
  }
  out.sort((x, y) => y.score - x.score || Number(y.b.inStock) - Number(x.b.inStock));
  return out.slice(0, 4).map(({ b, score }) => ({
    id: b.id, path: b.path, title: b.title, author: b.author,
    price: b.copies[0]?.price ?? 0, condition: b.copies[0]?.condition ?? '', copies: b.copies.length,
    cover: b.cover, inStock: b.inStock, score: Math.round(score * 100) / 100,
  }));
}

// ── Background scans: the answer is saved as a file in storage, and the page asks for it until it is there ──

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Two files, each written once (staff may add files there, not change them): a note when the scan starts, and its answer.
const jobPath = (id: string, done = false) => `scan-jobs/${id}${done ? '-done' : ''}.json`;

/** Save a background scan's answer, as the staff member who asked (storage lets staff write there). */
async function saveJob(token: string, id: string, body: unknown, done = false) {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${jobPath(id, done)}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'cache-control': 'no-cache' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`save ${res.status}`);
}

// The log of Google's answers: one file per scan in the private imports bucket (staff only), a folder per day.
const LOG_BUCKET = 'imports';

/** Save one scan's log: when, how, and every request to Gemini with its answer status. Never the pictures or the key. */
async function saveLog(token: string, id: string, entry: Record<string, unknown>) {
  const now = new Date();
  const path = `scan-log/${now.toISOString().slice(0, 10)}/${now.toISOString().slice(11, 19).replace(/:/g, '')}-${id}.json`;
  try {
    await fetch(`${SUPABASE_URL}/storage/v1/object/${LOG_BUCKET}/${path}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, at: now.toISOString(), ...entry }),
    });
  } catch { /* the log never stops a scan */ }
}

/** The page asks whether a background scan is done: { pending: true } until its answer is saved. */
export async function GET(req: Request) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await isStaff(token))) return Response.json({ error: 'not staff' }, { status: 403 });
  const id = new URL(req.url).searchParams.get('job') || '';
  if (!JOB_ID.test(id)) return Response.json({ error: 'bad job' }, { status: 400 });
  let res = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/${jobPath(id, true)}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` }, cache: 'no-store',
  });
  // The bucket is public: when staff may not read it the signed-in way, read the public file (a fresh address each time, so no stale copy).
  if (!res.ok) res = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${jobPath(id, true)}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) return Response.json({ pending: true }, { headers: { 'Cache-Control': 'no-store' } });
  const body = await res.json().catch(() => null);
  return Response.json(body ?? { pending: true }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await isStaff(token))) return Response.json({ error: 'not staff' }, { status: 403 });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return Response.json({ error: 'missing key' }, { status: 503 });

  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ error: 'bad request' }, { status: 400 }); }
  const frames = form.getAll('frames').filter((f): f is File => f instanceof File).slice(0, 60);
  const audio = form.get('audio');
  if (!frames.length) return Response.json({ error: 'no frames' }, { status: 400 });

  if (form.get('mode') === 'corners') {
    try {
      const r = await askCorners(key, frames[0]);
      return Response.json(r);
    } catch (e) {
      return Response.json({ error: (e as Error).message || 'failed' }, { status: 502 });
    }
  }

  const shelf = form.get('mode') === 'shelf';
  const withBoxes = shelf && form.get('boxes') === '1';
  const parts: unknown[] = [{ text: shelf ? SHELF_PROMPT + (withBoxes ? BOXES_RULES : '') : PROMPT }];
  for (const f of frames) parts.push({ inlineData: { mimeType: 'image/jpeg', data: await toBase64(f) } });
  if (audio instanceof File && audio.size > 0) parts.push({ inlineData: { mimeType: 'audio/wav', data: await toBase64(audio) } });

  const testModel = String(form.get('model') || '');
  const testThink = ['minimal', 'low', 'off', 'default'].includes(String(form.get('think'))) ? String(form.get('think')) : undefined;
  const nFrames = frames.length, withAudio = audio instanceof File && audio.size > 0;

  /** Read the books, match them to the stock. Throws on failure. */
  const scan = async (opts: { model?: string; think?: string; deadlineMs?: number; strong?: boolean }, fast: boolean, calls: Calls) => {
    const t0 = Date.now();
    const trace: string[] = [];
    const schema = shelf ? (withBoxes ? BOXES_SCHEMA : SHELF_SCHEMA) : SCHEMA;
    const [found, c] = await Promise.all([opts.strong && opts.model ? askStrong(key, parts, schema, trace, opts.model, opts.think === 'default' || opts.think === 'off' ? null : opts.think || null, calls)
      : fast && shelf && !opts.model ? askShelf(key, parts, schema, trace, calls) : askGemini(key, parts, schema, opts, calls), getCatalog().finally(() => trace.push(`catalog ${Date.now() - t0}ms`))]);
    if (!c) throw new Error('catalog');
    const okBox = (x: { image?: unknown; box?: unknown }) => typeof x?.image === 'number' && x.image >= 0 && x.image < nFrames
      && Array.isArray(x.box) && x.box.length === 4 && x.box.every((v) => typeof v === 'number' && v >= 0 && v <= 1000)
      && x.box[2] > x.box[0] && x.box[3] > x.box[1];
    // A condition is kept only as one of Simania's worn levels (1 to 3) or brand new (5); "like new" (4) stays the staff's default.
    const worn = (f: Found) => (typeof f.condition === 'number' && f.condition >= 1 && f.condition <= 3
      ? { condition: Math.round(f.condition), worn_copies: Math.max(1, Math.round(f.worn_copies || 1)) }
      : f.condition === 5 ? { condition: 5, worn_copies: undefined } : { condition: undefined, worn_copies: undefined });
    const books = found.books.map((f) => ({ ...f, ...worn(f), ...(f.boxes ? { boxes: f.boxes.filter(okBox) } : {}), matches: match(c, f.title, f.author) }));
    books.sort((x, y) => Number(y.featured) - Number(x.featured));
    return { model: found.model, frames: nFrames, audio: withAudio, ms: Date.now() - t0, trace, books };
  };

  // Background scan: the stronger model with its normal thinking, without the request's time limit.
  // The answer comes at once with a job number; the page asks for the result until it is saved.
  let background = form.get('async') === '1';
  const id = crypto.randomUUID();
  if (background) {
    // A first note that the scan is under way, which also checks that the answer can be saved.
    // If it cannot, the scan runs the quick way instead, within this request.
    try { await saveJob(token, id, { pending: true, started: new Date().toISOString() }); } catch { background = false; }
  }
  /** One line in the log for this scan: the outcome and every request to Gemini. */
  const logEntry = (mode: string, calls: Calls, t0: number, body: { model?: string; books?: unknown[]; trace?: string[]; error?: string }) => ({
    mode, photos: nFrames, ms: Date.now() - t0, ok: !body.error, error: body.error, model: body.model, books: body.books?.length,
    fallback: !!body.trace?.some((t) => t.startsWith('fallback')),
    tokens: calls.reduce((n, c) => n + (c.totalTok || 0), 0),
    usd: Math.round(calls.reduce((n, c) => n + (c.usd || 0), 0) * 1e6) / 1e6,
    calls,
  });

  if (background) {
    const opts = { model: TEST_MODELS.includes(testModel) ? testModel : 'gemini-3.5-flash', think: testThink ?? 'default', deadlineMs: 270_000, strong: true };
    after(async () => {
      const calls: Calls = [], t0 = Date.now();
      let body: { model?: string; books?: unknown[]; trace?: string[]; error?: string };
      try { body = await scan(opts, false, calls); }
      catch (e) { body = { error: (e as Error).message || 'failed' }; }
      try { await saveJob(token, id, body, true); } catch { /* the page stops waiting after a while */ }
      await saveLog(token, id, logEntry('background', calls, t0, body));
    });
    return Response.json({ job: id });
  }

  const calls: Calls = [], t0 = Date.now();
  let body: { model?: string; books?: unknown[]; trace?: string[]; error?: string };
  let status = 200;
  try { body = await scan({ model: TEST_MODELS.includes(testModel) ? testModel : undefined, think: testThink }, true, calls); }
  catch (e) {
    body = { error: (e as Error).message || 'failed' };
    status = e instanceof Error && e.message === 'catalog' ? 503 : 502;
  }
  after(() => saveLog(token, id, logEntry(shelf ? 'fast' : 'video', calls, t0, body)));
  return Response.json(body, { status });
}
