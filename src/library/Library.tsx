import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  addToCollection,
  createCollection,
  db,
  deleteBooks,
  deleteCollection,
  importEpub,
  removeFromCollection,
  renameCollection,
  saveShelfOrder,
  setStatus,
  shelfCompare,
  type BookRecord,
  type CollectionRecord,
} from './db';
import { Cover, forgetCover } from './Cover';
import { Dialog, MenuItem, NameDialog, Popover } from './ui';
import { Icon, type IconName } from './icons';
import { onBack } from '../native';
import { Notebook, type OpenAt } from './Notebook';
import { AppearanceSettings } from './AppearanceSettings';
import { useShelfDrag } from './useShelfDrag';
import { AiSettings } from '../ai/KeySetup';
import { ReadAloudSettings } from '../tts/ReadAloudSettings';
import { DiagnosticsSettings } from '../diag/DiagnosticsSettings';
import { LanguageOffer, TranslationSettings, shouldOfferLanguages } from '../translate/LanguageScreens';

type View =
  | { kind: 'all' }
  | { kind: 'reading' }
  | { kind: 'want' }
  | { kind: 'finished' }
  | { kind: 'collection'; id: string }
  | { kind: 'notes' }
  | { kind: 'settings' };
type Sort = 'recent' | 'title' | 'author' | 'progress' | 'added' | 'shelf';

const BUILT_IN: { view: View; label: string; icon: IconName }[] = [
  { view: { kind: 'all' }, label: 'All Books', icon: 'books' },
  { view: { kind: 'reading' }, label: 'Reading Now', icon: 'reading' },
  { view: { kind: 'want' }, label: 'Want to Read', icon: 'star' },
  { view: { kind: 'finished' }, label: 'Finished', icon: 'check' },
];
const SORTS: { id: Sort; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'title', label: 'Title' },
  { id: 'author', label: 'Author' },
  { id: 'progress', label: 'Progress' },
  { id: 'added', label: 'Date Added' },
  { id: 'shelf', label: 'Bookshelf' },
];

const sameView = (a: View, b: View) =>
  a.kind === b.kind && (a.kind !== 'collection' || a.id === (b as { id: string }).id);
const recency = (b: BookRecord) => Math.max(b.lastOpenedAt, b.addedAt);
const sortTitle = (t: string) => t.replace(/^(the|a|an)\s+/i, '');

function usePref<T extends string>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T) || initial);
  useEffect(() => localStorage.setItem(key, v), [key, v]);
  return [v, setV] as const;
}

type Menu =
  | { type: 'book'; book: BookRecord; at: { x: number; y: number } }
  | { type: 'collection'; collection: CollectionRecord; at: { x: number; y: number } }
  | { type: 'sort'; at: { x: number; y: number } };
type Modal =
  | { type: 'newCollection'; addIds?: string[] }
  | { type: 'rename'; collection: CollectionRecord }
  | { type: 'deleteCollection'; collection: CollectionRecord }
  | { type: 'deleteBooks'; ids: string[] }
  | { type: 'pickCollection'; ids: string[] };

