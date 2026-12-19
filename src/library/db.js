import Dexie from 'dexie';
import { openBook, detectFormat } from '../epub/open';
import { PdfPasswordError } from '../epub/pdf';
export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'];
export const db = new Dexie('folio');
db.version(1).stores({
    // Only indexed fields are listed; the rest are stored as-is.
    books: 'id, title, author, addedAt, lastOpenedAt, status, *collections',
    files: 'id',
    collections: 'id, name, createdAt',
});
db.version(2).stores({
    annotations: 'id, bookId, [bookId+spine], createdAt',
});
db.version(3).stores({
    translations: 'id, bookId, [bookId+lang]',
});
db.version(4).stores({
    ttsAudio: 'id, lastUsed',
});
export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
async function fingerprint(buf) {
    if (crypto?.subtle) {
        const digest = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
let askPassword = async () => null;
export const setPasswordPrompt = (fn) => (askPassword = fn);
const passwords = new Map();
/** Open a book file, asking for a PDF's password if it has one. */
export async function openBookFile(data, name, id) {
    let password = id ? passwords.get(id) : undefined;
    for (;;) {
        try {
            const book = await openBook(data, { name, password });
            if (id && password)
                passwords.set(id, password);
            return book;
        }
        catch (e) {
            if (!(e instanceof PdfPasswordError))
                throw e;
            const p = await askPassword(name, e.incorrect || !!password);
            if (p == null)
                throw new Error('it needs a password to open.');
            password = p;
        }
    }
}
/** Add an EPUB or PDF to the library. Re-importing the same file returns the existing book. */
export async function importEpub(file, name, extra = {}) {
    try {
        const buf = await file.arrayBuffer();
        const id = await fingerprint(buf);
        const existing = await db.books.get(id);
        if (existing)
            return { ok: true, id, title: existing.title, duplicate: true };
        const format = (await detectFormat(buf)) ?? 'epub';
        const book = await openBookFile(buf, name, id);
        let coverBlob;
        if (book.coverUrl)
            coverBlob = await (await fetch(book.coverUrl)).blob();
        book.close();
        const now = Date.now();
        await db.transaction('rw', db.books, db.files, async () => {
            await db.files.put({ id, blob: new Blob([buf], { type: format === 'pdf' ? 'application/pdf' : 'application/epub+zip' }) });
            await db.books.put({
                id,
                title: book.title,
                author: book.author,
                coverBlob,
                fileSize: buf.byteLength,
                addedAt: now,
                lastOpenedAt: 0,
                progress: 0,
                status: 'none',
                collections: [],
                format,
                ...extra,
            });
        });
        // Ask the browser not to evict the library when storage runs low.
        navigator.storage?.persist?.().catch(() => undefined);
        return { ok: true, id, title: book.title, duplicate: false };
    }
    catch (e) {
        return { ok: false, name, error: e instanceof Error ? e.message : 'it isn’t a readable EPUB or PDF file.' };
    }
}
const SAMPLES = ['./samples/moby-dick.epub', './samples/childrens-literature.epub'];
const SEEDED = 'folio.samplesSeeded';
/** Put the sample books on the shelf the first time the app runs. Deleting them later is respected. */
export async function seedSamples() {
    if (localStorage.getItem(SEEDED))
        return;
    localStorage.setItem(SEEDED, '1');
    for (const url of SAMPLES) {
        try {
            const blob = await (await fetch(url)).blob();
            await importEpub(blob, url, { sample: true });
        }
        catch {
            /* offline on first run: skip samples */
        }
    }
}
export async function deleteBooks(ids) {
    await db.transaction('rw', [db.books, db.files, db.annotations, db.translations], async () => {
        await db.books.bulkDelete(ids);
        await db.files.bulkDelete(ids);
        await db.annotations.where('bookId').anyOf(ids).delete();
        await db.translations.where('bookId').anyOf(ids).delete();
    });
}
// ---------- Bookshelf order ----------
/**
 * The order of the Bookshelf sort: books in the places they were put, with books not yet
 * arranged (new ones) at the front, newest first.
 */
export const shelfCompare = (a, b) => (a.shelf ?? -1) - (b.shelf ?? -1) || b.addedAt - a.addedAt;
/** Save the whole library's shelf order (every book id, front to back). */
export async function saveShelfOrder(ids) {
    await db.transaction('rw', db.books, async () => {
        await Promise.all(ids.map((id, i) => db.books.update(id, { shelf: i })));
    });
}
export async function setStatus(ids, status) {
    await db.books
        .where('id')
        .anyOf(ids)
        .modify((b) => {
        b.status = status;
        if (status === 'finished') {
            b.finishedAt = Date.now();
        }
        else if (status !== 'reading') {
            delete b.finishedAt;
        }
    });
}
export async function addToCollection(ids, collectionId) {
    await db.books
        .where('id')
        .anyOf(ids)
        .modify((b) => {
        if (!b.collections.includes(collectionId))
            b.collections.push(collectionId);
    });
}
export async function removeFromCollection(ids, collectionId) {
    await db.books
        .where('id')
        .anyOf(ids)
        .modify((b) => {
        b.collections = b.collections.filter((c) => c !== collectionId);
    });
}
export async function createCollection(name) {
    const id = newId('c');
    await db.collections.add({ id, name: name.trim() || 'Untitled Collection', createdAt: Date.now() });
    return id;
}
export async function renameCollection(id, name) {
    await db.collections.update(id, { name: name.trim() || 'Untitled Collection' });
}
export async function deleteCollection(id) {
    await db.transaction('rw', db.books, db.collections, async () => {
        await db.books.where('collections').equals(id).modify((b) => {
            b.collections = b.collections.filter((c) => c !== id);
        });
        await db.collections.delete(id);
    });
}
/** Called by the reader as you read. */
export async function saveProgress(id, loc, progress, atEnd) {
    await db.books.update(id, (b) => {
        b.loc = loc;
        b.progress = progress;
        b.lastOpenedAt = Date.now();
        if (atEnd && b.status !== 'finished') {
            b.status = 'finished';
            b.finishedAt = Date.now();
        }
        else if (b.status === 'none' || b.status === 'want') {
            b.status = 'reading';
        }
    });
}
export async function loadBookFile(id) {
    return (await db.files.get(id))?.blob;
}
// ---------- Highlights & bookmarks ----------
/**
 * Save a highlight over [start, end). Highlights it overlaps are merged into it,
 * keeping their notes, the way a reader expects when re-highlighting a passage.
 */
export async function addHighlight(bookId, spine, start, end, textOf, fields) {
    return db.transaction('rw', db.annotations, async () => {
        const overlapping = (await db.annotations.where({ bookId, spine }).toArray()).filter((a) => a.kind === 'highlight' && a.start < end && a.end > start);
        const s = Math.min(start, ...overlapping.map((a) => a.start));
        const e = Math.max(end, ...overlapping.map((a) => a.end));
        const notes = [...overlapping.map((a) => a.note), fields.note].filter(Boolean);
        const now = Date.now();
        const id = newId('h');
        await db.annotations.bulkDelete(overlapping.map((a) => a.id));
        await db.annotations.add({
            id,
            bookId,
            kind: 'highlight',
            spine,
            start: s,
            end: e,
            text: textOf(s, e),
            color: fields.color ?? overlapping[0]?.color ?? 'yellow',
            style: fields.style ?? overlapping[0]?.style ?? 'highlight',
            note: notes.length ? [...new Set(notes)].join('\n\n') : undefined,
            chapter: fields.chapter ?? overlapping[0]?.chapter,
            createdAt: Math.min(now, ...overlapping.map((a) => a.createdAt)),
            updatedAt: now,
        });
        return id;
    });
}
export async function updateAnnotation(id, patch) {
    await db.annotations.update(id, { ...patch, updatedAt: Date.now() });
}
export async function deleteAnnotation(id) {
    await db.annotations.delete(id);
}
export async function addBookmark(bookId, spine, offset, text) {
    const now = Date.now();
    await db.annotations.add({
        id: newId('m'),
        bookId,
        kind: 'bookmark',
        spine,
        start: offset,
        end: offset,
        text,
        createdAt: now,
        updatedAt: now,
    });
}
