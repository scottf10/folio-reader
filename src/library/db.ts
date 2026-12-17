import Dexie, { type EntityTable } from 'dexie';
import { openEpub } from '../epub/parse';

export type ReadStatus = 'none' | 'want' | 'reading' | 'finished';

export interface Loc {
  spine: number;
  frac: number;
}

export interface BookRecord {
  id: string;
  title: string;
  author: string;
  coverBlob?: Blob;
  /** Size of the EPUB file in bytes */
  fileSize: number;
  addedAt: number;
  lastOpenedAt: number;
  /** Whole-book progress, 0..1 */
  progress: number;
  loc?: Loc;
  status: ReadStatus;
  finishedAt?: number;
  /** Ids of custom collections this book belongs to */
  collections: string[];
  sample?: boolean;
}

export interface FileRecord {
  id: string;
  blob: Blob;
}

export interface CollectionRecord {
  id: string;
  name: string;
  createdAt: number;
}

export const db = new Dexie('folio') as Dexie & {
  books: EntityTable<BookRecord, 'id'>;
  files: EntityTable<FileRecord, 'id'>;
  collections: EntityTable<CollectionRecord, 'id'>;
};

db.version(1).stores({
  // Only indexed fields are listed; the rest are stored as-is.
  books: 'id, title, author, addedAt, lastOpenedAt, status, *collections',
  files: 'id',
  collections: 'id, name, createdAt',
});

async function fingerprint(buf: ArrayBuffer): Promise<string> {
  if (crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export type ImportResult =
  | { ok: true; id: string; title: string; duplicate: boolean }
  | { ok: false; name: string; error: string };

/** Add an EPUB to the library. Re-importing the same file returns the existing book. */
export async function importEpub(file: Blob, name: string, extra: Partial<BookRecord> = {}): Promise<ImportResult> {
  try {
    const buf = await file.arrayBuffer();
    const id = await fingerprint(buf);
    const existing = await db.books.get(id);
    if (existing) return { ok: true, id, title: existing.title, duplicate: true };

    const book = await openEpub(buf);
    let coverBlob: Blob | undefined;
    if (book.coverUrl) coverBlob = await (await fetch(book.coverUrl)).blob();
    book.close();

    const now = Date.now();
    await db.transaction('rw', db.books, db.files, async () => {
      await db.files.put({ id, blob: new Blob([buf], { type: 'application/epub+zip' }) });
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
        ...extra,
      });
    });
    // Ask the browser not to evict the library when storage runs low.
    navigator.storage?.persist?.().catch(() => undefined);
    return { ok: true, id, title: book.title, duplicate: false };
  } catch (e) {
    return { ok: false, name, error: e instanceof Error ? e.message : 'Not a readable EPUB file.' };
  }
}

const SAMPLES = ['./samples/moby-dick.epub', './samples/childrens-literature.epub'];
const SEEDED = 'folio.samplesSeeded';

/** Put the sample books on the shelf the first time the app runs. Deleting them later is respected. */
export async function seedSamples() {
  if (localStorage.getItem(SEEDED)) return;
  localStorage.setItem(SEEDED, '1');
  for (const url of SAMPLES) {
    try {
      const blob = await (await fetch(url)).blob();
      await importEpub(blob, url, { sample: true });
    } catch {
      /* offline on first run: skip samples */
    }
  }
}

export async function deleteBooks(ids: string[]) {
  await db.transaction('rw', db.books, db.files, async () => {
    await db.books.bulkDelete(ids);
    await db.files.bulkDelete(ids);
  });
}

export async function setStatus(ids: string[], status: ReadStatus) {
  await db.books
    .where('id')
    .anyOf(ids)
    .modify((b) => {
      b.status = status;
      if (status === 'finished') {
        b.finishedAt = Date.now();
      } else if (status !== 'reading') {
        delete b.finishedAt;
      }
    });
}

export async function addToCollection(ids: string[], collectionId: string) {
  await db.books
    .where('id')
    .anyOf(ids)
    .modify((b) => {
      if (!b.collections.includes(collectionId)) b.collections.push(collectionId);
    });
}

export async function removeFromCollection(ids: string[], collectionId: string) {
  await db.books
    .where('id')
    .anyOf(ids)
    .modify((b) => {
      b.collections = b.collections.filter((c) => c !== collectionId);
    });
}

export async function createCollection(name: string): Promise<string> {
  const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await db.collections.add({ id, name: name.trim() || 'Untitled Collection', createdAt: Date.now() });
  return id;
}

export async function renameCollection(id: string, name: string) {
  await db.collections.update(id, { name: name.trim() || 'Untitled Collection' });
}

export async function deleteCollection(id: string) {
  await db.transaction('rw', db.books, db.collections, async () => {
    await db.books.where('collections').equals(id).modify((b) => {
      b.collections = b.collections.filter((c) => c !== id);
    });
    await db.collections.delete(id);
  });
}

/** Called by the reader as you read. */
export async function saveProgress(id: string, loc: Loc, progress: number, atEnd: boolean) {
  await db.books.update(id, (b) => {
    b.loc = loc;
    b.progress = progress;
    b.lastOpenedAt = Date.now();
    if (atEnd && b.status !== 'finished') {
      b.status = 'finished';
      b.finishedAt = Date.now();
    } else if (b.status === 'none' || b.status === 'want') {
      b.status = 'reading';
    }
  });
}

export async function loadBookFile(id: string): Promise<Blob | undefined> {
  return (await db.files.get(id))?.blob;
}
