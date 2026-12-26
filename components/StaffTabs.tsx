'use client';

// Staff pages: each tab has its own address, so the browser's back and forward work.
// Adding a tab: add it to Section, PATHS, BANNERS, useSection, the tab row and the switch below,
// and create app/admin/<name>/page.tsx (returning null).
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import BookEditor from '@/components/BookEditor';
import CoverImporter from '@/components/CoverImporter';
import SimaniaTab from '@/components/SimaniaTab';
import SimaniaSync from '@/components/SimaniaSync';
import SearchStats from '@/components/SearchStats';
import RecommendationsAdmin from '@/components/RecommendationsAdmin';
import BackupTab from '@/components/BackupTab';
import SimaniaAddTab from '@/components/SimaniaAddTab';
import ScanPhotosCheck from '@/components/ScanPhotosCheck';
import ScanLog from '@/components/ScanLog';
import MissingCovers from '@/components/MissingCovers';
import HomeBooksAdmin from '@/components/HomeBooksAdmin';
import ReplyDraft from '@/components/ReplyDraft';

export type Section = 'upload' | 'edit' | 'covers' | 'simania' | 'searches' | 'recommendations' | 'backup' | 'simania-add' | 'missing' | 'home-books' | 'reply';

const PATHS: Record<Section, string> = {
  upload: '/admin/upload', edit: '/admin/edit-books', covers: '/admin', simania: '/admin/simania',
  searches: '/admin/searches', recommendations: '/admin/recommendations', backup: '/admin/backup',
  'simania-add': '/admin/simania-add', missing: '/admin/missing-covers',
  'home-books': '/admin/home-books',
  reply: '/admin/reply',
};
export const BANNERS: Record<Section, [string, string]> = {
  upload: ['עדכון מלאי מקובץ', 'העלאת קובץ מלאי בפורמט CSV'],
  edit: ['עריכת ספרים', 'קטגוריות וכריכה לכל ספר'],
  covers: ['ייבוא כריכות', 'כריכות מגוגל ספרים, בדיקה ותיקון'],
  simania: ['עדכון מלאי סימניה', 'קריאת המלאי של החנות בסימניה ועדכון האתר'],
  searches: ['חיפושים באתר', 'מה מבקרים מחפשים, ומה חיפשו ולא מצאו'],
  recommendations: ['המלצות', 'סרטונים מפייסבוק והספרים שמופיעים בהם'],
  backup: ['גיבוי', 'הורדת הנתונים והכריכות למחשב'],
  missing: ['כריכות חסרות', 'ספרים במלאי בלי כריכה באתר, מהפופולרי ביותר'],
  'home-books': ['ספרים בדף הבית', 'אילו ספרים מוצגים בכניסה לאתר, ובאיזה סדר'],
  reply: ['תשובה ללקוח', 'בדיקת ספרים שלקוח שאל עליהם מול המלאי, ותשובה מוכנה לשליחה'],
  'simania-add': ['כריכה מתוך תמונה', 'זיהוי ספרים וכריכות מתמונה או סרטון, שמירת הכריכות באתר והוספה לסימניה'],
};

export function useSection(): Section {
  const p = (usePathname() || '').replace(/\/$/, '');
  if (p.endsWith('/upload')) return 'upload';
  if (p.endsWith('/edit-books')) return 'edit';
  if (p.endsWith('/covers')) return 'covers';
  if (p.endsWith('/simania-add')) return 'simania-add';
  if (p.endsWith('/missing-covers')) return 'missing';
  if (p.endsWith('/home-books')) return 'home-books';
  if (p.endsWith('/reply')) return 'reply';
  if (p.endsWith('/simania')) return 'simania';
  if (p.endsWith('/searches')) return 'searches';
  if (p.endsWith('/recommendations')) return 'recommendations';
  if (p.endsWith('/backup')) return 'backup';
  return 'covers'; // the staff area opens on cover import
}

export default function StaffTabs({ section, uploader }: { section: Section; uploader: React.ReactNode }) {
  const router = useRouter();
  const openKey = useSearchParams().get('book');
  const tab = (s: Section, label: string) => (
    <Link href={PATHS[s]} role="tab" className="chip" aria-selected={section === s}>{label}</Link>
  );
  return (
    <>
      <div className="chips" role="tablist" style={{ justifyContent: 'flex-start', margin: 0 }}>
        {tab('reply', 'תשובה ללקוח')}
        {tab('covers', 'ייבוא כריכות')}
        {tab('missing', 'כריכות חסרות')}
        {tab('simania-add', 'כריכה מתוך תמונה')}
        {tab('simania', 'עדכון מלאי סימניה')}
        {tab('upload', 'עדכון מלאי מקובץ')}
        {tab('searches', 'חיפושים באתר')}
        {tab('edit', 'עריכת ספרים')}
        {tab('home-books', 'ספרים בדף הבית')}
        {tab('recommendations', 'המלצות')}
        {tab('backup', 'גיבוי')}
      </div>
      {section === 'upload' ? uploader
        : section === 'simania' ? <><SimaniaSync /><SimaniaTab /></>
        : section === 'simania-add' ? <><SimaniaAddTab /><ScanPhotosCheck /><ScanLog /></>
        : section === 'missing' ? <MissingCovers />
        : section === 'searches' ? <SearchStats />
        : section === 'home-books' ? <HomeBooksAdmin />
        : section === 'reply' ? <ReplyDraft />
        : section === 'recommendations' ? <RecommendationsAdmin />
        : section === 'backup' ? <BackupTab />
        : section === 'edit' ? <BookEditor key={openKey ?? 'all'} initialKey={openKey} />
        : <CoverImporter onOpenBook={(k) => router.push(`${PATHS.edit}?book=${encodeURIComponent(k)}`)} />}
    </>
  );
}
