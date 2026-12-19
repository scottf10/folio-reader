// Backup and restore: your library leaves the app as one open .zip file and comes back intact.
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { test, expect, addFiles, addAudiobook, newDevice, epubFile, openStorage, putRecords, table, type Page } from './helpers';
import { plainEpub } from '../fixtures/epub';

const GEMINI = 'TEST-GEMINI-KEY-must-never-leave';
const CLOUD = 'TEST-CLOUD-KEY-must-never-leave';

/** A library with a book, an audiobook, a highlight, a place in the book and some settings. */
async function makeLibrary(page: Page, book: Buffer) {
  await page.goto('/');
  await addFiles(page, [epubFile('harbour.epub', book)]);
  await expect(page.locator('.book-item', { hasText: 'Harbour Days' })).toBeVisible();
  await addAudiobook(page);
  await expect(page.locator('.book-item', { hasText: 'Test Audiobook' })).toBeVisible();

  const [b] = (await table(page, 'books')).filter((x) => x.title === 'Harbour Days');
  await putRecords(page, 'books', [{ ...(await rawBook(page, b.id)), loc: { spine: 1, frac: 0.4, offset: 1234 }, progress: 0.47, status: 'reading', lastOpenedAt: Date.now() }]);
  const now = Date.now();
  await putRecords(page, 'annotations', [
    { id: 'hl-test', bookId: b.id, kind: 'highlight', spine: 0, start: 10, end: 60, text: 'The harbour lay quiet under a low grey sky', color: 'green', note: 'Lovely line', chapter: 'Chapter One', createdAt: now, updatedAt: now },
  ]);
  await page.evaluate(
    ([g, c]: string[]) => {
      localStorage.setItem('folio.geminiKey', g);
      localStorage.setItem('folio.cloudTtsKey', c);
      localStorage.setItem('folio.appTheme', 'sepia');
    },
    [GEMINI, CLOUD],
  );
  await page.reload();
  return b.id as string;
}

/** The book record as stored, blobs and all (table() flattens blobs). */
const rawBook = (page: Page, id: string) =>
  page.evaluate(
    (id: string) =>
      new Promise<any>((resolve) => {
        const open = indexedDB.open('folio');
        open.onsuccess = () => {
          const req = open.result.transaction('books').objectStore('books').get(id);
          req.onsuccess = () => (open.result.close(), resolve(req.result));
        };
      }),
    id,
  );

async function backUp(page: Page, opts: { books: boolean; audiobooks: boolean }) {
  await openStorage(page);
  const box = (name: string) => page.locator('.backup label', { hasText: name }).locator('input');
  await box('Book files').setChecked(opts.books);
  await box('Imported audiobooks').setChecked(opts.audiobooks);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Back Up Now/ }).click();
  const d = await download;
  expect(d.suggestedFilename()).toMatch(/^Folio backup \d{4}-\d\d-\d\d\.zip$/);
  return readFileSync((await d.path())!);
}

async function restore(page: Page, zip: Buffer, settings = false) {
  await openStorage(page);
  await page.locator('.backup input[type=file]').setInputFiles({ name: 'backup.zip', mimeType: 'application/zip', buffer: zip });
  const dialog = page.getByRole('dialog', { name: 'Restore this backup?' });
  await expect(dialog).toBeVisible();
  if (settings) await dialog.getByLabel(/Also restore settings/).check();
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(page.locator('.backup-result')).toBeVisible();
  return (await page.locator('.backup-result').textContent()) ?? '';
}

