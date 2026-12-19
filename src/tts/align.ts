/**
 * Word timing from the audio itself.
 *
 * Online voices don't say when each word is spoken (Google Standard says when each sentence
 * starts), so the times used to be spread over the clip by the letters in each word. That
 * drifts: clips start and end with silence, pauses differ in length, and a word's length goes
 * by its syllables more than its letters. Synced lyrics, podcast transcripts and read-along
 * books all get their timing by lining the text up with the sound; this does a light version
 * of that, on the device, with no extra requests:
 *
 *  1. Find where the voice starts and stops, and the pauses in between (from loudness).
 *  2. Match the pauses to places in the text where a speaker would pause (punctuation, mostly),
 *     choosing the matching whose stretches of speech best fit the words in them.
 *  3. Spread the words between two pauses by their syllables.
 *
 * Every pause matched pins the timing again, so errors can't build up across a passage.
 */

/** Loudness of the audio, 10 ms at a time */
export interface Envelope {
  /** Seconds per frame */
  hop: number;
  /** Loudness of each frame, in dB */
  db: Float32Array;
}

const HOP = 0.01;
const LEAD_IN = 0.03;

export function envelope(samples: Float32Array, rate: number): Envelope {
  const n = Math.max(1, Math.floor(samples.length / (rate * HOP)));
  const size = Math.floor(rate * HOP);
  const raw = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let sum = 0;
    const from = f * size;
    for (let i = from; i < from + size; i++) sum += samples[i] * samples[i];
    raw[f] = sum / size;
  }
  // A little smoothing (30 ms), so the gaps inside a word don't read as pauses.
  const db = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const m = (raw[Math.max(0, f - 1)] + raw[f] + raw[Math.min(n - 1, f + 1)]) / 3;
    db[f] = 10 * Math.log10(m + 1e-10);
  }
  return { hop: HOP, db };
}

/** How long a word takes to say, roughly, in syllable-sized units. */
export function wordUnits(word: string): number {
  const w = word.toLowerCase();
  let syl = 0;
  const digits = w.match(/\p{N}/gu)?.length ?? 0;
  syl += digits * 1.4;
  const letters = w.replace(/[^\p{L}]/gu, '');
  if (letters) {
    let groups = letters.match(/[aeiouyáéíóúàèìòùâêîôûãõäëïöüœæ]+/g)?.length ?? 0;
    // A silent final e (English "time", "made"), but not "the", "be" or "-le".
    if (groups > 1 && /[^aeiouyl]e$/.test(letters)) groups--;
    syl += Math.max(1, groups);
  }
  return 0.3 + syl + 0.035 * letters.length;
}

