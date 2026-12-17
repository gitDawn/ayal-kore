'use client';

// The cover scan's photos with every book it found marked on them: a box around each copy (spine or cover)
// with the number and title of the book read there, and its match on the site, before the photos are merged.
// It shows the last photo scan of the add tab (sent by scanImages as a window event).
import { useEffect, useState } from 'react';
import { SCAN_PHOTOS_EVENT, type ScanPhoto } from '@/lib/videoFrames';

const inStock = (b: ScanPhoto['books'][number]) => !!b.match && b.match.score >= 0.75 && b.match.inStock;

export default function ScanPhotosCheck() {
  const [photos, setPhotos] = useState<ScanPhoto[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let made: string[] = [];
    const on = (e: Event) => {
      const { photos, files } = (e as CustomEvent<{ photos: ScanPhoto[]; files: File[] }>).detail;
      made.forEach((u) => URL.revokeObjectURL(u));
      const map: Record<string, string> = {};
      for (const f of files) map[f.name] = URL.createObjectURL(f);
      made = Object.values(map);
      setUrls(map);
      setPhotos(photos);
    };
    window.addEventListener(SCAN_PHOTOS_EVENT, on);
    return () => { window.removeEventListener(SCAN_PHOTOS_EVENT, on); made.forEach((u) => URL.revokeObjectURL(u)); };
  }, []);
  if (!photos.length) return null;
  const marked = photos.some((p) => p.books.some((b) => b.boxes?.length));
  return (
    <section className="panel stack">
      <details open={marked}>
        <summary><strong>הספרים שזוהו בכל תמונה</strong></summary>
        <p className="sub">כל ספר שזוהה מסומן במלבן עם המספר, שם הספר והמחבר שנקראו בו. ירוק: נמצא באתר במלאי. אדום: חדש או לא במלאי. ספר שזוהה בלי מיקום מופיע ברשימה עם "בלי מלבן".</p>
        {photos.map((p, i) => {
          const url = urls[p.name];
          const k = Math.max(p.width, p.height);
          return (
            <div key={i} className="stack" style={{ marginBottom: 24 }}>
              <h3 style={{ margin: 0 }}>תמונה {i + 1}: {p.name}</h3>
              {url && (
                <svg viewBox={`0 0 ${p.width} ${p.height}`} style={{ width: '100%', maxWidth: 720, height: 'auto' }} role="img" aria-label={`התמונה ${p.name} עם מלבן על כל ספר שזוהה`}>
                  <image href={url} x="0" y="0" width={p.width} height={p.height} />
                  {p.books.flatMap((b, j) => (b.boxes ?? []).map((r, n) => {
                    const color = inStock(b) ? '#2e7d32' : '#e0413a';
                    const fs = Math.max(k / 90, Math.min(k / 45, (r[3] - r[1]) * 0.55));
                    const label = `${j + 1}. ${b.title}${b.author ? `, ${b.author}` : ''}`;
                    const lw = Math.min(r[2] - r[0], label.length * fs * 0.56 + fs);
                    return (
                      <g key={`${j}-${n}`}>
                        <rect x={r[0]} y={r[1]} width={r[2] - r[0]} height={r[3] - r[1]} fill="none" stroke={color} strokeWidth={k / 300} />
                        <rect x={r[2] - lw} y={r[1]} width={lw} height={fs * 1.3} fill={color} opacity="0.85" />
                        <text x={r[2] - fs / 2} y={r[1] + fs * 1.02} fill="#fff" fontSize={fs} fontWeight="bold" direction="rtl" textAnchor="start">{label}</text>
                      </g>
                    );
                  }))}
                </svg>
              )}
              <ol style={{ margin: 0 }}>
                {p.books.map((b, j) => (
                  <li key={j}>
                    <strong>{b.title}</strong>{b.author ? `, ${b.author}` : ''}{b.copies > 1 ? ` (${b.copies} עותקים)` : ''}
                    {b.boxes?.length ? '' : ' (בלי מלבן)'}
                    {' : '}
                    {b.match && b.match.score >= 0.75 ? `באתר: ${b.match.title}${b.match.inStock ? '' : ' (לא במלאי)'}` : 'לא נמצא באתר'}
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
        <label className="stack">
          <span className="muted">התוצאה הגולמית, להעתקה:</span>
          <textarea readOnly rows={6} dir="ltr" value={JSON.stringify(photos)} onFocus={(e: { currentTarget: HTMLTextAreaElement }) => e.currentTarget.select()} />
        </label>
      </details>
    </section>
  );
}
