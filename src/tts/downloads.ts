import { useSyncExternalStore } from 'react';
import { db, loadBookFile, openBookFile, type AudioTrackRecord } from '../library/db';
import type { Book } from '../epub/parse';
import { htmlText } from '../reader/text';
import { findChapterLabel } from '../epub/toc';
import { detectLang } from '../translate/detect';
import { bookLang, translateChapter, type Lang } from '../translate/translator';
import { logEvent, trail } from '../diag/log';
import { audioChanged, keepAudio, putAudio } from './cache';
import { FallBack, passageId, passageLang, passageLength, passages, synthesize, type Seg } from './narrator';
import { charsUsed, engineInfo, getPrefs, requestsToday, voiceFor, type EngineId } from './prefs';
import { canPlayOpus } from './opus';
import { cloudKey } from './cloud';
import { geminiKey } from '../ai/gemini';

/**
 * Saving narration for offline listening: a chapter or a whole book, read by the voice chosen for
 * its language. Each passage is split exactly as Read Aloud splits it, so what's saved is what
 * plays: passages already heard (in the temporary cache) are simply kept, and only the rest are
 * generated. Saved passages are never dropped to make room.
 *
 * A download runs while Folio is open. It can be paused, resumed (it carries on where it stopped,
 * even after the app restarts) or cancelled (what's saved stays saved).
 */

// ---------- Narration tracks ----------

/** What a narration track is: a book's text (original or a translation) read by one voice. */
export interface NarrationSpec {
  bookId: string;
  /** The translation being read (null: the original) */
  edition: Lang | null;
  /** Language of the text */
  lang: Lang;
  engine: EngineId;
  voice: string;
}

export const trackId = (s: NarrationSpec) => `n:${s.bookId}:${s.edition ?? ''}:${s.engine}:${s.voice}`;

/** The narration Read Aloud would use for this book now, or why there is none to save. */
export async function currentSpec(bookId: string, edition: Lang | null = null): Promise<NarrationSpec | { error: string }> {
  const lang = edition ?? (await textLang(bookId));
  if (!lang) return { error: 'Folio can only save narration for books in English, Spanish or Portuguese.' };
  const engine = getPrefs().langs[lang].engine;
  if (engine === 'native')
    return {
      error:
        'This language is read by the Android voice, which is spoken live and can’t be saved. Choose an online voice for it in Settings → Read Aloud.',
    };
  return { bookId, edition, lang, engine, voice: voiceFor(lang, engine) };
}

/** Has the key an engine needs been added? */
export const engineReady = (e: EngineId) => {
  const n = engineInfo(e).needs;
  return n === 'none' || (n === 'cloud' ? !!cloudKey() : !!geminiKey());
};

/**
 * Where the download dialog starts: the book's language with the voice Read Aloud uses for it,
 * or (when that's the device voice, which can't be saved) an online voice that's set up.
 */
export async function downloadSpec(bookId: string, edition: Lang | null = null): Promise<NarrationSpec | { error: string }> {
  const lang = edition ?? (await textLang(bookId));
  if (!lang) return { error: 'Folio can only save narration for books in English, Spanish or Portuguese.' };
  let engine = getPrefs().langs[lang].engine;
  if (engine === 'native') engine = engineReady('gemini-lite') ? 'gemini-lite' : 'standard';
  return { bookId, edition, lang, engine, voice: voiceFor(lang, engine) };
}

/** A book's language: from its details, or from its opening chapters' text. */
async function textLang(bookId: string): Promise<Lang | null> {
  const rec = await db.books.get(bookId);
  const known = rec?.lang ? bookLang(rec.lang) : null;
  if (known) return known;
  const book = await openFor(bookId);
  try {
    for (let i = 0; i < Math.min(book.spine.length, 6); i++) {
      const l = detectLang(htmlText(await book.loadChapter(i)));
      if (l) {
        await db.books.update(bookId, { lang: l });
        return l;
      }
    }
  } finally {
    book.close();
  }
  return null;
}

async function openFor(bookId: string): Promise<Book> {
  const [rec, blob] = await Promise.all([db.books.get(bookId), loadBookFile(bookId)]);
  if (!rec || !blob) throw new Error('The book’s file is missing.');
  return openBookFile(blob, rec.title, bookId);
}

