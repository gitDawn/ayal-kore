'use client';

// The staff's own photos and videos, shown on the "add to Simania" page so they can check the
// recognition: a strip of thumbnails, and a large viewer (images enlarged, videos played).
import { useEffect, useMemo, useRef, useState } from 'react';
import './MediaViewer.css';

export interface Media { url: string; kind: 'image' | 'video'; name: string; }

/** Local preview addresses for picked files, released when the files change. */
export function useMediaUrls(files: File[]): Media[] {
  const media = useMemo(
    () => files.map((f) => ({ url: URL.createObjectURL(f), kind: f.type.startsWith('video/') ? 'video' as const : 'image' as const, name: f.name })),
    [files],
  );
  useEffect(() => () => media.forEach((m) => URL.revokeObjectURL(m.url)), [media]);
  return media;
}

export function MediaStrip({ media }: { media: Media[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!media.length) return null;
  return (
    <>
      <ul className="media-strip" aria-label="התמונות והסרטונים שנבחרו">
        {media.map((m, i) => (
          <li key={m.url}>
            <button type="button" className="media-thumb" onClick={() => setOpen(i)}
              aria-label={m.kind === 'video' ? `ניגון הסרטון ${m.name}` : `הגדלת התמונה ${m.name}`}>
              {m.kind === 'video'
                ? <><video src={`${m.url}#t=0.5`} muted playsInline preload="metadata" /><span className="media-play" aria-hidden="true">▶</span></>
                // eslint-disable-next-line @next/next/no-img-element
                : <img src={m.url} alt="" />}
            </button>
          </li>
        ))}
      </ul>
      {open !== null && <MediaLightbox media={media} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** A large view of one item, with previous and next when there are several. */
export function MediaLightbox({ media, start, onClose }: { media: Media[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const many = media.length > 1;
  const go = (d: number) => setI((x) => (x + d + media.length) % media.length);

  useEffect(() => {
    opener.current = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      // Right to left: the right arrow goes to the previous item.
      else if (many && e.key === 'ArrowLeft') go(1);
      else if (many && e.key === 'ArrowRight') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      (opener.current as HTMLElement | null)?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const m = media[i];
  return (
    <div className="media-box" role="dialog" aria-modal="true" aria-label={m.name} onClick={onClose}>
      <div className="media-stage" onClick={(e) => e.stopPropagation()}>
        {m.kind === 'video'
          ? <video key={m.url} src={m.url} controls autoPlay playsInline />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={m.url} alt={m.name} />}
        <div className="media-bar">
          {many && <button type="button" onClick={() => go(-1)} aria-label="הקודם">→</button>}
          <span>{many ? `${i + 1} מתוך ${media.length}` : ''}</span>
          {many && <button type="button" onClick={() => go(1)} aria-label="הבא">←</button>}
        </div>
      </div>
      <button ref={closeRef} type="button" className="media-close" onClick={onClose} aria-label="סגירה">×</button>
    </div>
  );
}
