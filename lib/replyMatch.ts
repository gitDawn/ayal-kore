// Matching a customer's message (usually pasted from WhatsApp) against the catalog:
// each line of the message is read as one book request and matched by title and author words.
// Pure functions, shared by the server route (app/reply-match) and its tests.
import { norm } from './inventory';

export interface MatchCopy { condition: string; price: number }
export interface MatchBook {
  id: string;
  path: string;
  title: string;
  author: string;
  publisher: string;
  year: number | null;
  inStock: boolean;
  copies: MatchCopy[]; // in-stock copies, cheapest first (one last-known copy when out of stock)
}

export type LineStatus = 'found' | 'maybe' | 'out' | 'none' | 'skip';
export interface Candidate { book: MatchBook; score: number }
export interface LineResult {
  line: string;     // the line as the customer wrote it (without WhatsApp header and list marks)
  display: string;  // the line cleaned of the customer's own price and condition notes
  status: LineStatus;
  candidates: Candidate[]; // best first
}
export interface MessageResult { lines: LineResult[]; delivery: boolean }

// ── Text helpers ─────────────────────────────────────────────

const FINALS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
const finals = (t: string) => t.replace(/[ךםןףץ]/g, (c) => FINALS[c]);
const PREFIX = /^[והבלמשכ]/;

/** Spelling-tolerant forms of a word: without Hebrew prefix letters, and without the vowel letters ו י א. */
function forms(t: string): string[] {
  const out = new Set<string>();
  const base = finals(t);
  const add = (w: string) => {
    if (w.length < 2) return;
    out.add(w);
    if (w.length >= 3) out.add('~' + w[0] + w.slice(1).replace(/[ויא]/g, ''));
  };
  add(base);
  if (base.length >= 4 && PREFIX.test(base)) {
    add(base.slice(1));
    if (base.length >= 5 && PREFIX.test(base.slice(1))) add(base.slice(2));
  }
  return [...out];
}

function lev1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

interface Word { t: string; f: string[] }
const word = (t: string): Word => ({ t, f: forms(t) });
const words = (s: string): Word[] => norm(s).split(' ').filter(Boolean).map(word);

/** How well two words agree: 1 same word, .85 same up to prefix or vowel letters, .8 one typo. */
function agree(a: Word, b: Word): number {
  if (a.t === b.t) return 1;
  if (a.f.some((x) => b.f.includes(x))) return 0.85;
  if (a.t.length >= 5 && b.t.length >= 5 && lev1(finals(a.t), finals(b.t))) return 0.8;
  return 0;
}

// Words a customer adds around a title that say nothing about which book it is.
const NOISE = new Set([
  'כחדש', 'חדש', 'חדשה', 'כמו', 'מצב', 'מצוין', 'מצויין', 'שח', 'ש', 'ח', 'כריכה', 'קשה', 'רכה',
  'מהדורה', 'מהדורת', 'מעודכנת', 'ספרו', 'ספרה', 'ספרם', 'סיפרו', 'סיפרה', 'סיפרם', 'של', 'הספר', 'ספר', 'מאת',
  'בעריכת', 'עריכה', 'ערך', 'ערכה', 'כרך', 'חלק', 'ו', 'את', 'גם', 'עותק', 'בבקשה', 'אם', 'יש',
]);
const isNoise = (t: string) => NOISE.has(t) || /^\d+(שח|ש|₪)?$/.test(t) || t.length === 1;
const weight = (t: string) => (isNoise(t) ? 0.3 : t.length <= 2 ? 0.5 : 1);

