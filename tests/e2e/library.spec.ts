// The library: arranging books by hand.
import { test, expect, addFiles, epubFile, sleep } from './helpers';
import { plainEpub } from '../fixtures/epub';

test('a book dragged on the bookshelf stays where it was put', async ({ page }) => {
  await page.goto('/');
  const titles = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
  await addFiles(page, await Promise.all(titles.map(async (t) => epubFile(`${t}.epub`, await plainEpub(t, 'Ann Author', t, 1)))));
  await expect(page.locator('.book-item')).toHaveCount(5);
  await page.getByText(/^Sort:/).click();
  await page.getByText('Bookshelf', { exact: true }).click();
  const order = () => page.locator('section.shelf .book-item').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')!.split(' by ')[0]));
  await expect.poll(order).toHaveLength(5);
  const before = await order();

  // Press and hold the first book, carry it past the third, let go.
  const a = (await page.locator('section.shelf .book-item').nth(0).boundingBox())!;
  const c = (await page.locator('section.shelf .book-item').nth(2).boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const to = { x: c.x + c.width * 0.75, y: c.y + c.height / 2 };
  await touch('touchStart', from.x, from.y);
  await sleep(500);
  for (let i = 1; i <= 20; i++) {
    await touch('touchMove', from.x + ((to.x - from.x) * i) / 20, from.y + ((to.y - from.y) * i) / 20);
    await sleep(16);
  }
  await sleep(600);
  await touch('touchEnd');
  await sleep(600);

  const after = await order();
  expect(after).toEqual([before[1], before[2], before[0], ...before.slice(3)]);
  // Not opened by the drag
  await expect(page.locator('.page-view')).toHaveCount(0);
  // Still so after closing and reopening the app
  await page.reload();
  await expect.poll(order).toEqual(after);
});
