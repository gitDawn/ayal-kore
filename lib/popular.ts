// "ספרים פופולריים" on the home page: the books most viewed and sought on Simania.
// The ranking is built from the staff-only Simania data (views and demand per book) and saved
// as one public row, so the home page can show it without access to the staff data.
import { SUPABASE_KEY, SUPABASE_URL, supabase } from './supabase';

/** Reserved key of the row (in book_descriptions) that holds the ranking as a JSON list of book keys. */
export const POPULAR_KEY = '__site_popular__';
const KEEP = 400;
const MAX_AGE_MS = 24 * 3600 * 1000;

interface Row { book_key: string; market: { views?: number | null; sellers?: number | null } | null; tags: string[] | null }

export interface Interest { score: number; views: number; wanted: boolean }

/** Staff only: how popular each book is on Simania (views, plus a bonus when people look for it). */
export async function fetchInterest(): Promise<Map<string, Interest>> {
  const sb = supabase();
  const out = new Map<string, Interest>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('simania_items').select('book_key,market,tags').range(from, from + 999);
    if (error) throw error;
    for (const r of (data ?? []) as Row[]) {
      if (!r.book_key) continue;
      const views = Number(r.market?.views) || 0, wanted = !!r.tags?.includes('מבוקש');
      const score = views + (wanted ? 500 : 0);
      const had = out.get(r.book_key);
      if (!had || score > had.score) out.set(r.book_key, { score, views, wanted });
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

/** Rebuild the ranking from Simania's data (staff only). Skips when it is less than a day old, unless forced. */
export async function refreshPopular(force = false): Promise<number | null> {
  const sb = supabase();
  if (!force) {
    const { data } = await sb.from('book_descriptions').select('updated_at').eq('book_key', POPULAR_KEY).maybeSingle();
    if (data?.updated_at && Date.now() - Date.parse(data.updated_at) < MAX_AGE_MS) return null;
  }
  const score = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('simania_items').select('book_key,market,tags').range(from, from + 999);
    if (error) throw error;
    for (const r of (data ?? []) as Row[]) {
      if (!r.book_key) continue;
      const views = Number(r.market?.views) || 0;
      // People looking for the book on Simania count as a strong sign of interest.
      const s = views + (r.tags?.includes('מבוקש') ? 500 : 0);
      score.set(r.book_key, Math.max(score.get(r.book_key) ?? 0, s));
    }
    if (!data || data.length < 1000) break;
  }
  const keys = [...score.entries()].filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, KEEP).map(([k]) => k);
  if (!keys.length) return 0;
  const row = { book_key: POPULAR_KEY, description: JSON.stringify(keys), google_id: null, updated_at: new Date().toISOString() };
  let { error } = await sb.from('book_descriptions').upsert({ ...row, source: 'site' }, { onConflict: 'book_key' });
  if (error) ({ error } = await sb.from('book_descriptions').upsert({ ...row, source: 'google' }, { onConflict: 'book_key' }));
  if (error) throw error;
  return keys.length;
}

/** The saved ranking (public read), most popular first. Empty when there is none yet. */
export async function fetchPopularKeys(): Promise<string[]> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/book_descriptions?select=description&book_key=eq.${POPULAR_KEY}`,
      { headers: { apikey: SUPABASE_KEY }, next: { revalidate: 3600 } },
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as { description: string }[];
    const list = JSON.parse(rows[0]?.description || '[]');
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : [];
  } catch { return []; }
}
