// Books added to the site only, without a price, condition or cover: they show "לבדיקה במחסן"
// in place of a price. When the same book later comes in from Simania, its price and condition
// replace the empty ones (the Simania import matches copies by book).
import { BUCKET, publicFileUrl, supabase, type InventoryVersion } from './supabase';
import { COLUMNS, decodeSnapshot, encodeSnapshot, inStock, type BookRow, type Snapshot } from './inventory';
import { countInStock } from './stock';
import { rowKey } from './categories';
import { refreshCatalog } from '@/app/actions';

export interface SiteOnlyBook { title: string; author: string; category?: string; subcategory?: string; copies?: number }

/** Adds the books as in stock on the site, `copies` copies each (one when not given; the times the book
 *  was seen in the photos). Books already in stock there are skipped, unless `evenIfInStock`: then their
 *  copies are added to the ones the site has.
 *  Returns the books that were added and the ones skipped. */
export async function addSiteOnlyBooks(list: SiteOnlyBook[], evenIfInStock = false): Promise<{ added: SiteOnlyBook[]; skipped: SiteOnlyBook[] }> {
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
  // A book the site already has (in stock or sold out): its added copies keep its title, author, category, publisher and year.
  const known = new Map<string, BookRow>();
  for (const r of rows) if (inStock(r) && !known.has(rowKey(r))) known.set(rowKey(r), r);
  for (const r of rows) if (!known.has(rowKey(r))) known.set(rowKey(r), r);
  const added: SiteOnlyBook[] = [], skipped: SiteOnlyBook[] = [], fresh: BookRow[] = [];
  for (const b of list) {
    const title = b.title.trim(), author = b.author.trim();
    if (!title) continue;
    let row: BookRow = [title, author, '', 0, b.category || '', b.subcategory || '', '', null];
    const k = rowKey(row);
    if (inStockKeys.has(k) && !evenIfInStock) { skipped.push(b); continue; }
    const had = known.get(k);
    if (had) row = [had[0], had[1], '', 0, b.category || had[4], b.subcategory || had[5], had[6], had[7]];
    inStockKeys.add(k);
    const n = Math.max(1, Math.min(50, Math.round(b.copies || 1)));
    for (let i = 0; i < n; i++) fresh.push([...row] as BookRow);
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
    note: `נוספו לאתר בלבד, בלי מחיר: ${added.length} ספרים, ${fresh.length} עותקים`,
  });
  if (ins.error) { await sb.storage.from(BUCKET).remove([path]); throw ins.error; }
  await refreshCatalog().catch(() => {});
  return { added, skipped };
}