/** How likely a speaker is to pause at the gap before each word (0 = after nothing in particular) */
function pauseLikelihood(text: string, words: { start: number; end: number }[]): number[] {
  return words.map((w, i) => {
    if (i === 0) return 0;
    const gap = text.slice(words[i - 1].end, w.start);
    if (/[.!?…]|\n/.test(gap)) return 3;
    if (/[;:—–()]/.test(gap)) return 2;
    if (/[,"“”]/.test(gap)) return 1.5;
    if (/^\s*$/.test(gap) && /^(and|but|or|which|that|who|when|where|while|because|y|e|o|pero|que|quien|cuando|mas|mas|porque)$/i.test(text.slice(w.start, w.end)))
      return 0.4;
    return 0;
  });
}

interface Pause {
  s: number;
  e: number;
}

/**
 * Start time (seconds) of each word, from the audio between `t0` and `t1`, or null if the
 * audio can't be read that way (too noisy, no pauses to go by...).
 */
export function alignWords(
  env: Envelope,
  text: string,
  words: { start: number; end: number }[],
  t0 = 0,
  t1 = env.db.length * env.hop,
): number[] | null {
  const n = words.length;
  if (!n) return [];
  const { hop, db } = env;
  const f0 = Math.max(0, Math.floor(t0 / hop));
  const f1 = Math.min(db.length, Math.ceil(t1 / hop));
  if (f1 - f0 < 10) return null;
  const sorted = Array.from(db.subarray(f0, f1)).sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.05)];
  const loud = sorted[Math.floor(sorted.length * 0.95)];
  if (loud - floor < 12) return null; // no clear difference between speech and silence
  const thr = floor + Math.max(6, (loud - floor) * 0.3);
  const quiet = (f: number) => db[f] < thr;

  // Where the voice starts and stops.
  let on = f0;
  while (on < f1 - 3 && (quiet(on) || quiet(on + 1) || quiet(on + 2))) on++;
  let off = f1 - 1;
  while (off > on + 3 && (quiet(off) || quiet(off - 1) || quiet(off - 2))) off--;
  if (off - on < 5) return null;
  const onset = on * hop;
  const end = (off + 1) * hop;

  // Pauses: stretches of quiet of at least 80 ms.
  const pauses: Pause[] = [];
  for (let f = on; f <= off; f++) {
    if (!quiet(f)) continue;
    let g = f;
    while (g + 1 <= off && quiet(g + 1)) g++;
    if ((g - f + 1) * hop >= 0.08) pauses.push({ s: f * hop, e: (g + 1) * hop });
    f = g;
  }

  const units = words.map((w) => wordUnits(text.slice(w.start, w.end)));
  const before = new Float64Array(n + 1); // units of the words before word i
  for (let i = 0; i < n; i++) before[i + 1] = before[i] + units[i];
  const likely = pauseLikelihood(text, words);
  // Seconds per unit, from the speech with the clear pauses taken out
  const speech = end - onset - pauses.filter((p) => p.e - p.s >= 0.15).reduce((s, p) => s + p.e - p.s, 0);
  const rate = Math.max(0.03, speech / before[n]);

  // Anchors: the voice starting (before word 0), each pause, and the voice stopping (after the last word).
  const anchors: Pause[] = [{ s: onset, e: onset }, ...pauses, { s: end, e: end }];
  const m = anchors.length;
  const skipPause = (p: Pause) => 14 * Math.max(0, p.e - p.s - 0.05);
  // Cost of a missed pause at each gap, summed: (skipped[b] - skipped[a+1]) for gaps a+1..b-1
  const skipped = new Float64Array(n + 1);
  for (let b = 0; b < n; b++) skipped[b + 1] = skipped[b] + likely[b] * 0.8;
  // best[k][b]: anchor k placed at the gap before word b
  const best: Float64Array[] = anchors.map(() => new Float64Array(n + 1).fill(Infinity));
  const from: Int32Array[] = anchors.map(() => new Int32Array((n + 1) * 2).fill(-1));
  best[0][0] = 0;
  for (let k = 1; k < m; k++) {
    const last = k === m - 1;
    const p = anchors[k];
    const len = p.e - p.s;
    for (let b = last ? n : 1; b <= (last ? n : n - 1); b++) {
      const match = last ? 0 : likely[b] > 0 ? -likely[b] * Math.min(1, len / 0.2) : 0.6;
      let skipCost = 0;
      for (let k2 = k - 1; k2 >= Math.max(0, k - 6); k2--) {
        if (k2 < k - 1) skipCost += skipPause(anchors[k2 + 1]);
        const row = best[k2];
        const T = p.s - anchors[k2].e;
        if (T <= 0) continue;
        for (let b2 = b - 1; b2 >= 0; b2--) {
          if (row[b2] === Infinity) continue;
          const U = before[b] - before[b2];
          const E = rate * U;
          if (E > 3 * T + 0.4) break;
          if (E < T / 3 - 0.4) continue;
          const r = Math.log(T / E);
          const c = row[b2] + 6 * r * r * Math.sqrt(U) + match + skipCost + (skipped[b] - skipped[b2 + 1]);
          if (c < best[k][b]) {
            best[k][b] = c;
            from[k][b * 2] = k2;
            from[k][b * 2 + 1] = b2;
          }
        }
      }
    }
  }
  if (best[m - 1][n] === Infinity) return null;
  // Follow the best matching back from the end.
  const pins: { k: number; b: number }[] = [];
  for (let k = m - 1, b = n; k >= 0; ) {
    pins.unshift({ k, b });
    if (k === 0) break;
    const k2 = from[k][b * 2];
    const b2 = from[k][b * 2 + 1];
    k = k2;
    b = b2;
  }
  // Words between two pins share the speech between them by their syllables.
  const times = new Array<number>(n);
  for (let i = 0; i + 1 < pins.length; i++) {
    const a = pins[i];
    const z = pins[i + 1];
    // A word's first sound is softer than the rest: it starts a little before the loudness rises.
    const ta = Math.max(t0, anchors[a.k].e - LEAD_IN);
    const tz = anchors[z.k].s;
    const U = before[z.b] - before[a.b] || 1;
    for (let w = a.b; w < z.b; w++) times[w] = ta + ((before[w] - before[a.b]) / U) * (tz - ta);
  }
  return times;

}

/** Decoded speech, at a low sample rate (plenty for loudness) */
async function decode(audio: Blob): Promise<{ samples: Float32Array; rate: number } | null> {
  const Ctx =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctx) return null;
  const rate = 16000;
  const ctx = new Ctx(1, 1, rate);
  const buf = await ctx.decodeAudioData(await audio.arrayBuffer());
  return { samples: buf.getChannelData(0), rate };
}

const aligned = new WeakMap<object, Promise<number[] | null>>();

/**
 * Start time of each word of a passage, from its audio (see above), or null if that can't be
 * done (then the estimate is used). Worked out once per clip, in the background.
 */
export function alignSynth(s: { audio: Blob; words: { start: number; end: number; span?: number }[]; spans?: number[] }, text: string): Promise<number[] | null> {
  let p = aligned.get(s);
  if (!p) {
    p = (async () => {
      const d = await decode(s.audio);
      if (!d) return null;
      const env = envelope(d.samples, d.rate);
      const dur = d.samples.length / d.rate;
      if (!s.spans) return alignWords(env, text, s.words);
      // Sentence start times reported by the voice are exact: line each sentence up on its own.
      const out = new Array<number>(s.words.length);
      for (let i = 0; i < s.spans.length; i++) {
        const idx = s.words.map((w, k) => (w.span === i ? k : -1)).filter((k) => k >= 0);
        if (!idx.length) continue;
        const t0 = s.spans[i];
        const t1 = s.spans[i + 1] ?? dur;
        const got = alignWords(env, text, idx.map((k) => s.words[k]), t0, t1);
        if (!got) return null;
        idx.forEach((k, j) => (out[k] = got[j]));
      }
      return out.some((t) => t == null) ? null : out;
    })().catch(() => null);
    aligned.set(s, p);
  }
  return p;
}
