import { useSyncExternalStore } from 'react';
import { db, type AudioChapter, type AudioTrackRecord, type BookRecord } from '../library/db';
import { logEvent, trail } from '../diag/log';
import { clearMedia, onMediaAction, setMedia } from './mediaSession';

/**
 * The audiobook player: one at a time, kept playing while you move around the app (and, on
 * Android, in the background with lock-screen controls). Listening progress is saved as you go,
 * separately from reading progress.
 */

export interface PlayerState {
  trackId: string;
  bookId: string;
  title: string;
  author: string;
  narrator?: string;
  chapters: AudioChapter[];
  chapter: number;
  /** Seconds into the chapter */
  time: number;
  playing: boolean;
  loading: boolean;
  rate: number;
  /** Sleep timer: stop at a time, or at the end of the chapter */
  sleep: { until: number } | { chapterEnd: true } | null;
  error?: string;
  /** Whole-book position and length, seconds */
  elapsed: number;
  total: number;
}

// ---------- Settings: speed and skip lengths ----------

export const SKIP_CHOICES = [5, 10, 15, 30, 45, 60];
export const RATE_CHOICES = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const PREFS = 'folio.audio.prefs';
interface AudioPrefs {
  back: number;
  forward: number;
  rate: number;
}
let prefs: AudioPrefs = { back: 15, forward: 15, rate: 1, ...(JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<AudioPrefs>) };
export const audioPrefs = () => prefs;
export function setAudioPrefs(p: Partial<AudioPrefs>) {
  prefs = { ...prefs, ...p };
  localStorage.setItem(PREFS, JSON.stringify(prefs));
  if (p.rate != null) {
    el.playbackRate = p.rate;
    if (state) update({ rate: p.rate });
  }
  emit();
}

// ---------- State ----------

let state: PlayerState | null = null;
const listeners = new Set<() => void>();
function emit() {
  listeners.forEach((l) => l());
}
function update(p: Partial<PlayerState>) {
  if (!state) return;
  state = { ...state, ...p };
  emit();
}
export const usePlayer = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
/** The audiobook loaded in the player, without following it (no re-render as it plays) */
export const currentTrackId = () => state?.trackId ?? null;
export const useAudioPrefs = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );

