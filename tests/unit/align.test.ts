// Word timing from audio (src/tts/align.ts), on a made-up voice whose word times are known exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignWords, envelope, wordUnits } from '../../src/tts/align.ts';

const RATE = 16000;
const TEXT = 'The harbour lay quiet, under a low grey sky. She walked along the water and counted the gulls, the ropes, the lamps.';

/** Each word a burst of tone, longer for longer words, with pauses after commas and full stops. */
function voice(lead = 0.4) {
  const words = [...TEXT.matchAll(/\S+/g)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, w: m[0] }));
  const truth: number[] = [];
  const parts: [number, number][] = [];
  let t = lead;
  for (const w of words) {
    const len = 0.06 + 0.07 * wordUnits(w.w);
    truth.push(t);
    parts.push([t, t + len]);
    t += len + (/[.!?]$/.test(w.w) ? 0.45 : /[,;:]$/.test(w.w) ? 0.25 : 0.05);
  }
  const total = t + 0.6;
  const s = new Float32Array(Math.round(total * RATE));
  let seed = 3;
  for (let i = 0; i < s.length; i++) {
    seed = (seed * 16807) % 2147483647;
    s[i] = (seed / 2147483647 - 0.5) * 0.002;
  }
  for (const [a, b] of parts) for (let i = Math.round(a * RATE); i < b * RATE; i++) s[i] += 0.3 * Math.sin((2 * Math.PI * 180 * i) / RATE);
  return { samples: s, words, truth };
}

test('finds where each word starts to within about a tenth of a second', () => {
  const { samples, words, truth } = voice();
  const got = alignWords(envelope(samples, RATE), TEXT, words);
  assert.ok(got, 'aligned');
  assert.equal(got.length, words.length);
  const err = got.map((g, i) => Math.abs(g - truth[i]));
  const mean = err.reduce((a, b) => a + b, 0) / err.length;
  assert.ok(mean < 0.1, `mean error ${mean.toFixed(3)} s`);
  // Never goes backwards
  for (let i = 1; i < got.length; i++) assert.ok(got[i] >= got[i - 1], `word ${i} before word ${i - 1}`);
  // Never early by much: a highlight running ahead of the voice is worse than one a moment late.
  assert.ok(Math.max(...got.map((g, i) => truth[i] - g)) < 0.2);
});

test('gives up rather than guessing on audio with no pauses to go by', () => {
  const s = new Float32Array(RATE * 3).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 180 * i) / RATE));
  const words = [...TEXT.matchAll(/\S+/g)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
  assert.equal(alignWords(envelope(s, RATE), TEXT, words), null);
});

test('longer words count for more', () => {
  assert.ok(wordUnits('extraordinary') > wordUnits('sky'));
  assert.ok(wordUnits('a') > 0);
});
