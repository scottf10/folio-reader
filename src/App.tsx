import { useEffect, useRef, useState } from 'react';
import { openEpub, type Book } from './epub/parse';
import Reader from './reader/Reader';

const COLLECTIONS = ['All Books', 'Reading Now', 'Want to Read', 'Finished'] as const;
type Collection = (typeof COLLECTIONS)[number];

const SAMPLES = [
  { id: 'sample-moby-dick', url: './samples/moby-dick.epub' },
  { id: 'sample-childrens-literature', url: './samples/childrens-literature.epub' },
];

interface ShelfBook {
  id: string;
  book: Book;
}

export default function App() {
  const [active, setActive] = useState<Collection>('All Books');
  const [shelf, setShelf] = useState<ShelfBook[]>([]);
  const [open, setOpen] = useState<ShelfBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      SAMPLES.map(async (s) => {
        const res = await fetch(s.url);
        return { id: s.id, book: await openEpub(await res.arrayBuffer()) };
      }),
    )
      .then((books) => !cancelled && setShelf(books))
      .catch((e) => setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, []);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const book = await openEpub(file);
      const entry = { id: `file-${file.name}-${file.size}`, book };
      setShelf((s) => [entry, ...s.filter((b) => b.id !== entry.id)]);
      setOpen(entry);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That file could not be opened as an EPUB.');
    }
  };

  if (open) return <Reader key={open.id} book={open.book} bookId={open.id} onClose={() => setOpen(null)} />;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <img src="./favicon.svg" alt="" width={28} height={28} />
          <span>Folio</span>
        </div>
        <nav>
          <p className="nav-label">Library</p>
          {COLLECTIONS.map((c) => (
            <button key={c} className={c === active ? 'nav-item active' : 'nav-item'} onClick={() => setActive(c)}>
              {c}
            </button>
          ))}
        </nav>
      </aside>

      <main className="content">
        <header className="toolbar">
          <h1>{active}</h1>
          <button className="primary" onClick={() => fileRef.current?.click()}>
            + Add Book
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".epub,application/epub+zip"
            hidden
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </header>

        {error && <div className="error">{error}</div>}

        {active === 'All Books' && shelf.length > 0 ? (
          <section className="grid">
            {shelf.map((s) => (
              <button key={s.id} className="book-card" onClick={() => setOpen(s)}>
                <div className="cover">
                  {s.book.coverUrl ? (
                    <img src={s.book.coverUrl} alt="" />
                  ) : (
                    <div className="cover-fallback">
                      <span>{s.book.title}</span>
                      <small>{s.book.author}</small>
                    </div>
                  )}
                </div>
                <div className="card-title">{s.book.title}</div>
                <div className="card-author">{s.book.author}</div>
              </button>
            ))}
          </section>
        ) : (
          <section className="empty">
            <div className="empty-shelf" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <h2>{active === 'All Books' ? 'Loading your shelf…' : 'Nothing here yet'}</h2>
            <p>Collections arrive in Milestone 3. Open a sample book from All Books, or add your own DRM-free EPUB.</p>
          </section>
        )}
      </main>
    </div>
  );
}
