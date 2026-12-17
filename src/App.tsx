import { useState } from 'react';

const COLLECTIONS = ['All Books', 'Reading Now', 'Want to Read', 'Finished'] as const;
type Collection = (typeof COLLECTIONS)[number];

export default function App() {
  const [active, setActive] = useState<Collection>('All Books');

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
            <button
              key={c}
              className={c === active ? 'nav-item active' : 'nav-item'}
              onClick={() => setActive(c)}
            >
              {c}
            </button>
          ))}
        </nav>
      </aside>

      <main className="content">
        <header className="toolbar">
          <h1>{active}</h1>
          <button className="primary" disabled title="Coming in Milestone 3">
            + Add Book
          </button>
        </header>

        <section className="empty">
          <div className="empty-shelf" aria-hidden="true">
            <span /><span /><span />
          </div>
          <h2>Your shelf is empty</h2>
          <p>
            Book importing arrives in an upcoming milestone. Folio reads DRM-free
            EPUB files.
          </p>
        </section>
      </main>
    </div>
  );
}
