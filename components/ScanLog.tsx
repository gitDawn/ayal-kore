'use client';

// The log of Google's answers to the photo scans: every request to Gemini, how long it took and what came back,
// so staff can see why the strong model was not available (overload, quota, no answer). Read from the private
// imports bucket (scan-log/<day>/), the last three days.
import { Fragment, useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

interface Call { at: string; model: string; think: string; ms: number; status: number | null; ok: boolean; books?: number; error?: string; timeout?: boolean }
interface Entry { id: string; at: string; mode: string; photos: number; ms: number; ok: boolean; error?: string; model?: string; books?: number; fallback?: boolean; calls: Call[] }

const BUCKET = 'imports';
const time = (iso: string) => new Date(iso).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const secs = (ms: number) => `${Math.round(ms / 100) / 10} שנ׳`;
const MODES: Record<string, string> = { background: 'ברקע, מודל חזק', fast: 'מהיר', video: 'סרטון' };

/** What Google answered, in plain words. */
function answer(c: Call): string {
  if (c.ok) return `תקין, ${c.books ?? 0} ספרים`;
  if (c.timeout) return 'אין תשובה עד מגבלת הזמן';
  if (c.status === 503 || /overload|high demand|unavailable/i.test(c.error || '')) return 'עומס אצל גוגל';
  if (c.status === 429 || /quota|rate|exhausted/i.test(c.error || '')) return 'מכסה נגמרה';
  if (/cancel/i.test(c.error || '')) return 'בוטל, כי בקשה אחרת כבר ענתה';
  return 'שגיאה';
}

export default function ScanLog() {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const days = [0, 1, 2].map((d) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10));
      const names: string[] = [];
      for (const day of days) {
        const { data, error } = await supabase().storage.from(BUCKET).list(`scan-log/${day}`, { sortBy: { column: 'name', order: 'desc' }, limit: 100 });
        if (error) throw error;
        for (const f of data ?? []) if (f.name.endsWith('.json')) names.push(`scan-log/${day}/${f.name}`);
      }
      const latest = names.slice(0, 40);
      const got = await Promise.all(latest.map(async (n) => {
        const { data } = await supabase().storage.from(BUCKET).download(n);
        try { return data ? (JSON.parse(await data.text()) as Entry) : null; } catch { return null; }
      }));
      setRows(got.filter((e): e is Entry => !!e && Array.isArray(e.calls)).sort((a, b) => b.at.localeCompare(a.at)));
    } catch {
      setRows([]);
      setError('failed');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const all = (rows ?? []).flatMap((r) => r.calls);
  const count = (label: string) => all.filter((c) => answer(c) === label).length;
  const ok = all.filter((c) => c.ok).length;

  return (
    <section className="panel stack">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>יומן התשובות של גוגל</h2>
        <button className="btn ghost" type="button" onClick={() => void load()}>רענון</button>
      </div>
      <p className="muted" style={{ margin: 0 }}>כל סריקת תמונה נרשמת כאן עם כל בקשה שנשלחה לגוגל, כמה זמן לקחה ומה חזר. שלושת הימים האחרונים.</p>
      {error && <p className="msg err" style={{ margin: 0 }}>טעינת היומן נכשלה. נסו לרענן.</p>}
      {rows === null && <p className="status" style={{ textAlign: 'start' }}>טוען…</p>}
      {rows && !rows.length && !error && <p className="muted" style={{ margin: 0 }}>עדיין אין סריקות ביומן.</p>}
      {all.length > 0 && (
        <p style={{ margin: 0 }}>
          {all.length} בקשות: {ok} תקינות, {count('עומס אצל גוגל')} עומס אצל גוגל, {count('מכסה נגמרה')} מכסה נגמרה,
          {' '}{count('אין תשובה עד מגבלת הזמן')} בלי תשובה, {count('בוטל, כי בקשה אחרת כבר ענתה')} בוטלו כי בקשה אחרת ענתה.
        </p>
      )}
      {rows && rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="scan-log" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: 'start' }}>
                <th>מתי</th><th>סוג</th><th>תוצאה</th><th>זמן</th><th>בקשות</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                  <tr style={{ borderTop: '1px solid #ddd' }}>
                    <td>{time(r.at)}</td>
                    <td>{MODES[r.mode] || r.mode}</td>
                    <td>{r.ok ? `${r.books ?? 0} ספרים${r.fallback ? ', במודל המהיר כגיבוי' : ''}` : `נכשלה (${r.error === 'busy' ? 'גוגל עמוס או לא ענה' : r.error})`}</td>
                    <td>{secs(r.ms)}</td>
                    <td>{r.calls.length}</td>
                    <td><button className="btn ghost" type="button" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'הסתרה' : 'פירוט'}</button></td>
                  </tr>
                  {open === r.id && (
                    <tr>
                      <td colSpan={6}>
                        <ol style={{ margin: '4px 0 8px', paddingInlineStart: 20 }}>
                          {r.calls.map((c, i) => (
                            <li key={i}>
                              {time(c.at)} · <span dir="ltr">{c.model}</span> · {secs(c.ms)} · {answer(c)}
                              {c.status ? <> · קוד {c.status}</> : null}
                              {c.error && !c.ok ? <div className="muted" dir="ltr" style={{ fontSize: 12 }}>{c.error}</div> : null}
                            </li>
                          ))}
                        </ol>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
