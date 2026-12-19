import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// Object URLs for cover images, cached per book so covers don't flicker when the
// library re-queries the database (Dexie hands back a fresh Blob each time).
const urlCache = new Map();
function coverUrl(book) {
    if (!book.coverBlob)
        return undefined;
    const hit = urlCache.get(book.id);
    if (hit && hit.size === book.coverBlob.size)
        return hit.url;
    if (hit)
        URL.revokeObjectURL(hit.url);
    const url = URL.createObjectURL(book.coverBlob);
    urlCache.set(book.id, { size: book.coverBlob.size, url });
    return url;
}
export function forgetCover(id) {
    const hit = urlCache.get(id);
    if (hit)
        URL.revokeObjectURL(hit.url);
    urlCache.delete(id);
}
function hue(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++)
        h = (h * 31 + text.charCodeAt(i)) % 360;
    return h;
}
/** The book's cover, or a generated one in a colour derived from the title. */
export function Cover({ book, className = '' }) {
    const url = coverUrl(book);
    if (url) {
        return (_jsx("div", { className: `cover ${className}`, children: _jsx("img", { src: url, alt: "", draggable: false }) }));
    }
    const h = hue(book.title);
    return (_jsx("div", { className: `cover ${className}`, children: _jsxs("div", { className: "cover-fallback", style: { background: `linear-gradient(160deg, hsl(${h} 45% 42%), hsl(${(h + 25) % 360} 50% 24%))` }, children: [_jsx("span", { children: book.title }), _jsx("small", { children: book.author })] }) }));
}
