'use client';

// The covers staff saved from their own photos: date, book, the cover, and the photo it was cut from.
import { useCallback, useEffect, useState } from 'react';
import { fetchCoverLog, type CoverLogEntry } from '@/lib/coverLog';
import { MediaLightbox } from '@/components/MediaViewer';

const when = (iso: string) => new Date(iso).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function CoverLog({ version }: { version: number }) {
  const [rows, setRows] = useState<CoverLogEntry[] | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<{ url: string; name: string } | null>(null);

  const load = useCallback(() => {
    setError('');
    fetchCoverLog().then(setRows).catch((e) => {
      setRows([]);
      setError(/cover_log|relation|schema cache/i.test(String(e?.message)) ? 'missing' : 'failed');
    });
  }, []);
  useEffect(load, [load, version]);

  return (
    <section className="panel stack">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>כריכות שנוספו מתמונות</h2>
        <button className="btn ghost" type="button" onClick={load}>רענון</button>
      </div>
      {error === 'missing' && <p className="msg err" style={{ margin: 0 }}>המעקב עדיין לא הופעל: צריך להריץ פעם אחת את הקובץ supabase/cover_log.sql בעורך השאילתות של Supabase.</p>}
      {error === 'failed' && <p className="msg err" style={{ margin: 0 }}>טעינת הרשימה נכשלה. נסו לרענן.</p>}
      {rows === null && <p className="status" style={{ textAlign: 'start' }}>טוען…</p>}
      {rows && !rows.length && !error && <p className="muted" style={{ margin: 0 }}>עדיין לא נשמרו כריכות מתמונות.</p>}
      {rows && rows.length > 0 && (
        <ul className="cover-log">
          {rows.map((r) => (
            <li key={r.id}>
              <span className="cover-log-date">{when(r.created_at)}</span>
              <span className="cover-log-book"><b>{r.title}</b>{r.author ? <span className="muted"> · {r.author}</span> : null}</span>
              <span className="cover-log-pics">
                {r.coverUrl
                  ? <button type="button" onClick={() => setView({ url: r.coverUrl!, name: `הכריכה: ${r.title}` })} aria-label={`הגדלת הכריכה של ${r.title}`}><img src={r.coverUrl} alt="" /></button>
                  : <span className="muted">אין כריכה</span>}
                {r.photoUrl
                  ? <button type="button" onClick={() => setView({ url: r.photoUrl!, name: `תמונת המקור: ${r.title}` })} aria-label={`תמונת המקור של ${r.title}`}><img src={r.photoUrl} alt="" /></button>
                  : <span className="muted">אין תמונת מקור</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {view && <MediaLightbox media={[{ url: view.url, kind: 'image', name: view.name }]} start={0} onClose={() => setView(null)} />}
    </section>
  );
}