/**
 * A chapter's text in an edition, exactly as the reader shows it. `estimateOnly`: a chapter not
 * translated yet counts as the original (about as long) instead of being translated now.
 */
async function chapterText(book: Book, bookId: string, spine: number, edition: Lang | null, src: Lang | null, estimateOnly = false): Promise<string> {
  let html = await book.loadChapter(spine);
  if (edition && src && edition !== src) {
    const saved = await db.translations.get(`${bookId}:${edition}:${spine}`);
    if (saved) html = saved.html;
    else if (!estimateOnly) html = await translateChapter(bookId, spine, html, src, edition);
  }
  return htmlText(html);
}

/** A chapter's passages, each with the engine, voice and language Read Aloud would use. */
interface Planned {
  seg: Seg;
  lang: Lang;
  engine: EngineId;
  voice: string;
  id: string;
}
async function plan(spec: NarrationSpec, text: string, spine: number): Promise<Planned[]> {
  const out: Planned[] = [];
  for (const seg of passages(text, spine, passageLength(spec.engine))) {
    const lang = passageLang(seg.text, spec.lang);
    if (!lang) continue;
    // The track's own language keeps the track's voice, whatever Settings say now.
    const engine = lang === spec.lang ? spec.engine : getPrefs().langs[lang].engine;
    // A quotation in a language read by the device voice is spoken live, not saved.
    if (engine === 'native') continue;
    const voice = lang === spec.lang ? spec.voice : voiceFor(lang, engine);
    out.push({ seg, lang, engine, voice, id: await passageId(engine, voice, lang, seg.text) });
  }
  return out;
}

// ---------- Estimates ----------

/** Characters a second of speech, at normal speed (measured from Google's voices) */
const CHARS_PER_SECOND = 15;
/** Prices in US dollars, Dec 2026 (Google Cloud: per million characters; Gemini: per million audio tokens) */
function price(engine: EngineId): { perMillionChars: number } {
  const geminiDoubles = Date.now() >= Date.UTC(2027, 0, 1);
  // Gemini counts 25 audio tokens a second of speech.
  const perToken = (usd: number) => ((geminiDoubles ? usd * 2 : usd) * 25) / CHARS_PER_SECOND;
  switch (engine) {
    case 'standard':
      return { perMillionChars: 4 };
    case 'chirp3':
      return { perMillionChars: 30 };
    case 'gemini-lite':
      return { perMillionChars: perToken(6) };
    case 'gemini-flash':
      return { perMillionChars: perToken(10) };
    default:
      return { perMillionChars: 0 };
  }
}

/** Bytes a second of saved speech: 32 kbps Opus, or Google's MP3 (also about 32 kbps) */
const bytesPerSecond = (engine: EngineId) => (engine.startsWith('gemini') && !canPlayOpus() ? 48_000 : 4_000);

export interface Estimate {
  spec: NarrationSpec;
  spines: number[];
  /** Characters in the chosen chapters, and of those, already stored on this device */
  chars: number;
  storedChars: number;
  passages: number;
  storedPassages: number;
  /** Listening time, seconds */
  seconds: number;
  /** Space the new audio needs, bytes */
  bytes: number;
  /** Characters still inside this month's free allowance (Google Cloud voices) */
  freeChars: number;
  /** Cost of what's beyond the free allowance, US dollars */
  cost: number;
  /** Free-only mode will stop the download partway (and roughly where) */
  freeOnlyStops: number | null;
  /** Bytes free on the device, when the browser says */
  available?: number;
}

