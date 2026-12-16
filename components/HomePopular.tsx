// Home page: the books grid with price. Staff choose books and their order in the
// "ספרים בדף הבית" tab; the rest is filled with popular books in stock that have a cover.
import Link from 'next/link';
import QuickAdd from './QuickAdd';
import { getCatalog, type Book } from '@/lib/server-catalog';
import { fetchHomeBooks, homeBooks } from '@/lib/server-homeBooks';
import { formatPrice } from '@/lib/inventory';
import './HomeRecommendations.css';
import './HomePopular.css';

export default async function HomePopular() {
  let books: Book[] = [];
  try {
    const [c, settings] = await Promise.all([getCatalog(), fetchHomeBooks()]);
    if (!c) return null;
    const { chosen, auto } = await homeBooks(c, settings);
    books = [...chosen, ...auto];
  } catch { return null; }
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
                {b.cover
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={b.cover} alt={`כריכת ${b.title}`} loading="lazy" decoding="async" />
                  : <div className="no-cover" aria-hidden="true">אין תמונה זמינה</div>}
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
