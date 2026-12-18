/** Audio and word timings for a spoken passage. */

export interface WordTime {
  /** Character offsets of the word in the passage */
  start: number;
  end: number;
  /** When it's spoken, as a fraction of its span (its sentence, or the whole clip) */
  f: number;
  /** Which span (sentence) it's in, when the engine reported sentence times */
  span?: number;
}

export interface Synth {
  audio: Blob;
  words: WordTime[];
  /** Start time (seconds) of each sentence, when the engine reported them */
  spans?: number[];
}

/**
 * Estimate when each word is spoken, as a fraction of the passage's length: by its letters,
 * plus pauses for punctuation. Good enough to follow along with; exact where an engine says.
 */
export function estimateTimes(text: string): WordTime[] {
  const words: { start: number; end: number; w: number }[] = [];
  const re = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 3);
    const pause = /^["'”’)\]]*[.!?…]/.test(after) ? 7 : /^["'”’)\]]*[,;:—–]/.test(after) ? 3.5 : 0;
    words.push({ start: m.index, end: m.index + m[0].length, w: m[0].length + 1.5 + pause });
  }
  const total = words.reduce((s, w) => s + w.w, 0) || 1;
  let acc = 0;
  return words.map((w) => {
    const f = acc / total;
    acc += w.w;
    return { start: w.start, end: w.end, f };
  });
}

/** Seconds at which each word starts, once the clip's length is known. */
export function resolveTimes(s: Pick<Synth, 'words' | 'spans'>, duration: number): number[] {
  return s.words.map((w) => {
    if (s.spans && w.span != null) {
      const t0 = s.spans[w.span];
      const t1 = s.spans[w.span + 1] ?? duration;
      return t0 + w.f * Math.max(0, t1 - t0);
    }
    return w.f * duration;
  });
}

/** Wrap raw 16-bit mono PCM (as Gemini sends it) in a WAV header so it can be played. */
export function pcmToWav(pcm: Uint8Array, rate = 24000): Blob {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, pcm.length, true);
  return new Blob([header, pcm as BlobPart], { type: 'audio/wav' });
}

export const base64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