export async function estimate(spec: NarrationSpec, spines: number[], onProgress?: (done: number, total: number) => void): Promise<Estimate> {
  const book = await openFor(spec.bookId);
  const src = await textLang(spec.bookId);
  let chars = 0;
  let storedChars = 0;
  let count = 0;
  let stored = 0;
  try {
    for (const [k, spine] of spines.entries()) {
      onProgress?.(k, spines.length);
      const items = await plan(spec, await chapterText(book, spec.bookId, spine, spec.edition, src, true), spine);
      const have = new Set(await db.ttsAudio.where('id').anyOf(items.map((p) => p.id)).primaryKeys());
      for (const p of items) {
        chars += p.seg.text.length;
        count++;
        if (have.has(p.id)) {
          storedChars += p.seg.text.length;
          stored++;
        }
      }
    }
  } finally {
    book.close();
  }
  const need = chars - storedChars;
  const info = engineInfo(spec.engine);
  // Google counts a few more characters than the text (spacing marks): allow 15%.
  const billed = Math.round(need * 1.15);
  const freeChars = info.freeChars ? Math.max(0, info.freeChars - charsUsed(spec.engine)) : 0;
  const cost = (Math.max(0, billed - freeChars) / 1e6) * price(spec.engine).perMillionChars;
  let freeOnlyStops: number | null = null;
  if (getPrefs().freeOnly) {
    if (info.freeChars && billed > freeChars * 0.97) freeOnlyStops = need ? Math.max(0, (freeChars * 0.97) / 1.15 / need) : 1;
    if (info.dailyCap) {
      const left = Math.max(0, info.dailyCap - requestsToday(spec.engine));
      if (count - stored > left) freeOnlyStops = count - stored ? left / (count - stored) : 1;
    }
  }
  const seconds = chars / CHARS_PER_SECOND;
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  return {
    spec,
    spines,
    chars,
    storedChars,
    passages: count,
    storedPassages: stored,
    seconds,
    bytes: (need / CHARS_PER_SECOND) * bytesPerSecond(spec.engine),
    freeChars,
    cost,
    freeOnlyStops,
    available: est?.quota != null && est.usage != null ? est.quota - est.usage : undefined,
  };
}

// ---------- Downloads ----------

export type JobStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed';
export interface Job {
  track: string;
  spec: NarrationSpec;
  title: string;
  /** Chapters to save, in order */
  spines: number[];
  /** Chapters finished */
  finished: number[];
  status: JobStatus;
  /** Why it paused or failed */
  message?: string;
  /** Passages saved / planned so far (planned grows as chapters are reached) */
  done: number;
  total: number;
  /** Passages generated (paid for) and passages simply kept from the cache */
  generated: number;
  kept: number;
}

const JOBS = 'folio.narrationJobs';
let jobs: Job[] = (() => {
  try {
    // After a restart, nothing runs until asked: a download never spends money unseen.
    return (JSON.parse(localStorage.getItem(JOBS) ?? '[]') as Job[]).map((j) =>
      j.status === 'running' || j.status === 'queued' ? { ...j, status: 'paused' as const, message: 'Paused when Folio closed' } : j,
    );
  } catch {
    return [];
  }
})();
const listeners = new Set<() => void>();
function changed() {
  jobs = [...jobs];
  localStorage.setItem(JOBS, JSON.stringify(jobs));
  listeners.forEach((l) => l());
}
export const useJobs = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => jobs,
  );
export const jobFor = (track: string) => jobs.find((j) => j.track === track);

const patch = (track: string, p: Partial<Job>) => {
  jobs = jobs.map((j) => (j.track === track ? { ...j, ...p } : j));
  changed();
};

/** Start saving narration (adds to an existing download of the same narration). */
export async function startDownload(spec: NarrationSpec, spines: number[], wholeBook: boolean) {
  const track = trackId(spec);
  const rec = await db.books.get(spec.bookId);
  const existing = await db.audioTracks.get(track);
  const t: AudioTrackRecord = existing ?? {
    id: track,
    bookId: spec.bookId,
    kind: 'narration',
    addedAt: Date.now(),
    size: 0,
    engine: spec.engine,
    voice: spec.voice,
    lang: spec.lang,
    edition: spec.edition ?? undefined,
    saved: {},
  };
  if (wholeBook) t.wholeBook = true;
  await db.audioTracks.put(t);
  const old = jobFor(track);
  const todo = [...new Set([...(old && old.status !== 'done' ? old.spines.filter((s) => !old.finished.includes(s)) : []), ...spines])].sort((a, b) => a - b);
  const job: Job = {
    track,
    spec,
    title: rec?.title ?? 'Book',
    spines: todo,
    finished: [],
    status: 'queued',
    done: 0,
    total: 0,
    generated: 0,
    kept: 0,
  };
  jobs = [...jobs.filter((j) => j.track !== track), job];
  changed();
  trail(`saving narration: ${job.title}, ${todo.length} chapter(s), ${engineInfo(spec.engine).name}`);
  pump();
}

export function pauseDownload(track: string) {
  const j = jobFor(track);
  if (!j || (j.status !== 'running' && j.status !== 'queued')) return;
  patch(track, { status: 'paused', message: undefined });
  if (running?.track === track) running.abort.abort();
}

