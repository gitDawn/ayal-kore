'use client';

// The site side of the Simania bridge: a Simania tab opened from the staff area, where the
// bookmarklet runs the bridge (see BRIDGE in simania-reader). The site asks it to search
// Simania's catalog and to add books to the store's stock, and waits for its answers.
import {
  BRIDGE_CALL, BRIDGE_KEY, BRIDGE_READY, BRIDGE_REPLY, SIMANIA_INVENTORY, SIMANIA_ORIGIN,
} from './simania-reader';

/** A book in Simania's catalog, as the bridge returns it. */
export interface CatalogBook {
  bookId: number;
  title: string;
  author: string | null;
  year: number | null;
  publisher: string | null;
  owned: boolean;          // already in the store's stock (for sale or not)
  status: string | null;
  avg: number | null;      // market prices on Simania
  min: number | null;
  max: number | null;
  sellers: number | null;
}

/** One seller's offer for a book, from the book's page on Simania. */
export interface Offer { price: number; condition: number; inStock: boolean; userId: number; days: number | null; ownedId?: number; }

export interface PriceResult { ownedId: number; ok: boolean; status: number; error: string | null; }

export interface AddResult { bookId: number; ok: boolean; status: number; error: string | null; }

/** Simania's conditions, as its add form numbers them. */
export const CONDITIONS: [number, string][] = [[5, 'חדש לגמרי'], [4, 'כחדש'], [3, 'טוב'], [2, 'בינוני'], [1, 'רעוע']];

export class SimaniaBridge {
  private win: Window | null = null;
  private ready = false;
  private seq = 0;
  private waiting = new Map<number, { ok: (v: unknown) => void; bad: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private onReady: (() => void) | null = null;

  constructor() {
    window.addEventListener('message', this.onMessage);
  }

  dispose() {
    window.removeEventListener('message', this.onMessage);
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.bad(new Error('closed')); }
    this.waiting.clear();
  }

  private onMessage = (e: MessageEvent) => {
    if (e.origin !== SIMANIA_ORIGIN || !this.win || e.source !== this.win) return;
    const m = e.data as { kind?: string; id?: number; ok?: boolean; result?: unknown; error?: string };
    if (m?.kind === BRIDGE_READY) { this.ready = true; this.onReady?.(); return; }
    if (m?.kind !== BRIDGE_REPLY || typeof m.id !== 'number') return;
    const w = this.waiting.get(m.id);
    if (!w) return;
    this.waiting.delete(m.id);
    clearTimeout(w.timer);
    if (m.ok) w.ok(m.result); else w.bad(new Error(m.error || 'bridge'));
  };

  /** Open the Simania tab (must run from a click). `onReady` fires once the bookmarklet connects it. */
  open(onReady: () => void) {
    this.ready = false;
    this.onReady = onReady;
    this.win = window.open(`${SIMANIA_INVENTORY}#${BRIDGE_KEY}`, '_blank');
  }

  get connected() { return this.ready && !!this.win && !this.win.closed; }

  private call<T>(payload: Record<string, unknown>, timeoutMs: number): Promise<T> {
    if (!this.connected) return Promise.reject(new Error('not connected'));
    const id = ++this.seq;
    return new Promise<T>((ok, bad) => {
      const timer = setTimeout(() => { this.waiting.delete(id); bad(new Error('timeout')); }, timeoutMs);
      this.waiting.set(id, { ok: ok as (v: unknown) => void, bad, timer });
      this.win!.postMessage({ kind: BRIDGE_CALL, id, ...payload }, SIMANIA_ORIGIN);
    });
  }

  search(q: string) { return this.call<CatalogBook[]>({ op: 'search', q }, 30_000); }

  /** Every seller's offer for one book (null when the open Simania tab runs an older bridge). */
  offers(bookId: number) { return this.call<Offer[] | null>({ op: 'offers', bookId }, 30_000); }

  add(items: { bookId: number; price: number; condition: number }[]) {
    return this.call<AddResult[]>({ op: 'add', items }, 30_000 + items.length * 5_000);
  }

  /** Change the price of copies already in the store's stock on Simania. */
  price(items: { ownedId: number; price: number }[]) {
    return this.call<PriceResult[]>({ op: 'price', items }, 30_000 + items.length * 5_000);
  }
}

// ── Matching a recognized title to Simania's catalog ──

