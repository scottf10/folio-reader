import { useEffect, useRef } from 'react';
import type { Book, TocItem } from '../epub/parse';

export function TocPanel({ book, current, onPick }: { book: Book; current: number; onPick: (item: TocItem) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('.toc-item.current')?.scrollIntoView({ block: 'center' });
  }, []);

  // The current chapter is the last entry whose spine index is at or before the reading position.
  const flat: { item: TocItem; depth: number }[] = [];
  const walk = (items: TocItem[], depth: number) =>
    items.forEach((item) => {
      flat.push({ item, depth });
      walk(item.children, depth + 1);
    });
  walk(book.toc, 0);
  let currentIdx = -1;
  flat.forEach((f, i) => {
    if (f.item.spineIndex >= 0 && f.item.spineIndex <= current) currentIdx = i;
  });

  return (
    <aside className="sheet toc" role="dialog" aria-label="Contents">
      <div className="sheet-head">
        {book.coverUrl && <img src={book.coverUrl} alt="" className="toc-cover" />}
        <div>
          <div className="toc-title">{book.title}</div>
          <div className="toc-author">{book.author}</div>
        </div>
      </div>
      <div className="toc-list" ref={listRef}>
        {flat.map(({ item, depth }, i) => (
          <button
            key={i}
            className={`toc-item ${i === currentIdx ? 'current' : ''}`}
            style={{ paddingLeft: 20 + depth * 18 }}
            disabled={item.spineIndex < 0}
            onClick={() => onPick(item)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </aside>
  );
}
