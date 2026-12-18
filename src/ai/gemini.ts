import { useSyncExternalStore } from 'react';

/**
 * Ask Google's Gemini about a passage, with the reader's own API key (Gemini has a free tier).
 * The key is kept on this device only, and sent only to Google.
 */

const API = 'https://generativelanguage.googleapis.com/v1beta';
const KEY = 'folio.geminiKey';
const MODEL = 'folio.geminiModel';
/** The lighter model, used for translations: its free tier allows many more requests a day */
const LITE_MODEL = 'folio.geminiLiteModel';
/** Used if the list of models can't be read */
const FALLBACK_MODEL = 'models/gemini-flash-latest';
const FALLBACK_LITE = 'models/gemini-flash-lite-latest';
export const KEY_PAGE = 'https://aistudio.google.com/apikey';

// ---- The saved key, as a tiny store React can subscribe to ----
const listeners = new Set<() => void>();
/** Which model translates: Flash-Lite (more free requests a day) or Flash */
const TRANSLATE_MODEL = 'folio.geminiTranslateModel';
export type TranslateModel = 'lite' | 'flash';
const read = () => ({
  key: localStorage.getItem(KEY) ?? '',
  model: localStorage.getItem(MODEL) ?? '',
  translateModel: (localStorage.getItem(TRANSLATE_MODEL) === 'flash' ? 'flash' : 'lite') as TranslateModel,
});
let state = read();
const emit = () => {
  state = read();
  listeners.forEach((l) => l());
};
export function useGemini() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
export function setTranslateModel(m: TranslateModel) {
  localStorage.setItem(TRANSLATE_MODEL, m);
  emit();
}
/** Whether translations use Flash-Lite (the default) rather than Flash */
export const translateWithLite = () => read().translateModel === 'lite';

export function forgetKey() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(MODEL);
  localStorage.removeItem(LITE_MODEL);
  emit();
}

/** A problem with a request, worded for the reader. */
export class AiError extends Error {}

async function failure(res: Response): Promise<AiError> {
  let detail = '';
  try {
    detail = (await res.json())?.error?.message ?? '';
  } catch {
    /* not JSON */
  }
  if (res.status === 400 && /api key/i.test(detail)) return new AiError('That key isn’t valid. Check that you copied all of it.');
  if (res.status === 401 || res.status === 403)
    return new AiError('Google refused this key. Make sure it’s a Gemini API key from Google AI Studio.');
  if (res.status === 429)
    return new AiError('You’ve reached Gemini’s free limit for the moment. Wait a minute and try again.');
  if (res.status >= 500) return new AiError('Gemini is busy right now. Try again in a moment.');
  return new AiError(detail || `Gemini answered with an error (${res.status}).`);
}

