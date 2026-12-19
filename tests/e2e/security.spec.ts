// A book is someone else's file. Nothing in it may run, and nothing in it may phone home.
import { test, expect, addFiles, epubFile, tap, sleep } from './helpers';
import { maliciousEpub } from '../fixtures/epub';

test('a hostile EPUB shows its text but none of its scripts run and nothing loads remotely', async ({ page, errors }) => {
  const remote: string[] = [];
  page.on('request', (r) => {
    if (/example\.invalid/.test(r.url())) remote.push(r.url());
  });
  await page.route(/example\.invalid/, (r) => r.abort());
  page.on('dialog', (d) => {
    errors.push(`a dialog opened: ${d.message()}`);
    d.dismiss();
  });

  await page.goto('/');
  await addFiles(page, [epubFile('innocent.epub', await maliciousEpub())]);
  await page.locator('.book-item', { hasText: 'Innocent Looking Book' }).click();
  await expect(page.locator('.page-view.role-current').getByText('A perfectly ordinary opening paragraph')).toBeVisible();

  // Tap the javascript: link and the paragraph with an onclick handler.
  for (const sel of ['#jslink', '#clickme']) {
    const box = await page.locator(`.page-view.role-current ${sel}`).boundingBox();
    if (box) await tap(page, box.x + box.width / 2, box.y + box.height / 2);
    await sleep(300);
  }
  await sleep(1000);

  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
  const leftovers = await page.evaluate(() => {
    const book = document.querySelectorAll('.book-columns');
    const found: string[] = [];
    for (const root of Array.from(book)) {
      for (const el of Array.from(root.querySelectorAll('*'))) {
        if (/^(script|iframe|object|embed|form|input|button|link|meta|style)$/i.test(el.localName)) found.push(el.localName);
        for (const a of Array.from(el.attributes)) {
          if (/^on/i.test(a.name)) found.push(`${el.localName}[${a.name}]`);
          if (/javascript:/i.test(a.value)) found.push(`${el.localName}[${a.name}=javascript:]`);
          if (/^(src|href|srcset)$/.test(a.name) && /^https?:/i.test(a.value) && el.localName !== 'a') found.push(`${el.localName}[${a.name}] remote`);
        }
      }
    }
    return found;
  });
  expect(leftovers).toEqual([]);
  expect(remote).toEqual([]);
  // Still the app, still in the book.
  expect(new URL(page.url()).origin).toBe('http://localhost:4173');
});
