'use client';

// Staff tab "כריכות חסרות": books in stock without a cover on the site, most popular first,
// so staff know which covers to photograph by hand.
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { bookRef, loadUniqueBooks, type Book } from '@/lib/catalog-client';
import { coverUrl, fetchCoverRows, saveCover, toSmallImage, type CoverRow } from '@/lib/covers';
import CoverCropper from '@/components/CoverCropper';
import { fetchInterest, type Interest } from '@/lib/popular';
import { A, T } from '@/lib/inventory';
import './MissingCovers.css';

const STEP = 100;
const why = (c: CoverRow | undefined) =>
  !c ? 'עוד לא חיפשו כריכה'
    : c.source === 'removed' ? 'הכריכה הוסרה'
    : c.reason === 'no-results' ? 'לא נמצא בגוגל'
    : c.reason === 'no-match' ? 'לא נמצאה התאמה בגוגל'
    : c.reason === 'no-image' ? 'בגוגל אין תמונה'
    : c.reason === 'plain' || c.reason === 'inner' ? 'בגוגל רק תמונה לא מתאימה'
    : 'סומן ללא כריכה';

function googleImages(title: string, author: string) {
  const q = [title, author].map((x) => (x || '').replace(/["״]/g, '').trim()).filter(Boolean).map((x) => `"${x}"`).join(' + ');
  return `https://www.google.com/search?udm=2&q=${encodeURIComponent(q)}`;
}

interface Item { b: Book; c: CoverRow | undefined; i: Interest | undefined; rank: number }

export default function MissingCovers() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(STEP);
  const [q, setQ] = useState('');
  // Adding a cover right here, without leaving the list: the book, then the photo in the crop step.
  const target = useRef<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ key: string; file: File; detect: boolean } | null>(null);
  const [state, setState] = useState<Record<string, { busy?: boolean; path?: string; err?: string }>>({});
  const savedRef = useRef<Record<string, string>>({});
  const doneCount = Object.values(state).filter((x) => x.path).length;

  const choose = (key: string, camera: boolean) => { target.current = key; (camera ? cameraRef : fileRef).current?.click(); };
  const picked = (f: File | undefined, detect: boolean) => {
    const key = target.current;
    if (!f || !key) return;
    if (!f.type.startsWith('image/')) { setState((m) => ({ ...m, [key]: { err: 'יש לבחור קובץ תמונה.' } })); return; }
    setPending({ key, file: f, detect });
  };
  async function upload(key: string, img: ImageBitmap) {
    const it = items?.find((x) => x.b.key === key);
    if (!it) { img.close(); return; }
    setState((m) => ({ ...m, [key]: { busy: true } }));
    try {
      const blob = await toSmallImage(img, 600);
      // A cover saved here a moment ago is replaced, not left behind.
      const path = await saveCover(bookRef(it.b), blob, 'staff', { hq: img.width >= 450 }, savedRef.current[key] ?? null);
      savedRef.current[key] = path;
      setState((m) => ({ ...m, [key]: { path } }));
    } catch (e) {
      const msg = (e as { message?: string })?.message || '';
      setState((m) => ({ ...m, [key]: { err: /row-level|violates|permission|unauthorized/i.test(msg) ? 'החשבון הזה לא מורשה לשנות כריכות.' : 'השמירה נכשלה. נסו שוב.' } }));
    } finally { img.close(); }
  }

  useEffect(() => {
    Promise.all([loadUniqueBooks(), fetchCoverRows(false), fetchInterest().catch(() => new Map<string, Interest>())])
      .then(([books, covers, interest]) => {
        const byKey = new Map(covers.map((c) => [c.book_key, c]));
        const inStock = books.filter((b) => b.inStock);
        setTotal(inStock.length);
        const list = inStock.filter((b) => !byKey.get(b.key)?.path).map((b) => ({ b, c: byKey.get(b.key), i: interest.get(b.key), rank: 0 }));
        // Most popular first; books with no popularity data after them, by title.
        list.sort((x, y) => (y.i?.score ?? -1) - (x.i?.score ?? -1) || x.b.row[T].localeCompare(y.b.row[T], 'he'));
        setItems(list.map((x, n) => ({ ...x, rank: n + 1 })));
      })
      .catch(() => setError('הטעינה נכשלה. נסו לרענן את הדף.'));
  }, []);

  const filtered = useMemo(() => {
    if (!items) return [];
    const s = q.trim();
    return s ? items.filter((x) => x.b.row[T].includes(s) || (x.b.row[A] || '').includes(s)) : items;
  }, [items, q]);

  return (
    <section className="panel stack">
      <div>
        <h2>כריכות חסרות</h2>
        <p className="sub" style={{ margin: 0 }}>
          ספרים שבמלאי ואין להם כריכה באתר, מהפופולרי ביותר בסימניה (צפיות, ו&quot;מבוקש&quot;) ועד הפחות פופולרי. ספרים בלי נתוני פופולריות מופיעים בסוף.
          אפשר לצלם, להעלות מהגלריה או לחפש בגוגל ישירות מכל שורה. הכריכה נשמרת מיד והרשימה נשארת במקום. לחיצה על שם הספר פותחת אותו בעריכת ספרים.
        </p>
      </div>
      {error && <p className="msg err">{error}</p>}
      {!items && !error && <p className="status" style={{ textAlign: 'start' }}>טוען את המלאי, הכריכות ונתוני הפופולריות…</p>}
      {items && (
        <>
          <p style={{ margin: 0 }}><b>{(items.length - doneCount).toLocaleString('he-IL')}</b> מתוך {total.toLocaleString('he-IL')} הספרים שבמלאי בלי כריכה.{doneCount > 0 && <span className="mc-saved-count"> נוספו עכשיו {doneCount.toLocaleString('he-IL')} כריכות ✓</span>}</p>
          <input className="mc-filter" type="search" placeholder="סינון לפי שם או מחבר" value={q} onChange={(e) => { setQ(e.target.value); setShown(STEP); }} aria-label="סינון לפי שם או מחבר" />
          <ol className="mc-list">
            {filtered.slice(0, shown).map(({ b, c, i, rank }) => {
              const st = state[b.key] || {};
              return (
                <li key={b.key} className={st.path ? 'done' : undefined}>
                  <span className="mc-rank">{rank}</span>
                  <span className="mc-book">
                    <Link href={`/admin/edit-books?book=${encodeURIComponent(b.key)}`}><b>{b.row[T]}</b></Link>
                    {b.row[A] && <span className="muted"> · {b.row[A]}</span>}
                  </span>
                  <span className="mc-pop">
                    {i ? <>{i.views.toLocaleString('he-IL')} צפיות{i.wanted && <span className="mc-wanted">מבוקש</span>}</> : <span className="muted">אין נתונים</span>}
                  </span>
                  <span className="mc-why muted">{st.path ? 'הכריכה נשמרה ✓' : why(c)}</span>
                  <span className="mc-actions">
                    {st.path && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img className="mc-thumb" src={coverUrl(st.path)} alt={`כריכת ${b.row[T]}`} />
                    )}
                    <button className="btn ghost" type="button" disabled={st.busy} onClick={() => choose(b.key, true)}>{st.busy ? 'שומר…' : st.path ? 'צילום מחדש' : 'צילום כריכה'}</button>
                    <button className="btn ghost" type="button" disabled={st.busy} onClick={() => choose(b.key, false)}>{st.path ? 'החלפה מהגלריה' : 'העלאה מהגלריה'}</button>
                    <a className="btn ghost" href={googleImages(b.row[T], b.row[A] || '')} target="_blank" rel="noreferrer">חיפוש בגוגל ↗</a>
                    {st.err && <span className="mc-err">{st.err}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          {filtered.length > shown && (
            <button className="btn ghost" type="button" onClick={() => setShown((n) => n + STEP)}>
              הצגת עוד ({(filtered.length - shown).toLocaleString('he-IL')} נוספים)
            </button>
          )}
        </>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; picked(f, false); }} />
      {/* Opens the camera directly on phones. */}
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; picked(f, true); }} />
      {pending && (
        <CoverCropper file={pending.file} detect={pending.detect} onCancel={() => setPending(null)}
          onDone={(img) => { const key = pending.key; setPending(null); void upload(key, img); }} />
      )}
    </section>
  );
}
