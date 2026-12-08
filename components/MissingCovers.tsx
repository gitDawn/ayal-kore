'use client';

// Staff tab "כריכות חסרות": books in stock without a cover on the site, most popular first,
// so staff know which covers to photograph by hand.
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { loadUniqueBooks, type Book } from '@/lib/catalog-client';
import { fetchCoverRows, type CoverRow } from '@/lib/covers';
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

interface Item { b: Book; c: CoverRow | undefined; i: Interest | undefined; rank: number }

export default function MissingCovers() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(STEP);
  const [q, setQ] = useState('');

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
          כדי להוסיף כריכה: לוחצים על שם הספר (נפתח בעריכת ספרים), או מצלמים כמה ספרים יחד ב&quot;כריכה מתוך תמונה&quot;.
        </p>
      </div>
      {error && <p className="msg err">{error}</p>}
      {!items && !error && <p className="status" style={{ textAlign: 'start' }}>טוען את המלאי, הכריכות ונתוני הפופולריות…</p>}
      {items && (
        <>
          <p style={{ margin: 0 }}><b>{items.length.toLocaleString('he-IL')}</b> מתוך {total.toLocaleString('he-IL')} הספרים שבמלאי בלי כריכה.</p>
          <input className="mc-filter" type="search" placeholder="סינון לפי שם או מחבר" value={q} onChange={(e) => { setQ(e.target.value); setShown(STEP); }} aria-label="סינון לפי שם או מחבר" />
          <ol className="mc-list">
            {filtered.slice(0, shown).map(({ b, c, i, rank }) => (
              <li key={b.key}>
                <span className="mc-rank">{rank}</span>
                <span className="mc-book">
                  <Link href={`/admin/edit-books?book=${encodeURIComponent(b.key)}`}><b>{b.row[T]}</b></Link>
                  {b.row[A] && <span className="muted"> · {b.row[A]}</span>}
                </span>
                <span className="mc-pop">
                  {i ? <>{i.views.toLocaleString('he-IL')} צפיות{i.wanted && <span className="mc-wanted">מבוקש</span>}</> : <span className="muted">אין נתונים</span>}
                </span>
                <span className="mc-why muted">{why(c)}</span>
              </li>
            ))}
          </ol>
          {filtered.length > shown && (
            <button className="btn ghost" type="button" onClick={() => setShown((n) => n + STEP)}>
              הצגת עוד ({(filtered.length - shown).toLocaleString('he-IL')} נוספים)
            </button>
          )}
        </>
      )}
    </section>
  );
}
