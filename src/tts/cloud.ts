import { useSyncExternalStore } from 'react';
import type { Lang } from '../translate/translator';
import { SPEECH_LANG, type EngineId } from './prefs';
import { base64ToBytes, estimateTimes, type Synth, type WordTime } from './audio';

/**
 * Google Cloud Text-to-Speech (Standard, WaveNet, Neural2, Chirp 3 HD), with the reader's own API key.
 * The key stays on this device and is sent only to Google, in a request header.
 */

const API = 'https://texttospeech.googleapis.com';
const KEY = 'folio.cloudTtsKey';
export const CLOUD_CONSOLE = 'https://console.cloud.google.com/apis/library/texttospeech.googleapis.com';

const listeners = new Set<() => void>();
let key = localStorage.getItem(KEY) ?? '';
export const useCloudKey = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => key,
  );
export const cloudKey = () => key;

export class TtsError extends Error {
  /** True when Google said the quota or rate limit was reached */
  quota = false;
}

async function failure(res: Response): Promise<TtsError> {
  let detail = '';
  try {
    detail = (await res.json())?.error?.message ?? '';
  } catch {
    /* not JSON */
  }
  let msg = detail || `Google answered with an error (${res.status})`;
  if (res.status === 400 && /api key/i.test(detail)) msg = 'That key isn’t valid. Check that you copied all of it.';
  else if (/billing/i.test(detail)) msg = 'Google requires billing to be turned on for this project to use Cloud voices (the free monthly allowance still applies).';
  else if (/has not been used|is disabled|not enabled/i.test(detail)) msg = 'Turn on the Cloud Text-to-Speech API for this key’s project in the Google Cloud console.';
  else if (res.status === 403) msg = 'Google refused this key for Text-to-Speech. Check the key’s API restrictions.';
  else if (res.status === 429) msg = 'Google’s limit was reached for now.';
  const e = new TtsError(msg);
  e.quota = res.status === 429;
  return e;
}

async function call(path: string, k: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API}/${path}`, {
      ...init,
      headers: { 'x-goog-api-key': k, 'Content-Type': 'application/json', ...init.headers },
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new TtsError('Couldn’t reach Google. Check your internet connection.');
  }
  if (!res.ok) throw await failure(res);
  return res;
}

/** Check a key by listing voices, then save it. */
export async function saveCloudKey(k: string) {
  const v = k.trim();
  if (!v) throw new TtsError('Paste your key first.');
  await call('v1/voices?languageCode=en-US', v);
  localStorage.setItem(KEY, v);
  key = v;
  voiceCache.clear();
  listeners.forEach((l) => l());
}
export function forgetCloudKey() {
  localStorage.removeItem(KEY);
  key = '';
  voiceCache.clear();
  listeners.forEach((l) => l());
}

const FAMILY: Partial<Record<EngineId, RegExp>> = { standard: /-Standard-/, wavenet: /-Wavenet-/, neural2: /-Neural2-/, chirp3: /-Chirp3-HD-/ };

export interface CloudVoice {
  name: string;
  gender: string;
}
const voiceCache = new Map<string, Promise<CloudVoice[]>>();

/** The voices of one family (WaveNet, Neural2 or Chirp 3 HD) for a language. */
export function cloudVoices(engine: EngineId, lang: Lang): Promise<CloudVoice[]> {
  const id = `${engine}:${lang}`;
  if (!voiceCache.has(id)) {
    const p = call(`v1/voices?languageCode=${SPEECH_LANG[lang]}`, key)
      .then((r) => r.json())
      .then((b: { voices?: { name: string; ssmlGender?: string; languageCodes?: string[] }[] }) =>
        (b.voices ?? [])
          .filter((v) => FAMILY[engine]!.test(v.name) && v.languageCodes?.includes(SPEECH_LANG[lang]))
          .map((v) => ({ name: v.name, gender: (v.ssmlGender ?? '').toLowerCase() }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    p.catch(() => voiceCache.delete(id));
    voiceCache.set(id, p);
  }
  return voiceCache.get(id)!;
}

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => `&${{ '<': 'lt', '>': 'gt', '&': 'amp', "'": 'apos', '"': 'quot' }[c]};`);

/** Sentence starts within a passage (character offsets). */
function sentenceStarts(text: string): number[] {
  const starts = [0];
  const re = /[.!?…]+["'”’)\]]*\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) if (m.index + m[0].length < text.length) starts.push(m.index + m[0].length);
  return starts;
}

/**
 * Speak a passage. WaveNet and Neural2 mark where each sentence starts (Google bills the marks
 * as characters, so per word would use the free hours up far faster); words within a sentence,
 * and all of Chirp 3 HD (which has no marks), are timed by estimate.
 * Returns the audio and the characters Google will count.
 */
export async function cloudSynth(engine: EngineId, lang: Lang, voice: string, text: string, signal?: AbortSignal): Promise<Synth & { billed: number }> {
  if (!key) throw new TtsError('Add a Google Cloud key in Settings → Read Aloud.');
  const marks = engine !== 'chirp3';
  const starts = marks ? sentenceStarts(text) : [0];
  const ssml = marks
    ? `<speak>${starts.map((s, i) => `<mark name="s${i}"/>${escapeXml(text.slice(s, starts[i + 1] ?? text.length))}`).join('')}</speak>`
    : '';
  const body = {
    input: marks ? { ssml } : { text },
    voice: { languageCode: SPEECH_LANG[lang], ...(voice ? { name: voice } : {}) },
    audioConfig: { audioEncoding: 'MP3' },
    ...(marks ? { enableTimePointing: ['SSML_MARK'] } : {}),
  };
  if (!voice) {
    // No voice chosen: the first of this family for the language.
    const first = (await cloudVoices(engine, lang))[0];
    if (!first) throw new TtsError('Google has no voices of this kind for this language.');
    body.voice.name = first.name;
  }
  let res: Response;
  try {
    res = await call('v1beta1/text:synthesize', key, { method: 'POST', body: JSON.stringify(body), signal });
  } catch (e) {
    // If Google ever stops accepting the sentence timing request, speak without it.
    if (!marks || !/invalid json payload|unknown name/i.test((e as Error).message)) throw e;
    const plain = { input: { text }, voice: body.voice, audioConfig: body.audioConfig };
    res = await call('v1beta1/text:synthesize', key, { method: 'POST', body: JSON.stringify(plain), signal });
  }
  const out = (await res.json()) as { audioContent: string; timepoints?: { markName: string; timeSeconds: number }[] };
  const audio = new Blob([base64ToBytes(out.audioContent) as BlobPart], { type: 'audio/mpeg' });
  const tps = out.timepoints ?? [];
  let words: WordTime[];
  let spans: number[] | undefined;
  if (marks && tps.length === starts.length) {
    // Each sentence's start time is known; its words are spread across it.
    const at = new Map(tps.map((t) => [t.markName, t.timeSeconds]));
    spans = starts.map((_, i) => at.get(`s${i}`) ?? 0);
    words = starts.flatMap((from, i) =>
      estimateTimes(text.slice(from, starts[i + 1] ?? text.length)).map((w) => ({ ...w, start: w.start + from, end: w.end + from, span: i })),
    );
  } else words = estimateTimes(text);
  return { audio, words, spans, billed: marks ? ssml.length : text.length };
}
