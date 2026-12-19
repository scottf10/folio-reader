// Updating Folio must never lose a library. Each test builds the database exactly as an older version
// left it (Dexie version n is IndexedDB version n × 10), then starts today's app on it.
import { test, expect, table } from './helpers';
import { plainEpub } from '../fixtures/epub';
import type { Page } from '@playwright/test';

/** Store layouts by Dexie version, as src/library/db.ts declared them then. */
const SCHEMAS: Record<number, Record<string, string>> = {
  1: { books: 'id, title, author, addedAt, lastOpenedAt, status, *collections', files: 'id', collections: 'id, name, createdAt' },
  2: { annotations: 'id, bookId, [bookId+spine], createdAt' },
  3: { translations: 'id, bookId, [bookId+lang]' },
  4: { ttsAudio: 'id, lastUsed' },
};

/** Create the database as Dexie version `v` would have, and fill it. */
async function oldDatabase(page: Page, v: number, book: Buffer, records: Record<string, object[]>) {
  // A blank page on the app's origin, so the app itself doesn't open the database first.
  await page.route('**/blank.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
  await page.goto('/blank.html');
  const stores: Record<string, string> = Object.assign({}, ...Object.entries(SCHEMAS).filter(([n]) => Number(n) <= v).map(([, s]) => s));
  await page.evaluate(
    async ({ v, stores, book, records }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('folio', v * 10);
        req.onupgradeneeded = () => {
          for (const [name, spec] of Object.entries(stores)) {
            const [key, ...indexes] = spec.split(',').map((s) => s.trim());
            const store = req.result.createObjectStore(name, { keyPath: key });
            for (const ix of indexes) {
              const multi = ix.startsWith('*');
              const compound = ix.startsWith('[');
              const name = ix.replace(/^\*/, '');
              const path = compound ? name.slice(1, -1).split('+') : name;
              store.createIndex(name, path, { multiEntry: multi });
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const all = { ...records, files: [{ id: 'old-book', blob: new Blob([new Uint8Array(book)], { type: 'application/epub+zip' }) }] };
      const tx = db.transaction(Object.keys(all), 'readwrite');
      for (const [name, rows] of Object.entries(all)) for (const r of rows as object[]) tx.objectStore(name).put(r);
      await new Promise((r) => (tx.oncomplete = r));
      db.close();
    },
    { v, stores, book: [...book], records },
  );
}

const now = Date.now();
const oldBook = (size: number) => ({
  // Books from before PDFs and audiobooks have no `format`, `lang` or `shelf`.
  id: 'old-book', title: 'Harbour Days', author: 'Ann Author', fileSize: size, addedAt: now - 9e8, lastOpenedAt: now - 5e8,
  progress: 0.31, loc: { spine: 1, frac: 0.2 }, status: 'reading', collections: ['col-1'],
});

for (const v of [1, 2, 3, 4]) {
  test(`a library from database version ${v} opens in today’s Folio with nothing lost`, async ({ page }) => {
    const book = await plainEpub();
    const records: Record<string, object[]> = {
      books: [oldBook(book.length)],
      collections: [{ id: 'col-1', name: 'Seaside', createdAt: now - 9e8 }],
    };
    if (v >= 2)
      records.annotations = [
        { id: 'hl-old', bookId: 'old-book', kind: 'highlight', spine: 0, start: 5, end: 40, text: 'The harbour lay quiet', color: 'yellow', createdAt: now - 4e8, updatedAt: now - 4e8 },
      ];
    if (v >= 3) records.translations = [{ id: 'old-book:es:0', bookId: 'old-book', lang: 'es', spine: 0, html: '<p>El puerto</p>', createdAt: now - 3e8 }];
    // Spoken audio cached before downloads existed: no book, no tracks.
    if (v >= 4) records.ttsAudio = [{ id: 'tts-old', audio: null, words: [], size: 10, lastUsed: now - 2e8 }];
    await oldDatabase(page, v, book, records);

    await page.goto('/');
    await expect(page.locator('.book-item', { hasText: 'Harbour Days' })).toBeVisible();
    expect(await page.evaluate(() => indexedDB.databases().then((d) => d.find((x) => x.name === 'folio')?.version))).toBe(50);

    expect(await table(page, 'books')).toEqual([expect.objectContaining({ id: 'old-book', progress: 0.31, status: 'reading', collections: ['col-1'] })]);
    expect(await table(page, 'collections')).toHaveLength(1);
    expect(await table(page, 'files')).toEqual([{ id: 'old-book', blob: { blobSize: book.length } }]);
    if (v >= 2) expect(await table(page, 'annotations')).toEqual([expect.objectContaining({ id: 'hl-old' })]);
    if (v >= 3) expect(await table(page, 'translations')).toHaveLength(1);
    if (v >= 4) expect(await table(page, 'ttsAudio')).toEqual([expect.objectContaining({ id: 'tts-old' })]);
    expect(await table(page, 'audioTracks')).toEqual([]);

    // The old book opens where it was left (chapter two), and its collection still lists it.
    await page.locator('.book-item', { hasText: 'Harbour Days' }).click();
    await expect(page.locator('.page-view.role-current').getByText(/Second paragraph/).first()).toBeVisible();
  });
}
