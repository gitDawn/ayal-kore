import type { Book } from './server-catalog';
import type { BookHit } from './recommendations';

/** A book as the staff pickers show it. */
export const bookHit = (b: Book): BookHit => ({
  id: b.id, path: b.path, title: b.title, author: b.author,
  price: b.copies[0]?.price ?? 0, condition: b.copies[0]?.condition ?? '', copies: b.copies.length, cover: b.cover, inStock: b.inStock,
});
