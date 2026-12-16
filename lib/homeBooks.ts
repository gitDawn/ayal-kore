// The books grid at the top of the home page ("ספרים פופולריים"), as staff arrange it:
// chosen books first, in the order staff set; then, if wanted, the most popular books on Simania
// fill the rest. Books staff removed never show there. Saved as one public row in book_descriptions.
import { supabase } from './supabase';

/** Reserved key of the row (in book_descriptions) that holds the settings as JSON. */
export const HOME_BOOKS_KEY = '__home_books__';
/** How many books the grid shows when it is filled automatically. */
export const HOME_SHOW = 18;
export const MAX_PINNED = 60;
const MAX_HIDDEN = 500;

export interface HomeBooksSettings {
  /** Book-page ids (the 12 characters at the end of a book's address), in display order. */
  pinned: string[];
  /** Book-page ids that never show in the grid. */
  hidden: string[];
  /** Fill the grid up to HOME_SHOW books with popular books after the chosen ones. */
  fill: boolean;
}

export const DEFAULT_HOME_BOOKS: HomeBooksSettings = { pinned: [], hidden: [], fill: true };

const ids = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[\w-]{4,40}$/.test(x)))].slice(0, max) : [];

export function parseHomeBooks(raw: string | null | undefined): HomeBooksSettings {
  try {
    const o = JSON.parse(raw || '{}') as Partial<HomeBooksSettings>;
    return { pinned: ids(o.pinned, MAX_PINNED), hidden: ids(o.hidden, MAX_HIDDEN), fill: o.fill !== false };
  } catch { return { ...DEFAULT_HOME_BOOKS }; }
}

/** Staff only: save the settings (the home page shows them on its next load). */
export async function saveHomeBooks(s: HomeBooksSettings) {
  const clean = parseHomeBooks(JSON.stringify(s));
  const row = { book_key: HOME_BOOKS_KEY, description: JSON.stringify(clean), google_id: null, updated_at: new Date().toISOString() };
  const sb = supabase();
  let { error } = await sb.from('book_descriptions').upsert({ ...row, source: 'site' }, { onConflict: 'book_key' });
  if (error) ({ error } = await sb.from('book_descriptions').upsert({ ...row, source: 'google' }, { onConflict: 'book_key' }));
  if (error) throw error;
}