export function resumeDownload(track: string) {
  const j = jobFor(track);
  if (!j || j.status === 'running' || j.status === 'done') return;
  patch(track, { status: 'queued', message: undefined });
  pump();
}

/** Stop a download. What was saved stays saved. */
export function cancelDownload(track: string) {
  if (running?.track === track) running.abort.abort();
  jobs = jobs.filter((j) => j.track !== track);
  changed();
}

export function dismissJob(track: string) {
  jobs = jobs.filter((j) => j.track !== track || j.status === 'running' || j.status === 'queued');
  changed();
}

let running: { track: string; abort: AbortController } | null = null;

/** Run queued downloads, one at a time. */
function pump() {
  if (running) return;
  const next = jobs.find((j) => j.status === 'queued');
  if (!next) return;
  const abort = new AbortController();
  running = { track: next.track, abort };
  patch(next.track, { status: 'running' });
  run(next.track, abort.signal)
    .catch((e) => {
      if (abort.signal.aborted) return;
      const message = e instanceof Error ? e.message : String(e);
      logEvent('error', `Saving narration for “${next.title}” failed: ${message}`);
      patch(next.track, { status: 'failed', message });
    })
    .finally(() => {
      running = null;
      pump();
    });
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res) => {
    const t = setTimeout(res, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), res()), { once: true });
  });

/** Rate limits and dropped connections are worth waiting out; other errors aren't. */
const retryable = (m: string) => /429|rate|quota exceeded|resource.?exhausted|overloaded|unavailable|503|500|network|failed to fetch|timeout/i.test(m);

async function run(track: string, signal: AbortSignal) {
  const job = jobFor(track)!;
  const spec = job.spec;
  const book = await openFor(spec.bookId);
  const src = await textLang(spec.bookId);
  // Cloud voices answer quickly and allow many requests: a few at a time. Gemini: one at a time.
  const parallel = engineInfo(spec.engine).needs === 'cloud' ? 3 : 1;
  try {
    for (const spine of job.spines) {
      if (signal.aborted) return;
      const cur = jobFor(track);
      if (!cur || cur.finished.includes(spine)) continue;
      const items = await plan(spec, await chapterText(book, spec.bookId, spine, spec.edition, src), spine);
      patch(track, { total: (jobFor(track)?.total ?? 0) + items.length });
      let doneHere = 0;
      let next = 0;
      const worker = async () => {
        while (next < items.length && !signal.aborted) {
          const p = items[next++];
          const origin = { bookId: spec.bookId, spine };
          if (await keepAudio(p.id, track, origin)) {
            doneHere++;
            patch(track, { done: (jobFor(track)?.done ?? 0) + 1, kept: (jobFor(track)?.kept ?? 0) + 1 });
            continue;
          }
          for (let attempt = 0; ; attempt++) {
            try {
              const s = await synthesize(p.engine, p.lang, p.seg.text, { signal, origin, track, voice: p.voice });
              // synthesize may have found it cached under another track meanwhile: make sure it's kept.
              if (!(await keepAudio(p.id, track, origin))) await putAudio(p.id, s, origin, track);
              break;
            } catch (e) {
              if (signal.aborted) return;
              const m = e instanceof Error ? e.message : String(e);
              if (e instanceof FallBack) throw new Paused(m);
              if (attempt < 4 && retryable(m)) {
                await sleep(5000 * 3 ** attempt, signal);
                continue;
              }
              throw e;
            }
          }
          doneHere++;
          patch(track, { done: (jobFor(track)?.done ?? 0) + 1, generated: (jobFor(track)?.generated ?? 0) + 1 });
        }
      };
      await Promise.all(Array.from({ length: parallel }, worker));
      if (signal.aborted) return;
      await recordChapter(track, spine, doneHere, items.length, findChapterLabel(book.toc, spine) ?? undefined);
      patch(track, { finished: [...(jobFor(track)?.finished ?? []), spine] });
    }
    patch(track, { status: 'done', message: undefined });
    await db.audioTracks.update(track, (t) => {
      if (t.wholeBook) t.complete = true;
    });
  } catch (e) {
    if (e instanceof Paused) {
      patch(track, { status: 'paused', message: e.message });
      return;
    }
    throw e;
  } finally {
    book.close();
    await refreshTrackSize(track);
  }
}

