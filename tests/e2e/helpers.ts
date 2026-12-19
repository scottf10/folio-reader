import { test as base, expect, type Page, type BrowserContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export { expect };

const AUDIO = join(import.meta.dirname, '..', 'fixtures', 'audio');
export const audiobookParts = () =>
  ['01 - part.mp3', '02 - part.mp3', '03 - part.mp3'].map((name) => ({ name, mimeType: 'audio/mpeg', buffer: readFileSync(join(AUDIO, name)) }));

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Skip the first-run screens, tips and sample books. */
export async function firstRunDone(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    if (localStorage.getItem('setup')) return;
    for (const k of ['setup', 'folio.tip.highlight', 'folio.translate.prompted', 'folio.samplesSeeded']) localStorage.setItem(k, '1');
  });
}

/**
 * A pretend speech engine: says each word every `wordMs`, reporting word boundaries like Android's.
 * Read Aloud then runs at a known pace, with no sound.
 */
export async function fakeSpeech(ctx: BrowserContext, wordMs = 60) {
  await ctx.addInitScript((wordMs) => {
    (window as any).SpeechSynthesisUtterance = class {
      text: string;
      constructor(t: string) {
        this.text = t;
      }
    };
    const synth = {
      t: 0 as any,
      speaking: false,
      paused: false,
      cancel() {
        clearInterval(this.t);
      },
      pause() {},
      resume() {},
      getVoices: () => [],
      addEventListener() {},
      removeEventListener() {},
      speak(u: any) {
        if (!u.text.trim()) return;
        const words = [...u.text.matchAll(/\S+/g)];
        let i = 0;
        clearInterval(this.t);
        this.t = setInterval(() => {
          if (i < words.length) {
            (window as any).__spoken = ((window as any).__spoken ?? 0) + 1;
            u.onboundary?.({ name: 'word', charIndex: words[i++].index, charLength: 0 });
          }
          else {
            clearInterval(this.t);
            u.onend?.({});
          }
        }, wordMs);
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  }, wordMs);
}

/** Collect uncaught errors; tests end by expecting none. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Add the three-part test audiobook as one audiobook. */
export async function addAudiobook(page: Page) {
  await addFiles(page, audiobookParts());
  const dialog = page.getByRole('dialog', { name: /Add 3 Audio Files/ });
  await dialog.locator('.dialog-actions .btn.primary').click();
  await expect(dialog).toBeHidden();
}

/** A second device: a fresh browser profile with nothing stored. */
export async function newDevice(browser: import('@playwright/test').Browser, errors: string[]) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 1280 }, hasTouch: true, isMobile: true });
  await firstRunDone(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}

/** Add files through the library's Add button. */
export async function addFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  if (!(await page.locator('header input[type=file]').count())) await page.getByRole('button', { name: /^All Books/ }).click();
  await page.setInputFiles('header input[type=file] >> nth=0', files);
}

export const epubFile = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/epub+zip', buffer });

/** A finger tap (touch events, as on the tablet). */
export async function tap(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await sleep(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Every record in one of Folio's database tables (read straight from IndexedDB). */
export function table<T = any>(page: Page, name: string): Promise<T[]> {
  return page.evaluate(
    (name) =>
      new Promise<any[]>((resolve, reject) => {
        const open = indexedDB.open('folio');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(name)) return resolve([]), db.close();
          const req = db.transaction(name).objectStore(name).getAll();
          req.onsuccess = () => {
            // Blobs don't cross into the test; report their size instead.
            resolve(req.result.map((r) => JSON.parse(JSON.stringify(r, (_, v) => (v instanceof Blob ? { blobSize: v.size } : v)))));
            db.close();
          };
          req.onerror = () => reject(req.error);
        };
      }),
    name,
  );
}

/** Write records into a table, as if Folio had stored them. */
export function putRecords(page: Page, name: string, records: object[]) {
  return page.evaluate(
    ({ name, records }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('folio');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(name, 'readwrite');
          for (const r of records) tx.objectStore(name).put(r);
          tx.oncomplete = () => (db.close(), resolve());
          tx.onerror = () => reject(tx.error);
        };
      }),
    { name, records },
  );
}

/** Words the pretend speech engine has said so far */
export const spoken = (page: Page) => page.evaluate(() => (window as any).__spoken ?? 0);

/** What's on screen in the reader: the current page(s) */
export const pageKey = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.page-view.role-current')].map((v) => v.dataset.key).join('+'));

/** Show the reader's toolbars (a tap at the very top never lands on a word). */
export async function readerMenu(page: Page) {
  const w = page.viewportSize()!.width;
  for (let i = 0; i < 5 && !(await page.locator('.reader-bar.top.shown').count()); i++) {
    await tap(page, w / 2, 12);
    await sleep(600);
  }
  await expect(page.locator('.reader-bar.top.shown')).toBeVisible();
}

/** Open a book from the library and wait for its first page. */
export async function openBook(page: Page, title: string) {
  await page.locator('.book-item', { hasText: title }).first().click();
  await expect(page.locator('.page-view.role-current .book-columns')).toBeVisible();
  await sleep(800);
}

export async function startReadAloud(page: Page) {
  await readerMenu(page);
  await page.locator('.reader-bar.top').getByRole('button', { name: 'Read aloud' }).click();
  await expect.poll(() => spoken(page)).toBeGreaterThan(3);
}

/** Folio's own error log (Settings → Diagnostics), problems only */
export const problemsLogged = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem('folio.log.v1') || '[]')
      .filter((e: any) => e.kind !== 'info')
      .map((e: any) => `${e.kind}: ${e.message}`),
  );

/** Open Settings → Storage & Downloads */
export async function openStorage(page: Page) {
  await page.getByRole('button', { name: /Storage/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Backup' })).toBeVisible();
}

export { type Page };

/** Every test fails on an uncaught error in the page (`errors` also collects them from other pages). */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors = watchErrors(page);
      await use(errors);
      expect(errors, 'uncaught errors in the page').toEqual([]);
    },
    { auto: true },
  ],
  context: async ({ context }, use) => {
    await firstRunDone(context);
    await use(context);
  },
});
