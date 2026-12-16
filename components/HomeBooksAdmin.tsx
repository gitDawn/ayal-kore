'use client';

// Staff tab: arrange the books grid at the top of the home page.
// Chosen books show first, in the order set here; popular books can fill the rest.
// Removing a book from the grid also keeps it out of the automatic fill, until it is returned.
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatPrice } from '@/lib/inventory';
import { findBooks, type BookHit } from '@/lib/recommendations';
import { MAX_PINNED, saveHomeBooks, type HomeBooksSettings } from '@/lib/homeBooks';
import '@/app/recommendations/recommendations.css';
import './HomeBooksAdmin.css';

interface Loaded { settings: HomeBooksSettings; show: number; pinned: BookHit[]; hidden: BookHit[]; candidates: BookHit[] }
interface State { pinned: BookHit[]; hidden: BookHit[]; fill: boolean }

const same = (a: State, b: State) =>
  a.fill === b.fill && a.pinned.map((x) => x.id).join() === b.pinned.map((x) => x.id).join()
  && a.hidden.map((x) => x.id).sort().join() === b.hidden.map((x) => x.id).sort().join();

export default function HomeBooksAdmin() {
  const [data, setData] = useState<Loaded | null>(null);
  const [saved, setSaved] = useState<State | null>(null);
  const [st, setSt] = useState<State | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await fetch('/home-books', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as Loaded;
      const s = { pinned: d.pinned, hidden: d.hidden, fill: d.settings.fill };
      setData(d); setSaved(s); setSt(s);
    } catch { setMsg({ ok: false, text: 'לא הצלחנו לטעון את הספרים של דף הבית.' }); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  if (!data || !st || !saved) return msg ? <p className="msg err" role="status">{msg.text}</p> : <p className="status">טוען…</p>;

  const dirty = !same(st, saved);
  const shownChosen = st.pinned.filter((b) => b.inStock);
  const skip = new Set([...st.pinned, ...st.hidden].map((b) => b.id));
  const auto = st.fill ? data.candidates.filter((b) => !skip.has(b.id)).slice(0, Math.max(0, data.show - shownChosen.length)) : [];
  const total = shownChosen.length + auto.length;

  const change = (f: (s: State) => State) => { setMsg(null); setSt((s) => (s ? f(s) : s)); };
  const pin = (b: BookHit) => change((s) => s.pinned.some((x) => x.id === b.id) || s.pinned.length >= MAX_PINNED ? s
    : { ...s, pinned: [...s.pinned, b], hidden: s.hidden.filter((x) => x.id !== b.id) });
  const removeFromHome = (b: BookHit) => change((s) => ({
    ...s, pinned: s.pinned.filter((x) => x.id !== b.id), hidden: s.hidden.some((x) => x.id === b.id) ? s.hidden : [...s.hidden, b],
  }));
  const unhide = (b: BookHit) => change((s) => ({ ...s, hidden: s.hidden.filter((x) => x.id !== b.id) }));
  const move = (i: number, to: number) => change((s) => {
    if (to < 0 || to >= s.pinned.length) return s;
    const next = [...s.pinned];
    const [b] = next.splice(i, 1);
    next.splice(to, 0, b);
    return { ...s, pinned: next };
  });

  async function save() {
    if (!st) return;
    setBusy(true); setMsg(null);
    try {
      await saveHomeBooks({ pinned: st.pinned.map((b) => b.id), hidden: st.hidden.map((b) => b.id), fill: st.fill });
      await reload();
      setMsg({ ok: true, text: 'נשמר. דף הבית מציג עכשיו את הרשימה הזו.' });
    } catch { setMsg({ ok: false, text: 'השמירה לא הצליחה. נסו שוב.' }); }
    finally { setBusy(false); }
  }

  const bookLine = (b: BookHit) => (
    <span className="hb-book">
      {b.cover
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={b.cover} alt="" loading="lazy" />
        : <span className="hb-nocover" aria-hidden="true" />}
      <span>
        <a href={b.path} target="_blank" rel="noopener noreferrer"><b>{b.title}</b></a>{b.author ? `, ${b.author}` : ''}
        <small> · {formatPrice(b.price)}{!b.inStock && <span className="hb-tag">אזל מהמלאי, לא מוצג</span>}{b.inStock && !b.cover && <span className="hb-tag soft">בלי כריכה</span>}</small>
      </span>
    </span>
  );

  return (
    <>
      <section className="panel">
        <h2>הספרים בדף הבית</h2>
        <p className="sub">
          הספרים שבחרתם מוצגים ראשונים, בסדר שקבעתם כאן. אחריהם האתר יכול להשלים עד {data.show} ספרים מהפופולריים בסימניה (במלאי ועם כריכה).
          ספר שמורידים מדף הבית לא יופיע שם גם בהשלמה, עד שמחזירים אותו. השינויים נכנסים לאתר רק אחרי שמירה.
        </p>
        <div className="hb-save">
          <button className="btn dark" type="button" disabled={!dirty || busy} onClick={save}>{busy ? 'שומר…' : 'שמירה'}</button>
          <button className="btn ghost" type="button" disabled={!dirty || busy} onClick={() => { setSt(saved); setMsg(null); }}>ביטול השינויים</button>
          <a href="/" target="_blank" rel="noopener noreferrer">לדף הבית ↗</a>
          {dirty && <span className="hb-dirty">יש שינויים שלא נשמרו</span>}
        </div>
        {msg && <p className={msg.ok ? 'msg ok' : 'msg err'} role="status" style={{ marginTop: 12 }}>{msg.text}</p>}
      </section>

      <section className="panel stack" style={{ gap: 10 }}>
        <h2>ספרים שבחרתם ({st.pinned.length})</h2>
        {st.pinned.length === 0
          ? <p className="sub" style={{ margin: 0 }}>עדיין לא נבחרו ספרים, ולכן דף הבית מציג רק את הפופולריים. חפשו למטה והוסיפו, או הוסיפו מתוך ההשלמה האוטומטית.</p>
          : (
            <ol className="hb-list">
              {st.pinned.map((b, i) => (
                <li key={b.id} className={b.inStock ? '' : 'off'}>
                  <span className="hb-num">{i + 1}</span>
                  {bookLine(b)}
                  <span className="rec-admin-actions">
                    <button className="btn ghost" type="button" disabled={i === 0} onClick={() => move(i, 0)} aria-label={`העברת ${b.title} לראש הרשימה`} title="לראש הרשימה">⇈</button>
                    <button className="btn ghost" type="button" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`העברת ${b.title} למעלה`}>↑</button>
                    <button className="btn ghost" type="button" disabled={i === st.pinned.length - 1} onClick={() => move(i, i + 1)} aria-label={`העברת ${b.title} למטה`}>↓</button>
                    <button className="btn ghost" type="button" onClick={() => removeFromHome(b)}>הורדה</button>
                  </span>
                </li>
              ))}
            </ol>
          )}
        <AddBooks chosen={new Set(st.pinned.map((b) => b.id))} full={st.pinned.length >= MAX_PINNED} onAdd={pin} />
      </section>

      <section className="panel stack" style={{ gap: 10 }}>
        <h2>השלמה אוטומטית</h2>
        <label className="rec-check">
          <input type="checkbox" checked={st.fill} onChange={(e) => change((s) => ({ ...s, fill: e.target.checked }))} />
          להשלים את דף הבית עד {data.show} ספרים מהפופולריים בסימניה
        </label>
        {!st.fill ? <p className="sub" style={{ margin: 0 }}>בלי השלמה, דף הבית מציג רק את הספרים שבחרתם.</p>
          : auto.length === 0 ? <p className="sub" style={{ margin: 0 }}>אין מקום להשלמה: כבר בחרתם {data.show} ספרים או יותר.</p>
          : (
            <ol className="hb-list auto" start={shownChosen.length + 1}>
              {auto.map((b, i) => (
                <li key={b.id}>
                  <span className="hb-num">{shownChosen.length + i + 1}</span>
                  {bookLine(b)}
                  <span className="rec-admin-actions">
                    <button className="btn ghost" type="button" disabled={st.pinned.length >= MAX_PINNED} onClick={() => pin(b)}>הוספה לבחירה</button>
                    <button className="btn ghost" type="button" onClick={() => removeFromHome(b)}>הורדה</button>
                  </span>
                </li>
              ))}
            </ol>
          )}
        <p className="sub" style={{ margin: 0 }}>בדף הבית יוצגו {total} ספרים.</p>
      </section>

      {st.hidden.length > 0 && (
        <section className="panel stack" style={{ gap: 10 }}>
          <h2>ספרים שהורדו מדף הבית ({st.hidden.length})</h2>
          <ul className="hb-list">
            {st.hidden.map((b) => (
              <li key={b.id}>
                {bookLine(b)}
                <span className="rec-admin-actions">
                  <button className="btn ghost" type="button" onClick={() => unhide(b)}>החזרה להשלמה</button>
                  <button className="btn ghost" type="button" disabled={st.pinned.length >= MAX_PINNED} onClick={() => pin(b)}>הוספה לבחירה</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function AddBooks({ chosen, full, onAdd }: { chosen: Set<string>; full: boolean; onAdd: (b: BookHit) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<BookHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const seq = useRef(0);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    const n = ++seq.current;
    setSearching(true);
    try { const r = await findBooks({ q }); if (n === seq.current) setHits(r.filter((b) => b.inStock)); }
    catch { if (n === seq.current) setHits([]); }
    finally { if (n === seq.current) setSearching(false); }
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <b>הוספת ספר</b>
      <form className="rl-row" onSubmit={search}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="חיפוש ספר במלאי לפי שם או מחבר" aria-label="חיפוש ספר במלאי" />
        <button className="btn" type="submit" disabled={searching || !q.trim()}>{searching ? '…' : 'חיפוש'}</button>
      </form>
      {full && <p className="msg info">אפשר לבחור עד {MAX_PINNED} ספרים.</p>}
      {hits && (hits.length === 0 ? <p className="msg info">לא נמצאו ספרים במלאי.</p> : (
        <ul className="rec-pick">
          {hits.map((b) => (
            <li key={b.id}>
              <span><b>{b.title}</b>{b.author ? `, ${b.author}` : ''} · {formatPrice(b.price)}{b.condition ? ` · ${b.condition}` : ''}{!b.cover ? ' · בלי כריכה' : ''}</span>
              <button className="btn ghost" type="button" disabled={chosen.has(b.id) || full} onClick={() => onAdd(b)}>{chosen.has(b.id) ? 'נבחר ✓' : 'הוספה'}</button>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