class Paused extends Error {}

async function recordChapter(track: string, spine: number, done: number, total: number, label?: string) {
  await db.audioTracks.update(track, (t) => {
    t.saved = { ...(t.saved ?? {}), [spine]: { done, total } };
    if (label) t.labels = { ...(t.labels ?? {}), [spine]: label };
  });
  await refreshTrackSize(track);
}

/** Recount the space a saved track takes. */
export async function refreshTrackSize(track: string) {
  let size = 0;
  await db.ttsAudio.where('tracks').equals(track).each((r) => (size += r.size));
  await db.audioTracks.update(track, { size });
  audioChanged();
}

/**
 * Delete saved narration: a whole track, or one chapter of it. Audio another saved track also
 * uses is kept for that one. The book, its highlights and progress are untouched.
 */
export async function deleteNarration(track: string, spine?: number) {
  if (spine == null) cancelDownload(track);
  await db.transaction('rw', db.ttsAudio, db.audioTracks, async () => {
    const drop: string[] = [];
    await db.ttsAudio
      .where('tracks')
      .equals(track)
      .modify((r) => {
        if (spine != null && r.spine !== spine) return;
        r.tracks = (r.tracks ?? []).filter((t) => t !== track);
        if (!r.tracks.length) drop.push(r.id);
      });
    await db.ttsAudio.bulkDelete(drop);
    if (spine == null) await db.audioTracks.delete(track);
    else
      await db.audioTracks.update(track, (t) => {
        const saved = { ...(t.saved ?? {}) };
        delete saved[spine];
        t.saved = saved;
        t.wholeBook = false;
        t.complete = false;
      });
  });
  if (spine != null) await refreshTrackSize(track);
  audioChanged();
}

/**
 * Keep the passages of a book already in the temporary cache, without generating anything: they
 * join the book's saved narration for its current voice (or a track of their own if none fits).
 */
export async function keepCached(bookId: string): Promise<number> {
  const spec = await currentSpec(bookId);
  const recs = await db.ttsAudio.where('bookId').equals(bookId).filter((r) => !r.tracks?.length).toArray();
  if (!recs.length) return 0;
  const track = 'engine' in spec ? trackId(spec) : `n:${bookId}:kept`;
  if (!(await db.audioTracks.get(track)))
    await db.audioTracks.put({
      id: track,
      bookId,
      kind: 'narration',
      addedAt: Date.now(),
      size: 0,
      saved: {},
      ...('engine' in spec ? { engine: spec.engine, voice: spec.voice, lang: spec.lang } : {}),
    });
  const perSpine = new Map<number, number>();
  for (const r of recs) {
    await keepAudio(r.id, track);
    if (r.spine != null) perSpine.set(r.spine, (perSpine.get(r.spine) ?? 0) + 1);
  }
  await db.audioTracks.update(track, (t) => {
    const saved = { ...(t.saved ?? {}) };
    // Total 0: how many passages the chapter has isn't known until it's downloaded.
    for (const [s, n] of perSpine) saved[s] = { done: Math.max(n, saved[s]?.done ?? 0), total: saved[s]?.total ?? 0 };
    t.saved = saved;
  });
  await refreshTrackSize(track);
  return recs.length;
}

/** A book's chapters, as the table of contents names them, for choosing what to save. */
export async function chapterList(bookId: string): Promise<{ spine: number; label: string }[]> {
  const book = await openFor(bookId);
  try {
    return book.spine.map((_, i) => ({ spine: i, label: findChapterLabel(book.toc, i) ?? `Section ${i + 1}` }));
  } finally {
    book.close();
  }
}

/** Chapter names for narration saved before they were recorded (shown in the library). */
export async function backfillLabels() {
  const tracks = (await db.audioTracks.where('kind').equals('narration').toArray()).filter((t) =>
    Object.keys(t.saved ?? {}).some((k) => !t.labels?.[Number(k)]),
  );
  for (const t of tracks) {
    try {
      const list = await chapterList(t.bookId);
      const labels: Record<number, string> = {};
      for (const c of list) if (t.saved?.[c.spine]) labels[c.spine] = c.label;
      await db.audioTracks.update(t.id, { labels: { ...labels, ...(t.labels ?? {}) } });
    } catch {
      // the book can't be opened: leave it
    }
  }
}
