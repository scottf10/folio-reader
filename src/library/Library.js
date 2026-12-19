import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { addToCollection, createCollection, db, deleteBooks, deleteCollection, importEpub, removeFromCollection, renameCollection, saveShelfOrder, setStatus, shelfCompare, } from './db';
import { Cover, forgetCover } from './Cover';
import { Dialog, MenuItem, NameDialog, Popover } from './ui';
import { Icon } from './icons';
import { onBack } from '../native';
import { Notebook } from './Notebook';
import { AppearanceSettings } from './AppearanceSettings';
import { useShelfDrag } from './useShelfDrag';
import { AiSettings } from '../ai/KeySetup';
import { ReadAloudSettings } from '../tts/ReadAloudSettings';
import { LanguageOffer, TranslationSettings, shouldOfferLanguages } from '../translate/LanguageScreens';
const BUILT_IN = [
    { view: { kind: 'all' }, label: 'All Books', icon: 'books' },
    { view: { kind: 'reading' }, label: 'Reading Now', icon: 'reading' },
    { view: { kind: 'want' }, label: 'Want to Read', icon: 'star' },
    { view: { kind: 'finished' }, label: 'Finished', icon: 'check' },
];
const SORTS = [
    { id: 'recent', label: 'Recent' },
    { id: 'title', label: 'Title' },
    { id: 'author', label: 'Author' },
    { id: 'progress', label: 'Progress' },
    { id: 'added', label: 'Date Added' },
    { id: 'shelf', label: 'Bookshelf' },
];
const sameView = (a, b) => a.kind === b.kind && (a.kind !== 'collection' || a.id === b.id);
const recency = (b) => Math.max(b.lastOpenedAt, b.addedAt);
const sortTitle = (t) => t.replace(/^(the|a|an)\s+/i, '');
function usePref(key, initial) {
    const [v, setV] = useState(() => localStorage.getItem(key) || initial);
    useEffect(() => localStorage.setItem(key, v), [key, v]);
    return [v, setV];
}
export default function Library({ onOpen }) {
    const books = useLiveQuery(() => db.books.toArray(), []);
    const highlightCount = useLiveQuery(() => db.annotations.filter((a) => a.kind === 'highlight').count(), [], 0);
    const collections = useLiveQuery(() => db.collections.orderBy('createdAt').toArray(), [], []);
    const [view, setView] = useState({ kind: 'all' });
    const [sort, setSort] = usePref('folio.sort', 'recent');
    const [layout, setLayout] = usePref('folio.layout', 'grid');
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState(null);
    const [menu, setMenu] = useState(null);
    const [modal, setModal] = useState(null);
    const [toast, setToast] = useState(null);
    const [dragging, setDragging] = useState(false);
    const [offerLanguages, setOfferLanguages] = useState(shouldOfferLanguages);
    const fileRef = useRef(null);
    useEffect(() => {
        if (!toast)
            return;
        const t = setTimeout(() => setToast(null), 3500);
        return () => clearTimeout(t);
    }, [toast]);
    // Android Back closes whatever is open before leaving the app.
    useEffect(() => onBack(() => {
        if (modal)
            setModal(null);
        else if (menu)
            setMenu(null);
        else if (selected)
            setSelected(null);
        else if (query)
            setQuery('');
        else if (view.kind !== 'all')
            setView({ kind: 'all' });
        else
            return false;
        return true;
    }), [modal, menu, selected, query, view]);
    // If the collection being viewed is deleted, fall back to All Books.
    useEffect(() => {
        if (view.kind === 'collection' && collections && !collections.some((c) => c.id === view.id))
            setView({ kind: 'all' });
    }, [collections, view]);
    const inView = (b, v) => v.kind === 'all'
        ? true
        : v.kind === 'collection'
            ? b.collections.includes(v.id)
            : v.kind === 'notes' || v.kind === 'settings'
                ? false
                : b.status === v.kind;
    const shown = useMemo(() => {
        if (!books)
            return [];
        const q = query.trim().toLowerCase();
        const list = books.filter((b) => inView(b, view) && (!q || b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q)));
        const cmp = {
            recent: (a, b) => recency(b) - recency(a),
            title: (a, b) => sortTitle(a.title).localeCompare(sortTitle(b.title)),
            author: (a, b) => a.author.localeCompare(b.author) || a.title.localeCompare(b.title),
            progress: (a, b) => b.progress - a.progress,
            added: (a, b) => b.addedAt - a.addedAt,
            shelf: shelfCompare,
        };
        return list.sort(cmp[sort]);
    }, [books, view, query, sort]);
    const viewTitle = view.kind === 'collection'
        ? (collections.find((c) => c.id === view.id)?.name ?? '')
        : view.kind === 'notes'
            ? 'Highlights & Notes'
            : view.kind === 'settings'
                ? 'Settings'
                : BUILT_IN.find((b) => sameView(b.view, view)).label;
    const count = (v) => books?.filter((b) => inView(b, v)).length ?? 0;
    // ---- Import ----
    const importFiles = async (files) => {
        if (!files?.length)
            return;
        const list = Array.from(files);
        setToast(list.length > 1 ? `Adding ${list.length} books…` : 'Adding book…');
        const results = [];
        for (const f of list)
            results.push(await importEpub(f, f.name));
        const added = results.filter((r) => r.ok && !r.duplicate);
        const dupes = results.filter((r) => r.ok && r.duplicate);
        const failed = results.filter((r) => !r.ok);
        const okResults = results.filter((r) => r.ok);
        if (view.kind === 'collection' && okResults.length) {
            await addToCollection(okResults.map((r) => (r.ok ? r.id : '')), view.id);
        }
        const parts = [];
        if (added.length === 1 && added[0].ok)
            parts.push(`Added “${added[0].title}”`);
        else if (added.length)
            parts.push(`Added ${added.length} books`);
        if (dupes.length)
            parts.push(dupes.length === 1 ? 'that book is already in your library' : `${dupes.length} were already in your library`);
        if (failed.length === 1 && !failed[0].ok)
            parts.push(`couldn’t open ${failed[0].name}: ${failed[0].error}`);
        else if (failed.length)
            parts.push(`${failed.length} files couldn’t be opened`);
        const msg = parts.join('; ');
        setToast(msg.charAt(0).toUpperCase() + msg.slice(1));
    };
    // ---- Selection ----
    const toggleSelect = (id) => setSelected((s) => {
        const n = new Set(s ?? []);
        if (n.has(id))
            n.delete(id);
        else
            n.add(id);
        return n;
    });
    const selIds = selected ? [...selected] : [];
    const onBookTap = (b) => (selected ? toggleSelect(b.id) : onOpen(b.id));
    const openBookMenu = (b, x, y) => setMenu({ type: 'book', book: b, at: { x, y } });
    // ---- Bookshelf: books in the order you arrange them ----
    /** Every book's id in shelf order */
    const shelfIds = () => [...(books ?? [])].sort(shelfCompare).map((b) => b.id);
    /**
     * Save a new order for the books on screen. In a filtered view (a collection, a search) only
     * some books are showing: the moved book goes just before the book now after it on screen
     * (or after the one before it), and the rest of the shelf stays as it was.
     */
    const dropOnShelf = (visible, moved) => {
        const all = shelfIds().filter((id) => id !== moved);
        const i = visible.indexOf(moved);
        const after = visible[i + 1];
        const before = visible[i - 1];
        const at = after != null ? all.indexOf(after) : before != null ? all.indexOf(before) + 1 : 0;
        all.splice(Math.max(0, at), 0, moved);
        saveShelfOrder(all);
    };
    const moveOnShelf = (id, where) => {
        const all = shelfIds().filter((x) => x !== id);
        saveShelfOrder(where === 'front' ? [id, ...all] : [...all, id]);
    };
    const shelf = useShelfDrag(sort === 'shelf' && !selected, shown.map((b) => b.id), dropOnShelf);
    const ordered = shelf.order
        ? shelf.order.map((id) => shown.find((b) => b.id === id)).filter((b) => !!b)
        : shown;
    const ghostBook = shelf.ghost && shown.find((b) => b.id === shelf.ghost.id);
    const continueBook = view.kind === 'reading' && !query && sort === 'recent' ? shown[0] : undefined;
    return (_jsxs("div", { className: `app library ${dragging ? 'dragging' : ''}`, onDragOver: (e) => {
            if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setDragging(true);
            }
        }, onDragLeave: (e) => e.currentTarget === e.target && setDragging(false), onDrop: (e) => {
            e.preventDefault();
            setDragging(false);
            importFiles(e.dataTransfer.files);
        }, children: [_jsxs("aside", { className: "sidebar", children: [_jsxs("div", { className: "brand", children: [_jsx("img", { src: "./favicon.svg", alt: "", width: 28, height: 28 }), _jsx("span", { children: "Folio" })] }), _jsxs("nav", { children: [_jsx("p", { className: "nav-label", children: "Library" }), BUILT_IN.map((b) => (_jsxs("button", { className: `nav-item ${sameView(b.view, view) ? 'active' : ''}`, onClick: () => setView(b.view), children: [_jsx("span", { className: "nav-icon", children: _jsx(Icon, { name: b.icon }) }), _jsx("span", { className: "nav-name", children: b.label }), _jsx("span", { className: "nav-count", children: count(b.view) || '' })] }, b.label))), _jsxs("button", { className: `nav-item ${view.kind === 'notes' ? 'active' : ''}`, onClick: () => setView({ kind: 'notes' }), children: [_jsx("span", { className: "nav-icon", children: _jsx(Icon, { name: "highlight" }) }), _jsx("span", { className: "nav-name", children: "Highlights & Notes" }), _jsx("span", { className: "nav-count", children: highlightCount || '' })] }), _jsxs("p", { className: "nav-label collections-label", children: ["My Collections", _jsx("button", { className: "icon-btn", "aria-label": "New collection", onClick: () => setModal({ type: 'newCollection' }), children: _jsx(Icon, { name: "plus", size: 16 }) })] }), collections.map((c) => {
                                const v = { kind: 'collection', id: c.id };
                                return (_jsxs("button", { className: `nav-item ${sameView(v, view) ? 'active' : ''}`, onClick: () => setView(v), onContextMenu: (e) => {
                                        e.preventDefault();
                                        setMenu({ type: 'collection', collection: c, at: { x: e.clientX, y: e.clientY } });
                                    }, children: [_jsx("span", { className: "nav-icon", children: _jsx(Icon, { name: "collection" }) }), _jsx("span", { className: "nav-name", children: c.name }), _jsx("span", { className: "nav-count", children: count(v) || '' })] }, c.id));
                            }), !collections.length && (_jsxs("button", { className: "nav-item add-collection", onClick: () => setModal({ type: 'newCollection' }), children: [_jsx("span", { className: "nav-icon", children: _jsx(Icon, { name: "plus" }) }), _jsx("span", { className: "nav-name", children: "New Collection" })] })), _jsx("div", { className: "nav-bottom", children: _jsxs("button", { className: `nav-item ${view.kind === 'settings' ? 'active' : ''}`, onClick: () => setView({ kind: 'settings' }), children: [_jsx("span", { className: "nav-icon", children: _jsx(Icon, { name: "settings" }) }), _jsx("span", { className: "nav-name", children: "Settings" })] }) })] })] }), view.kind === 'settings' ? (_jsxs("main", { className: "content", children: [_jsx("header", { className: "toolbar", children: _jsx("h1", { children: "Settings" }) }), _jsx(AppearanceSettings, {}), _jsx(AiSettings, {}), _jsx(ReadAloudSettings, {}), _jsx(TranslationSettings, {})] })) : view.kind === 'notes' ? (_jsxs("main", { className: "content", children: [_jsx("header", { className: "toolbar", children: _jsx("h1", { children: "Highlights & Notes" }) }), _jsx(Notebook, { books: books ?? [], onOpenAt: (id, at) => onOpen(id, at), onToast: setToast })] })) : (_jsxs("main", { className: "content", children: [_jsxs("header", { className: "toolbar", children: [_jsx("h1", { children: viewTitle }), view.kind === 'collection' && (_jsx("button", { className: "icon-btn big", "aria-label": "Collection options", onClick: (e) => {
                                    const c = collections.find((x) => x.id === view.id);
                                    const r = e.currentTarget.getBoundingClientRect();
                                    setMenu({ type: 'collection', collection: c, at: { x: r.left, y: r.bottom + 4 } });
                                }, children: "\u22EF" })), _jsx("div", { className: "toolbar-spacer" }), !selected ? (_jsxs(_Fragment, { children: [_jsx("button", { className: "btn ghost", onClick: () => setSelected(new Set()), disabled: !shown.length, children: "Select" }), _jsx("button", { className: "primary", onClick: () => fileRef.current?.click(), children: "+ Add Books" })] })) : (_jsx("button", { className: "primary", onClick: () => setSelected(null), children: "Done" })), _jsx("input", { ref: fileRef, type: "file", accept: ".epub,.pdf,application/epub+zip,application/pdf", multiple: true, hidden: true, onChange: (e) => {
                                    importFiles(e.target.files);
                                    e.target.value = '';
                                } })] }), _jsxs("div", { className: "filters", children: [_jsxs("div", { className: "search", children: [_jsx(Icon, { name: "search", size: 17 }), _jsx("input", { type: "search", placeholder: "Search titles and authors", value: query, onChange: (e) => setQuery(e.target.value) })] }), _jsxs("button", { className: "btn ghost", onClick: (e) => {
                                    const r = e.currentTarget.getBoundingClientRect();
                                    setMenu({ type: 'sort', at: { x: r.left, y: r.bottom + 4 } });
                                }, children: ["Sort: ", SORTS.find((s) => s.id === sort).label, " \u25BE"] }), _jsxs("div", { className: "seg small", role: "group", "aria-label": "Layout", children: [_jsx("button", { className: layout === 'grid' ? 'on' : '', onClick: () => setLayout('grid'), "aria-label": "Grid", children: _jsx(Icon, { name: "grid", size: 16 }) }), _jsx("button", { className: layout === 'list' ? 'on' : '', onClick: () => setLayout('list'), "aria-label": "List", children: _jsx(Icon, { name: "list", size: 16 }) })] })] }), continueBook && continueBook.progress > 0 && !selected && (_jsxs("section", { className: "continue", onClick: () => onOpen(continueBook.id), children: [_jsx(Cover, { book: continueBook }), _jsxs("div", { className: "continue-info", children: [_jsx("div", { className: "continue-label", children: "Continue Reading" }), _jsx("div", { className: "continue-title", children: continueBook.title }), _jsx("div", { className: "continue-author", children: continueBook.author }), _jsx("div", { className: "bar", children: _jsx("div", { style: { width: `${Math.round(continueBook.progress * 100)}%` } }) }), _jsxs("div", { className: "continue-pct", children: [Math.round(continueBook.progress * 100), "% read"] })] })] })), books === undefined ? null : shown.length === 0 ? (_jsx(EmptyState, { view: view, query: query, onAdd: () => fileRef.current?.click() })) : (_jsx("section", { ref: shelf.sectionRef, className: `${layout === 'grid' ? 'grid' : 'list'}${sort === 'shelf' ? ' shelf' : ''}`, ...shelf.handlers, children: ordered.map((b) => (_jsx(BookItem, { book: b, layout: layout, lifted: shelf.ghost?.id === b.id, selecting: !!selected, selected: !!selected?.has(b.id), onTap: () => onBookTap(b), onMenu: (x, y) => openBookMenu(b, x, y) }, b.id))) })), ghostBook && shelf.ghost && (_jsx("div", { className: `shelf-ghost as-${layout}`, style: { left: shelf.ghost.x, top: shelf.ghost.y, width: shelf.ghost.width }, "aria-hidden": "true", children: _jsx(BookItem, { book: ghostBook, layout: layout, selecting: false, selected: false, onTap: () => { }, onMenu: () => { } }) }))] })), selected && (_jsxs("div", { className: "select-bar", children: [_jsx("span", { className: "select-count", children: selected.size ? `${selected.size} selected` : 'Select books' }), _jsx("button", { className: "btn ghost", onClick: () => setSelected(selected.size === shown.length ? new Set() : new Set(shown.map((b) => b.id))), children: selected.size === shown.length ? 'Deselect All' : 'Select All' }), _jsx("div", { className: "toolbar-spacer" }), _jsx("button", { className: "btn ghost", disabled: !selected.size, onClick: () => setStatus(selIds, 'want').then(() => setSelected(null)), children: "Want to Read" }), _jsx("button", { className: "btn ghost", disabled: !selected.size, onClick: () => setStatus(selIds, 'finished').then(() => setSelected(null)), children: "Mark Finished" }), _jsx("button", { className: "btn ghost", disabled: !selected.size, onClick: () => setModal({ type: 'pickCollection', ids: selIds }), children: "Add to Collection" }), view.kind === 'collection' && (_jsx("button", { className: "btn ghost", disabled: !selected.size, onClick: () => removeFromCollection(selIds, view.id).then(() => setSelected(null)), children: "Remove" })), _jsx("button", { className: "btn ghost danger", disabled: !selected.size, onClick: () => setModal({ type: 'deleteBooks', ids: selIds }), children: "Delete" })] })), menu?.type === 'book' && (_jsxs(Popover, { at: menu.at, onClose: () => setMenu(null), children: [_jsxs("div", { className: "menu-head", children: [_jsx("div", { className: "menu-title", children: menu.book.title }), _jsx("div", { className: "menu-sub", children: menu.book.author })] }), menu.book.status === 'want' ? (_jsx(MenuItem, { icon: "\u2606", onClick: () => (setStatus([menu.book.id], menu.book.progress > 0 ? 'reading' : 'none'), setMenu(null)), children: "Remove from Want to Read" })) : (menu.book.status !== 'finished' && (_jsx(MenuItem, { icon: "\u2606", onClick: () => (setStatus([menu.book.id], 'want'), setMenu(null)), children: "Want to Read" }))), menu.book.status === 'finished' ? (_jsx(MenuItem, { icon: "\u21BA", onClick: () => (setStatus([menu.book.id], menu.book.progress > 0 ? 'reading' : 'none'), setMenu(null)), children: "Mark as Still Reading" })) : (_jsx(MenuItem, { icon: "\u2713", onClick: () => (setStatus([menu.book.id], 'finished'), setMenu(null)), children: "Mark as Finished" })), _jsx(MenuItem, { icon: "\u2630", onClick: () => (setModal({ type: 'pickCollection', ids: [menu.book.id] }), setMenu(null)), children: "Add to Collection\u2026" }), view.kind === 'collection' && (_jsxs(MenuItem, { icon: "\u2212", onClick: () => (removeFromCollection([menu.book.id], view.id), setMenu(null)), children: ["Remove from \u201C", viewTitle, "\u201D"] })), sort === 'shelf' && (_jsxs(_Fragment, { children: [_jsx(MenuItem, { icon: "\u21E4", onClick: () => (moveOnShelf(menu.book.id, 'front'), setMenu(null)), children: "Move to Front of Shelf" }), _jsx(MenuItem, { icon: "\u21E5", onClick: () => (moveOnShelf(menu.book.id, 'end'), setMenu(null)), children: "Move to End of Shelf" })] })), _jsx(MenuItem, { icon: "\u25CE", onClick: () => (setSelected(new Set([menu.book.id])), setMenu(null)), children: "Select" }), _jsx(MenuItem, { danger: true, icon: "\uD83D\uDDD1", onClick: () => (setModal({ type: 'deleteBooks', ids: [menu.book.id] }), setMenu(null)), children: "Delete from Library" })] })), menu?.type === 'collection' && (_jsxs(Popover, { at: menu.at, onClose: () => setMenu(null), children: [_jsx(MenuItem, { icon: "\u270E", onClick: () => (setModal({ type: 'rename', collection: menu.collection }), setMenu(null)), children: "Rename" }), _jsx(MenuItem, { danger: true, icon: "\uD83D\uDDD1", onClick: () => (setModal({ type: 'deleteCollection', collection: menu.collection }), setMenu(null)), children: "Delete Collection" })] })), menu?.type === 'sort' && (_jsx(Popover, { at: menu.at, onClose: () => setMenu(null), children: SORTS.map((s) => (_jsx(MenuItem, { icon: sort === s.id ? '✓' : ' ', onClick: () => {
                        setSort(s.id);
                        setMenu(null);
                        if (s.id === 'shelf' && sort !== 'shelf')
                            setToast(matchMedia('(pointer: fine)').matches
                                ? 'Drag books to arrange your shelf'
                                : 'Press and hold a book, then drag it where you want it');
                    }, children: s.label }, s.id))) })), offerLanguages && !modal && _jsx(LanguageOffer, { onDone: () => setOfferLanguages(false) }), modal?.type === 'newCollection' && (_jsx(NameDialog, { title: "New Collection", confirm: "Create", onClose: () => setModal(null), onDone: async (name) => {
                    const id = await createCollection(name);
                    if (modal.addIds?.length) {
                        await addToCollection(modal.addIds, id);
                        setSelected(null);
                        setToast(`Added to “${name}”`);
                    }
                    else
                        setView({ kind: 'collection', id });
                    setModal(null);
                } })), modal?.type === 'rename' && (_jsx(NameDialog, { title: "Rename Collection", initial: modal.collection.name, confirm: "Save", onClose: () => setModal(null), onDone: (name) => renameCollection(modal.collection.id, name).then(() => setModal(null)) })), modal?.type === 'deleteCollection' && (_jsx(Dialog, { title: `Delete “${modal.collection.name}”?`, onClose: () => setModal(null), actions: _jsxs(_Fragment, { children: [_jsx("button", { className: "btn", onClick: () => setModal(null), children: "Cancel" }), _jsx("button", { className: "btn danger-fill", onClick: () => deleteCollection(modal.collection.id).then(() => setModal(null)), children: "Delete Collection" })] }), children: _jsx("p", { children: "The books stay in your library. Only the collection is removed." }) })), modal?.type === 'deleteBooks' && (_jsx(Dialog, { title: modal.ids.length === 1 ? 'Delete this book?' : `Delete ${modal.ids.length} books?`, onClose: () => setModal(null), actions: _jsxs(_Fragment, { children: [_jsx("button", { className: "btn", onClick: () => setModal(null), children: "Cancel" }), _jsx("button", { className: "btn danger-fill", onClick: async () => {
                                await deleteBooks(modal.ids);
                                modal.ids.forEach(forgetCover);
                                setModal(null);
                                setSelected(null);
                            }, children: "Delete" })] }), children: _jsxs("p", { children: [modal.ids.length === 1 ? 'It will be removed' : 'They will be removed', " from this device, along with reading progress. You can add the file again later."] }) })), modal?.type === 'pickCollection' && (_jsx(CollectionPicker, { ids: modal.ids, books: books ?? [], collections: collections, onClose: () => setModal(null), onNew: () => setModal({ type: 'newCollection', addIds: modal.ids }), onPick: async (c) => {
                    await addToCollection(modal.ids, c.id);
                    setModal(null);
                    setSelected(null);
                    setToast(`Added to “${c.name}”`);
                } })), dragging && _jsx("div", { className: "drop-hint", children: "Drop EPUB or PDF files to add them" }), toast && _jsx("div", { className: "toast", children: toast })] }));
}
function BookItem({ book, layout, lifted = false, selecting, selected, onTap, onMenu, }) {
    const pct = Math.round(book.progress * 100);
    const status = book.status === 'finished' ? (_jsx("span", { className: "badge done", children: "\u2713 Finished" })) : book.lastOpenedAt === 0 ? (_jsx("span", { className: "badge new", children: "New" })) : (_jsxs("span", { className: "pct", children: [pct, "%"] }));
    const menuBtn = (_jsx("button", { className: "more", "aria-label": `More options for ${book.title}`, onClick: (e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            onMenu(r.left, r.bottom + 4);
        }, children: "\u22EF" }));
    const common = {
        className: `book-item as-${layout} ${selected ? 'selected' : ''} ${selecting ? 'selecting' : ''} ${lifted ? 'lifted' : ''}`,
        'data-id': book.id,
        onClick: onTap,
        onContextMenu: (e) => {
            e.preventDefault();
            onMenu(e.clientX, e.clientY);
        },
        role: 'button',
        tabIndex: 0,
        onKeyDown: (e) => e.key === 'Enter' && onTap(),
        'aria-label': `${book.title} by ${book.author}`,
        'aria-pressed': selecting ? selected : undefined,
    };
    if (layout === 'list') {
        return (_jsxs("div", { ...common, children: [_jsxs("div", { className: "cover-wrap", children: [_jsx(Cover, { book: book }), selecting && _jsx("span", { className: "check", children: selected ? '✓' : '' })] }), _jsxs("div", { className: "row-info", children: [_jsx("div", { className: "card-title", children: book.title }), _jsx("div", { className: "card-author", children: book.author }), book.progress > 0 && book.status !== 'finished' && (_jsx("div", { className: "bar", children: _jsx("div", { style: { width: `${pct}%` } }) }))] }), _jsx("div", { className: "row-status", children: status }), !selecting && menuBtn] }));
    }
    return (_jsxs("div", { ...common, children: [_jsxs("div", { className: "cover-wrap", children: [_jsx(Cover, { book: book }), selecting && _jsx("span", { className: "check", children: selected ? '✓' : '' }), book.progress > 0 && book.status !== 'finished' && (_jsx("div", { className: "cover-progress", children: _jsx("div", { style: { width: `${pct}%` } }) }))] }), _jsxs("div", { className: "card-meta", children: [status, !selecting && menuBtn] }), _jsx("div", { className: "card-title", children: book.title }), _jsx("div", { className: "card-author", children: book.author })] }));
}
function CollectionPicker({ ids, books, collections, onClose, onNew, onPick, }) {
    const chosen = books.filter((b) => ids.includes(b.id));
    const allIn = (c) => chosen.length > 0 && chosen.every((b) => b.collections.includes(c.id));
    return (_jsx(Dialog, { title: ids.length === 1 ? 'Add to Collection' : `Add ${ids.length} Books to Collection`, onClose: onClose, actions: _jsx("button", { className: "btn", onClick: onClose, children: "Cancel" }), children: _jsxs("div", { className: "picker", children: [_jsxs("button", { className: "picker-item new", onClick: onNew, children: [_jsx("span", { children: "\uFF0B" }), " New Collection\u2026"] }), collections.map((c) => (_jsxs("button", { className: "picker-item", disabled: allIn(c), onClick: () => onPick(c), children: [_jsx("span", { children: "\u2630" }), " ", c.name, allIn(c) && _jsx("em", { children: "Added" })] }, c.id)))] }) }));
}
function EmptyState({ view, query, onAdd }) {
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
    return (_jsxs("section", { className: "empty", children: [_jsxs("div", { className: "empty-shelf", "aria-hidden": "true", children: [_jsx("span", {}), _jsx("span", {}), _jsx("span", {})] }), _jsx("h2", { children: text.h }), _jsx("p", { children: text.p }), !query && (view.kind === 'all' || view.kind === 'collection') && (_jsx("button", { className: "primary", style: { marginTop: 18 }, onClick: onAdd, children: "+ Add Books" }))] }));
}
