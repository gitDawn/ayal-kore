'use client';

// Staff tab: paste a customer's message (usually from WhatsApp), check each requested book
// against the stock, and get a reply ready to copy, with the site's own prices.
import { useEffect, useMemo, useState } from 'react';
import { hasPrice } from '@/lib/inventory';
import type { LineResult, MatchBook, MessageResult } from '@/lib/replyMatch';
import './ReplyDraft.css';

interface Pick { include: boolean; cand: number; copy: number }
interface Options { numbered: boolean; courier: boolean; courierText: string; naming: 'customer' | 'catalog'; missing: boolean; total: boolean; opening: string }

const DEFAULT_COURIER = 'שליח עד הבית 35 ש"ח';
const SETTINGS_KEY = 'reply-draft-settings';
const STATUS_LABEL: Record<LineResult['status'], string> = {
  found: 'במלאי', maybe: 'לבדיקה', out: 'נמכר', none: 'לא נמצא', skip: 'לא ספר',
};

const priceText = (p: number) => (hasPrice(p) ? (Number.isInteger(p) ? String(p) : p.toFixed(2)) : '');
const bookLabel = (b: MatchBook) => [b.title, b.author].filter(Boolean).join(' - ');

function loadSettings(): Partial<Options> {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') as Partial<Options>; } catch { return {}; }
}

