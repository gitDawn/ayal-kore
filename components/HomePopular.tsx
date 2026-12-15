// Home page: popular books in stock, only those with a cover, as a grid with price.
import Link from 'next/link';
import QuickAdd from './QuickAdd';
import { getCatalog, type Book } from '@/lib/server-catalog';
import { fetchPopularKeys } from '@/lib/popular';
import { formatPrice } from '@/lib/inventory';
import './HomeRecommendations.css';
import './HomePopular.css';

const SHOW = 18;

export default async function HomePopular() {
  let c: Awaited<ReturnType<typeof getCatalog>> = null;
  let keys: string[] = [];
  try { [c, keys] = await Promise.all([getCatalog(), fetchPopularKeys()]); } catch { return null; }
  if (!c) return null;

  const byKey = new Map(c.books.map((b) => [b.key, b]));
  const ok = (b: Book | undefined): b is Book => !!b && b.inStock && !!b.cover;
  const books: Book[] = [];
  for (const k of keys) { const b = byKey.get(k); if (ok(b)) books.push(b); if (books.length >= SHOW) break; }
  if (books.length < SHOW) {
    // Not enough ranked books with a cover yet: fill with other books in stock that have one.
    const have = new Set(books.map((b) => b.key));
    for (const b of c.books) { if (ok(b) && !have.has(b.key)) books.push(b); if (books.length >= SHOW) break; }
  }
  if (!books.length) return null;

  return (
    <section className="section home-pop" aria-labelledby="home-pop-title">
      <div className="home-recs-head">
        <h2 id="home-pop-title">ספרים פופולריים</h2>
      </div>
      <ul className="home-pop-grid">
        {books.map((b) => (
          <li key={b.id}>
            <Link href={b.path} className="home-rec-book">
              <div className="book-cover">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={b.cover} alt={`כריכת ${b.title}`} loading="lazy" decoding="async" />
              </div>
              <span className="home-rec-title">{b.title}</span>
              {b.author && <span className="home-rec-author">{b.author}</span>}
            </Link>
            <div className="home-rec-bottom">
              <span className="book-price">{b.copies.length > 1 && b.copies[0].price > 0 ? 'מ־' : ''}{formatPrice(b.copies[0].price)}</span>
              {b.inStock && b.copies[0] && <QuickAdd row={b.copies[0].row} title={b.title} />}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
