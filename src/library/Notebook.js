import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, deleteAnnotation } from './db';
import { Cover } from './Cover';
import { Icon } from './icons';
import { ColorFilter, matchesFilter } from './ColorFilter';
import { shareMarkdown } from '../reader/exportNotes';
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** Every highlight and note in the library, filterable by colour, book and text. */
export function Notebook({ books, onOpenAt, onToast, }) {
    const all = useLiveQuery(() => db.annotations.toArray(), []);
    const [filter, setFilter] = useState('all');
    const [bookFilter, setBookFilter] = useState('all');
    const [query, setQuery] = useState('');
    const [order, setOrder] = useState('book');
    const byId = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
    const highlights = useMemo(() => (all ?? []).filter((a) => a.kind === 'highlight' && byId.has(a.bookId)), [all, byId]);
    // Books that have highlights, most recently highlighted first.
    const bookList = useMemo(() => {
        const latest = new Map();
        const counts = new Map();
        for (const a of highlights) {
            latest.set(a.bookId, Math.max(latest.get(a.bookId) ?? 0, a.updatedAt));
            counts.set(a.bookId, (counts.get(a.bookId) ?? 0) + 1);
        }
        return [...latest.keys()]
            .sort((x, y) => latest.get(y) - latest.get(x))
            .map((id) => ({ book: byId.get(id), count: counts.get(id) }));
    }, [highlights, byId]);
    const inBook = bookFilter === 'all' ? highlights : highlights.filter((a) => a.bookId === bookFilter);
    const q = query.trim().toLowerCase();
    const shown = inBook.filter((a) => matchesFilter(a, filter) && (!q || a.text.toLowerCase().includes(q) || a.note?.toLowerCase().includes(q)));
    const groups = useMemo(() => {
        if (order === 'recent')
            return [{ book: null, items: [...shown].sort((a, b) => b.createdAt - a.createdAt) }];
        return bookList
            .map(({ book }) => ({
            book,
            items: shown.filter((a) => a.bookId === book.id).sort((a, b) => a.spine - b.spine || a.start - b.start),
        }))
            .filter((g) => g.items.length);
    }, [order, shown, bookList]);
    const copy = async (text) => {
        try {
            await navigator.clipboard.writeText(text);
            onToast('Copied');
        }
        catch {
            onToast('Couldn’t copy');
        }
    };
    const exportShown = async () => {
        const lines = ['# Highlights & Notes', ''];
        for (const { book } of bookList) {
            const items = shown.filter((a) => a.bookId === book.id).sort((a, b) => a.spine - b.spine || a.start - b.start);
            if (!items.length)
                continue;
            lines.push(`## ${book.title}`, '', `*${book.author}*`, '');
            let chapter;
            for (const a of items) {
                if (a.chapter && a.chapter !== chapter) {
                    chapter = a.chapter;
                    lines.push(`### ${chapter}`, '');
                }
                lines.push(`> ${a.text.replace(/\s+/g, ' ').trim()}`, '');
                if (a.note)
                    lines.push(`**Note:** ${a.note}`, '');
            }
        }
        const res = await shareMarkdown('Folio Highlights', lines.join('\n'));
        if (res === 'downloaded')
            onToast('Saved “Folio Highlights.md” to your downloads');
    };
    if (all === undefined)
        return null;
    if (!highlights.length)
        return (_jsxs("section", { className: "empty", children: [_jsxs("div", { className: "empty-marks", "aria-hidden": "true", children: [_jsx("span", { className: "hl-yellow" }), _jsx("span", { className: "hl-green" }), _jsx("span", { className: "hl-blue" }), _jsx("span", { className: "hl-pink" }), _jsx("span", { className: "hl-purple" })] }), _jsx("h2", { children: "No highlights yet" }), _jsxs("p", { children: ["In a book, press and hold a word (or drag across text with a mouse), then choose ", _jsx("b", { children: "Highlight" }), ". Everything you highlight in every book is collected here."] })] }));
    return (_jsxs("div", { className: "notebook", children: [_jsxs("div", { className: "nb-books", role: "radiogroup", "aria-label": "Book", children: [_jsxs("button", { role: "radio", "aria-checked": bookFilter === 'all', className: `nb-book all ${bookFilter === 'all' ? 'on' : ''}`, onClick: () => setBookFilter('all'), children: [_jsx("span", { className: "nb-all-icon", children: _jsx(Icon, { name: "books", size: 20 }) }), _jsxs("span", { className: "nb-book-info", children: [_jsx("span", { className: "nb-book-title", children: "All Books" }), _jsxs("span", { className: "nb-book-count", children: [highlights.length, " highlights"] })] })] }), bookList.map(({ book, count }) => (_jsxs("button", { role: "radio", "aria-checked": bookFilter === book.id, className: `nb-book ${bookFilter === book.id ? 'on' : ''}`, onClick: () => setBookFilter(book.id), children: [_jsx(Cover, { book: book }), _jsxs("span", { className: "nb-book-info", children: [_jsx("span", { className: "nb-book-title", children: book.title }), _jsxs("span", { className: "nb-book-count", children: [count, " highlight", count === 1 ? '' : 's'] })] })] }, book.id)))] }), _jsxs("div", { className: "nb-tools", children: [_jsx(ColorFilter, { value: filter, onChange: setFilter, items: inBook }), _jsx("div", { className: "toolbar-spacer" }), _jsxs("div", { className: "seg small", role: "group", "aria-label": "Order", children: [_jsx("button", { className: order === 'book' ? 'on' : '', onClick: () => setOrder('book'), children: "By Book" }), _jsx("button", { className: order === 'recent' ? 'on' : '', onClick: () => setOrder('recent'), children: "Recent" })] })] }), _jsxs("div", { className: "filters nb-search", children: [_jsxs("div", { className: "search", children: [_jsx(Icon, { name: "search", size: 17 }), _jsx("input", { type: "search", placeholder: "Search highlights and notes", value: query, onChange: (e) => setQuery(e.target.value) })] }), _jsx("button", { className: "btn ghost", onClick: exportShown, disabled: !shown.length, children: "Export" })] }), !shown.length ? (_jsxs("section", { className: "empty small", children: [_jsx("h2", { children: "Nothing matches" }), _jsx("p", { children: "Try another colour or book, or clear the search." })] })) : (groups.map((g, i) => (_jsxs("section", { className: "nb-group", children: [g.book && bookFilter === 'all' && (_jsxs("header", { className: "nb-group-head", children: [_jsx(Cover, { book: g.book }), _jsxs("div", { children: [_jsx("h3", { children: g.book.title }), _jsx("p", { children: g.book.author })] })] })), _jsx("div", { className: "nb-cards", children: g.items.map((a) => (_jsx(HighlightCard, { a: a, book: order === 'recent' || bookFilter !== 'all' ? byId.get(a.bookId) : undefined, showBook: order === 'recent', onOpen: () => onOpenAt(a.bookId, { spine: a.spine, offset: a.start }), onCopy: () => copy(a.note ? `${a.text}\n\nNote: ${a.note}` : a.text), onDelete: () => deleteAnnotation(a.id).then(() => onToast('Highlight deleted')) }, a.id))) })] }, g.book?.id ?? i))))] }));
}
function HighlightCard({ a, book, showBook, onOpen, onCopy, onDelete, }) {
    const color = a.color ?? 'yellow';
    return (_jsxs("article", { className: `nb-card hl-${color} ${a.style === 'underline' ? 'ul' : ''}`, tabIndex: 0, onClick: onOpen, onKeyDown: (e) => e.key === 'Enter' && onOpen(), title: "Open in book", children: [showBook && book && _jsx("div", { className: "nb-card-book", children: book.title }), a.chapter && _jsx("div", { className: "nb-card-chapter", children: a.chapter }), _jsx("blockquote", { children: _jsx("span", { className: "nb-quote", children: a.text }) }), a.note && _jsx("div", { className: "nb-note", children: a.note }), _jsxs("footer", { children: [_jsx("span", { children: fmtDate(a.createdAt) }), _jsx("div", { className: "toolbar-spacer" }), _jsx("button", { onClick: (e) => {
                            e.stopPropagation();
                            onCopy();
                        }, children: "Copy" }), _jsx("button", { className: "danger", onClick: (e) => {
                            e.stopPropagation();
                            onDelete();
                        }, children: "Delete" })] })] }));
}
