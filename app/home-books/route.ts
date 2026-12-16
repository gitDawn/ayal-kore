// For the staff tab that arranges the home page's books grid: the saved settings, the chosen books
// (with whether each is in stock) and the books that may fill the grid automatically, in order.
import { getCatalog, type Book } from '@/lib/server-catalog';
import { bookHit } from '@/lib/bookHit';
import { HOME_SHOW } from '@/lib/homeBooks';
import { autoCandidates, fetchHomeBooks } from '@/lib/server-homeBooks';

export const dynamic = 'force-dynamic';

export async function GET() {
  const c = await getCatalog();
  if (!c) return Response.json({ error: 'catalog' }, { status: 503 });
  const settings = await fetchHomeBooks();
  const pinned = settings.pinned.map((id) => c.byId.get(id)).filter((b): b is Book => !!b);
  const hidden = settings.hidden.map((id) => c.byId.get(id)).filter((b): b is Book => !!b);
  const candidates = await autoCandidates(c, HOME_SHOW + settings.pinned.length + settings.hidden.length + 30);
  return Response.json(
    { settings, show: HOME_SHOW, pinned: pinned.map(bookHit), hidden: hidden.map(bookHit), candidates: candidates.map(bookHit) },
    { headers: { 'cache-control': 'no-store' } },
  );
}
