import { db } from '../library/db';
import type { Synth } from './audio';

/**
 * Spoken passages from online voices, kept on this device (with their word timings) so
 * listening again never sends the same text to Google twice. The oldest are dropped
 * beyond a size limit.
 */

const LIMIT = 300 * 1024 * 1024;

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

export async function getAudio(id: string): Promise<Synth | null> {
  const r = await db.ttsAudio.get(id).catch(() => undefined);
  if (!r) return null;
  db.ttsAudio.update(id, { lastUsed: Date.now() }).catch(() => undefined);
  return { audio: r.audio, words: r.words, spans: r.spans };
}

let pruning = false;
export async function putAudio(id: string, s: Synth) {
  await db.ttsAudio.put({ id, audio: s.audio, words: s.words, spans: s.spans, size: s.audio.size, lastUsed: Date.now() }).catch(() => undefined);
  if (pruning) return;
  pruning = true;
  try {
    let total = 0;
    const drop: string[] = [];
    // Newest first: keep until the limit, drop the rest.
    await db.ttsAudio.orderBy('lastUsed').reverse().each((r) => {
      total += r.size;
      if (total > LIMIT) drop.push(r.id);
    });
    if (drop.length) await db.ttsAudio.bulkDelete(drop);
  } finally {
    pruning = false;
  }
}

export async function cacheSize(): Promise<{ count: number; bytes: number }> {
  let bytes = 0;
  let count = 0;
  await db.ttsAudio.each((r) => {
    bytes += r.size;
    count++;
  });
  return { count, bytes };
}

export const clearAudioCache = () => db.ttsAudio.clear();