export default function ReplyDraft() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState<MessageResult | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [opt, setOpt] = useState<Options>({ numbered: false, courier: false, courierText: DEFAULT_COURIER, naming: 'customer', missing: false, total: false, opening: '' });
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const s = loadSettings();
    setOpt((o) => ({ ...o, ...(s.courierText ? { courierText: s.courierText } : {}), ...(typeof s.numbered === 'boolean' ? { numbered: s.numbered } : {}), ...(s.naming ? { naming: s.naming } : {}) }));
  }, []);
  const setOption = <K extends keyof Options>(k: K, v: Options[K]) => {
    setOpt((o) => {
      const next = { ...o, [k]: v };
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ courierText: next.courierText, numbered: next.numbered, naming: next.naming })); } catch { /* ignore */ }
      return next;
    });
  };

  async function check() {
    setErr(''); setBusy(true); setCopied(false);
    try {
      const r = await fetch('/reply-match', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const data = (await r.json()) as MessageResult;
      setRes(data);
      setPicks(data.lines.map((l) => ({ include: l.status === 'found', cand: 0, copy: 0 })));
      setOpt((o) => ({ ...o, courier: data.delivery }));
    } catch {
      setErr('הבדיקה במלאי לא הצליחה. נסו שוב.');
    } finally {
      setBusy(false);
    }
  }

  const setPick = (i: number, p: Partial<Pick>) => setPicks((ps) => ps.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const composed = useMemo(() => {
    if (!res) return '';
    const out: string[] = [];
    const missing: string[] = [];
    let sum = 0, unpriced = false;
    res.lines.forEach((l, i) => {
      const p = picks[i];
      const b = p ? l.candidates[p.cand]?.book : undefined;
      if (p?.include && b && b.inStock) {
        const price = b.copies[p.copy]?.price ?? b.copies[0]?.price ?? 0;
        const name = opt.naming === 'catalog' ? bookLabel(b) : l.display;
        if (hasPrice(price)) sum += price; else unpriced = true;
        out.push(`${opt.numbered ? `${out.length + 1}. ` : ''}${name} ${hasPrice(price) ? priceText(price) : '(מחיר בבדיקה)'}`);
      } else if (l.status !== 'skip') {
        missing.push(l.display);
      }
    });
    const parts: string[] = [];
    if (opt.opening.trim()) parts.push(opt.opening.trim());
    if (out.length) parts.push(out.join('\n'));
    else parts.push('לצערי הספרים שביקשת לא נמצאים כרגע במלאי.');
    if (opt.total && out.length > 1 && sum > 0) parts.push(`סך הכול ${priceText(sum)} ש"ח${unpriced ? ' (בלי הספרים שמחירם בבדיקה)' : ''}`);
    if (opt.missing && out.length && missing.length) parts.push(`אין כרגע במלאי:\n${missing.join('\n')}`);
    if (opt.courier && opt.courierText.trim()) parts.push(opt.courierText.trim());
    return parts.join('\n');
  }, [res, picks, opt]);

  useEffect(() => { setDraft(composed); setCopied(false); }, [composed]);

  async function copy() {
    try { await navigator.clipboard.writeText(draft); setCopied(true); } catch { setCopied(false); }
  }

  const counts = res ? res.lines.reduce<Record<string, number>>((m, l) => ({ ...m, [l.status]: (m[l.status] || 0) + 1 }), {}) : {};
  const chosen = picks.filter((p, i) => p.include && res?.lines[i]?.candidates[p.cand]?.book.inStock).length;

  return (
    <div className="stack reply-draft">
      <label className="field">ההודעה מהלקוח
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8}
          placeholder="הדביקו כאן את ההודעה מווטסאפ. כל שורה נבדקת כספר." />
      </label>
      <div className="rd-row">
        <button className="btn" type="button" onClick={check} disabled={busy || !text.trim()}>{busy ? 'בודק…' : 'בדיקה במלאי'}</button>
        {res && <button className="btn ghost" type="button" onClick={() => { setText(''); setRes(null); setPicks([]); }}>הודעה חדשה</button>}
      </div>
      {err && <p className="msg err" role="alert">{err}</p>}

      {res && (
        <>
          <p className="rd-summary">
            {res.lines.length === 0 ? 'לא נמצאו שורות לבדיקה.'
              : `${counts.found || 0} במלאי · ${counts.maybe || 0} לבדיקה · ${counts.out || 0} נמכרו · ${counts.none || 0} לא נמצאו`}
          </p>
          <ol className="rd-lines">
            {res.lines.map((l, i) => {
              const p = picks[i] ?? { include: false, cand: 0, copy: 0 };
              const c = l.candidates[p.cand];
              const b = c?.book;
              const canInclude = !!b && b.inStock;
              return (
                <li key={i} className={`rd-line rd-${l.status}`}>
                  <div className="rd-head">
                    <label className="rd-check">
                      <input type="checkbox" checked={p.include && canInclude} disabled={!canInclude}
                        onChange={(e) => setPick(i, { include: e.target.checked })} />
                      <span className="rd-asked">{l.display || l.line}</span>
                    </label>
                    <span className={`rd-badge rd-b-${b && !b.inStock && l.status !== 'skip' ? 'out' : l.status}`}>
                      {b && l.status !== 'skip' ? (b.inStock ? (l.status === 'maybe' ? 'לבדיקה' : 'במלאי') : 'נמכר') : STATUS_LABEL[l.status]}
                    </span>
                  </div>
                  {l.candidates.length > 0 && (
                    <div className="rd-match">
                      <select value={p.cand} aria-label="הספר באתר"
                        onChange={(e) => {
                          const k = Number(e.target.value);
                          setPick(i, { cand: k, copy: 0, include: !!l.candidates[k]?.book.inStock });
                        }}>
                        {l.candidates.map((x, k) => (
                          <option key={x.book.id} value={k}>
                            {bookLabel(x.book)} · {x.book.inStock ? (hasPrice(x.book.copies[0]?.price ?? 0) ? `${priceText(x.book.copies[0].price)} ש"ח` : 'מחיר בבדיקה') : 'לא במלאי'}
                          </option>
                        ))}
                      </select>
                      {b && b.inStock && b.copies.length > 1 && (
                        <select value={p.copy} aria-label="עותק" onChange={(e) => setPick(i, { copy: Number(e.target.value) })}>
                          {b.copies.map((x, k) => (
                            <option key={k} value={k}>{x.condition || 'בלי מצב'} · {hasPrice(x.price) ? `${priceText(x.price)} ש"ח` : 'מחיר בבדיקה'}</option>
                          ))}
                        </select>
                      )}
                      {b && b.copies.length === 1 && b.inStock && b.copies[0].condition && <span className="rd-cond">{b.copies[0].condition}</span>}
                      {b && <a className="rd-open" href={b.path} target="_blank" rel="noreferrer">לדף הספר</a>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>

          <fieldset className="rd-options">
            <legend>אפשרויות לתשובה</legend>
            <label><input type="checkbox" checked={opt.numbered} onChange={(e) => setOption('numbered', e.target.checked)} /> מספור</label>
            <label><input type="checkbox" checked={opt.naming === 'catalog'} onChange={(e) => setOption('naming', e.target.checked ? 'catalog' : 'customer')} /> שמות הספרים כמו באתר, עם הסופר</label>
            <label><input type="checkbox" checked={opt.total} onChange={(e) => setOption('total', e.target.checked)} /> סכום כולל</label>
            <label><input type="checkbox" checked={opt.missing} onChange={(e) => setOption('missing', e.target.checked)} /> לציין מה אין במלאי</label>
            <label><input type="checkbox" checked={opt.courier} onChange={(e) => setOption('courier', e.target.checked)} /> שורת משלוח:</label>
            <input className="rd-courier" value={opt.courierText} onChange={(e) => setOption('courierText', e.target.value)} aria-label="נוסח שורת המשלוח" />
            <label className="rd-opening">שורת פתיחה (לא חובה)
              <input value={opt.opening} onChange={(e) => setOption('opening', e.target.value)} placeholder="למשל: יש" />
            </label>
          </fieldset>

          <label className="field">התשובה ({chosen} ספרים)
            <textarea value={draft} onChange={(e) => { setDraft(e.target.value); setCopied(false); }} rows={Math.min(18, Math.max(5, draft.split('\n').length + 1))} />
          </label>
          <div className="rd-row">
            <button className="btn" type="button" onClick={copy} disabled={!draft.trim()}>{copied ? 'הועתק' : 'העתקת התשובה'}</button>
            <a className="btn ghost" href={`https://wa.me/?text=${encodeURIComponent(draft)}`} target="_blank" rel="noreferrer">פתיחה בווטסאפ</a>
          </div>
          <p className="rd-note">שינוי בבחירות למעלה בונה את התשובה מחדש ומוחק שינויים ידניים בה.</p>
        </>
      )}
    </div>
  );
}