const norm = (s: string) => (s || '').normalize('NFKD').replace(/[֑-ׇ]/g, '')
  .replace(/["'`״׳‘’“”]/g, '').replace(/[-–—_.,:;!?()\[\]{}\/\\|]/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
const words = (s: string) => norm(s).split(' ').filter((w) => w.length > 1);

/** Two name words that are the same name, allowing one wrong letter or a joined prefix ("לכסנס" / "לקסנס", "לפלנט" / "פלנט"). */
function nearName(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  // At most one letter added, dropped or changed.
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** True when the two authors share a family name; null when either author is missing.
 *  The last word of either name has to appear in the other, so a shared first name ("ג'ון") is not enough. */
export function sameAuthor(x?: string | null, y?: string | null): boolean | null {
  const a = words(x || ''), b = words(y || '');
  if (!a.length || !b.length) return null;
  const inside = (w: string, list: string[]) => list.some((v) => nearName(w, v));
  return inside(a[a.length - 1], b) || inside(b[b.length - 1], a);
}

/** Below this a catalog book is only a candidate in the list, never picked by itself. */
export const PICK_FIT = 0.45;

/** How well a catalog book fits a recognized title and author (0–1). Same author adds a little.
 *  Another author means another book with the same title ("הבגידה" of Helen Dunmore for John Lescroart's):
 *  it stays a candidate in the list but is kept below PICK_FIT, so it is never picked or priced by itself. */
export function fit(title: string, author: string | undefined, b: CatalogBook): number {
  const tw = words(title), bw = new Set(words(b.title));
  if (!tw.length || !bw.size) return 0;
  let hits = 0;
  for (const w of tw) if (bw.has(w)) hits++;
  let score = (2 * hits) / (tw.length + bw.size);
  const same = sameAuthor(author, b.author);
  if (same === true) score += 0.2;
  if (same === false) score = Math.min(score, PICK_FIT - 0.05);
  return Math.min(1, score);
}

/** Search queries to try for a recognized book, best first. */
export function queriesFor(title: string, author?: string): string[] {
  const t = title.replace(/\s+/g, ' ').trim();
  const short = t.split(/\s[:\-–]\s|:/)[0].split(' ').slice(0, 4).join(' ');
  // Without a volume mark ("חלק ב", "כרך 2", a trailing number), which catalog titles often write differently.
  const base = short.replace(/\s+(חלק|כרך|ספר|vol\.?|volume|book)\s*\S*$/i, '').replace(/\s+\d+$/, '').trim();
  const out = [t];
  if (short && short !== t) out.push(short);
  if (base && base !== short) out.push(base);
  if (author) out.push(`${base || short} ${author.split(' ').slice(-1)[0]}`);
  const two = t.split(' ').slice(0, 2).join(' ');
  if (two.length >= 6) out.push(two);
  return [...new Set(out)];
}

/** The store's own user on Simania: its offers are left out of the price comparison. */
export const STORE_SIMANIA_USER = 36217;
/** Simania shows a seller as "פעיל" (active) when they were on the site in the last 30 days. */
const ACTIVE_DAYS = 30;
/** With fewer active sellers than this (in the brand new and like new market), the price is only a recommendation to check. */
const MIN_ACTIVE = 3;
/** Simania's "brand new" (5) and "like new" (4): buyers weigh them as one market, so they are priced together. */
const TOP_CONDITIONS = new Set([4, 5]);

export interface OfferPrice {
  price: number; count: number; activeOnly: boolean;
  /** Few sellers to compare with: staff should check the price before adding (shown with "!"). */
  check: boolean;
  /** 'top': brand new and like new offers; 'any': no such offer, so worn offers were used. */
  pool: 'top' | 'any';
}

/**
 * The store's price for a book, the same for a brand new and a like new copy (Shahar, Dec 27):
 * the 25th percentile ("cheaper than three quarters of them") of the active sellers' prices in brand new
 * and like new together, in whole shekels. With fewer than 3 such active sellers, the price comes from
 * every seller in those conditions who has the book (active or not), and is marked to check. With none,
 * from the sellers in any condition, also marked to check. Out of stock offers and the store's own are left out.
 */
export function offerPrice(offers: Offer[] | null): OfferPrice | null {
  if (!offers) return null;
  const others = offers.filter((o) => o.inStock && o.price > 0 && o.userId !== STORE_SIMANIA_USER);
  const top = others.filter((o) => TOP_CONDITIONS.has(o.condition));
  const active = top.filter((o) => o.days != null && o.days < ACTIVE_DAYS);
  const [pool, kind]: [Offer[], 'top' | 'any'] = active.length >= MIN_ACTIVE ? [active, 'top'] : top.length ? [top, 'top'] : [others, 'any'];
  if (!pool.length) return null;
  const p = pool.map((o) => o.price).sort((a, b) => a - b);
  const at = (p.length - 1) * 0.25, lo = Math.floor(at);
  const q = p[lo] + (p[Math.min(lo + 1, p.length - 1)] - p[lo]) * (at - lo);
  return { price: Math.max(1, Math.round(q)), count: pool.length, activeOnly: pool === active, check: pool !== active, pool: kind };
}

/** The store's own copies of a book on Simania that are for sale, with their ids and current prices. */
export function storeCopies(offers: Offer[] | null): { ownedId: number; price: number }[] {
  return (offers || []).filter((o) => o.userId === STORE_SIMANIA_USER && o.inStock && o.ownedId)
    .map((o) => ({ ownedId: o.ownedId!, price: o.price }));
}

/** A fallback price from Simania's market prices: the average, rounded to whole shekels. */
export function suggestPrice(b: CatalogBook | null): number | null {
  if (!b) return null;
  const p = b.avg ?? (b.min != null && b.max != null ? (b.min + b.max) / 2 : null);
  return p == null ? null : Math.max(1, Math.round(p));
}
