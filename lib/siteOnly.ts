// Books added to the site only, without a price, condition or cover: they show "לבדיקה במחסן"
// in place of a price. When the same book later comes in from Simania, its price and condition
// replace the empty ones (the Simania import matches copies by book).
import { BUCKET, publicFileUrl, supabase, type InventoryVersion } from './supabase';
import { COLUMNS, decodeSnapshot, encodeSnapshot, inStock, type BookRow, type Snapshot } from './inventory';
import { countInStock } from './stock';
import { rowKey } from './categories';
import { refreshCatalog } from '@/app/actions';

export interface SiteOnlyBook { title: string; author: string; category?: string; subcategory?: string }

/** Adds the books as in stock on the site, one copy each, skipping books already in stock there.
 *  Returns the books that were added and the ones skipped. */
export async function addSiteOnlyBooks(list: SiteOnlyBook[]): Promise<{ added: SiteOnlyBook[]; skipped: SiteOnlyBook[] }> {
  const sb = supabase();
  const { data: vs, error: ve } = await sb.from('inventory_versions').select('*').order('created_at', { ascending: false }).limit(1);
  if (ve) throw ve;
  const current = (vs?.[0] ?? null) as unknown as InventoryVersion | null;
  let rows: BookRow[] = [];
  if (current) {
    const res = await fetch(publicFileUrl(current.file_path), { cache: 'no-store' });
    if (!res.ok) throw new Error('snapshot');
    rows = (await decodeSnapshot(await res.arrayBuffer())).rows;
  }
  const inStockKeys = new Set(rows.filter(inStock).map(rowKey));
  const added: SiteOnlyBook[] = [], skipped: SiteOnlyBook[] = [], fresh: BookRow[] = [];
  for (const b of list) {
    const title = b.title.trim(), author = b.author.trim();
    if (!title) continue;
    const row: BookRow = [title, author, '', 0, b.category || '', b.subcategory || '', '', null];
    const k = rowKey(row);
    if (inStockKeys.has(k)) { skipped.push(b); continue; }
    inStockKeys.add(k);
    fresh.push(row);
    added.push(b);
  }
  if (!fresh.length) return { added, skipped };

  const snap: Snapshot = { columns: [...COLUMNS], rows: [...rows, ...fresh], createdAt: new Date().toISOString(), sourceFileName: 'site-only' };
  const blob = await encodeSnapshot(snap);
  const path = `${new Date().toISOString().slice(0, 10)}/${Date.now()}-site-only.json.gz`;
  const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'application/gzip', upsert: false });
  if (up.error) throw up.error;
  const ins = await sb.from('inventory_versions').insert({
    file_path: path, row_count: countInStock(snap.rows), source_file_name: 'site-only',
    note: `נוספו לאתר בלבד, בלי מחיר: ${fresh.length} ספרים`,
  });
  if (ins.error) { await sb.storage.from(BUCKET).remove([path]); throw ins.error; }
  await refreshCatalog().catch(() => {});
  return { added, skipped };
}
