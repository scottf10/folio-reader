// Offline translation between English, Spanish and Portuguese.
// On Android this uses Google's on-device translator (ML Kit): each language is a one-time
// ~30 MB download over Wi-Fi, after which everything works offline. The browser preview has
// no translator, so the features are hidden there.

import { useSyncExternalStore } from 'react';
import { isNative } from '../native';
import { db } from '../library/db';

export type Lang = 'en' | 'es' | 'pt';

export const LANGS: { code: Lang; name: string; native: string }[] = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  { code: 'pt', name: 'Portuguese', native: 'Português' },
];
export const langName = (l: Lang) => LANGS.find((x) => x.code === l)!.name;
export const langNative = (l: Lang) => LANGS.find((x) => x.code === l)!.native;

/** The book's language if it's one we translate, else null. "pt-BR", "es-419" → "pt", "es". */
export function bookLang(code: string): Lang | null {
  const base = code.toLowerCase().slice(0, 2);
  return base === 'en' || base === 'es' || base === 'pt' ? base : null;
}

// A stand-in translator for testing the screens in a browser: set localStorage
// "folio.mockTranslate" to "1". It marks text instead of translating it.
const mock = typeof localStorage !== 'undefined' && localStorage.getItem('folio.mockTranslate') === '1';

/** Whether this device can translate (the Android app). */
export const canTranslate = isNative || mock;

interface Engine {
  downloaded(): Promise<string[]>;
  download(l: Lang): Promise<void>;
  remove(l: Lang): Promise<void>;
  translate(text: string, from: Lang, to: Lang): Promise<string>;
}

let enginePromise: Promise<Engine> | null = null;
function engine(): Promise<Engine> {
  if (!enginePromise) enginePromise = mock ? Promise.resolve(mockEngine()) : nativeEngine();
  return enginePromise;
}

async function nativeEngine(): Promise<Engine> {
  const { Translation, Language } = await import('@capacitor-mlkit/translation');
  const L = (l: Lang) => (l === 'en' ? Language.English : l === 'es' ? Language.Spanish : Language.Portuguese);
  return {
    downloaded: async () => (await Translation.getDownloadedModels()).languages,
    download: (l) => Translation.downloadModel({ language: L(l) }),
    remove: (l) => Translation.deleteDownloadedModel({ language: L(l) }),
    translate: async (text, from, to) =>
      (await Translation.translate({ text, sourceLanguage: L(from), targetLanguage: L(to) })).text,
  };
}

function mockEngine(): Engine {
  const key = 'folio.mockTranslate.models';
  const get = (): string[] => JSON.parse(localStorage.getItem(key) ?? '["en"]');
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    downloaded: async () => get(),
    download: async (l) => {
      await wait(800);
      localStorage.setItem(key, JSON.stringify([...new Set([...get(), l])]));
    },
    remove: async (l) => localStorage.setItem(key, JSON.stringify(get().filter((x) => x !== l))),
    translate: async (text, _from, to) => {
      await wait(5);
      return `[${to}] ${text}`;
    },
  };
}

// ---------- Downloaded languages (shared state, so every screen agrees) ----------

