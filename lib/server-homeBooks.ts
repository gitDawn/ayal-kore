import 'server-only';
// Builds the home page's books grid from the staff settings and the popular ranking.
import type { Book, Catalog } from './server-catalog';
import { fetchPopularKeys } from './popular';
import { HOME_BOOKS_KEY, HOME_SHOW, parseHomeBooks, type HomeBooksSettings } from './homeBooks';
import { SUPABASE_KEY, SUPABASE_URL } from './supabase';

/** The saved settings (public read, never cached, so a change shows at once). */
export async function fetchHomeBooks(): Promise<HomeBooksSettings> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/book_descriptions?select=description&book_key=eq.${HOME_BOOKS_KEY}`,
      { headers: { apikey: SUPABASE_KEY }, cache: 'no-store' },
    );
    if (!res.ok) return parseHomeBooks(null);
    const rows = (await res.json()) as { description: string }[];
    return parseHomeBooks(rows[0]?.description);
  } catch { return parseHomeBooks(null); }
}

const autoOk = (b: Book | undefined): b is Book => !!b && b.inStock && !!b.cover;

/** Books that may fill the grid automatically, most popular first (in stock, with a cover). */
export async function autoCandidates(c: Catalog, limit: number): Promise<Book[]> {
  const keys = await fetchPopularKeys();
  const byKey = new Map(c.books.map((b) => [b.key, b]));
  const out: Book[] = [];
  const have = new Set<string>();
  for (const k of keys) {
    const b = byKey.get(k);
    if (autoOk(b) && !have.has(b.id)) { out.push(b); have.add(b.id); if (out.length >= limit) return out; }
  }
  // Not enough ranked books with a cover: other books in stock that have one.
  for (const b of c.books) {
    if (autoOk(b) && !have.has(b.id)) { out.push(b); have.add(b.id); if (out.length >= limit) break; }
  }
  return out;
}

/** What the grid shows: the chosen books in stock, in order, then the automatic fill. */
export async function homeBooks(c: Catalog, s: HomeBooksSettings): Promise<{ chosen: Book[]; auto: Book[] }> {
  const chosen = s.pinned.map((id) => c.byId.get(id)).filter((b): b is Book => !!b && b.inStock);
  const room = s.fill ? Math.max(0, HOME_SHOW - chosen.length) : 0;
  if (!room) return { chosen, auto: [] };
  const skip = new Set([...s.pinned, ...s.hidden]);
  const cands = await autoCandidates(c, HOME_SHOW + skip.size);
  return { chosen, auto: cands.filter((b) => !skip.has(b.id)).slice(0, room) };
}
