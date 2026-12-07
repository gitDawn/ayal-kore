'use client';

// A record of the covers staff saved from their own photos ("כריכה מתוך תמונה"):
// when, for which book, a copy of the cover itself, and the photo it was cut from.
// Kept in the private bucket "cover-photos" and the table cover_log (see supabase/cover_log.sql).
import { supabase } from './supabase';

const BUCKET = 'cover-photos';
type Pt = { x: number; y: number };

export interface CoverLogEntry {
  id: number;
  created_at: string;
  title: string;
  author: string | null;
  cover_path: string | null;
  photo_path: string | null;
  coverUrl: string | null;   // short-lived addresses for viewing (the bucket is private)
  photoUrl: string | null;
}

const stamp = () => `${new Date().toISOString().slice(0, 10)}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** The photo, at most 1600 pixels on its long side, as JPEG. */
async function shrink(photo: Blob): Promise<Blob> {
  const img = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), 'image/jpeg', 0.8));
  } finally { img.close(); }
}

async function upload(path: string, blob: Blob): Promise<string> {
  const { error } = await supabase().storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false });
  if (error) throw error;
  return path;
}

/** Uploads each source photo once, even when several covers were cut from it. */
export class CoverLogger {
  private photos = new Map<Blob, Promise<string | null>>();

  private photoPath(photo: Blob | null): Promise<string | null> {
    if (!photo) return Promise.resolve(null);
    let p = this.photos.get(photo);
    if (!p) {
      p = shrink(photo).then((b) => upload(`photos/${stamp()}.jpg`, b)).catch(() => null);
      this.photos.set(photo, p);
    }
    return p;
  }

  /** Record one saved cover. Throws if the record could not be kept (the cover itself is already saved). */
  async log(book: { key: string; title: string; author: string }, cover: Blob, photo: Blob | null, corners: Pt[] | null, sitePath: string) {
    const ext = cover.type === 'image/webp' ? 'webp' : 'jpg';
    const [coverPath, photoPath] = await Promise.all([upload(`covers/${stamp()}.${ext}`, cover), this.photoPath(photo)]);
    const { error } = await supabase().from('cover_log').insert({
      book_key: book.key, title: book.title, author: book.author || null,
      cover_path: coverPath, photo_path: photoPath, corners: corners ?? null, site_path: sitePath,
    });
    if (error) { await supabase().storage.from(BUCKET).remove([coverPath]); throw error; }
  }
}

/** The latest records, newest first, with addresses to view their pictures. */
export async function fetchCoverLog(limit = 100): Promise<CoverLogEntry[]> {
  const sb = supabase();
  const { data, error } = await sb.from('cover_log').select('id, created_at, title, author, cover_path, photo_path')
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as Omit<CoverLogEntry, 'coverUrl' | 'photoUrl'>[];
  const paths = [...new Set(rows.flatMap((r) => [r.cover_path, r.photo_path]).filter((p): p is string => !!p))];
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await sb.storage.from(BUCKET).createSignedUrls(paths, 60 * 60);
    for (const s of signed ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }
  return rows.map((r) => ({ ...r, coverUrl: r.cover_path ? urls.get(r.cover_path) ?? null : null, photoUrl: r.photo_path ? urls.get(r.photo_path) ?? null : null }));
}
