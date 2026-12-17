import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, deleteAnnotation, type AnnotationRecord, type BookRecord } from './db';
import { Cover } from './Cover';
import { Icon } from './icons';
import { ColorFilter, matchesFilter, type HighlightFilter } from './ColorFilter';
import { shareMarkdown } from '../reader/exportNotes';

export interface OpenAt {
  spine: number;
  offset: number;
}

const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Every highlight and note in the library, filterable by colour, book and text. */
export function Notebook({
  books,
  onOpenAt,
  onToast,
}: {
  books: BookRecord[];
  onOpenAt: (bookId: string, at: OpenAt) => void;
  onToast: (msg: string) => void;
}) {
  const all = useLiveQuery(() => db.annotations.toArray(), []);
  const [filter, setFilter] = useState<HighlightFilter>('all');
  const [bookFilter, setBookFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<'book' | 'recent'>('book');

  const byId = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const highlights = useMemo(
    () => (all ?? []).filter((a) => a.kind === 'highlight' && byId.has(a.bookId)),
    [all, byId],
  );

  // Books that have highlights, most recently highlighted first.
  const bookList = useMemo(() => {
    const latest = new Map<string, number>();
    const counts = new Map<string, number>();
    for (const a of highlights) {
      latest.set(a.bookId, Math.max(latest.get(a.bookId) ?? 0, a.updatedAt));
      counts.set(a.bookId, (counts.get(a.bookId) ?? 0) + 1);
    }
    return [...latest.keys()]
      .sort((x, y) => latest.get(y)! - latest.get(x)!)
      .map((id) => ({ book: byId.get(id)!, count: counts.get(id)! }));
  }, [highlights, byId]);

  const inBook = bookFilter === 'all' ? highlights : highlights.filter((a) => a.bookId === bookFilter);
  const q = query.trim().toLowerCase();
  const shown = inBook.filter(
    (a) => matchesFilter(a, filter) && (!q || a.text.toLowerCase().includes(q) || a.note?.toLowerCase().includes(q)),
  );

  const groups = useMemo(() => {
    if (order === 'recent') return [{ book: null, items: [...shown].sort((a, b) => b.createdAt - a.createdAt) }];
    return bookList
      .map(({ book }) => ({
        book,
        items: shown.filter((a) => a.bookId === book.id).sort((a, b) => a.spine - b.spine || a.start - b.start),
      }))
      .filter((g) => g.items.length);
  }, [order, shown, bookList]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('Copied');
    } catch {
      onToast('Couldn’t copy');
    }
  };

  const exportShown = async () => {
    const lines = ['# Highlights & Notes', ''];
    for (const { book } of bookList) {
      const items = shown.filter((a) => a.bookId === book.id).sort((a, b) => a.spine - b.spine || a.start - b.start);
      if (!items.length) continue;
      lines.push(`## ${book.title}`, '', `*${book.author}*`, '');
      let chapter: string | undefined;
      for (const a of items) {
        if (a.chapter && a.chapter !== chapter) {
          chapter = a.chapter;
          lines.push(`### ${chapter}`, '');
        }
        lines.push(`> ${a.text.replace(/\s+/g, ' ').trim()}`, '');
        if (a.note) lines.push(`**Note:** ${a.note}`, '');
      }
    }
    const res = await shareMarkdown('Folio Highlights', lines.join('\n'));
    if (res === 'downloaded') onToast('Saved “Folio Highlights.md” to your downloads');
  };

  if (all === undefined) return null;

  if (!highlights.length)
    return (
      <section className="empty">
        <div className="empty-marks" aria-hidden="true">
          <span className="hl-yellow" />
          <span className="hl-green" />
          <span className="hl-blue" />
          <span className="hl-pink" />
          <span className="hl-purple" />
        </div>
        <h2>No highlights yet</h2>
        <p>
          In a book, press and hold a word (or drag across text with a mouse), then choose <b>Highlight</b>. Everything you
          highlight in every book is collected here.
        </p>
      </section>
    );

  return (
    <div className="notebook">
      <div className="nb-books" role="radiogroup" aria-label="Book">
        <button
          role="radio"
          aria-checked={bookFilter === 'all'}
          className={`nb-book all ${bookFilter === 'all' ? 'on' : ''}`}
          onClick={() => setBookFilter('all')}
        >
          <span className="nb-all-icon">
            <Icon name="books" size={20} />
          </span>
          <span className="nb-book-info">
            <span className="nb-book-title">All Books</span>
            <span className="nb-book-count">{highlights.length} highlights</span>
          </span>
        </button>
        {bookList.map(({ book, count }) => (
          <button
            key={book.id}
            role="radio"
            aria-checked={bookFilter === book.id}
            className={`nb-book ${bookFilter === book.id ? 'on' : ''}`}
            onClick={() => setBookFilter(book.id)}
          >
            <Cover book={book} />
            <span className="nb-book-info">
              <span className="nb-book-title">{book.title}</span>
              <span className="nb-book-count">
                {count} highlight{count === 1 ? '' : 's'}
              </span>
            </span>
          </button>
        ))}
      </div>

      <div className="nb-tools">
        <ColorFilter value={filter} onChange={setFilter} items={inBook} />
        <div className="toolbar-spacer" />
        <div className="seg small" role="group" aria-label="Order">
          <button className={order === 'book' ? 'on' : ''} onClick={() => setOrder('book')}>
            By Book
          </button>
          <button className={order === 'recent' ? 'on' : ''} onClick={() => setOrder('recent')}>
            Recent
          </button>
        </div>
      </div>
      <div className="filters nb-search">
        <div className="search">
          <Icon name="search" size={17} />
          <input
            type="search"
            placeholder="Search highlights and notes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button className="btn ghost" onClick={exportShown} disabled={!shown.length}>
          Export
        </button>
      </div>

      {!shown.length ? (
        <section className="empty small">
          <h2>Nothing matches</h2>
          <p>Try another colour or book, or clear the search.</p>
        </section>
      ) : (
        groups.map((g, i) => (
          <section key={g.book?.id ?? i} className="nb-group">
            {g.book && bookFilter === 'all' && (
              <header className="nb-group-head">
                <Cover book={g.book} />
                <div>
                  <h3>{g.book.title}</h3>
                  <p>{g.book.author}</p>
                </div>
              </header>
            )}
            <div className="nb-cards">
              {g.items.map((a) => (
                <HighlightCard
                  key={a.id}
                  a={a}
                  book={order === 'recent' || bookFilter !== 'all' ? byId.get(a.bookId) : undefined}
                  showBook={order === 'recent'}
                  onOpen={() => onOpenAt(a.bookId, { spine: a.spine, offset: a.start })}
                  onCopy={() => copy(a.note ? `${a.text}\n\nNote: ${a.note}` : a.text)}
                  onDelete={() => deleteAnnotation(a.id).then(() => onToast('Highlight deleted'))}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function HighlightCard({
  a,
  book,
  showBook,
  onOpen,
  onCopy,
  onDelete,
}: {
  a: AnnotationRecord;
  book?: BookRecord;
  showBook: boolean;
  onOpen: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const color = a.color ?? 'yellow';
  return (
    <article
      className={`nb-card hl-${color} ${a.style === 'underline' ? 'ul' : ''}`}
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      title="Open in book"
    >
      {showBook && book && <div className="nb-card-book">{book.title}</div>}
      {a.chapter && <div className="nb-card-chapter">{a.chapter}</div>}
      <blockquote>
        <span className="nb-quote">{a.text}</span>
      </blockquote>
      {a.note && <div className="nb-note">{a.note}</div>}
      <footer>
        <span>{fmtDate(a.createdAt)}</span>
        <div className="toolbar-spacer" />
        <button
          onClick={(e) => {
            e.stopPropagation();
            onCopy();
          }}
        >
          Copy
        </button>
        <button
          className="danger"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
        >
          Delete
        </button>
      </footer>
    </article>
  );
}
