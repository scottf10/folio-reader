// Listening: imported audiobooks, and narration saved from an online voice (mocked: no real API is called).
import { test, expect, addAudiobook, addFiles, epubFile, openBook, readerMenu, sleep, table } from './helpers';
import { plainEpub } from '../fixtures/epub';
import type { BrowserContext } from '@playwright/test';

test('an imported audiobook plays, keeps its place and resumes after closing the app', async ({ page }) => {
  await page.goto('/');
  await addAudiobook(page);
  await page.locator('.book-item', { hasText: 'Test Audiobook' }).click();
  const pause = page.locator('.player-screen').getByRole('button', { name: 'Pause', exact: true });
  const play = page.locator('.player-screen').getByRole('button', { name: 'Play', exact: true });
  if (await play.isVisible()) await play.click();
  await expect(pause).toBeVisible();
  await sleep(3000);
  await pause.click();
  await expect(play).toBeVisible();
  await expect.poll(async () => (await table(page, 'audioTracks'))[0]?.pos?.time ?? 0).toBeGreaterThan(2);
  const at = (await table(page, 'audioTracks'))[0].pos.time;

  // Close and reopen the app: the same place.
  await page.reload();
  const track = (await table(page, 'audioTracks'))[0];
  expect(Math.abs(track.pos.time - at)).toBeLessThan(0.5);
});

/** Pretend Google Cloud voices: each passage is three seconds of tone, with word timings. */
async function fakeCloudVoices(ctx: BrowserContext) {
  const calls: { url: string; key: string | undefined; text: string }[] = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  const wav = (sec: number, rate = 24000) => {
    const n = Math.round(sec * rate);
    const b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 20) * 3000 * (Math.floor(i / 2400) % 2)), 44 + i * 2);
    return b;
  };
  await ctx.route('https://texttospeech.googleapis.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    calls.push({ url: req.url(), key: req.headers()['x-goog-api-key'], text: req.postData() ?? '' });
    if (req.method() === 'GET')
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ voices: [{ name: 'en-US-Standard-F', languageCodes: ['en-US'], ssmlGender: 'FEMALE' }] }) });
    const body = JSON.parse(req.postData()!);
    const n = ((body.input.ssml || '').match(/<mark/g) || []).length;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: cors,
      body: JSON.stringify({ audioContent: wav(3).toString('base64'), timepoints: Array.from({ length: n }, (_, i) => ({ markName: `s${i}`, timeSeconds: (3 * i) / n })) }),
    });
  });
  // Nothing else from Google may be reached in this test.
  await ctx.route('https://generativelanguage.googleapis.com/**', (r) => r.abort());
  return calls;
}

test('saved narration downloads once, then plays without paying for the same words again', async ({ page, context }) => {
  const KEY = 'test-cloud-key-1234';
  const calls = await fakeCloudVoices(context);
  await context.addInitScript((KEY) => {
    if (localStorage.getItem('folio.cloudTtsKey')) return;
    localStorage.setItem('folio.cloudTtsKey', KEY);
    localStorage.setItem('folio.tts.prefs', JSON.stringify({ freeOnly: true, rate: 1, langs: { en: { engine: 'standard', voices: { standard: 'en-US-Standard-F' } } } }));
  }, KEY);
  await page.goto('/');
  await addFiles(page, [epubFile('short.epub', await plainEpub('Short Book', 'Ann Author', 'short', 2))]);
  await page.locator('.book-item', { hasText: 'Short Book' }).locator('.more').click();
  await page.locator('.menu-item', { hasText: 'Download Narration' }).click();
  await expect(page.locator('.narr-est')).toBeVisible();
  await page.locator('.narr-scope button', { hasText: 'Choose' }).click();
  await page.locator('.narr-chapters input').first().check();
  await expect(page.locator('.narr-est')).toBeVisible();
  await page.locator('.dialog-actions .btn.primary').click();

  await expect
    .poll(async () => {
      const t = (await table(page, 'audioTracks')).find((x) => x.kind === 'narration');
      const s = t?.saved?.[0];
      return s && s.total > 0 && s.done === s.total;
    }, { timeout: 30_000 })
    .toBe(true);
  const posts = calls.filter((c) => !c.url.includes('voices'));
  expect(posts.length).toBeGreaterThan(0);
  // The key travels in a header, never in the address.
  for (const c of calls) {
    expect(c.key).toBe(KEY);
    expect(c.url).not.toContain(KEY);
  }

  // Listen: everything comes from the device.
  calls.length = 0;
  await page.getByRole('button', { name: /^All Books/ }).click().catch(() => undefined);
  await openBook(page, 'Short Book');
  await readerMenu(page);
  await page.locator('.reader-bar.top').getByRole('button', { name: 'Read aloud' }).click();
  // The words light up as the saved audio plays.
  const lit = () => page.evaluate(() => [...(CSS.highlights.get('tts-spoken') ?? [])].map((r) => r.toString()).join(' '));
  await expect.poll(lit, { timeout: 15_000 }).not.toBe('');
  const first = await lit();
  await expect.poll(lit, { timeout: 15_000 }).not.toBe(first);
  // Nothing saved is paid for twice. (Reading on into chapter two, which wasn't saved, may use the voice.)
  expect(calls.filter((c) => /First paragraph/.test(c.text)).map((c) => c.text.slice(0, 120))).toEqual([]);
});