const el = new Audio();
el.preload = 'auto';
(el as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
let track: AudioTrackRecord | null = null;
let fileIndex = -1;
let fileUrl: string | null = null;
let coverUrl: string | undefined;

const chapterStart = (c: AudioChapter[], i: number) => c.slice(0, i).reduce((s, ch) => s + ch.duration, 0);
const totalOf = (c: AudioChapter[]) => c.reduce((s, ch) => s + ch.duration, 0);

/** Load one of the track's files into the player. */
async function loadFile(i: number) {
  if (!track?.files) return;
  if (i === fileIndex && fileUrl) return;
  const f = await db.audioFiles.get(track.files[i].id);
  if (!f) throw new Error('This audiobook’s audio file is missing. Try importing it again.');
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = URL.createObjectURL(f.blob);
  fileIndex = i;
  el.src = fileUrl;
  el.playbackRate = prefs.rate;
  await new Promise<void>((res, rej) => {
    const ok = () => (cleanup(), res());
    const bad = () => (cleanup(), rej(new Error('This audio file couldn’t be played.')));
    const cleanup = () => {
      el.removeEventListener('loadedmetadata', ok);
      el.removeEventListener('error', bad);
    };
    el.addEventListener('loadedmetadata', ok);
    el.addEventListener('error', bad);
  });
}

/** Open an audiobook (at its saved place) and, by default, start playing. */
export async function openAudiobook(trackId: string, autoplay = true) {
  if (state?.trackId === trackId) {
    if (autoplay) play();
    return;
  }
  await closePlayer();
  const t = await db.audioTracks.get(trackId);
  const book = t && (await db.books.get(t.bookId));
  if (!t || !book || !t.chapters?.length) throw new Error('This audiobook can’t be found.');
  track = t;
  fileIndex = -1;
  const pos = t.pos ?? { chapter: 0, time: 0 };
  const chapter = Math.min(pos.chapter, t.chapters.length - 1);
  state = {
    trackId,
    bookId: t.bookId,
    title: book.title,
    author: book.author,
    narrator: t.narrator,
    chapters: t.chapters,
    chapter,
    time: pos.time,
    playing: false,
    loading: true,
    rate: prefs.rate,
    sleep: null,
    elapsed: chapterStart(t.chapters, chapter) + pos.time,
    total: totalOf(t.chapters),
  };
  emit();
  coverUrl = book.coverBlob ? await artwork(book) : undefined;
  trail(`listening to “${book.title}”`);
  try {
    await seekTo(chapter, pos.time);
    update({ loading: false });
    if (autoplay) play();
  } catch (e) {
    update({ loading: false, error: e instanceof Error ? e.message : String(e) });
  }
  db.books.update(t.bookId, { lastOpenedAt: Date.now() }).catch(() => undefined);
}

/** The audiobook of a library entry: its imported one, if any. */
export async function audiobookFor(bookId: string): Promise<AudioTrackRecord | undefined> {
  return (await db.audioTracks.where('bookId').equals(bookId).toArray()).find((t) => t.kind === 'imported');
}

export async function closePlayer() {
  if (!state) return;
  await saveProgress();
  el.pause();
  el.removeAttribute('src');
  el.load();
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = null;
  fileIndex = -1;
  track = null;
  state = null;
  clearSleep();
  clearMedia();
  emit();
}

export function play() {
  if (!state) return;
  el.playbackRate = prefs.rate;
  el.play().catch((e) => update({ error: e instanceof Error ? e.message : String(e), playing: false }));
}
export function pause() {
  el.pause();
}
export const togglePlay = () => (el.paused ? play() : pause());

/** Go to a chapter and a time in it. */
export async function seekTo(chapter: number, time: number) {
  if (!track?.chapters || !state) return;
  const ch = track.chapters[Math.max(0, Math.min(chapter, track.chapters.length - 1))];
  const i = track.chapters.indexOf(ch);
  const wasPlaying = !el.paused;
  await loadFile(ch.file);
  el.currentTime = Math.max(0, ch.start + Math.max(0, Math.min(time, ch.duration - 0.25)));
  if (wasPlaying) play();
  const at = Math.max(0, Math.min(time, ch.duration));
  update({ chapter: i, time: at, elapsed: chapterStart(track.chapters, i) + at });
  saveSoon();
}

/** Jump by seconds, into the next or previous chapter if need be. */
export async function skip(seconds: number) {
  if (!state || !track?.chapters) return;
  let { chapter } = state;
  let t = state.time + seconds;
  while (t < 0 && chapter > 0) t += track.chapters[--chapter].duration;
  while (t > track.chapters[chapter].duration && chapter < track.chapters.length - 1) t -= track.chapters[chapter++].duration;
  await seekTo(chapter, Math.max(0, t));
}

export const nextChapter = () => state && state.chapter < state.chapters.length - 1 && seekTo(state.chapter + 1, 0);
/** Back to the start of this chapter, or (near its start already) the previous one */
export const prevChapter = () => state && seekTo(state.time > 3 || state.chapter === 0 ? state.chapter : state.chapter - 1, 0);

// ---------- Sleep timer ----------

let sleepTimer: ReturnType<typeof setTimeout> | null = null;
function clearSleep() {
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  el.volume = 1;
}
/** Minutes, 'chapter' (end of this chapter), or null to turn it off. */
export function setSleep(v: number | 'chapter' | null) {
  clearSleep();
  if (v == null) return update({ sleep: null });
  if (v === 'chapter') return update({ sleep: { chapterEnd: true } });
  const until = Date.now() + v * 60_000;
  update({ sleep: { until } });
  const tick = () => {
    const left = until - Date.now();
    if (left <= 0) return fallAsleep();
    // Fade out over the last 10 seconds.
    if (left < 10_000) el.volume = Math.max(0.05, left / 10_000);
    sleepTimer = setTimeout(tick, Math.min(1000, left));
  };
  tick();
}
function fallAsleep() {
  pause();
  clearSleep();
  update({ sleep: null });
}

// ---------- Following playback ----------

let lastTick = 0;
el.addEventListener('timeupdate', () => {
  if (!state || !track?.chapters || fileIndex < 0) return;
  const t = el.currentTime;
  // Which chapter of this file are we in?
  let i = state.chapter;
  const chs = track.chapters;
  if (chs[i]?.file !== fileIndex || t < chs[i].start || t >= chs[i].start + chs[i].duration) {
    const found = chs.findIndex((c) => c.file === fileIndex && t >= c.start && t < c.start + c.duration);
    if (found >= 0) i = found;
  }
  if (i !== state.chapter && state.sleep && 'chapterEnd' in state.sleep) {
    fallAsleep();
    seekTo(i, 0);
    return;
  }
  const time = Math.max(0, t - chs[i].start);
  const now = performance.now();
  if (i !== state.chapter || now - lastTick > 250) {
    lastTick = now;
    update({ chapter: i, time, elapsed: chapterStart(chs, i) + time });
    publish();
  }
  saveSoon();
});
el.addEventListener('play', () => (update({ playing: true, error: undefined }), publish()));
el.addEventListener('pause', () => {
  update({ playing: false });
  publish();
  saveProgress();
});
el.addEventListener('ratechange', () => publish());
el.addEventListener('ended', async () => {
  if (!state || !track?.chapters) return;
  // On to the next file, or the end of the book.
  const next = track.chapters.findIndex((c) => c.file === fileIndex + 1);
  if (state.sleep && 'chapterEnd' in state.sleep) {
    fallAsleep();
    if (next >= 0) await seekTo(next, 0);
    return;
  }
  if (next >= 0) {
    await seekTo(next, 0);
    play();
  } else {
    update({ playing: false, time: track.chapters[track.chapters.length - 1].duration });
    await saveProgress(true);
  }
});
// Some files can't be read at every point (a FLAC without a seek table, near its end): reload
// the file and carry on a little earlier instead of stopping.
let recoverTries = 0;
el.addEventListener('playing', () => (recoverTries = 0));
el.addEventListener('error', async () => {
  if (!state || !el.src) return;
  if (track && fileIndex >= 0 && recoverTries < 3) {
    recoverTries++;
    const i = fileIndex;
    const at = Math.max(0, el.currentTime - 2 * recoverTries);
    const wasPlaying = state.playing;
    fileIndex = -1;
    try {
      await loadFile(i);
      el.currentTime = at;
      if (wasPlaying) play();
      logEvent('warning', `Audiobook “${state.title}”: the file couldn’t be read at one point; reloaded it (code ${el.error?.code ?? '?'})`);
      return;
    } catch {
      // fall through: report it
    }
  }
  const msg = 'The audio stopped: the file couldn’t be read.';
  logEvent('error', `Audiobook “${state.title}”: ${msg} (code ${el.error?.code})`);
  update({ error: msg, playing: false });
});

// ---------- Saving progress ----------

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveSoon() {
  if (!saveTimer) saveTimer = setTimeout(() => saveProgress(), 5000);
}
async function saveProgress(finished = false) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (!state || !track) return;
  const s = state;
  await db.audioTracks.update(s.trackId, { pos: { chapter: s.chapter, time: s.time }, lastPlayed: Date.now() }).catch(() => undefined);
  // An audiobook with no text: its listening progress is the book's progress on the shelf.
  await db.books
    .update(s.bookId, (b: BookRecord) => {
      b.lastOpenedAt = Date.now();
      if (b.format !== 'audio') return;
      b.progress = s.total ? Math.min(1, s.elapsed / s.total) : 0;
      if (finished || (s.total && s.elapsed >= s.total - 5)) {
        if (b.status !== 'finished') {
          b.status = 'finished';
          b.finishedAt = Date.now();
        }
      } else if (b.status === 'none' || b.status === 'want') b.status = 'reading';
    })
    .catch(() => undefined);
}
// Leaving the app: save where we are.
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveProgress());
window.addEventListener('pagehide', () => saveProgress());