// Lines that are conversation rather than a book.
const CHAT = /אשמח|תודה|שלום|בוקר טוב|ערב טוב|שבוע טוב|לילה טוב|היי(?:\s|$)|קניתי|תבדוק|תעדכן|לעדכן|עדכון|במלאי|זמינות|מחיר|משלוח|שליח|שומר|אפשרות|אפשר|יש לך|יש לכם|הספרים הבאים|ספרים:|\?|🙏/;
const GREETING = /^(?:בוקר טוב|ערב טוב|שבוע טוב|לילה טוב|צהריים טובים|צהרים טובים|שבת שלום|שלום|היי|הי|תודה(?: רבה)?)(?:[\s,.!]|[^\p{L}\p{N}])*.{0,15}$/u;
// Whole words only, so a name like "אדוארד" is not a request for mail delivery.
export const DELIVERY = /(?:^|[^\u0590-\u05FF])[ובלה]?(?:שליח|משלוח|שלוח|דואר)/;

const WA_HEADER = /^\s*\[[^\]]{3,40}\]\s*[^:]{0,60}:\s*/;   // [12/15, 22:27] name:
const LIST_MARK = /^\s*(?:\d{1,3}\s*[.)]\s+|[-–—•*·]\s+|[א-ת]\s*[.)]\s+)/;

