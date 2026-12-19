import { useSyncExternalStore } from 'react';
import { db, type TtsAudioRecord } from '../library/db';
import type { Synth } from './audio';

/**
 * Spoken passages from online voices, kept on this device with their word timings, so the same
 * text is never sent to Google twice.
 *
 * Two kinds, in one store: temporary cache (passages heard while reading, dropped oldest-first
 * past a size limit the reader chooses) and saved narration (passages belonging to a narration
 * track the reader downloaded, never dropped automatically). Saving a chapter that was already
 * heard just marks its cached passages as saved: nothing is generated again.
 */

const LIMIT_KEY = 'folio.audioCacheLimit';
const DEFAULT_LIMIT = 300 * 1024 * 1024;
/** Choices offered in Settings (0 = no limit) */
export const CACHE_LIMITS = [100, 300, 1024, 3072, 0].map((mb) => mb * 1024 * 1024);

export const cacheLimit = (): number => {
  const v = Number(localStorage.getItem(LIMIT_KEY));
  return localStorage.getItem(LIMIT_KEY) != null && Number.isFinite(v) ? v : DEFAULT_LIMIT;
};

// Anything that changes stored audio bumps this, so storage screens can refresh.
let version = 0;
const listeners = new Set<() => void>();
export function audioChanged() {
  version++;
  listeners.forEach((l) => l());
}
export const useAudioVersion = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );

export async function setCacheLimit(bytes: number) {
  localStorage.setItem(LIMIT_KEY, String(bytes));
  await prune();
  audioChanged();
}

export async function audioId(parts: string[]): Promise<string> {
  const data = new TextEncoder().encode(parts.join('\u241f'));
  if (crypto?.subtle) {
    const d = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Without SubtleCrypto (plain-http previews): a simple 53-bit hash, plus the length.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const b of data) {
    h1 = Math.imul(h1 ^ b, 2654435761);
    h2 = Math.imul(h2 ^ b, 1597334677);
  }
  return `${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}-${data.length}`;
}

const isSaved = (r: Pick<TtsAudioRecord, 'tracks'>) => !!r.tracks?.length;

export async function getAudio(id: string): Promise<Synth | null> {
  const r = await db.ttsAudio.get(id).catch(() => undefined);
  if (!r) return null;
  db.ttsAudio.update(id, { lastUsed: Date.now() }).catch(() => undefined);
  return { audio: r.audio, words: r.words, spans: r.spans };
}

/** Is this passage stored (either kind)? */
export const hasAudio = async (id: string) => (await db.ttsAudio.where('id').equals(id).count()) > 0;

/** Where a passage came from, so it can be found again (and saved) by book. */
export interface AudioOrigin {
  bookId: string;
  spine: number;
}

/** Store a passage. `track`: it belongs to that saved narration track. */
export async function putAudio(id: string, s: Synth, origin?: AudioOrigin, track?: string) {
  await db
    .transaction('rw', db.ttsAudio, async () => {
      const old = await db.ttsAudio.get(id);
      const tracks = [...new Set([...(old?.tracks ?? []), ...(track ? [track] : [])])];
      await db.ttsAudio.put({
        id,
        audio: s.audio,
        words: s.words,
        spans: s.spans,
        size: s.audio.size,
        lastUsed: Date.now(),
        bookId: origin?.bookId ?? old?.bookId,
        spine: origin?.spine ?? old?.spine,
        tracks: tracks.length ? tracks : undefined,
      });
    })
    .catch(() => undefined);
  await prune();
  audioChanged();
}

/** Keep an already-stored passage in a saved track. False if it isn't stored. */
export async function keepAudio(id: string, track: string, origin?: AudioOrigin): Promise<boolean> {
  return db.transaction('rw', db.ttsAudio, async () => {
    const r = await db.ttsAudio.get(id);
    if (!r) return false;
    if (!r.tracks?.includes(track))
      await db.ttsAudio.update(id, { tracks: [...(r.tracks ?? []), track], bookId: r.bookId ?? origin?.bookId, spine: r.spine ?? origin?.spine });
    return true;
  });
}

