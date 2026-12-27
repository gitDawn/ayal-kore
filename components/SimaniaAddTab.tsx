'use client';

// Staff tab "הוספה לסימניה": photos or a video of books → recognized titles → matched to
// Simania's catalog → added to the store's stock on Simania, after staff check each book.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import './SimaniaSync.css';
import './SimaniaAdd.css';
import './BookEditor.css';
import { scanImages, scanVideo, type ScanBook } from '@/lib/videoFrames';
import { MediaLightbox, MediaStrip, useMediaUrls } from '@/components/MediaViewer';
import { CONDITIONS, PICK_FIT, SimaniaBridge, fit, offerPrice, queriesFor, storeCopies, suggestPrice, type CatalogBook } from '@/lib/simania-bridge';
import { bookKey, cleanList, fetchCategoryEdits, fileCategories } from '@/lib/categories';
import { loadUniqueBooks } from '@/lib/catalog-client';
import TagInput from './TagInput';
import { saveCover, toSmallImage } from '@/lib/covers';
import CoverCropper from '@/components/CoverCropper';
import { supabase } from '@/lib/supabase';
import { CoverLogger } from '@/lib/coverLog';
import CoverLog from '@/components/CoverLog';
import { addSiteOnlyBooks } from '@/lib/siteOnly';

type Status = 'new' | 'searching' | 'ready' | 'nomatch' | 'owned' | 'adding' | 'added' | 'failed' | 'site';
type Group = 'site' | 'simania' | 'none' | 'unchecked';

interface Row {
  key: number;
  title: string;
  author: string;
  copies: number;
  inSite: string | null;          // a matching book already on the site, for information
  site: { title: string; author: string } | null; // that book's title and author as the site lists them
  include: boolean;
  siteInStock: boolean;           // the matching book on the site is in stock already
  siteOnly: boolean;              // add it to the site without a price ("לבדיקה במחסן")
  candidates: CatalogBook[];
  chosen: number | null;          // bookId on Simania
  condition: number;
  conditionNote: string;          // why the condition differs from the default (the photo looked worn, or brand new)
  price: string;
  priceNote: string;              // how the suggested price was set
  priceCheck: boolean;            // few sellers to compare with: check the price before adding (shown with "!")
  simCopies: { ownedId: number; price: number }[]; // the store's own copies of this book for sale on Simania, with their prices today
  reprice: boolean;               // change those copies' price on Simania to the row's price
  repriceState: '' | 'done' | 'failed';
  status: Status;
  error?: string;
  cover: Blob | null;             // the front cover cut from the staff's own photo or video
  coverUrl: string | null;        // a local preview address for it
  coverHq: boolean;
  coverOdd: boolean;              // the cut looks wrong, so it is not saved unless staff tick it
  coverSource: File | null;       // a wider cut around the cover, to fix its corners by hand
  coverCorners: { x: number; y: number }[] | null; // the corners found in it (0 to 1)
  sourceUrl: string | null;       // a local preview address for the wider cut
  sourceSize: [number, number] | null;
  roughCut: { x: number; y: number }[] | null; // where the rough cut lies, shown when no corners were found
  coverPhoto: Blob | null;        // the photo the cover was cut from, kept in the record of saved covers
  keepCover: boolean;             // save it as the book's cover on the site
  coverState: '' | 'saving' | 'saved' | 'failed';
}

const nf = (n: number) => n.toLocaleString('he-IL');

const GROUPS: { id: Group; title: string; note: string }[] = [
  { id: 'site', title: 'ספרים שנמצאו באתר', note: 'הספרים כבר באתר (במלאי או שאזלו). השם מתוקן לשם שבאתר, והעותקים יתווספו לעותקים שכבר יש.' },
  { id: 'simania', title: 'ספרים שנמצאו בסימניה ולא באתר', note: 'השם מתוקן לשם שבקטלוג של סימניה. הספרים יתווספו לאתר כספרים חדשים, בלי מחיר.' },
  { id: 'none', title: 'ספרים שלא נמצאו בסימניה', note: 'לא באתר ולא בסימניה. יתווספו לאתר בשם כפי שזוהה (אפשר לתקן בשורה), בלי מחיר.' },
  { id: 'unchecked', title: 'לא נמצאו באתר, ועוד לא נבדקו בסימניה', note: 'חברו את סימניה (שלב 3) כדי לבדוק אותם ולחלק אותם לשתי הקבוצות שלמעלה, או הוסיפו אותם לאתר עכשיו בשם כפי שזוהה, בלי מחיר.' },
];
let nextKey = 1;