/** The customer's line without their own price and condition notes, for the reply. */
export function cleanDisplay(line: string): string {
  let s = line.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  s = s.replace(/\d+\s*(?:ש["״']?ח|₪)/g, '');
  s = s.replace(/\((?:כריכה\s*(?:קשה|רכה))\)/g, '');
  s = s.replace(/(?:\s[-–—]\s*|\s)(?:כחדש|כמו חדש|חדש|במצב (?:טוב|מצוין|מצויין)|מצב (?:טוב|מצוין|מצויין))\s*$/g, '');
  s = s.replace(/(?:\s*[-–—,.]\s*)+$/g, '').replace(/^\s*[-–—,]\s*/, '');
  return s.replace(/\s+/g, ' ').trim();
}

/** Split a pasted message into request lines (WhatsApp headers, list numbers, bold marks and headings removed). */
export function splitLines(text: string): { line: string; heading: boolean }[] {
  const out: { line: string; heading: boolean }[] = [];
  for (let raw of text.replace(/\r/g, '').split('\n')) {
    raw = raw.replace(WA_HEADER, '');
    const heading = /^\s*#/.test(raw);
    let s = raw.replace(/^\s*#+\s*/, '').replace(/\*\*/g, '').trim();
    s = s.replace(LIST_MARK, '').trim();
    if (!s) continue;
    out.push({ line: s, heading });
  }
  return out;
}

// ── Catalog index ────────────────────────────────────────────

interface Entry {
  book: MatchBook;
  title: Word[];
  main: Word[] | null; // the title before a colon or dash (without subtitle), when there is one
  author: Word[];
  extra: Word[];       // publisher and year: count for the customer's words, not against the book
}
export interface MatchIndex { entries: Entry[]; post: Map<string, number[]> }

export function buildIndex(books: MatchBook[]): MatchIndex {
  const entries: Entry[] = [];
  const post = new Map<string, number[]>();
  books.forEach((book, i) => {
    const title = words(book.title);
    // The title without its subtitle or a note in brackets ("הנעדר [מהדורת 2026]").
    const bare = book.title.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').split(/\s*[:]\s*|\s+[-–—]\s+/)[0].trim();
    const main = bare && bare !== book.title.trim() ? words(bare) : null;
    entries.push({ book, title, main, author: words(book.author), extra: words(`${book.publisher} ${book.year ?? ''}`) });
    const seen = new Set<string>();
    for (const w of [...title, ...words(book.author)]) {
      if (isNoise(w.t) || w.t.length < 2) continue;
      for (const f of w.f) {
        if (seen.has(f)) continue;
        seen.add(f);
        let l = post.get(f);
        if (!l) post.set(f, (l = []));
        l.push(i);
      }
    }
  });
  return { entries, post };
}

// ── Scoring ──────────────────────────────────────────────────

/** Weighted share of `need` words found among `have` words. */
function cover(need: Word[], have: Word[]): number {
  let total = 0, got = 0;
  for (const n of need) {
    const w = weight(n.t);
    total += w;
    let best = 0;
    for (const h of have) { const a = agree(n, h); if (a > best) best = a; if (best === 1) break; }
    got += w * best;
  }
  return total ? got / total : 0;
}

function score(q: Word[], e: Entry): number {
  if (!e.title.length) return 0;
  const tSig = e.title.filter((w) => !isNoise(w.t) && w.t.length > 1).length;
  let tcov = cover(e.title, q);
  if (e.main) tcov = Math.max(tcov, cover(e.main, q) * 0.95);
  if (tcov < 0.5) return 0;
  const qSig = q.filter((w) => !isNoise(w.t));
  const qcov = qSig.length ? cover(qSig, [...e.title, ...e.author, ...e.extra]) : 1;
  const acov = e.author.length ? cover(e.author, q) : 0;
  // Without the author's name, the customer's other words must fit the book too
  // ("חנות הספרים של מר פנומברה" is not "חנות הספרים").
  const s = acov > 0 ? 0.55 * tcov + 0.15 * acov + 0.3 * qcov : 0.5 * tcov + 0.5 * qcov;
  // A one-word title inside a longer request ("אש" in "אש זרה") is only a guess,
  // and inside a long request ("הבא" in "שש הצעות לאלף הבא") not even that.
  if (tSig <= 1 && qcov < 0.5) return Math.min(s, 0.4);
  if (acov === 0 && qcov < 0.7) return Math.min(s, FOUND - 0.01);
  return tSig <= 1 && qcov < 0.85 ? Math.min(s, FOUND - 0.01) : s;
}

export const FOUND = 0.78;
export const MAYBE = 0.55;

function candidatesFor(index: MatchIndex, q: Word[]): Candidate[] {
  const hits = new Map<number, number>();
  for (const w of q) {
    if (isNoise(w.t) || w.t.length < 2) continue;
    const seen = new Set<number>();
    for (const f of w.f) {
      const l = index.post.get(f);
      if (!l || l.length > 4000) continue;
      for (const i of l) if (!seen.has(i)) { seen.add(i); hits.set(i, (hits.get(i) || 0) + 1); }
    }
  }
  const pool = [...hits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 400);
  const out: Candidate[] = [];
  for (const [i] of pool) {
    const s = score(q, index.entries[i]);
    if (s >= MAYBE - 0.1) out.push({ book: index.entries[i].book, score: Math.round(s * 1000) / 1000 });
  }
  // Best score first; on a near tie, a book in stock first, then the cheaper one.
  out.sort((a, b) => (Math.abs(b.score - a.score) > 0.02 ? b.score - a.score
    : Number(b.book.inStock) - Number(a.book.inStock) || (a.book.copies[0]?.price ?? 0) - (b.book.copies[0]?.price ?? 0)));
  return out.slice(0, 6);
}

export function matchMessage(index: MatchIndex, text: string): MessageResult {
  const lines: LineResult[] = [];
  let delivery = false;
  for (const { line, heading } of splitLines(text).slice(0, 200)) {
    const chat = CHAT.test(line);
    if (DELIVERY.test(line)) delivery = true;
    const display = cleanDisplay(line);
    if (heading || line.endsWith(':') || line.length > 300 || GREETING.test(line)) { lines.push({ line, display, status: 'skip', candidates: [] }); continue; }
    const q = words(line);
    const candidates = q.some((w) => !isNoise(w.t)) ? candidatesFor(index, q) : [];
    const best = candidates[0];
    let status: LineStatus;
    if (!best || best.score < MAYBE) status = chat || q.length > 14 ? 'skip' : 'none';
    else if (best.score < FOUND) status = chat ? 'skip' : 'maybe';
    else status = best.book.inStock ? 'found' : 'out';
    // A sold-out best match with a close match in stock: offer the one in stock.
    if (status === 'out') {
      const alt = candidates.find((c) => c.book.inStock && c.score >= FOUND && best.score - c.score < 0.06);
      if (alt) { candidates.splice(candidates.indexOf(alt), 1); candidates.unshift(alt); status = 'found'; }
    }
    lines.push({ line, display, status, candidates: status === 'skip' ? candidates.slice(0, 3) : candidates });
  }
  return { lines, delivery };
}