/** A track's passages go back to being temporary cache (and are then pruned like any other). */
export async function releaseTrack(track: string, spine?: number) {
  await db.ttsAudio
    .where('tracks')
    .equals(track)
    .modify((r) => {
      if (spine == null || r.spine === spine) r.tracks = (r.tracks ?? []).filter((t) => t !== track);
    });
  await prune();
  audioChanged();
}

let pruning: Promise<void> | null = null;
/** Drop the least recently used temporary audio beyond the limit. Saved narration is never touched. */
export function prune(): Promise<void> {
  if (!pruning)
    pruning = (async () => {
      try {
        const limit = cacheLimit();
        if (!limit) return;
        let total = 0;
        const drop: string[] = [];
        await db.ttsAudio
          .orderBy('lastUsed')
          .reverse()
          .each((r) => {
            if (isSaved(r)) return;
            total += r.size;
            if (total > limit) drop.push(r.id);
          });
        if (drop.length) await db.ttsAudio.bulkDelete(drop);
      } catch {
        /* storage busy: try next time */
      } finally {
        pruning = null;
      }
    })();
  return pruning;
}

export interface AudioUsage {
  temporary: { count: number; bytes: number };
  saved: { count: number; bytes: number };
}
export async function audioUsage(): Promise<AudioUsage> {
  const u: AudioUsage = { temporary: { count: 0, bytes: 0 }, saved: { count: 0, bytes: 0 } };
  await db.ttsAudio.each((r) => {
    const k = isSaved(r) ? u.saved : u.temporary;
    k.count++;
    k.bytes += r.size;
  });
  return u;
}

/** Temporary audio per book (passages cached before books were noted count under ''). */
export async function temporaryByBook(): Promise<Map<string, { count: number; bytes: number }>> {
  const m = new Map<string, { count: number; bytes: number }>();
  await db.ttsAudio.each((r) => {
    if (isSaved(r)) return;
    const k = r.bookId ?? '';
    const e = m.get(k) ?? { count: 0, bytes: 0 };
    e.count++;
    e.bytes += r.size;
    m.set(k, e);
  });
  return m;
}

/** Clear temporary audio: all of it, or one book's. Saved narration stays. */
export async function clearTemporary(bookId?: string) {
  const ids: string[] = [];
  await db.ttsAudio.each((r) => {
    if (!isSaved(r) && (bookId == null || (r.bookId ?? '') === bookId)) ids.push(r.id);
  });
  await db.ttsAudio.bulkDelete(ids);
  audioChanged();
}

/** Older name, kept for the Read Aloud settings */
export async function cacheSize(): Promise<{ count: number; bytes: number }> {
  return (await audioUsage()).temporary;
}
export const clearAudioCache = () => clearTemporary();

// ---------- Which voices have audio stored for a book ----------
// Read Aloud looks for stored audio in each of these (best first) before asking for new audio.

export interface VoiceUsed {
  engine: string;
  voice: string;
  lang: string;
}
const VOICES = 'folio.voicesUsed';
function readVoices(): Record<string, VoiceUsed[]> {
  try {
    return JSON.parse(localStorage.getItem(VOICES) ?? '{}') as Record<string, VoiceUsed[]>;
  } catch {
    return {};
  }
}
/** Note that audio in this voice was stored for a book. */
export function noteVoice(bookId: string, v: VoiceUsed) {
  const all = readVoices();
  const list = all[bookId] ?? [];
  if (list.some((x) => x.engine === v.engine && x.voice === v.voice && x.lang === v.lang)) return;
  all[bookId] = [...list, v].slice(-12);
  localStorage.setItem(VOICES, JSON.stringify(all));
}
export const voicesUsed = (bookId: string): VoiceUsed[] => readVoices()[bookId] ?? [];