async function call(path: string, key: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API}/${path}`, {
      ...init,
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', ...init.headers },
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new AiError('Couldn’t reach Gemini. Check your internet connection.');
  }
  if (!res.ok) throw await failure(res);
  return res;
}

interface ModelInfo {
  name: string;
  supportedGenerationMethods?: string[];
}

/**
 * The model to use: Google's "latest Flash" alias when offered (it follows new releases),
 * else the newest stable Flash model, so the app keeps working as Google retires old ones.
 * With `lite`, the same for Flash-Lite.
 */
export function pickModel(models: ModelInfo[], lite = false): string {
  const usable = models.filter(
    (m) =>
      m.name.startsWith('models/gemini') &&
      (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent') &&
      !/(image|tts|audio|live|embed|vision|robotics|computer|nano|learnlm)/i.test(m.name),
  );
  const names = usable.map((m) => m.name);
  const alias = lite ? FALLBACK_LITE : FALLBACK_MODEL;
  if (names.includes(alias)) return alias;
  const version = (n: string) => Number(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  const rank = (n: string) =>
    (/flash/.test(n) ? 4 : 0) +
    (/lite/.test(n) ? (lite ? 8 : -2) : 0) +
    (/(preview|exp)/.test(n) ? -1 : 0) +
    version(n) * 10;
  const best = names.sort((a, b) => rank(b) - rank(a))[0];
  return best && (!lite || /lite/.test(best)) ? best : alias;
}

/** Ask Google which models this key can use, and save the Flash and Flash-Lite to use. */
async function chooseModels(key: string): Promise<{ model: string; lite: string }> {
  const res = await call('models?pageSize=200', key);
  const list = ((await res.json()) as { models?: ModelInfo[] }).models ?? [];
  return { model: pickModel(list), lite: pickModel(list, true) };
}

/** Check a key with Google and save it. Returns the model that will answer. */
export async function saveKey(key: string): Promise<string> {
  const k = key.trim();
  if (!k) throw new AiError('Paste your key first.');
  const { model, lite } = await chooseModels(k);
  localStorage.setItem(KEY, k);
  localStorage.setItem(MODEL, model);
  localStorage.setItem(LITE_MODEL, lite);
  emit();
  return model;
}

export const modelLabel = (model: string) =>
  model
    .replace(/^models\//, '')
    .replace(/-latest$/, '')
    .split('-')
    .map((w) => (w === 'gemini' ? 'Gemini' : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');

export interface Turn {
  role: 'user' | 'model';
  text: string;
}

/**
 * Stream Gemini's answer to a conversation. Calls `onText` with the answer so far as it
 * arrives; resolves with the whole answer.
 */
export async function ask(
  system: string,
  turns: Turn[],
  onText: (soFar: string) => void,
  signal?: AbortSignal,
  opts: { lite?: boolean; temperature?: number } = {},
): Promise<string> {
  const { key } = read();
  if (!key) throw new AiError('Add your Gemini key first.');
  const slot = opts.lite ? LITE_MODEL : MODEL;
  let model = localStorage.getItem(slot) || (opts.lite ? FALLBACK_LITE : FALLBACK_MODEL);
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    generationConfig: { temperature: opts.temperature ?? 0.6 },
  });
  const send = () => call(`${model}:streamGenerateContent?alt=sse`, key, { method: 'POST', body, signal });
  let res: Response;
  try {
    res = await send();
  } catch (e) {
    // The saved model may have been retired: pick again and retry once.
    if (!(e instanceof AiError) || !/not found|not supported/i.test(e.message)) throw e;
    const picked = await chooseModels(key);
    localStorage.setItem(MODEL, picked.model);
    localStorage.setItem(LITE_MODEL, picked.lite);
    model = opts.lite ? picked.lite : picked.model;
    emit();
    res = await send();
  }

  let text = '';
  let stop = '';
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const chunk = JSON.parse(line.slice(5)) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
        promptFeedback?: { blockReason?: string };
      };
      if (chunk.promptFeedback?.blockReason) stop = 'BLOCKED';
      const c = chunk.candidates?.[0];
      for (const p of c?.content?.parts ?? []) if (p.text && !p.thought) text += p.text;
      if (c?.finishReason && c.finishReason !== 'STOP' && c.finishReason !== 'MAX_TOKENS') stop = c.finishReason;
      onText(text);
    }
  }
  if (!text.trim()) {
    if (stop === 'RECITATION') throw new AiError('Gemini wouldn’t answer because it would have quoted the book at length. Try asking in a different way.');
    if (stop) throw new AiError('Gemini declined to answer this one. Try asking in a different way.');
    throw new AiError('Gemini sent back an empty answer. Try again.');
  }
  return text;
}

/** Gemini's name for each translation target: the same varieties as the on-device translator. */
export const TRANSLATE_INTO: Record<'en' | 'es' | 'pt', string> = {
  es: 'Latin American Spanish',
  pt: 'Brazilian Portuguese',
  en: 'English',
};

/** Translate a passage with the model chosen in Settings. Resolves with just the translation. */
export function translate(text: string, to: 'en' | 'es' | 'pt', onText: (soFar: string) => void, signal?: AbortSignal) {
  const system = [
    `You translate passages from books into ${TRANSLATE_INTO[to]}.`,
    'Reply with the translation only: no introduction, notes, quotation marks or explanations.',
    'Keep the meaning, tone and style of the original, and keep names as they are.',
  ].join(' ');
  return ask(system, [{ role: 'user', text }], onText, signal, { lite: translateWithLite(), temperature: 0.2 });
}

// ---- Shared with Read Aloud (Gemini speech) ----

/** The saved Gemini key, or '' */
export const geminiKey = () => read().key;

/** Call the Gemini API with the saved key (errors come back worded for the reader). */
export function geminiCall(path: string, init: RequestInit = {}): Promise<Response> {
  const { key } = read();
  if (!key) return Promise.reject(new AiError('Add your Gemini key in Settings → Context (AI) first.'));
  return call(path, key, init);
}

/** Names of the models this key can use */
export async function geminiModelNames(): Promise<string[]> {
  const res = await geminiCall('models?pageSize=200');
  return (((await res.json()) as { models?: ModelInfo[] }).models ?? []).map((m) => m.name);
}
