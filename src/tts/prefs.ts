import { useSyncExternalStore } from 'react';
import type { Lang } from '../translate/translator';

/**
 * Read Aloud settings: the voice engines, the chosen engine and voice for each language, the
 * reading speed, free-only mode, and how much of each free allowance this device has used.
 */

export type EngineId = 'native' | 'standard' | 'chirp3' | 'gemini-lite' | 'gemini-flash';

export interface EngineInfo {
  id: EngineId;
  name: string;
  description: string;
  /** The free allowance, as shown to the reader */
  allowance: string;
  /** Where its key comes from */
  needs: 'none' | 'cloud' | 'gemini';
  /** Free characters a month (Google Cloud voices) */
  freeChars?: number;
  /** Folio's own daily request cap in free-only mode (Gemini voices, whose free limit Google doesn't publish) */
  dailyCap?: number;
  /** How exactly words can be highlighted */
  sync: 'word' | 'sentence' | 'estimated';
}

export const ENGINES: EngineInfo[] = [
  {
    id: 'native',
    name: 'Android Native',
    description: 'Free, unlimited, works offline. Decent voice quality.',
    allowance: 'Unlimited',
    needs: 'none',
    sync: 'word',
  },
  {
    id: 'standard',
    name: 'Google Standard',
    description: 'Natural voice quality, with the most free listening time.',
    allowance: '~74 free hours a month (4 million characters)',
    needs: 'cloud',
    freeChars: 4_000_000,
    sync: 'sentence',
  },
  {
    id: 'chirp3',
    name: 'Google Chirp 3 HD',
    description: 'Highly realistic narration.',
    allowance: '~18 free hours a month (1 million characters)',
    needs: 'cloud',
    freeChars: 1_000_000,
    sync: 'estimated',
  },
  {
    id: 'gemini-lite',
    name: 'Gemini Flash-Lite TTS',
    description: 'Expressive AI narration.',
    allowance: 'Limited free quota (Folio stops at 30 passages a day)',
    needs: 'gemini',
    dailyCap: 30,
    sync: 'estimated',
  },
  {
    id: 'gemini-flash',
    name: 'Gemini Flash TTS',
    description: 'Premium expressive narration.',
    allowance: 'Limited free quota (Folio stops at 15 passages a day)',
    needs: 'gemini',
    dailyCap: 15,
    sync: 'estimated',
  },
];
export const engineInfo = (id: EngineId) => ENGINES.find((e) => e.id === id)!;

/** Speech language codes: Latin American Spanish and Brazilian Portuguese, as in translation */
export const SPEECH_LANG: Record<Lang, string> = { en: 'en-US', es: 'es-US', pt: 'pt-BR' };

export interface LangChoice {
  engine: EngineId;
  /** The voice chosen for each engine ('' or missing = the engine's default for the language) */
  voices: Partial<Record<EngineId, string>>;
}

export interface TtsPrefs {
  freeOnly: boolean;
  rate: number;
  langs: Record<Lang, LangChoice>;
}

const KEY = 'folio.tts.prefs';
const DEFAULTS: TtsPrefs = {
  freeOnly: true,
  rate: 1,
  langs: { en: { engine: 'native', voices: {} }, es: { engine: 'native', voices: {} }, pt: { engine: 'native', voices: {} } },
};

function load(): TtsPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<TtsPrefs>;
    const langs = { ...DEFAULTS.langs };
    for (const l of ['en', 'es', 'pt'] as Lang[]) {
      const c = v.langs?.[l];
      if (!c) continue;
      // WaveNet and Neural2 were removed: Google's voices of those kinds sound the same as its
      // Standard ones (and use up the free allowance 4 times as fast). Move to the Standard voice.
      const old = c.engine as string;
      if (old === 'wavenet' || old === 'neural2') {
        const was = (c.voices as Record<string, string | undefined>)?.[old];
        c.engine = 'standard';
        c.voices = { ...c.voices, standard: c.voices?.standard || (was ? was.replace(/-(Wavenet|Neural2)-/, '-Standard-') : '') };
      }
      if (ENGINES.some((e) => e.id === c.engine))
        langs[l] = { engine: c.engine, voices: Object.fromEntries(Object.entries(c.voices ?? {}).filter(([k]) => ENGINES.some((e) => e.id === k))) };
    }
    return { ...DEFAULTS, ...v, langs };
  } catch {
    return DEFAULTS;
  }
}

let prefs = load();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export const getPrefs = () => prefs;
export function setPrefs(patch: Partial<TtsPrefs>) {
  prefs = { ...prefs, ...patch };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  emit();
}
export function setEngine(lang: Lang, engine: EngineId) {
  setPrefs({ langs: { ...prefs.langs, [lang]: { ...prefs.langs[lang], engine } } });
}
export function setVoice(lang: Lang, engine: EngineId, voice: string) {
  const c = prefs.langs[lang];
  setPrefs({ langs: { ...prefs.langs, [lang]: { ...c, voices: { ...c.voices, [engine]: voice } } } });
}
export const voiceFor = (lang: Lang, engine: EngineId) => prefs.langs[lang].voices[engine] ?? '';
export const useTtsPrefs = () => useSyncExternalStore(subscribe, getPrefs);

// ---------- Free allowances used (counted on this device) ----------

interface Usage {
  /** Calendar month, e.g. "2026-12": Google's monthly allowances reset each month */
  month: string;
  chars: Partial<Record<EngineId, number>>;
  /** Day (Pacific time, when Gemini's daily limits reset) */
  day: string;
  requests: Partial<Record<EngineId, number>>;
}
const USAGE = 'folio.tts.usage';
const pacificDay = () => new Date(Date.now() - 8 * 3600_000).toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);

function usage(): Usage {
  let u: Usage;
  try {
    u = JSON.parse(localStorage.getItem(USAGE) ?? '') as Usage;
  } catch {
    u = { month: '', chars: {}, day: '', requests: {} };
  }
  if (u.month !== thisMonth()) u = { ...u, month: thisMonth(), chars: {} };
  if (u.day !== pacificDay()) u = { ...u, day: pacificDay(), requests: {} };
  return u;
}

let usageVersion = 0;
export const useUsageVersion = () => useSyncExternalStore(subscribe, () => usageVersion);

export const charsUsed = (id: EngineId) => usage().chars[id] ?? 0;
export const requestsToday = (id: EngineId) => usage().requests[id] ?? 0;

/** Record a request Google will count (cached audio isn't). */
export function recordUse(id: EngineId, chars: number) {
  const u = usage();
  u.chars[id] = (u.chars[id] ?? 0) + chars;
  u.requests[id] = (u.requests[id] ?? 0) + 1;
  localStorage.setItem(USAGE, JSON.stringify(u));
  usageVersion++;
  emit();
}

/** Why a request must not be made in free-only mode, or null if it's fine. */
export function overFreeLimit(id: EngineId, chars: number): string | null {
  if (!prefs.freeOnly) return null;
  const e = engineInfo(id);
  // Stop a little short of the allowance: Google counts a few characters differently.
  if (e.freeChars && charsUsed(id) + chars > e.freeChars * 0.97) return `${e.name}’s free hours for this month are used up`;
  if (e.dailyCap && requestsToday(id) >= e.dailyCap) return `${e.name}’s free passages for today are used up`;
  return null;
}