export default function SimaniaAddTab() {
  const [files, setFiles] = useState<File[]>([]);
  const media = useMediaUrls(files);
  const [zoom, setZoom] = useState<{ url: string; name: string } | null>(null); // a cut cover shown large
  const [editing, setEditing] = useState<number | null>(null); // the row whose cover corners are being fixed

  /** The cover straightened again from the corners staff placed by hand. */
  async function fixCover(key: number, img: ImageBitmap, corners?: { x: number; y: number }[]) {
    setEditing(null);
    try {
      const hq = img.width >= 450;
      const blob = await toSmallImage(img, hq ? 600 : 300);
      const old = rowsRef.current.find((x) => x.key === key)?.coverUrl;
      if (old) URL.revokeObjectURL(old);
      update(key, { cover: blob, coverUrl: URL.createObjectURL(blob), coverHq: hq, coverOdd: false, keepCover: true, coverState: '', coverCorners: corners ?? null });
    } catch {
      setError('עדכון הכריכה נכשל. נסו שוב.');
    } finally { img.close(); }
  }
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [model, setModel] = useState('');
  const [condition, setCondition] = useState(4);
  const [connected, setConnected] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [done, setDone] = useState<{ added: number; failed: number } | null>(null);
  const logger = useRef(new CoverLogger());
  const [logVersion, setLogVersion] = useState(0); // reloads the record of saved covers
  const [logFailed, setLogFailed] = useState(0);   // covers saved, but not recorded
  const bridge = useRef<SimaniaBridge | null>(null);
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;

  useEffect(() => { bridge.current = new SimaniaBridge(); return () => bridge.current?.dispose(); }, []);

  // Category and subcategories for every book added in this round (shown on the site, optional).
  const [batchCats, setBatchCats] = useState<string[]>([]);
  const [batchSubs, setBatchSubs] = useState<string[]>([]);
  const [vocab, setVocab] = useState<{ cats: string[]; subs: string[] }>({ cats: [], subs: [] });
  useEffect(() => {
    Promise.all([loadUniqueBooks(), fetchCategoryEdits()]).then(([books, edits]) => {
      const cats = new Set<string>(), subs = new Set<string>();
      for (const b of books) { const c = fileCategories(b.row); c.categories.forEach((x) => cats.add(x)); c.subcategories.forEach((x) => subs.add(x)); }
      edits.forEach((e) => { e.categories.forEach((x) => cats.add(x)); e.subcategories.forEach((x) => subs.add(x)); });
      const sort = (x: Set<string>) => [...x].sort((a, b) => a.localeCompare(b, 'he'));
      setVocab({ cats: sort(cats), subs: sort(subs) });
    }).catch(() => {});
  }, []);
  const hasBatchCat = batchCats.length > 0 || batchSubs.length > 0;
  const [catMsg, setCatMsg] = useState('');

  /** Give the books added in this round the chosen category on the site (by the title and author their cover is saved under). */
  async function saveBatchCategories(list: Row[]) {
    const seen = new Set<string>();
    const rowsToSave = list.map((r) => coverBook(r)).filter((c): c is { title: string; author: string } => !!c)
      .filter((c) => { const k = bookKey(c.title, c.author || ''); if (seen.has(k)) return false; seen.add(k); return true; })
      .map((c) => ({ book_key: bookKey(c.title, c.author || ''), title: c.title, author: c.author || null, categories: cleanList(batchCats), subcategories: cleanList(batchSubs) }));
    if (!rowsToSave.length) return;
    const { error } = await supabase().from('book_categories').upsert(rowsToSave, { onConflict: 'book_key' });
    setCatMsg(error ? 'שמירת הקטגוריה באתר נכשלה. אפשר לשייך אותה אחר כך ב"עריכת ספרים".' : `הקטגוריה נשמרה באתר ל־${rowsToSave.length} ספרים.`);
  }

  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const video = files.length === 1 && files[0].type.startsWith('video/');
  const pickedOk = files.length > 0 && (video || files.every((f) => f.type.startsWith('image/')));

  async function recognize() {
    setError(''); setDone(null); setBusy('מתחיל…');
    try {
      const res = video ? await scanVideo(files[0], setBusy, 'shelf') : await scanImages(files, setBusy);
      setModel(res.model);
      const found: Row[] = res.books.map((b: ScanBook) => ({
        key: nextKey++, title: b.title, author: b.author || '', copies: b.copies || 1,
        inSite: b.matches?.[0] && b.matches[0].score >= 0.75 ? `${b.matches[0].title}${b.matches[0].inStock ? '' : ' (לא במלאי)'}` : null,
        site: b.matches?.[0] && b.matches[0].score >= 0.75 ? { title: b.matches[0].title, author: b.matches[0].author || '' } : null,
        include: true, candidates: [], chosen: null,
        // The default condition, unless the photo showed a copy clearly worse than it, or every copy brand new.
        condition: typeof b.condition === 'number' && b.condition !== condition ? b.condition : condition,
        conditionNote: typeof b.condition === 'number' && b.condition !== condition
          ? (b.condition === 5
            ? `לפי התמונה${(b.copies || 1) > 1 ? `: כל ${b.copies} העותקים נראים חדשים לגמרי` : ': נראה חדש לגמרי'}`
            : `לפי התמונה${(b.copies || 1) > 1 ? `: ${Math.min(b.worn_copies || 1, b.copies || 1)} מתוך ${b.copies} עותקים נראים בלויים` : ''}`) : '',
        price: '', priceNote: '', priceCheck: false, simCopies: [], reprice: false, repriceState: '', status: 'new',
        siteInStock: !!(b.matches?.[0] && b.matches[0].score >= 0.75 && b.matches[0].inStock),
        siteOnly: true,
        cover: b.cover ?? null, coverUrl: b.cover ? URL.createObjectURL(b.cover) : null, coverHq: !!b.coverHq, coverOdd: !!b.coverOdd,
        coverSource: b.coverSource ? new File([b.coverSource], 'cover.jpg', { type: b.coverSource.type || 'image/jpeg' }) : null, coverCorners: b.coverCorners ?? null,
        sourceUrl: b.coverSource ? URL.createObjectURL(b.coverSource) : null, sourceSize: b.coverSourceSize ?? null, roughCut: b.coverCut ?? null, coverPhoto: b.coverPhoto ?? null,
        // Not when the site already shows a cover for this book, when the cut looks wrong, or when no corners were found
        // (it is ticked once staff fix the corners by hand).
        keepCover: !!b.cover && !b.coverOdd && !(b.coverSource && !b.coverCorners) && !(b.matches?.[0] && b.matches[0].score >= 0.75 && b.matches[0].cover),
        coverState: '',
      }));
      rowsRef.current.forEach((r) => { if (r.coverUrl) URL.revokeObjectURL(r.coverUrl); if (r.sourceUrl) URL.revokeObjectURL(r.sourceUrl); });
      setRows(found);
      if (!found.length) setError('לא זוהו ספרים. נסו תמונה חדה יותר, או קרובה יותר לספרים.');
      if (connected) void searchAll(found);
    } catch (e) {
      setError((e as Error).message || 'הזיהוי לא הצליח.');
    } finally { setBusy(''); }
  }

  async function searchOne(r: Row) {
    const b = bridge.current;
    if (!b?.connected) return;
    update(r.key, { status: 'searching', error: undefined });
    try {
      // Try the queries in turn until one finds a close enough match; keep every result for the list.
      const byId = new Map<number, CatalogBook>();
      for (const q of queriesFor(r.title, r.author)) {
        for (const c of await b.search(q)) byId.set(c.bookId, c);
        if ([...byId.values()].some((c) => fit(r.title, r.author, c) >= 0.6)) break;
      }
      const found = [...byId.values()];
      const ranked = found.map((c) => ({ c, s: fit(r.title, r.author, c) })).sort((x, y) => y.s - x.s);
      const best = ranked[0] && ranked[0].s >= PICK_FIT ? ranked[0].c : null;
      update(r.key, {
        candidates: ranked.slice(0, 6).map((x) => x.c),
        chosen: best?.bookId ?? null,
        price: best ? String(suggestPrice(best) ?? '') : '',
        priceNote: best && suggestPrice(best) != null ? 'ממוצע כל המוכרים' : '',
        priceCheck: !!best && suggestPrice(best) != null,
        status: !best ? 'nomatch' : best.owned ? 'owned' : 'ready',
        include: !!best && !best.owned,
      });
      // Books already in the store's stock are priced the same way, to update their price on Simania.
      if (best) await priceFromOffers(r.key, best.bookId);
    } catch (e) {
      update(r.key, { status: 'failed', error: (e as Error).message === 'not connected' ? 'סימניה לא מחוברת' : 'החיפוש בסימניה לא הצליח' });
    }
  }

  /** Price a book at the 25th percentile of the active sellers' prices on Simania, brand new and like new together. */
  async function priceFromOffers(key: number, bookId: number) {
    const b = bridge.current;
    if (!b?.connected) return;
    try {
      const list = await b.offers(bookId);
      const p = offerPrice(list), mine = storeCopies(list);
      const now = rowsRef.current.find((x) => x.key === key);
      if (!now || now.chosen !== bookId || now.status === 'added') return;
      const patch: Partial<Row> = { simCopies: mine, repriceState: '' };
      if (p) Object.assign(patch, {
        price: String(p.price),
        priceNote: p.activeOnly ? `זול מ־75% מ־${p.count} מוכרים פעילים בחדש לגמרי ובכחדש`
          : p.pool === 'top' ? `מחיר מומלץ, לבדוק: ${p.count === 1 ? 'רק מוכר אחד' : `רק ${p.count} מוכרים`} בחדש לגמרי ובכחדש, ופחות מ־3 מהם פעילים`
          : `מחיר מומלץ, לבדוק: אין מוכרים בחדש לגמרי או בכחדש, המחיר לפי ${p.count === 1 ? 'מוכר אחד' : `${p.count} מוכרים`} במצב פחות טוב`,
        priceCheck: p.check,
      });
      // A copy already in the store's stock is ticked for a price update when its price differs from the new one.
      patch.reprice = now.status === 'owned' && !!p && mine.some((m) => m.price !== p.price);
      update(key, patch);
    } catch { /* keep the average price */ }
  }

  async function searchAll(list = rowsRef.current) {
    for (const r of list) {
      if (r.status === 'added') continue;
      await searchOne(rowsRef.current.find((x) => x.key === r.key) ?? r);
    }
    mergeSameBooks();
  }

  /** Rows that come to the same book (on the site, or else on Simania) become one row, with their copies added up:
   *  two spellings of one title are one book. Rows already added stay as they are. */
  function mergeSameBooks() {
    setRows((rs) => {
      const out: Row[] = [];
      for (const r of rs) {
        const k = r.status === 'added' || r.status === 'site' || r.status === 'adding' ? null : sameKey(r);
        const had = k ? out.find((o) => o.status !== 'added' && o.status !== 'site' && o.status !== 'adding' && sameKey(o) === k) : null;
        if (!had) { out.push({ ...r }); continue; }
        had.copies = Math.min(50, had.copies + r.copies);
        // The worst condition wins, so "brand new" stays only when every merged row says so.
        if (r.condition < had.condition) Object.assign(had, { condition: r.condition, conditionNote: r.conditionNote });
        if (!had.simCopies.length && r.simCopies.length) Object.assign(had, { simCopies: r.simCopies, reprice: r.reprice });
        if (!had.cover && r.cover) Object.assign(had, { cover: r.cover, coverUrl: r.coverUrl, coverHq: r.coverHq, coverOdd: r.coverOdd, coverSource: r.coverSource, coverCorners: r.coverCorners, sourceUrl: r.sourceUrl, sourceSize: r.sourceSize, roughCut: r.roughCut, coverPhoto: r.coverPhoto, keepCover: r.keepCover });
      }
      return out;
    });
  }

  function connect() {
    setWaiting(true);
    bridge.current?.open(() => {
      setWaiting(false); setConnected(true);
      void searchAll();
    });
  }

  function choose(r: Row, bookId: number | null) {
    const c = r.candidates.find((x) => x.bookId === bookId) ?? null;
    update(r.key, {
      chosen: bookId, price: c ? String(suggestPrice(c) ?? r.price) : r.price,
      priceNote: c && suggestPrice(c) != null ? 'ממוצע כל המוכרים' : '',
      priceCheck: !!c && suggestPrice(c) != null,
      status: !c ? 'nomatch' : c.owned ? 'owned' : 'ready', include: !!c && !c.owned,
    });
    if (c) void priceFromOffers(r.key, c.bookId);
  }

  const ready = rows.filter((r) => r.include && r.chosen && Number(r.price) > 0 && r.status !== 'added');
  const missingPrice = rows.filter((r) => r.include && r.chosen && !(Number(r.price) > 0)).length;
  // Books already in the store's stock on Simania whose price is to change there.
  const repriceRows = rows.filter((r) => r.status === 'owned' && r.reprice && r.simCopies.length > 0 && Number(r.price) > 0 && r.repriceState !== 'done');
  const [repriceMsg, setRepriceMsg] = useState('');

  // Covers can be saved without Simania: under the book chosen on Simania, else the matching book on the site, else the title as recognized.
  const coverRows = rows.filter((r) => r.keepCover && r.cover && r.coverState !== 'saved' && (r.chosen || r.site || r.title.trim()));

  /** The name a row is added to the site under: the site's own name for a book it has, else Simania's, else as recognized.
   *  So a small spelling mistake in the recognized name does not make a second book. */
  const target = (r: Row): { title: string; author: string } | null => {
    if (r.site) return r.site;
    const c = r.candidates.find((x) => x.bookId === r.chosen);
    if (c) return { title: c.title, author: c.author || '' };
    return r.title.trim() ? { title: r.title.trim(), author: r.author.trim() } : null;
  };
  /** Rows with the same key are the same book. */
  const sameKey = (r: Row) => (r.site ? `site:${bookKey(r.site.title, r.site.author)}` : r.chosen ? `sim:${r.chosen}` : null);

  /** The title and author to save a row's cover under. */
  const coverBook = (r: Row) => {
    if (r.status === 'site') return target(r); // added to the site's stock: under the name it was added with
    const c = r.candidates.find((x) => x.bookId === r.chosen);
    if (c) return { title: c.title, author: c.author || '' };
    if (r.site) return r.site;
    return r.title.trim() ? { title: r.title.trim(), author: r.author.trim() } : null;
  };

  /** Save the cut covers as the books' covers on the site, under the title and author as Simania lists them. */
  async function saveCovers(list: Row[]): Promise<Row[]> {
    const saved: Row[] = [];
    for (const r of list) {
      const c = coverBook(r);
      if (!c || !r.cover) continue;
      update(r.key, { coverState: 'saving' });
      try {
        const key = bookKey(c.title, c.author || '');
        const { data } = await supabase().from('book_covers').select('path').eq('book_key', key).maybeSingle();
        const sitePath = await saveCover({ key, title: c.title, author: c.author || '' }, r.cover, 'staff', { hq: r.coverHq, query: 'צילום של הצוות' }, data?.path ?? null);
        update(r.key, { coverState: 'saved' });
        saved.push(r);
        // Keep a record: the date, the book, a copy of the cover and the photo it came from.
        try { await logger.current.log({ key, title: c.title, author: c.author || '' }, r.cover, r.coverPhoto, r.coverCorners, sitePath); }
        catch { setLogFailed((n) => n + 1); }
      } catch {
        update(r.key, { coverState: 'failed' });
      }
    }
    setLogVersion((v) => v + 1);
    return saved;
  }

  async function saveCoversOnly() {
    if (!coverRows.length) return;
    const catText = hasBatchCat ? ` הספרים יקבלו באתר את הקטגוריה: ${[cleanList(batchCats).join(', '), cleanList(batchSubs).join(', ')].filter(Boolean).join(' › ')}.` : '';
    if (!window.confirm(`לשמור ${coverRows.length} כריכות מהצילום באתר?${catText}`)) return;
    setError(''); setCatMsg(''); setBusy('שומר כריכות באתר…');
    try {
      const saved = await saveCovers([...coverRows]);
      if (hasBatchCat && saved.length) {
        setBusy('שומר קטגוריה באתר…');
        await saveBatchCategories(saved); // only the books whose cover was saved now
      }
    } finally { setBusy(''); }
  }

  // The three groups of the list. Every book in them can be added to the stock on the site, under the
  // closest name found: the site's own name for a book it has, else Simania's, else the name as recognized.
  const groupOf = (r: Row): Group => (r.site ? 'site' : r.chosen ? 'simania' : r.status === 'nomatch' ? 'none' : 'unchecked');
  const addable = (r: Row) => r.siteOnly && r.status !== 'added' && r.status !== 'site' && r.status !== 'adding' && !!target(r);
  const groupRows = (g: Group) => rows.filter((r) => groupOf(r) === g);
  const [siteMsg, setSiteMsg] = useState('');

  /** Add the ticked books of one group to the stock on the site, without a price, with the copies in each row.
   *  A book the site has already gets the copies added to the ones it has. */
  async function addToSite(g: Group) {
    const list = groupRows(g).filter(addable);
    if (!list.length) return;
    // One entry per book, even if two rows came to the same name.
    const byKey = new Map<string, { title: string; author: string; copies: number }>();
    for (const r of list) {
      const t = target(r)!, k = bookKey(t.title, t.author);
      const had = byKey.get(k);
      if (had) had.copies = Math.min(50, had.copies + Math.max(1, r.copies || 1));
      else byKey.set(k, { ...t, copies: Math.max(1, r.copies || 1) });
    }
    const books = [...byKey.values()];
    const copies = books.reduce((n, b) => n + b.copies, 0);
    const covers = list.filter((r) => r.keepCover && r.cover && r.coverState !== 'saved').length;
    const catText = hasBatchCat ? ` קטגוריה באתר: ${[cleanList(batchCats).join(', '), cleanList(batchSubs).join(', ')].filter(Boolean).join(' › ')}.` : '';
    const what = g === 'site' ? 'ספרים שכבר יש באתר: העותקים יתווספו לעותקים שכבר יש.' : 'ספרים חדשים באתר, בלי מחיר: במקום מחיר יופיע "לבדיקה במחסן".';
    if (!window.confirm(`להוסיף למלאי באתר ${books.length} ספרים (${copies} עותקים)? ${what} לסימניה לא יתווסף כלום.${covers ? ` ${covers} כריכות מהצילום יישמרו.` : ''}${catText}`)) return;
    setError(''); setSiteMsg(''); setCatMsg(''); setBusy('מוסיף ספרים למלאי באתר…');
    try {
      const { added } = await addSiteOnlyBooks(books, true);
      const addedKeys = new Set(added.map((b) => bookKey(b.title, b.author)));
      const done = list.filter((r) => { const t = target(r)!; return addedKeys.has(bookKey(t.title, t.author)); });
      for (const r of done) update(r.key, { status: 'site', siteOnly: false, include: false });
      const withCover = done.filter((r) => r.keepCover && r.cover && r.coverState !== 'saved');
      if (withCover.length) { setBusy('שומר כריכות באתר…'); await saveCovers(withCover); }
      if (hasBatchCat && done.length) { setBusy('שומר קטגוריה באתר…'); await saveBatchCategories(done); }
      const addedCopies = added.reduce((n, b) => n + Math.max(1, b.copies || 1), 0);
      setSiteMsg(`נוספו למלאי באתר ${nf(added.length)} ספרים (${nf(addedCopies)} עותקים).`);
    } catch {
      setError('ההוספה לאתר לא הצליחה. נסו שוב.');
    } finally { setBusy(''); }
  }

  async function addAll() {
    const b = bridge.current;
    if (!b?.connected || !ready.length) return;
    const covers = ready.filter((r) => r.keepCover && r.cover).length;
    const catText = hasBatchCat ? ` קטגוריה באתר: ${[cleanList(batchCats).join(', '), cleanList(batchSubs).join(', ')].filter(Boolean).join(' › ')}.` : '';
    const toCheck = ready.filter((r) => r.priceCheck).length;
    if (!window.confirm(`להוסיף ${ready.length} ספרים למלאי של החנות בסימניה?${toCheck ? ` ל־${toCheck} מהם המחיר מסומן ב־! כי יש מעט מוכרים להשוואה.` : ''}${covers ? ` ${covers} כריכות מהצילום יישמרו באתר.` : ''}${catText}`)) return;
    setCatMsg('');
    setError(''); setBusy('מוסיף לסימניה…');
    for (const r of ready) update(r.key, { status: 'adding' });
    try {
      const results = await b.add(ready.map((r) => ({ bookId: r.chosen!, price: Number(r.price), condition: r.condition })));
      let added = 0, failed = 0;
      for (const r of ready) {
        const res = results.find((x) => x.bookId === r.chosen);
        if (res?.ok) { added++; update(r.key, { status: 'added', include: false }); }
        else { failed++; update(r.key, { status: 'failed', error: res?.error || `סימניה החזירה שגיאה ${res?.status ?? ''}` }); }
      }
      const withCover = ready.filter((r) => r.keepCover && r.cover && results.find((x) => x.bookId === r.chosen)?.ok);
      if (withCover.length) { setBusy('שומר כריכות באתר…'); await saveCovers(withCover); }
      if (hasBatchCat) {
        setBusy('שומר קטגוריה באתר…');
        await saveBatchCategories(ready.filter((r) => results.find((x) => x.bookId === r.chosen)?.ok));
      }
      setDone({ added, failed });
    } catch {
      setError('ההוספה לא הצליחה. בדקו שהלשונית של סימניה עדיין פתוחה.');
      for (const r of ready) update(r.key, { status: 'ready' });
    } finally { setBusy(''); }
  }

  /** Change the price on Simania of the store's copies of the ticked books to the price in their row. */
  async function repriceAll() {
    const b = bridge.current;
    if (!b?.connected || !repriceRows.length) return;
    const list = [...repriceRows];
    const copies = list.reduce((n, r) => n + r.simCopies.length, 0);
    const down = list.filter((r) => Number(r.price) < Math.min(...r.simCopies.map((m) => m.price))).length;
    const up = list.length - down;
    const toCheck = list.filter((r) => r.priceCheck).length;
    if (!window.confirm(`לעדכן בסימניה את המחיר של ${list.length} ספרים (${copies} עותקים) שכבר במלאי שלכם? ${down} יורדים במחיר ו־${up} עולים או משתנים.${toCheck ? ` ל־${toCheck} מהם המחיר מסומן ב־! כי יש מעט מוכרים להשוואה.` : ''}`)) return;
    setError(''); setRepriceMsg(''); setBusy('מעדכן מחירים בסימניה…');
    try {
      const results = await b.price(list.flatMap((r) => r.simCopies.map((m) => ({ ownedId: m.ownedId, price: Number(r.price) }))));
      let ok = 0, failed = 0;
      for (const r of list) {
        const mine = results.filter((x) => r.simCopies.some((m) => m.ownedId === x.ownedId));
        const all = mine.length === r.simCopies.length && mine.every((x) => x.ok);
        if (all) { ok++; update(r.key, { repriceState: 'done', reprice: false, simCopies: r.simCopies.map((m) => ({ ...m, price: Number(r.price) })) }); }
        else { failed++; update(r.key, { repriceState: 'failed', error: mine.find((x) => !x.ok)?.error || 'סימניה לא עדכנה את המחיר' }); }
      }
      setRepriceMsg(`המחיר עודכן בסימניה ל־${nf(ok)} ספרים${failed ? `, ול־${nf(failed)} לא (הסיבה ליד כל ספר)` : ''}. באתר הוא יופיע אחרי עדכון מסימניה.`);
    } catch {
      setError('עדכון המחירים לא הצליח. בדקו שהלשונית של סימניה עדיין פתוחה. אם היא נפתחה לפני העדכון של האתר, פתחו אותה מחדש מ"חיבור לסימניה".');
    } finally { setBusy(''); }
  }

  function addManual() {
    setRows((rs) => [...rs, { key: nextKey++, title: '', author: '', copies: 1, inSite: null, site: null, include: true, siteInStock: false, siteOnly: true, candidates: [], chosen: null, condition, conditionNote: '', price: '', priceNote: '', priceCheck: false, simCopies: [], reprice: false, repriceState: '', status: 'new', cover: null, coverUrl: null, coverHq: false, coverOdd: false, coverSource: null, coverCorners: null, sourceUrl: null, sourceSize: null, roughCut: null, coverPhoto: null, keepCover: false, coverState: '' }]);
  }

  const renderRow = (r: Row) => {
    const c = r.candidates.find((x) => x.bookId === r.chosen) ?? null;
    const locked = r.status === 'added' || r.status === 'adding';
    const t = target(r);
    return (
      <li key={r.key} className={`add-row s-${r.status}${r.include ? '' : ' off'}`}>
        <div className="add-picks">
          <label className="add-include">
            <input type="checkbox" checked={r.include} disabled={locked || r.status === 'site' || !r.chosen || r.status === 'owned'}
              onChange={(e) => update(r.key, { include: e.target.checked })} />
            <span>הוספה לסימניה</span>
          </label>
          {r.status === 'owned' && r.simCopies.length > 0 && r.repriceState !== 'done' && (
            <label className="add-include">
              <input type="checkbox" checked={r.reprice} disabled={locked || !(Number(r.price) > 0)}
                onChange={(e) => update(r.key, { reprice: e.target.checked })} />
              <span>עדכון המחיר בסימניה</span>
            </label>
          )}
          {r.status !== 'added' && r.status !== 'site' && (
            <label className="add-include">
              <input type="checkbox" checked={r.siteOnly} disabled={locked}
                onChange={(e) => update(r.key, { siteOnly: e.target.checked })} />
              <span>הוספה למלאי באתר</span>
            </label>
          )}
        </div>
        <div className="add-coverbox">
          {r.coverUrl
            ? <button type="button" className="add-cover" disabled={r.coverState === 'saving'}
                onClick={() => (r.coverSource ? setEditing(r.key) : setZoom({ url: r.coverUrl!, name: `הכריכה שנחתכה: ${r.title || 'ספר'}` }))}
                aria-label={r.coverSource ? `תיקון פינות הכריכה${r.title ? ` של ${r.title}` : ''}` : `הגדלת הכריכה שנחתכה מהצילום${r.title ? ` של ${r.title}` : ''}`}
                title={r.coverSource ? 'לחיצה לבדיקה ולתיקון של פינות הכריכה' : undefined}>
                {r.sourceUrl && r.sourceSize && (r.coverCorners?.length === 4 || r.roughCut?.length === 4) ? (() => {
                  // The wider cut, with the corners that were found (yellow), or the rough cut when none were (dashed red).
                  const [W, H] = r.sourceSize!, k = Math.max(W, H);
                  const pts = (r.coverCorners?.length === 4 ? r.coverCorners : r.roughCut)!;
                  const found = r.coverCorners?.length === 4;
                  return (
                    <svg className="add-corners" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img"
                      aria-label={found ? 'הצילום עם פינות הכריכה שנמצאו' : 'הצילום עם החיתוך הגס, בלי פינות'}>
                      <image href={r.sourceUrl!} x="0" y="0" width={W} height={H} />
                      <polygon points={pts.map((p) => `${p.x * W},${p.y * H}`).join(' ')} fill="none"
                        stroke={found ? '#f5c518' : '#e0413a'} strokeWidth={k / 70} strokeLinejoin="round"
                        strokeDasharray={found ? undefined : `${k / 25} ${k / 40}`} />
                      {found && pts.map((p, i) => (
                        <circle key={i} cx={p.x * W} cy={p.y * H} r={k / 30} fill="#f5c518" stroke="#fff" strokeWidth={k / 150} />
                      ))}
                    </svg>
                  );
                })() : <img src={r.coverUrl} alt="כריכה מהצילום" />}
              </button>
            : <div className="add-cover"><span>אין כריכה מהצילום</span></div>}
          {r.cover && (
            r.coverState === 'saved' ? <span className="add-cover-note ok">הכריכה נשמרה באתר ✓</span>
              : <label className="add-cover-note"><input type="checkbox" checked={r.keepCover} disabled={r.coverState === 'saving'}
                  onChange={(e) => update(r.key, { keepCover: e.target.checked })} /> שמירת הכריכה באתר</label>
          )}
          {r.coverState === 'failed' && <span className="add-cover-note err">השמירה נכשלה</span>}
          {r.coverSource && !r.coverCorners && r.coverState !== 'saved' && <span className="add-cover-note err">לא נמצאו פינות. לחצו לסימון</span>}
          {r.coverOdd && r.coverState !== 'saved' && <span className="add-cover-note err">ייתכן שהכריכה לא נחתכה נכון. לחצו עליה כדי לתקן את הפינות</span>}
        </div>
        <div className="add-body">
          <div className="add-found">
            <input value={r.title} placeholder="שם הספר" disabled={locked} onChange={(e) => update(r.key, { title: e.target.value })} />
            <input value={r.author} placeholder="מחבר" disabled={locked} onChange={(e) => update(r.key, { author: e.target.value })} />
            <button className="btn ghost" type="button" disabled={!connected || locked || !r.title.trim()} onClick={() => searchOne(r)}>חיפוש בסימניה</button>
          </div>
          {r.candidates.length > 0 && (
            <select value={r.chosen ?? ''} disabled={locked} onChange={(e) => choose(r, e.target.value ? Number(e.target.value) : null)}>
              {r.candidates.map((x) => (
                <option key={x.bookId} value={x.bookId}>
                  {x.title}{x.author ? ` · ${x.author}` : ''}{x.year ? ` · ${x.year}` : ''}{x.publisher ? ` · ${x.publisher}` : ''}{x.owned ? ' (כבר במלאי)' : ''}
                </option>
              ))}
              <option value="">אף אחד מאלה</option>
            </select>
          )}
          <div className="add-tags">
            <label className="stag add-copies">
              עותקים
              <input type="number" min={1} max={50} inputMode="numeric" value={r.copies} disabled={locked}
                onChange={(e) => update(r.key, { copies: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })} aria-label="מספר עותקים" />
            </label>
            {r.inSite && <span className="stag">כבר באתר: {r.inSite}</span>}
            {t && r.status !== 'site' && (t.title !== r.title.trim() || t.author !== r.author.trim()) && (
              <span className="stag">יתווסף לאתר בשם: {t.title}{t.author ? `, ${t.author}` : ''}</span>
            )}
            {r.status === 'searching' && <span className="stag">מחפש בסימניה…</span>}
            {r.status === 'nomatch' && <span className="stag stag-יקר">לא נמצא בקטלוג של סימניה</span>}
            {r.status === 'owned' && <span className="stag stag-מבוקש">כבר במלאי בסימניה</span>}
            {r.status === 'owned' && r.simCopies.length > 0 && (
              <span className="stag">המחיר שלכם היום בסימניה: {[...new Set(r.simCopies.map((m) => m.price))].join(', ')} ₪{r.simCopies.length > 1 ? ` (${r.simCopies.length} עותקים)` : ''}</span>
            )}
            {r.repriceState === 'done' && <span className="stag stag-זול">המחיר עודכן בסימניה ✓</span>}
            {r.repriceState === 'failed' && <span className="stag stag-יקר">{r.error || 'עדכון המחיר נכשל'}</span>}
            {r.status === 'added' && <span className="stag stag-זול">נוסף לסימניה ✓</span>}
            {r.status === 'site' && <span className="stag stag-זול">נוסף למלאי באתר ✓</span>}
            {r.status === 'failed' && <span className="stag stag-יקר">{r.error || 'נכשל'}</span>}
            {c && (c.avg != null || c.min != null) && (
              <span className="stag">מחיר שוק: {c.min ?? '?'}–{c.max ?? '?'} ₪{c.sellers ? `, ${c.sellers} מוכרים` : ''}</span>
            )}
          </div>
        </div>
        <div className="add-sale">
          <select value={r.condition} disabled={locked} onChange={(e) => update(r.key, { condition: Number(e.target.value), conditionNote: '' })} aria-label="מצב">
            {CONDITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {r.conditionNote && <span className="add-price-note">מצב: {r.conditionNote}</span>}
          <label className="add-price">
            <input type="number" min={1} inputMode="numeric" value={r.price} disabled={locked}
              onChange={(e) => update(r.key, { price: e.target.value, priceNote: 'מחיר שהוזן ידנית', priceCheck: false, ...(r.status === 'owned' && r.simCopies.length ? { reprice: r.simCopies.some((m) => m.price !== Number(e.target.value)), repriceState: '' as const } : {}) })} aria-label="מחיר" /> ₪
            {r.priceCheck && <b className="add-price-check" title="מעט מוכרים להשוואה: כדאי לבדוק את המחיר לפני ההוספה" aria-label="לבדוק את המחיר">!</b>}
          </label>
          {r.priceNote && <span className="add-price-note">{r.priceNote}</span>}
        </div>
      </li>
    );
  };

  return (
    <>
      <section className="panel stack">
        <div>
          <h2>הוספת ספרים לסימניה מתמונה או סרטון</h2>
          <p className="sub" style={{ margin: 0 }}>
            מעלים תמונות של ספרים (על שולחן, בערימה או על מדף) או סרטון קצר. הספרים מזוהים, נמצאים בקטלוג של סימניה,
            ואחרי שבודקים מחיר ומצב לכל ספר, הם נוספים למלאי של החנות בסימניה. כלום לא נוסף בלי אישור.
          </p>
        </div>

        <ol className="sim-steps">
          <li>
            בחרו תמונות (אפשר כמה) או סרטון אחד:{' '}
            <input type="file" accept="image/*,video/*" multiple disabled={!!busy}
              onChange={(e) => { setFiles([...(e.target.files ?? [])]); setRows([]); setDone(null); setError(''); }} />
            {files.length > 0 && !pickedOk && <span className="msg err" style={{ display: 'block', marginTop: 6 }}>אפשר לבחור כמה תמונות, או סרטון אחד בלבד.</span>}
            {pickedOk && <MediaStrip media={media} />}
          </li>
          <li>
            <button className="btn dark" type="button" disabled={!pickedOk || !!busy} onClick={recognize}>זיהוי ספרים</button>
            {model && !busy && <span className="muted"> (זוהה בעזרת {model})</span>}
          </li>
          <li>
            {connected ? (
              <span className="msg ok" style={{ display: 'inline-block' }}>סימניה מחוברת ✓</span>
            ) : (
              <>
                <button className="btn" type="button" onClick={connect} disabled={!!busy}>חיבור לסימניה</button>
                <span className="muted">
                  {' '}נפתחת לשונית של סימניה. לוחצים בה על הסימנייה של האיל הקורא בסרגל הסימניות (זו שנקראת &quot;קריאת מלאי מסימניה&quot;), ומשאירים את הלשונית פתוחה.
                  {' '}בלשונית הזו הסימנייה לא קוראת את המלאי: היא מחפשת כל ספר בקטלוג הכללי של סימניה, ומוסיפה למלאי רק את מה שאישרתם.
                  {' '}היא נחוצה כי ההוספה נעשית בשם החשבון שלכם בסימניה, שמחובר רק בדפדפן שלכם.
                </span>
                {waiting && <span className="msg info" style={{ display: 'block', marginTop: 6 }}>ממתין לחיבור מהלשונית של סימניה…</span>}
              </>
            )}
          </li>
        </ol>

        {busy && <p className="status busy" role="status"><span className="spinner" aria-hidden="true" /><span>{busy}</span></p>}
        {error && <p className="msg err">{error}</p>}
        {logFailed > 0 && <p className="msg err">{logFailed} כריכות נשמרו באתר, אבל לא נרשמו במעקב שלמטה.</p>}
      </section>

      {rows.length > 0 && (
        <section className="panel stack">
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0 }}>ספרים שזוהו ({nf(rows.length)})</h2>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
              מצב ברירת מחדל:
              <select value={condition} onChange={(e) => {
                const c = Number(e.target.value);
                setCondition(c);
                // A condition suggested from the photo stays while it still differs from the new default.
                setRows((rs) => rs.map((r) => (r.status === 'added' || (r.conditionNote && r.condition !== c) ? r : { ...r, condition: c, conditionNote: '' })));
              }}>
                {CONDITIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </div>
          {!connected && <p className="msg info" style={{ margin: 0 }}>כדי לחלק את הספרים שלא נמצאו באתר לספרים שיש בסימניה ולספרים שאין בה, ולתקן את השמות לפי סימניה, חברו את סימניה (שלב 3). אפשר גם להוסיף אותם לאתר בלי סימניה, בשם כפי שזוהה.</p>}

          {GROUPS.filter((g) => groupRows(g.id).length > 0).map((g) => {
            const list = groupRows(g.id);
            const toAdd = list.filter(addable);
            const copies = toAdd.reduce((n, r) => n + Math.max(1, r.copies || 1), 0);
            return (
              <div key={g.id} className="stack" style={{ gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0 }}>{g.title} ({nf(list.length)})</h3>
                  <p className="muted" style={{ margin: '2px 0 0', fontSize: 13 }}>{g.note}</p>
                </div>
                <ul className="add-list">{list.map(renderRow)}</ul>
                <div>
                  <button className="btn dark" type="button" disabled={!toAdd.length || !!busy} onClick={() => addToSite(g.id)}>
                    הוספה למלאי באתר ({nf(toAdd.length)} ספרים, {nf(copies)} עותקים)
                  </button>
                </div>
              </div>
            );
          })}

          <div className="batch-cat">
            <b>קטגוריה באתר לספרים בסבב הזה (לא חובה)</b>
            <span className="muted">הקטגוריה ותתי הקטגוריות שנבחרו כאן יישמרו באתר לכל ספר בסבב: גם לספרים שנוספים לסימניה, וגם לספרים שרק הכריכה שלהם נשמרת (&quot;שמירת כריכות באתר בלבד&quot;). ספר שלא נוסף ושהכריכה שלו לא נשמרה לא יקבל אותן. קטגוריה שכבר נערכה לספר באתר תוחלף בזו. אפשר לבחור מהרשימה או לכתוב חדשה.</span>
            <TagInput label="קטגוריה" values={batchCats} onChange={setBatchCats} suggestions={vocab.cats} listId="batch-cat-suggest" />
            <TagInput label="תתי קטגוריות" values={batchSubs} onChange={setBatchSubs} suggestions={vocab.subs} listId="batch-sub-suggest" />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn dark" type="button" disabled={!connected || !ready.length || !!busy} onClick={addAll}>
              הוספה לסימניה ({nf(ready.length)} ספרים)
            </button>
            <button className="btn dark" type="button" disabled={!connected || !repriceRows.length || !!busy} onClick={repriceAll}>
              עדכון מחירים בסימניה ({nf(repriceRows.length)} ספרים)
            </button>
            <button className="btn" type="button" disabled={!coverRows.length || !!busy} onClick={saveCoversOnly}>
              שמירת כריכות באתר בלבד ({nf(coverRows.length)})
            </button>
            <button className="btn ghost" type="button" disabled={!!busy} onClick={addManual}>+ ספר שלא זוהה</button>
            {missingPrice > 0 && <span className="muted" style={{ fontSize: 13 }}>ל־{missingPrice} ספרים חסר מחיר, והם לא יתווספו עד שיהיה.</span>}
          </div>

          <ul className="muted" style={{ fontSize: 13, margin: 0, paddingInlineStart: 18 }}>
            <li><b>הוספה לסימניה:</b> עותק אחד מכל ספר שמסומן &quot;הוספה לסימניה&quot;, עם המחיר והמצב שבשורה. באתר הוא יופיע אחרי עדכון מסימניה.</li>
            <li><b>הוספה למלאי באתר (בכל קבוצה):</b> מכל ספר שמסומן &quot;הוספה למלאי באתר&quot; נוסף לאתר מספר העותקים שבשורה, בשם הקרוב ביותר שנמצא: השם באתר, ואם אין, השם בסימניה. ספר שכבר יש באתר מקבל עוד עותקים. ספר חדש מופיע עם &quot;לבדיקה במחסן&quot; במקום מחיר. לסימניה לא נוסף כלום.</li>
            <li><b>עדכון מחירים בסימניה:</b> לספרים שכבר במלאי שלכם בסימניה ומסומנים &quot;עדכון המחיר בסימניה&quot;, המחיר של כל העותקים שלהם שם משתנה למחיר שבשורה. ספר מסומן כשהמחיר שחושב שונה מהמחיר שלו היום.</li>
            <li><b>שמירת כריכות באתר בלבד:</b> שומר רק את הכריכות שסומנו, בלי להוסיף ספרים למלאי.</li>
          </ul>

          {siteMsg && <p className="msg ok" style={{ margin: 0 }}>{siteMsg}</p>}
          {repriceMsg && <p className={/ול־/.test(repriceMsg) ? 'msg err' : 'msg ok'} style={{ margin: 0 }}>{repriceMsg}</p>}
          {catMsg && <p className={/נכשלה/.test(catMsg) ? 'msg err' : 'msg ok'} style={{ margin: 0 }}>{catMsg}</p>}
          {done && (
            <p className={done.failed ? 'msg err' : 'msg ok'}>
              נוספו לסימניה {nf(done.added)} ספרים{done.failed ? `, ו־${nf(done.failed)} לא נוספו (הסיבה מופיעה ליד כל ספר)` : ''}.
              כדי שיופיעו גם באתר, הריצו <Link href="/admin/simania">עדכון מסימניה</Link> עם &quot;יום&quot;. הכריכות שסומנו כבר נשמרו מהצילום שלכם.
            </p>
          )}
        </section>
      )}
      <CoverLog version={logVersion} />
      {editing !== null && (() => {
        const r = rows.find((x) => x.key === editing);
        return r?.coverSource ? (
          <CoverCropper file={r.coverSource} start={r.coverCorners} detect onCancel={() => setEditing(null)} onDone={(img, q) => fixCover(r.key, img, q)} />
        ) : null;
      })()}
      {zoom && <MediaLightbox media={[{ url: zoom.url, kind: 'image', name: zoom.name }]} start={0} onClose={() => setZoom(null)} />}
    </>
  );
}