export default function Library({ onOpen }: { onOpen: (id: string, at?: OpenAt) => void }) {
  const books = useLiveQuery(() => db.books.toArray(), []);
  const highlightCount = useLiveQuery(() => db.annotations.filter((a) => a.kind === 'highlight').count(), [], 0);
  const collections = useLiveQuery(() => db.collections.orderBy('createdAt').toArray(), [], [] as CollectionRecord[]);

  const [view, setView] = useState<View>({ kind: 'all' });
  const [sort, setSort] = usePref<Sort>('folio.sort', 'recent');
  const [layout, setLayout] = usePref<'grid' | 'list'>('folio.layout', 'grid');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [modal, setModal] = useState<Modal | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [offerLanguages, setOfferLanguages] = useState(shouldOfferLanguages);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Android Back closes whatever is open before leaving the app.
  useEffect(
    () =>
      onBack(() => {
        if (modal) setModal(null);
        else if (menu) setMenu(null);
        else if (selected) setSelected(null);
        else if (query) setQuery('');
        else if (view.kind !== 'all') setView({ kind: 'all' });
        else return false;
        return true;
      }),
    [modal, menu, selected, query, view],
  );

  // If the collection being viewed is deleted, fall back to All Books.
  useEffect(() => {
    if (view.kind === 'collection' && collections && !collections.some((c) => c.id === view.id)) setView({ kind: 'all' });
  }, [collections, view]);

  const inView = (b: BookRecord, v: View) =>
    v.kind === 'all'
      ? true
      : v.kind === 'collection'
        ? b.collections.includes(v.id)
        : v.kind === 'notes' || v.kind === 'settings'
          ? false
          : b.status === v.kind;

  const shown = useMemo(() => {
    if (!books) return [];
    const q = query.trim().toLowerCase();
    const list = books.filter(
      (b) => inView(b, view) && (!q || b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q)),
    );
    const cmp: Record<Sort, (a: BookRecord, b: BookRecord) => number> = {
      recent: (a, b) => recency(b) - recency(a),
      title: (a, b) => sortTitle(a.title).localeCompare(sortTitle(b.title)),
      author: (a, b) => a.author.localeCompare(b.author) || a.title.localeCompare(b.title),
      progress: (a, b) => b.progress - a.progress,
      added: (a, b) => b.addedAt - a.addedAt,
      shelf: shelfCompare,
    };
    return list.sort(cmp[sort]);
  }, [books, view, query, sort]);

  const viewTitle =
    view.kind === 'collection'
      ? (collections.find((c) => c.id === view.id)?.name ?? '')
      : view.kind === 'notes'
        ? 'Highlights & Notes'
        : view.kind === 'settings'
          ? 'Settings'
        : BUILT_IN.find((b) => sameView(b.view, view))!.label;
  const count = (v: View) => books?.filter((b) => inView(b, v)).length ?? 0;

  // ---- Import ----
  const importFiles = async (files: FileList | File[] | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    setToast(list.length > 1 ? `Adding ${list.length} books…` : 'Adding book…');
    const results = [];
    for (const f of list) results.push(await importEpub(f, f.name));
    const added = results.filter((r) => r.ok && !r.duplicate);
    const dupes = results.filter((r) => r.ok && r.duplicate);
    const failed = results.filter((r) => !r.ok);
    const okResults = results.filter((r) => r.ok);
    if (view.kind === 'collection' && okResults.length) {
      await addToCollection(
        okResults.map((r) => (r.ok ? r.id : '')),
        view.id,
      );
    }
    const parts: string[] = [];
    if (added.length === 1 && added[0].ok) parts.push(`Added “${added[0].title}”`);
    else if (added.length) parts.push(`Added ${added.length} books`);
    if (dupes.length) parts.push(dupes.length === 1 ? 'that book is already in your library' : `${dupes.length} were already in your library`);
    if (failed.length === 1 && !failed[0].ok) parts.push(`couldn’t open ${failed[0].name}: ${failed[0].error}`);
    else if (failed.length) parts.push(`${failed.length} files couldn’t be opened`);
    const msg = parts.join('; ');
    setToast(msg.charAt(0).toUpperCase() + msg.slice(1));
  };

  // ---- Selection ----
  const toggleSelect = (id: string) =>
    setSelected((s) => {
      const n = new Set(s ?? []);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const selIds = selected ? [...selected] : [];

  const onBookTap = (b: BookRecord) => (selected ? toggleSelect(b.id) : onOpen(b.id));
  const openBookMenu = (b: BookRecord, x: number, y: number) => setMenu({ type: 'book', book: b, at: { x, y } });

  // ---- Bookshelf: books in the order you arrange them ----
  /** Every book's id in shelf order */
  const shelfIds = () => [...(books ?? [])].sort(shelfCompare).map((b) => b.id);
  /**
   * Save a new order for the books on screen. In a filtered view (a collection, a search) only
   * some books are showing: the moved book goes just before the book now after it on screen
   * (or after the one before it), and the rest of the shelf stays as it was.
   */
  const dropOnShelf = (visible: string[], moved: string) => {
    const all = shelfIds().filter((id) => id !== moved);
    const i = visible.indexOf(moved);
    const after = visible[i + 1];
    const before = visible[i - 1];
    const at = after != null ? all.indexOf(after) : before != null ? all.indexOf(before) + 1 : 0;
    all.splice(Math.max(0, at), 0, moved);
    saveShelfOrder(all);
  };
  const moveOnShelf = (id: string, where: 'front' | 'end') => {
    const all = shelfIds().filter((x) => x !== id);
    saveShelfOrder(where === 'front' ? [id, ...all] : [...all, id]);
  };
  const shelf = useShelfDrag(sort === 'shelf' && !selected, shown.map((b) => b.id), dropOnShelf);
  const ordered = shelf.order
    ? shelf.order.map((id) => shown.find((b) => b.id === id)).filter((b): b is BookRecord => !!b)
    : shown;
  const ghostBook = shelf.ghost && shown.find((b) => b.id === shelf.ghost!.id);

  const continueBook = view.kind === 'reading' && !query && sort === 'recent' ? shown[0] : undefined;

  return (
    <div
      className={`app library ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        importFiles(e.dataTransfer.files);
      }}
    >
      <aside className="sidebar">
        <div className="brand">
          <img src="./favicon.svg" alt="" width={28} height={28} />
          <span>Folio</span>
        </div>
        <nav>
          <p className="nav-label">Library</p>
          {BUILT_IN.map((b) => (
            <button
              key={b.label}
              className={`nav-item ${sameView(b.view, view) ? 'active' : ''}`}
              onClick={() => setView(b.view)}
            >
              <span className="nav-icon"><Icon name={b.icon} /></span>
              <span className="nav-name">{b.label}</span>
              <span className="nav-count">{count(b.view) || ''}</span>
            </button>
          ))}
          <button
            className={`nav-item ${view.kind === 'notes' ? 'active' : ''}`}
            onClick={() => setView({ kind: 'notes' })}
          >
            <span className="nav-icon"><Icon name="highlight" /></span>
            <span className="nav-name">Highlights &amp; Notes</span>
            <span className="nav-count">{highlightCount || ''}</span>
          </button>
          <p className="nav-label collections-label">
            My Collections
            <button className="icon-btn" aria-label="New collection" onClick={() => setModal({ type: 'newCollection' })}>
              <Icon name="plus" size={16} />
            </button>
          </p>
          {collections.map((c) => {
            const v: View = { kind: 'collection', id: c.id };
            return (
              <button
                key={c.id}
                className={`nav-item ${sameView(v, view) ? 'active' : ''}`}
                onClick={() => setView(v)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ type: 'collection', collection: c, at: { x: e.clientX, y: e.clientY } });
                }}
              >
                <span className="nav-icon"><Icon name="collection" /></span>
                <span className="nav-name">{c.name}</span>
                <span className="nav-count">{count(v) || ''}</span>
              </button>
            );
          })}
          {!collections.length && (
            <button className="nav-item add-collection" onClick={() => setModal({ type: 'newCollection' })}>
              <span className="nav-icon"><Icon name="plus" /></span>
              <span className="nav-name">New Collection</span>
            </button>
          )}
          <div className="nav-bottom">
            <button
              className={`nav-item ${view.kind === 'settings' ? 'active' : ''}`}
              onClick={() => setView({ kind: 'settings' })}
            >
              <span className="nav-icon"><Icon name="settings" /></span>
              <span className="nav-name">Settings</span>
            </button>
          </div>
        </nav>
      </aside>

      {view.kind === 'settings' ? (
        <main className="content">
          <header className="toolbar">
            <h1>Settings</h1>
          </header>
          <AppearanceSettings />
          <AiSettings />
          <ReadAloudSettings />
          <TranslationSettings />
          <DiagnosticsSettings onToast={setToast} />
        </main>
      ) : view.kind === 'notes' ? (
        <main className="content">
          <header className="toolbar">
            <h1>Highlights &amp; Notes</h1>
          </header>
          <Notebook books={books ?? []} onOpenAt={(id, at) => onOpen(id, at)} onToast={setToast} />
        </main>
      ) : (
      <main className="content">
          <header className="toolbar">
            <h1>{viewTitle}</h1>
            {view.kind === 'collection' && (
              <button
                className="icon-btn big"
                aria-label="Collection options"
                onClick={(e) => {
                  const c = collections.find((x) => x.id === view.id)!;
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({ type: 'collection', collection: c, at: { x: r.left, y: r.bottom + 4 } });
                }}
              >
                ⋯
              </button>
            )}
            <div className="toolbar-spacer" />
            {!selected ? (
              <>
                <button className="btn ghost" onClick={() => setSelected(new Set())} disabled={!shown.length}>
                  Select
                </button>
                <button className="primary" onClick={() => fileRef.current?.click()}>
                  + Add Books
                </button>
              </>
            ) : (
              <button className="primary" onClick={() => setSelected(null)}>
                Done
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".epub,.pdf,application/epub+zip,application/pdf"
              multiple
              hidden
              onChange={(e) => {
                importFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </header>
  
          <div className="filters">
            <div className="search">
              <Icon name="search" size={17} />
              <input
                type="search"
                placeholder="Search titles and authors"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <button
              className="btn ghost"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ type: 'sort', at: { x: r.left, y: r.bottom + 4 } });
              }}
            >
              Sort: {SORTS.find((s) => s.id === sort)!.label} ▾
            </button>
            <div className="seg small" role="group" aria-label="Layout">
              <button className={layout === 'grid' ? 'on' : ''} onClick={() => setLayout('grid')} aria-label="Grid">
                <Icon name="grid" size={16} />
              </button>
              <button className={layout === 'list' ? 'on' : ''} onClick={() => setLayout('list')} aria-label="List">
                <Icon name="list" size={16} />
              </button>
            </div>
          </div>
  
          {continueBook && continueBook.progress > 0 && !selected && (
            <section className="continue" onClick={() => onOpen(continueBook.id)}>
              <Cover book={continueBook} />
              <div className="continue-info">
                <div className="continue-label">Continue Reading</div>
                <div className="continue-title">{continueBook.title}</div>
                <div className="continue-author">{continueBook.author}</div>
                <div className="bar">
                  <div style={{ width: `${Math.round(continueBook.progress * 100)}%` }} />
                </div>
                <div className="continue-pct">{Math.round(continueBook.progress * 100)}% read</div>
              </div>
            </section>
          )}
  
          {books === undefined ? null : shown.length === 0 ? (
            <EmptyState view={view} query={query} onAdd={() => fileRef.current?.click()} />
          ) : (
            <section
              ref={shelf.sectionRef}
              className={`${layout === 'grid' ? 'grid' : 'list'}${sort === 'shelf' ? ' shelf' : ''}`}
              {...shelf.handlers}
            >
              {ordered.map((b) => (
                <BookItem
                  key={b.id}
                  book={b}
                  layout={layout}
                  lifted={shelf.ghost?.id === b.id}
                  selecting={!!selected}
                  selected={!!selected?.has(b.id)}
                  onTap={() => onBookTap(b)}
                  onMenu={(x, y) => openBookMenu(b, x, y)}
                />
              ))}
            </section>
          )}
          {ghostBook && shelf.ghost && (
            <div
              className={`shelf-ghost as-${layout}`}
              style={{ left: shelf.ghost.x, top: shelf.ghost.y, width: shelf.ghost.width }}
              aria-hidden="true"
            >
              <BookItem book={ghostBook} layout={layout} selecting={false} selected={false} onTap={() => {}} onMenu={() => {}} />
            </div>
          )}
        </main>
      )}

      {selected && (
        <div className="select-bar">
          <span className="select-count">
            {selected.size ? `${selected.size} selected` : 'Select books'}
          </span>
          <button
            className="btn ghost"
            onClick={() => setSelected(selected.size === shown.length ? new Set() : new Set(shown.map((b) => b.id)))}
          >
            {selected.size === shown.length ? 'Deselect All' : 'Select All'}
          </button>
          <div className="toolbar-spacer" />
          <button className="btn ghost" disabled={!selected.size} onClick={() => setStatus(selIds, 'want').then(() => setSelected(null))}>
            Want to Read
          </button>
          <button className="btn ghost" disabled={!selected.size} onClick={() => setStatus(selIds, 'finished').then(() => setSelected(null))}>
            Mark Finished
          </button>
          <button className="btn ghost" disabled={!selected.size} onClick={() => setModal({ type: 'pickCollection', ids: selIds })}>
            Add to Collection
          </button>
          {view.kind === 'collection' && (
            <button
              className="btn ghost"
              disabled={!selected.size}
              onClick={() => removeFromCollection(selIds, view.id).then(() => setSelected(null))}
            >
              Remove
            </button>
          )}
          <button className="btn ghost danger" disabled={!selected.size} onClick={() => setModal({ type: 'deleteBooks', ids: selIds })}>
            Delete
          </button>
        </div>
      )}

      {menu?.type === 'book' && (
        <Popover at={menu.at} onClose={() => setMenu(null)}>
          <div className="menu-head">
            <div className="menu-title">{menu.book.title}</div>
            <div className="menu-sub">{menu.book.author}</div>
          </div>
          {menu.book.status === 'want' ? (
            <MenuItem icon="☆" onClick={() => (setStatus([menu.book.id], menu.book.progress > 0 ? 'reading' : 'none'), setMenu(null))}>
              Remove from Want to Read
            </MenuItem>
          ) : (
            menu.book.status !== 'finished' && (
              <MenuItem icon="☆" onClick={() => (setStatus([menu.book.id], 'want'), setMenu(null))}>
                Want to Read
              </MenuItem>
            )
          )}
          {menu.book.status === 'finished' ? (
            <MenuItem icon="↺" onClick={() => (setStatus([menu.book.id], menu.book.progress > 0 ? 'reading' : 'none'), setMenu(null))}>
              Mark as Still Reading
            </MenuItem>
          ) : (
            <MenuItem icon="✓" onClick={() => (setStatus([menu.book.id], 'finished'), setMenu(null))}>
              Mark as Finished
            </MenuItem>
          )}
          <MenuItem icon="☰" onClick={() => (setModal({ type: 'pickCollection', ids: [menu.book.id] }), setMenu(null))}>
            Add to Collection…
          </MenuItem>
          {view.kind === 'collection' && (
            <MenuItem icon="−" onClick={() => (removeFromCollection([menu.book.id], view.id), setMenu(null))}>
              Remove from “{viewTitle}”
            </MenuItem>
          )}
          {sort === 'shelf' && (
            <>
              <MenuItem icon="⇤" onClick={() => (moveOnShelf(menu.book.id, 'front'), setMenu(null))}>
                Move to Front of Shelf
              </MenuItem>
              <MenuItem icon="⇥" onClick={() => (moveOnShelf(menu.book.id, 'end'), setMenu(null))}>
                Move to End of Shelf
              </MenuItem>
            </>
          )}
          <MenuItem icon="◎" onClick={() => (setSelected(new Set([menu.book.id])), setMenu(null))}>
            Select
          </MenuItem>
          <MenuItem danger icon="🗑" onClick={() => (setModal({ type: 'deleteBooks', ids: [menu.book.id] }), setMenu(null))}>
            Delete from Library
          </MenuItem>
        </Popover>
      )}

      {menu?.type === 'collection' && (
        <Popover at={menu.at} onClose={() => setMenu(null)}>
          <MenuItem icon="✎" onClick={() => (setModal({ type: 'rename', collection: menu.collection }), setMenu(null))}>
            Rename
          </MenuItem>
          <MenuItem danger icon="🗑" onClick={() => (setModal({ type: 'deleteCollection', collection: menu.collection }), setMenu(null))}>
            Delete Collection
          </MenuItem>
        </Popover>
      )}

      {menu?.type === 'sort' && (
        <Popover at={menu.at} onClose={() => setMenu(null)}>
          {SORTS.map((s) => (
            <MenuItem
              key={s.id}
              icon={sort === s.id ? '✓' : ' '}
              onClick={() => {
                setSort(s.id);
                setMenu(null);
                if (s.id === 'shelf' && sort !== 'shelf')
                  setToast(
                    matchMedia('(pointer: fine)').matches
                      ? 'Drag books to arrange your shelf'
                      : 'Press and hold a book, then drag it where you want it',
                  );
              }}
            >
              {s.label}
            </MenuItem>
          ))}
        </Popover>
      )}

      {offerLanguages && !modal && <LanguageOffer onDone={() => setOfferLanguages(false)} />}

      {modal?.type === 'newCollection' && (
        <NameDialog
          title="New Collection"
          confirm="Create"
          onClose={() => setModal(null)}
          onDone={async (name) => {
            const id = await createCollection(name);
            if (modal.addIds?.length) {
              await addToCollection(modal.addIds, id);
              setSelected(null);
              setToast(`Added to “${name}”`);
            } else setView({ kind: 'collection', id });
            setModal(null);
          }}
        />
      )}
      {modal?.type === 'rename' && (
        <NameDialog
          title="Rename Collection"
          initial={modal.collection.name}
          confirm="Save"
          onClose={() => setModal(null)}
          onDone={(name) => renameCollection(modal.collection.id, name).then(() => setModal(null))}
        />
      )}
      {modal?.type === 'deleteCollection' && (
        <Dialog
          title={`Delete “${modal.collection.name}”?`}
          onClose={() => setModal(null)}
          actions={
            <>
              <button className="btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button className="btn danger-fill" onClick={() => deleteCollection(modal.collection.id).then(() => setModal(null))}>
                Delete Collection
              </button>
            </>
          }
        >
          <p>The books stay in your library. Only the collection is removed.</p>
        </Dialog>
      )}
      {modal?.type === 'deleteBooks' && (
        <Dialog
          title={modal.ids.length === 1 ? 'Delete this book?' : `Delete ${modal.ids.length} books?`}
          onClose={() => setModal(null)}
          actions={
            <>
              <button className="btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                className="btn danger-fill"
                onClick={async () => {
                  await deleteBooks(modal.ids);
                  modal.ids.forEach(forgetCover);
                  setModal(null);
                  setSelected(null);
                }}
              >
                Delete
              </button>
            </>
          }
        >
          <p>
            {modal.ids.length === 1 ? 'It will be removed' : 'They will be removed'} from this device, along with reading
            progress. You can add the file again later.
          </p>
        </Dialog>
      )}
      {modal?.type === 'pickCollection' && (
        <CollectionPicker
          ids={modal.ids}
          books={books ?? []}
          collections={collections}
          onClose={() => setModal(null)}
          onNew={() => setModal({ type: 'newCollection', addIds: modal.ids })}
          onPick={async (c) => {
            await addToCollection(modal.ids, c.id);
            setModal(null);
            setSelected(null);
            setToast(`Added to “${c.name}”`);
          }}
        />
      )}

      {dragging && <div className="drop-hint">Drop EPUB or PDF files to add them</div>}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function BookItem({
  book,
  layout,
  lifted = false,
  selecting,
  selected,
  onTap,
  onMenu,
}: {
  book: BookRecord;
  layout: 'grid' | 'list';
  /** Picked up and being dragged: its place on the shelf shows as a gap */
  lifted?: boolean;
  selecting: boolean;
  selected: boolean;
  onTap: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const pct = Math.round(book.progress * 100);
  const status =
    book.status === 'finished' ? (
      <span className="badge done">✓ Finished</span>
    ) : book.lastOpenedAt === 0 ? (
      <span className="badge new">New</span>
    ) : (
      <span className="pct">{pct}%</span>
    );
  const menuBtn = (
    <button
      className="more"
      aria-label={`More options for ${book.title}`}
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        onMenu(r.left, r.bottom + 4);
      }}
    >
      ⋯
    </button>
  );
  const common = {
    className: `book-item as-${layout} ${selected ? 'selected' : ''} ${selecting ? 'selecting' : ''} ${lifted ? 'lifted' : ''}`,
    'data-id': book.id,
    onClick: onTap,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      onMenu(e.clientX, e.clientY);
    },
    role: 'button',
    tabIndex: 0,
    onKeyDown: (e: React.KeyboardEvent) => e.key === 'Enter' && onTap(),
    'aria-label': `${book.title} by ${book.author}`,
    'aria-pressed': selecting ? selected : undefined,
  };

  if (layout === 'list') {
    return (
      <div {...common}>
        <div className="cover-wrap">
          <Cover book={book} />
          {selecting && <span className="check">{selected ? '✓' : ''}</span>}
        </div>
        <div className="row-info">
          <div className="card-title">{book.title}</div>
          <div className="card-author">{book.author}</div>
          {book.progress > 0 && book.status !== 'finished' && (
            <div className="bar">
              <div style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
        <div className="row-status">{status}</div>
        {!selecting && menuBtn}
      </div>
    );
  }
  return (
    <div {...common}>
      <div className="cover-wrap">
        <Cover book={book} />
        {selecting && <span className="check">{selected ? '✓' : ''}</span>}
        {book.progress > 0 && book.status !== 'finished' && (
          <div className="cover-progress">
            <div style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      <div className="card-meta">
        {status}
        {!selecting && menuBtn}
      </div>
      <div className="card-title">{book.title}</div>
      <div className="card-author">{book.author}</div>
    </div>
  );
}

function CollectionPicker({
  ids,
  books,
  collections,
  onClose,
  onNew,
  onPick,
}: {
  ids: string[];
  books: BookRecord[];
  collections: CollectionRecord[];
  onClose: () => void;
  onNew: () => void;
  onPick: (c: CollectionRecord) => void;
}) {
  const chosen = books.filter((b) => ids.includes(b.id));
  const allIn = (c: CollectionRecord) => chosen.length > 0 && chosen.every((b) => b.collections.includes(c.id));
  return (
    <Dialog
      title={ids.length === 1 ? 'Add to Collection' : `Add ${ids.length} Books to Collection`}
      onClose={onClose}
      actions={
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
      }
    >
      <div className="picker">
        <button className="picker-item new" onClick={onNew}>
          <span>＋</span> New Collection…
        </button>
        {collections.map((c) => (
          <button key={c.id} className="picker-item" disabled={allIn(c)} onClick={() => onPick(c)}>
            <span>☰</span> {c.name}
            {allIn(c) && <em>Added</em>}
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function EmptyState({ view, query, onAdd }: { view: View; query: string; onAdd: () => void }) {
  const text = query
    ? { h: 'No matches', p: `Nothing in this view matches “${query}”.` }
    : {
        all: { h: 'Your shelf is empty', p: 'Add EPUB or PDF files to start your library. You can also drag them here.' },
        reading: { h: 'Nothing in progress', p: 'Books you open show up here, so you can pick up where you left off.' },
        want: { h: 'No books saved for later', p: 'Use a book’s ⋯ menu and choose Want to Read.' },
        finished: { h: 'No finished books yet', p: 'Books are marked finished when you reach the last page, or from the ⋯ menu.' },
        collection: { h: 'This collection is empty', p: 'Use a book’s ⋯ menu and choose Add to Collection, or add new books while you’re here.' },
        notes: { h: '', p: '' },
        settings: { h: '', p: '' },
      }[view.kind];
  return (
    <section className="empty">
      <div className="empty-shelf" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <h2>{text.h}</h2>
      <p>{text.p}</p>
      {!query && (view.kind === 'all' || view.kind === 'collection') && (
        <button className="primary" style={{ marginTop: 18 }} onClick={onAdd}>
          + Add Books
        </button>
      )}
    </section>
  );
}
