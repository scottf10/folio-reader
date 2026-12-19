// Reading and Read Aloud on the tablet.
import { test, expect, addFiles, epubFile, fakeSpeech, openBook, pageKey, problemsLogged, readerMenu, sleep, spoken, startReadAloud, tap } from './helpers';
import { picturesEpub, plainEpub } from '../fixtures/epub';

test('Read Aloud turns through pages of pictures without flicking back', async ({ page, context }) => {
  await fakeSpeech(context, 12);
  await page.goto('/');
  await addFiles(page, [epubFile('pics.epub', await picturesEpub())]);
  await openBook(page, 'Harbour Pictures');
  // Record every page shown, and whether it is mid-turn.
  await page.evaluate(() => {
    const log: { t: number; k: string }[] = ((window as any).__pages = []);
    let last = '';
    const tick = () => {
      const k = [...document.querySelectorAll<HTMLElement>('.page-view.role-current')].map((v) => v.dataset.key).join('+');
      const turning = !!document.querySelector('.page-view.role-upper');
      if (!turning && k !== last) log.push({ t: performance.now(), k: (last = k) });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await startReadAloud(page);
  // Read on through both runs of pictures, into chapter Two.
  await expect.poll(() => pageKey(page), { timeout: 60_000 }).toMatch(/^1:/);
  const log: { t: number; k: string }[] = await page.evaluate(() => (window as any).__pages);
  const keys = log.map((e) => e.k);
  // Never back to a page already left
  expect(keys.filter((k, i) => keys.indexOf(k) !== i), `pages shown: ${keys.join(' → ')}`).toEqual([]);
  // Each picture page stays long enough to see (Folio waits about a second on each).
  const dwell = log.slice(1, -1).map((e, i) => log[i + 2].t - e.t);
  expect(dwell.filter((d) => d < 500), `time on each page: ${dwell.map(Math.round).join(', ')} ms`).toEqual([]);
});

test('Read Aloud keeps going when the tablet turns or the text gets bigger, and stops on leaving the book', async ({ page, context }) => {
  await fakeSpeech(context, 40);
  await page.goto('/');
  await addFiles(page, [epubFile('harbour.epub', await plainEpub())]);
  await openBook(page, 'Harbour Days');
  await startReadAloud(page);

  let before = await spoken(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(2500);
  expect(await spoken(page), 'still reading after rotating').toBeGreaterThan(before + 10);
  expect(await page.evaluate(() => CSS.highlights.get('tts-spoken')?.size ?? 0)).toBeGreaterThan(0);

  await readerMenu(page);
  await page.getByRole('button', { name: 'Appearance' }).click();
  await page.getByRole('button', { name: 'Larger text' }).click();
  await page.getByRole('button', { name: 'Larger text' }).click();
  await page.keyboard.press('Escape');
  before = await spoken(page);
  await sleep(2000);
  expect(await spoken(page), 'still reading after a text size change').toBeGreaterThan(before + 10);

  await readerMenu(page);
  await page.getByRole('button', { name: 'Back to library' }).click();
  await sleep(800);
  before = await spoken(page);
  await sleep(1000);
  expect(await spoken(page), 'silent after leaving the book').toBe(before);
});

test('thirty quick taps turn pages and never leave a page stuck half-turned', async ({ page }) => {
  await page.goto('/');
  await addFiles(page, [epubFile('long.epub', await plainEpub('A Long Book', 'Ann Author', 'long', 40))]);
  await openBook(page, 'A Long Book');
  const start = await pageKey(page);
  const { width, height } = page.viewportSize()!;
  for (let i = 0; i < 30; i++) {
    await tap(page, width - 20, height / 2);
    await sleep(90);
  }
  await expect(page.locator('.page-view.role-upper')).toHaveCount(0, { timeout: 10_000 });
  expect(await pageKey(page)).not.toBe(start);
  // Still answers: one more tap turns one more page.
  const now = await pageKey(page);
  await tap(page, width - 20, height / 2);
  await expect.poll(() => pageKey(page)).not.toBe(now);
  expect(await problemsLogged(page)).toEqual([]);
});
