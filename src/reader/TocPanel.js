import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { ColorFilter, matchesFilter } from '../library/ColorFilter';
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
export function TocPanel(props) {
    const { book, current, annotations, chapterLabel } = props;
    const [tab, setTab] = useState(props.initialTab ?? 'contents');
    const [filter, setFilter] = useState('all');
    const listRef = useRef(null);
    useEffect(() => {
        if (tab === 'contents')
            listRef.current?.querySelector('.toc-item.current')?.scrollIntoView({ block: 'center' });
    }, [tab]);
    const ordered = [...annotations].sort((a, b) => a.spine - b.spine || a.start - b.start);
    const allHighlights = ordered.filter((a) => a.kind === 'highlight');
    const highlights = allHighlights.filter((a) => matchesFilter(a, filter));
    const bookmarks = ordered.filter((a) => a.kind === 'bookmark');
    // The current chapter is the last entry whose spine index is at or before the reading position.
    const flat = [];
    const walk = (items, depth) => items.forEach((item) => {
        flat.push({ item, depth });
        walk(item.children, depth + 1);
    });
    walk(book.toc, 0);
    let currentIdx = -1;
    flat.forEach((f, i) => {
        if (f.item.spineIndex >= 0 && f.item.spineIndex <= current)
            currentIdx = i;
    });
    const grouped = (list) => {
        const out = [];
        for (const a of list) {
            if (out.at(-1)?.spine !== a.spine)
                out.push({ spine: a.spine, items: [] });
            out.at(-1).items.push(a);
        }
        return out;
    };
    return (_jsxs("aside", { className: "sheet toc", role: "dialog", "aria-label": "Contents and annotations", children: [_jsxs("div", { className: "sheet-head", children: [book.coverUrl && _jsx("img", { src: book.coverUrl, alt: "", className: "toc-cover" }), _jsxs("div", { children: [_jsx("div", { className: "toc-title", children: book.title }), _jsx("div", { className: "toc-author", children: book.author })] })] }), _jsx("div", { className: "tabs", role: "tablist", children: [
                    ['contents', 'Contents'],
                    ['highlights', `Highlights${allHighlights.length ? ` ${allHighlights.length}` : ''}`],
                    ['bookmarks', `Bookmarks${bookmarks.length ? ` ${bookmarks.length}` : ''}`],
                ].map(([id, label]) => (_jsx("button", { role: "tab", "aria-selected": tab === id, className: tab === id ? 'on' : '', onClick: () => setTab(id), children: label }, id))) }), tab === 'highlights' && allHighlights.length > 0 && (_jsx(ColorFilter, { value: filter, onChange: setFilter, items: allHighlights })), _jsxs("div", { className: "toc-list", ref: listRef, children: [tab === 'contents' &&
                        flat.map(({ item, depth }, i) => (_jsx("button", { className: `toc-item ${i === currentIdx ? 'current' : ''}`, style: { paddingLeft: 20 + depth * 18 }, disabled: item.spineIndex < 0, onClick: () => props.onPick(item), children: item.label }, i))), tab === 'highlights' &&
                        (highlights.length ? (grouped(highlights).map((g) => (_jsxs("section", { children: [_jsx("h4", { className: "anno-chapter", children: chapterLabel(g.spine) }), g.items.map((a) => (_jsxs("div", { className: "anno", onClick: () => props.onPickAnnotation(a), children: [_jsx("span", { className: `anno-swatch hl-${a.color ?? 'yellow'} ${a.style === 'underline' ? 'ul' : ''}` }), _jsxs("div", { className: "anno-body", children: [_jsx("div", { className: "anno-text", children: a.text }), a.note && _jsx("div", { className: "anno-note", children: a.note }), _jsxs("div", { className: "anno-meta", children: [fmtDate(a.createdAt), _jsx("button", { onClick: (e) => {
                                                                e.stopPropagation();
                                                                props.onEditNote(a);
                                                            }, children: a.note ? 'Edit Note' : 'Add Note' }), _jsx("button", { className: "danger", onClick: (e) => {
                                                                e.stopPropagation();
                                                                props.onDeleteAnnotation(a);
                                                            }, children: "Delete" })] })] })] }, a.id)))] }, g.spine)))) : allHighlights.length ? (_jsxs("div", { className: "anno-empty", children: [_jsx("strong", { children: "None in this colour" }), "Choose another colour above, or All."] })) : (_jsxs("div", { className: "anno-empty", children: [_jsx("strong", { children: "No highlights yet" }), "Press and hold a word (or drag across text with a mouse), then choose Highlight."] }))), tab === 'bookmarks' &&
                        (bookmarks.length ? (bookmarks.map((a) => (_jsxs("div", { className: "anno", onClick: () => props.onPickAnnotation(a), children: [_jsx("span", { className: "anno-ribbon", "aria-hidden": "true" }), _jsxs("div", { className: "anno-body", children: [_jsx("div", { className: "anno-chapter-inline", children: chapterLabel(a.spine) }), _jsxs("div", { className: "anno-text dim", children: [a.text, "\u2026"] }), _jsxs("div", { className: "anno-meta", children: [fmtDate(a.createdAt), _jsx("button", { className: "danger", onClick: (e) => {
                                                        e.stopPropagation();
                                                        props.onDeleteAnnotation(a);
                                                    }, children: "Delete" })] })] })] }, a.id)))) : (_jsxs("div", { className: "anno-empty", children: [_jsx("strong", { children: "No bookmarks yet" }), "Tap the bookmark button at the top of the page to mark your place."] })))] }), tab === 'highlights' && highlights.length > 0 && (_jsxs("div", { className: "sheet-foot", children: [_jsx("button", { className: "foot-btn", onClick: props.onCopyAll, children: "Copy as Markdown" }), _jsx("button", { className: "foot-btn primary", onClick: props.onExport, children: "Export\u2026" })] }))] }));
}