// ---------- Lock screen and notification ----------

function publish() {
  if (!state) return;
  const ch = state.chapters[state.chapter];
  setMedia({
    title: ch?.title || state.title,
    artist: state.author,
    album: state.title,
    artwork: coverUrl,
    playing: state.playing,
    position: state.time,
    duration: ch?.duration ?? 0,
    rate: prefs.rate,
  });
}

onMediaAction((action, position) => {
  if (!state) return;
  if (action === 'play') play();
  else if (action === 'pause') pause();
  else if (action === 'toggle') togglePlay();
  else if (action === 'seekbackward') skip(-prefs.back);
  else if (action === 'seekforward') skip(prefs.forward);
  else if (action === 'next') nextChapter();
  else if (action === 'previous') prevChapter();
  else if (action === 'seekto' && position != null) seekTo(state.chapter, position);
  else if (action === 'stop') closePlayer();
});

/** A small square cover for the lock screen (a data URL, so Android can show it too). */
async function artwork(book: BookRecord): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(book.coverBlob!);
    const size = 384;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    const k = Math.min(size / bmp.width, size / bmp.height);
    g.fillStyle = '#222';
    g.fillRect(0, 0, size, size);
    g.drawImage(bmp, (size - bmp.width * k) / 2, (size - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return undefined;
  }
}