interface ModelState {
  /** null until the first check finishes */
  downloaded: Set<Lang> | null;
  downloading: Set<Lang>;
  error: string | null;
}
let state: ModelState = { downloaded: null, downloading: new Set(), error: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<ModelState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export async function refreshModels() {
  if (!canTranslate) return;
  try {
    const langs = await (await engine()).downloaded();
    set({ downloaded: new Set(langs.filter((l): l is Lang => l === 'en' || l === 'es' || l === 'pt')) });
  } catch (e) {
    set({ downloaded: new Set(), error: message(e) });
  }
}

export async function downloadLanguage(l: Lang) {
  if (state.downloading.has(l)) return;
  set({ downloading: new Set([...state.downloading, l]), error: null });
  try {
    await (await engine()).download(l);
  } catch (e) {
    set({ error: `Couldn’t download ${langName(l)}: ${message(e)}` });
  } finally {
    const d = new Set(state.downloading);
    d.delete(l);
    set({ downloading: d });
    await refreshModels();
  }
}

export async function removeLanguage(l: Lang) {
  try {
    await (await engine()).remove(l);
  } catch (e) {
    set({ error: `Couldn’t remove ${langName(l)}: ${message(e)}` });
  }
  await refreshModels();
}

export function useModels(): ModelState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      if (!state.downloaded) refreshModels();
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

/** Whether both languages of a translation are on the device. English is needed for every pair. */
export const ready = (m: ModelState, from: Lang, to: Lang) =>
  !!m.downloaded && [from, to, 'en' as Lang].every((l) => m.downloaded!.has(l));
export const missingFor = (m: ModelState, from: Lang, to: Lang): Lang[] =>
  [...new Set<Lang>([from, to, 'en'])].filter((l) => !m.downloaded?.has(l));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- Translating ----------

/** Translate a passage. Long text is split at sentence ends so each piece stays a manageable size. */
export async function translateText(text: string, from: Lang, to: Lang): Promise<string> {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || from === to) return clean;
  const e = await engine();
  const parts = splitLong(clean, 1500);
  const out: string[] = [];
  for (const p of parts) out.push(await e.translate(p, from, to));
  return out.join(' ');
}

function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (cur && cur.length + s.length > max) {
      out.push(cur.trim());
      cur = '';
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,dt,dd,td,th,caption,pre,div';

/**
 * Translate a chapter's HTML paragraph by paragraph. Each paragraph's text is replaced by its
 * translation (inline styling like italics inside a paragraph is lost); images are kept.
 * Saved per book, language and chapter, so it's translated only once.
 */
export async function translateChapter(
  bookId: string,
  spine: number,
  html: string,
  from: Lang,
  to: Lang,
  onProgress?: (done: number, total: number) => void,
): Promise<string> {
  const id = `${bookId}:${to}:${spine}`;
  const saved = await db.translations.get(id);
  if (saved) return saved.html;

  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  // Innermost text blocks: a block that contains another block is handled through its children.
  const blocks = Array.from(tpl.content.querySelectorAll<HTMLElement>(BLOCKS)).filter(
    (el) => !el.querySelector(BLOCKS) && el.textContent!.trim(),
  );
  // Text sitting directly in a container that also holds blocks (rare) is translated node by node.
  const loose: Text[] = [];
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (n.data.trim() && !blocks.some((b) => b.contains(n))) loose.push(n);
  }

  const jobs: (() => Promise<void>)[] = [
    ...blocks.map((el) => async () => {
      const t = await translateText(el.textContent!, from, to);
      const media = el.querySelectorAll('img, svg, image');
      if (media.length) {
        // Keep pictures: put the translation first, then the images.
        el.textContent = t + ' ';
        media.forEach((m) => el.appendChild(m));
      } else el.textContent = t;
    }),
    ...loose.map((n) => async () => {
      const lead = n.data.match(/^\s*/)![0];
      const trail = n.data.match(/\s*$/)![0];
      n.data = lead + (await translateText(n.data, from, to)) + trail;
    }),
  ];
  let done = 0;
  onProgress?.(0, jobs.length);
  // A few at a time keeps the device responsive.
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      await job();
      onProgress?.(++done, jobs.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  const out = tpl.innerHTML;
  await db.translations.put({ id, bookId, lang: to, spine, html: out, createdAt: Date.now() });
  return out;
}

/** Chapters of a book already translated into a language. */
export async function translatedChapters(bookId: string, lang: Lang): Promise<Set<number>> {
  const rows = await db.translations.where({ bookId, lang }).toArray();
  return new Set(rows.map((r) => r.spine));
}

export async function deleteTranslations(bookId: string, lang: Lang) {
  await db.translations.where({ bookId, lang }).delete();
}
