import { useSyncExternalStore } from 'react';

/**
 * Ask Google's Gemini about a passage, with the reader's own API key (Gemini has a free tier).
 * The key is kept on this device only, and sent only to Google.
 */

const API = 'https://generativelanguage.googleapis.com/v1beta';
const KEY = 'folio.geminiKey';
const MODEL = 'folio.geminiModel';
/** Used if the list of models can't be read */
const FALLBACK_MODEL = 'models/gemini-flash-latest';
export const KEY_PAGE = 'https://aistudio.google.com/apikey';

// ---- The saved key, as a tiny store React can subscribe to ----
const listeners = new Set<() => void>();
const read = () => ({ key: localStorage.getItem(KEY) ?? '', model: localStorage.getItem(MODEL) ?? '' });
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
export function forgetKey() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(MODEL);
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
 */
export function pickModel(models: ModelInfo[]): string {
  const usable = models.filter(
    (m) =>
      m.name.startsWith('models/gemini') &&
      (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent') &&
      !/(image|tts|audio|live|embed|vision|robotics|computer|nano|learnlm)/i.test(m.name),
  );
  const names = usable.map((m) => m.name);
  if (names.includes('models/gemini-flash-latest')) return 'models/gemini-flash-latest';
  const version = (n: string) => Number(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  const rank = (n: string) =>
    (/flash/.test(n) ? 4 : 0) + (/lite/.test(n) ? -2 : 0) + (/(preview|exp)/.test(n) ? -1 : 0) + version(n) * 10;
  return names.sort((a, b) => rank(b) - rank(a))[0] ?? FALLBACK_MODEL;
}

async function chooseModel(key: string): Promise<string> {
  const res = await call('models?pageSize=200', key);
  const body = (await res.json()) as { models?: ModelInfo[] };
  return pickModel(body.models ?? []);
}

/** Check a key with Google and save it. Returns the model that will answer. */
export async function saveKey(key: string): Promise<string> {
  const k = key.trim();
  if (!k) throw new AiError('Paste your key first.');
  const model = await chooseModel(k);
  localStorage.setItem(KEY, k);
  localStorage.setItem(MODEL, model);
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
export async function ask(system: string, turns: Turn[], onText: (soFar: string) => void, signal?: AbortSignal): Promise<string> {
  const { key } = read();
  if (!key) throw new AiError('Add your Gemini key first.');
  let model = read().model || FALLBACK_MODEL;
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    generationConfig: { temperature: 0.6 },
  });
  const send = () => call(`${model}:streamGenerateContent?alt=sse`, key, { method: 'POST', body, signal });
  let res: Response;
  try {
    res = await send();
  } catch (e) {
    // The saved model may have been retired: pick again and retry once.
    if (!(e instanceof AiError) || !/not found|not supported/i.test(e.message)) throw e;
    model = await chooseModel(key);
    localStorage.setItem(MODEL, model);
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