test('a full backup restores the library on a new device, without API keys', async ({ page, browser, errors }) => {
  const book = await plainEpub();
  const bookId = await makeLibrary(page, book);
  const zipBytes = await backUp(page, { books: true, audiobooks: true });

  // It's an ordinary zip anyone can open, with readable highlights and no secrets anywhere in it.
  const zip = await JSZip.loadAsync(zipBytes);
  const names = Object.keys(zip.files);
  expect(names).toContain('folio-backup.json');
  expect(names).toContain('README.txt');
  expect(names.some((n) => n.startsWith('books/') && n.endsWith('.epub'))).toBe(true);
  expect(names.filter((n) => n.startsWith('audiobooks/') && n.endsWith('.mp3'))).toHaveLength(3);
  const md = await zip.file(names.find((n) => n.startsWith('highlights/'))!)!.async('string');
  expect(md).toContain('The harbour lay quiet under a low grey sky');
  expect(md).toContain('Lovely line');
  for (const n of names) {
    const text = (await zip.file(n)?.async('string')) ?? '';
    expect(text, n).not.toContain(GEMINI);
    expect(text, n).not.toContain(CLOUD);
  }
  const manifest = JSON.parse(await zip.file('folio-backup.json')!.async('string'));
  expect(manifest.format).toBe('folio-backup');
  expect(Object.keys(manifest.settings).some((k) => /key/i.test(k))).toBe(false);

  // A new device: empty storage.
  const p2 = await newDevice(browser, errors);
  await p2.goto('/');
  const summary = await restore(p2, zipBytes, true);
  expect(summary).toContain('2 new books');
  expect(summary).toContain('1 highlight');
  expect(summary).toContain('1 audiobook');

  const books = await table(p2, 'books');
  const restored = books.find((b) => b.id === bookId);
  expect(restored).toMatchObject({ title: 'Harbour Days', progress: 0.47, status: 'reading', loc: { spine: 1, offset: 1234 } });
  expect((await table(p2, 'files')).find((f) => f.id === bookId)?.blob.blobSize).toBe(book.length);
  expect(await table(p2, 'annotations')).toEqual([expect.objectContaining({ id: 'hl-test', note: 'Lovely line', bookId })]);
  const track = (await table(p2, 'audioTracks')).find((t) => t.kind === 'imported');
  expect(track?.files).toHaveLength(3);
  expect(await table(p2, 'audioFiles')).toHaveLength(3);
  // Settings came back (they were asked for); keys did not.
  const ls = await p2.evaluate(() => ({ ...localStorage }));
  expect(ls['folio.appTheme']).toBe('sepia');
  expect(ls['folio.geminiKey']).toBeUndefined();
  expect(ls['folio.cloudTtsKey']).toBeUndefined();

  // The library shows both, and the book opens at its place.
  await p2.reload();
  await expect(p2.locator('.book-item', { hasText: 'Harbour Days' })).toBeVisible();
  await expect(p2.locator('.book-item', { hasText: 'Test Audiobook' })).toBeVisible();

  // Restoring the same backup again changes nothing and duplicates nothing.
  const again = await restore(p2, zipBytes);
  expect(again).toContain('0 new books');
  expect(await table(p2, 'books')).toHaveLength(2);
  expect(await table(p2, 'annotations')).toHaveLength(1);
  expect(await table(p2, 'audioFiles')).toHaveLength(3);
  await p2.context().close();
});

test('a small backup without book files brings highlights back when the book is added again', async ({ page, browser, errors }) => {
  const book = await plainEpub();
  const bookId = await makeLibrary(page, book);
  const zipBytes = await backUp(page, { books: false, audiobooks: false });
  expect(zipBytes.length).toBeLessThan(book.length + 20_000);

  const p2 = await newDevice(browser, errors);
  await p2.goto('/');
  await restore(p2, zipBytes);
  await expect(p2.getByText(/Waiting for its book file: “Harbour Days”/)).toBeVisible();
  // The audiobook had no audio in the backup, so it isn't half-restored.
  expect((await table(p2, 'books')).length).toBe(0);
  expect(await table(p2, 'annotations')).toHaveLength(1);

  // Add the same book: its place and status come back with it.
  await addFiles(p2, [epubFile('harbour again.epub', book)]);
  await expect(p2.locator('.book-item', { hasText: 'Harbour Days' })).toBeVisible();
  await expect.poll(async () => (await table(p2, 'books')).find((b) => b.id === bookId)?.progress).toBe(0.47);
  const b = (await table(p2, 'books')).find((x) => x.id === bookId);
  expect(b).toMatchObject({ status: 'reading', loc: { spine: 1, offset: 1234 } });
  expect(await p2.evaluate(() => localStorage.getItem('folio.pendingRestore'))).toBeNull();
  await p2.context().close();
});

test('a file that is not a backup is refused clearly', async ({ page }) => {
  await page.goto('/');
  await openStorage(page);
  await page.locator('.backup input[type=file]').setInputFiles({ name: 'notes.zip', mimeType: 'application/zip', buffer: Buffer.from('hello, not a zip') });
  await expect(page.getByRole('alert')).toContainText('isn’t a Folio backup');
  const other = await new JSZip().file('a.txt', 'hi').generateAsync({ type: 'nodebuffer' });
  await page.locator('.backup input[type=file]').setInputFiles({ name: 'other.zip', mimeType: 'application/zip', buffer: other });
  await expect(page.getByRole('alert')).toContainText('no folio-backup.json');
});
