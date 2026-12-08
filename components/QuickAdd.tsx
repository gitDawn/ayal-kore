'use client';

// A small round "+" next to a book's price: adds its cheapest copy to the reading list without opening the book.
import { itemId, toggleItem, useReadingList } from '@/lib/readingList';
import type { BookRow } from '@/lib/inventory';
import './QuickAdd.css';

export default function QuickAdd({ row, title }: { row: BookRow; title: string }) {
  const on = useReadingList().some((i) => i.id === itemId(row));
  const label = on ? `הסרת ${title} מרשימת הקריאה` : `הוספת ${title} לרשימת הקריאה`;
  return (
    <button type="button" className={`quick-add${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} title={label}
      onClick={() => toggleItem(row)}>
      <span aria-hidden="true">{on ? '✓' : '+'}</span>
    </button>
  );
}
