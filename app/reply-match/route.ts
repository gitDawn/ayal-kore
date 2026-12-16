// Stock check for the staff reply tab: the customer's message in, each line's matching books out.
// Reads the same public catalog as the search page, so it shows nothing that isn't public already.
import { getCatalog, type Catalog } from '@/lib/server-catalog';
import { buildIndex, matchMessage, type MatchIndex } from '@/lib/replyMatch';

export const dynamic = 'force-dynamic';

const MAX = 12000;
const indexes = new WeakMap<Catalog, MatchIndex>();

async function run(text: string): Promise<Response> {
  if (!text.trim()) return Response.json({ lines: [], delivery: false });
  const c = await getCatalog();
  if (!c) return Response.json({ error: 'catalog' }, { status: 503 });
  let index = indexes.get(c);
  if (!index) {
    index = buildIndex(c.books.map((b) => ({
      id: b.id, path: b.path, title: b.title, author: b.author, publisher: b.publisher, year: b.year,
      inStock: b.inStock, copies: b.copies.map((x) => ({ condition: x.condition, price: x.price })),
    })));
    indexes.set(c, index);
  }
  return Response.json({ ...matchMessage(index, text.slice(0, MAX)), updatedAt: c.updatedAt });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { text?: unknown } | null;
  return run(typeof body?.text === 'string' ? body.text : '');
}

export async function GET(req: Request) {
  return run(new URL(req.url).searchParams.get('text') || '');
}
