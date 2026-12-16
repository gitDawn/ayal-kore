'use client';

// Staff check of the cover scan: each photo with a numbered box on every cover the recognition found,
// the book read in each box and its match on the site, before the photos are merged into one list.
// It shows the last photo scan of the add tab (sent by scanImages as a window event).
import { useEffect, useState } from 'react';
import { SCAN_PHOTOS_EVENT, type ScanPhoto } from '@/lib/videoFrames';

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
  return (
    <section className="panel stack">
      <details>
        <summary><strong>איפה זוהה כל ספר בכל תמונה (לבדיקה)</strong></summary>
        <p className="sub">כך הזיהוי ראה כל תמונה בסריקה האחרונה, לפני שהתמונות אוחדו לרשימה אחת. ירוק: נמצא באתר במלאי. אדום: חדש או לא במלאי. ספר בלי מלבן זוהה בלי מיקום כריכה.</p>
        {photos.map((p, i) => {
          const url = urls[p.name];
          const k = Math.max(p.width, p.height);
          return (
            <div key={i} className="stack" style={{ marginBottom: 24 }}>
              <h3 style={{ margin: 0 }}>תמונה {i + 1}: {p.name}</h3>
              {url && (
                <svg viewBox={`0 0 ${p.width} ${p.height}`} style={{ width: '100%', maxWidth: 520, height: 'auto' }} role="img" aria-label={`התמונה ${p.name} עם מלבן על כל כריכה שזוהתה`}>
                  <image href={url} x="0" y="0" width={p.width} height={p.height} />
                  {p.books.map((b, j) => b.box && (
                    <g key={j}>
                      <rect x={b.box[0]} y={b.box[1]} width={b.box[2] - b.box[0]} height={b.box[3] - b.box[1]} fill="none"
                        stroke={b.match && b.match.score >= 0.75 && b.match.inStock ? '#2e7d32' : '#e0413a'} strokeWidth={k / 250} />
                      <rect x={b.box[0]} y={b.box[1]} width={k / 22} height={k / 28} fill="#000" opacity="0.75" />
                      <text x={b.box[0] + k / 44} y={b.box[1] + k / 38} fill="#fff" fontSize={k / 40} textAnchor="middle">{j + 1}</text>
                    </g>
                  ))}
                </svg>
              )}
              <ol style={{ margin: 0 }}>
                {p.books.map((b, j) => (
                  <li key={j}>
                    <strong>{b.title}</strong>{b.author ? `, ${b.author}` : ''}{b.copies > 1 ? ` (${b.copies} עותקים)` : ''}
                    {b.box ? '' : ' (בלי מלבן)'}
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
