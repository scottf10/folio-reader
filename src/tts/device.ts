import { isNative } from '../native';
import type { Lang } from '../translate/translator';

/**
 * The device's own speech: Android's text-to-speech in the app (free, unlimited, offline), or
 * the browser's speech in the preview. Both report each word as it's spoken.
 */

export interface DeviceVoice {
  /** Stable id: the voice's URI */
  id: string;
  name: string;
  lang: string;
  local: boolean;
}

type PluginVoice = { voiceURI: string; name: string; lang: string; localService: boolean };
type Plugin = typeof import('@capacitor-community/text-to-speech').TextToSpeech;
let pluginVoices: Promise<PluginVoice[]> | null = null;

/*
 * The plugin object is a Capacitor proxy that turns ANY property into a native call, including
 * `then`. Returning it from an async function (or resolving a promise with it) makes JavaScript
 * call native `then`, which never answers, so everything hung. Keep it wrapped in a box.
 */
let pluginBox: Promise<{ tts: Plugin }> | null = null;
function plugin(): Promise<{ tts: Plugin }> {
  if (!pluginBox) pluginBox = import('@capacitor-community/text-to-speech').then((m) => ({ tts: m.TextToSpeech }));
  return pluginBox;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Android's speech engine takes a moment to start after the app opens; retry until it's ready. */
async function whenReady<T>(task: (tts: Plugin) => Promise<T>, tries = 12): Promise<T> {
  const { tts } = await plugin();
  for (let i = 0; ; i++) {
    try {
      return await task(tts);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (i >= tries || !/not yet initialized|not available|null/i.test(msg)) throw e;
      await sleep(400);
    }
  }
}

async function allVoices(): Promise<PluginVoice[]> {
  if (isNative) {
    if (!pluginVoices) {
      pluginVoices = whenReady((tts) => tts.getSupportedVoices()).then((r) => (r.voices ?? []) as PluginVoice[]);
      // Don't remember a failure: try again next time.
      pluginVoices.catch(() => (pluginVoices = null));
    }
    return pluginVoices;
  }
  if (typeof speechSynthesis === 'undefined') return [];
  let list = speechSynthesis.getVoices();
  if (!list.length)
    list = await new Promise<SpeechSynthesisVoice[]>((res) => {
      const done = () => res(speechSynthesis.getVoices());
      speechSynthesis.addEventListener('voiceschanged', done, { once: true });
      setTimeout(done, 1200);
    });
  return list.map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang, localService: v.localService }));
}

/**
 * Android names every voice after its language ("English United States"), so add the voice's
 * own code to tell them apart: en-us-x-iob-local → "iob", en-US-SMTf00 → "SMTf00".
 */
function androidName(v: PluginVoice) {
  const id = v.voiceURI
    .replace(/[-_#](local|network|language)$/i, '')
    .replace(/^[a-z]{2,3}([-_][a-z0-9]{2,4})?([-_]x)?[-_]/i, '');
  return id && id !== v.voiceURI ? `${v.name} · ${id}` : v.voiceURI || v.name;
}

const norm = (l: string) => l.replace('_', '-').toLowerCase();
/** Voices for a language, with the preferred regional ones (US English, Latin American Spanish, Brazilian Portuguese) first. */
export async function deviceVoices(lang: Lang): Promise<DeviceVoice[]> {
  const prefer = { en: ['en-us'], es: ['es-us', 'es-mx', 'es-419'], pt: ['pt-br'] }[lang];
  return (await allVoices())
    .filter((v) => norm(v.lang).startsWith(lang))
    .map((v) => ({ id: v.voiceURI, name: isNative ? androidName(v) : v.name, lang: v.lang, local: v.localService }))
    .sort((a, b) => Number(!prefer.includes(norm(a.lang))) - Number(!prefer.includes(norm(b.lang))) || a.name.localeCompare(b.name));
}

export const deviceSpeechAvailable = () => isNative || typeof speechSynthesis !== 'undefined';

export interface Speaking {
  stop(): void;
}

let current = 0;
let rangeListener: Promise<unknown> | null = null;
let onRange: ((start: number, end: number) => void) | null = null;

/**
 * Speak `text`. `onWord` gets each word's character offsets in `text` as it's spoken;
 * `onEnd` is called when it finishes (not when stopped).
 */
export function deviceSpeak(
  text: string,
  speechLang: string,
  voiceId: string,
  rate: number,
  onWord: (start: number, end: number) => void,
  onEnd: () => void,
  onError: (e: Error) => void,
): Speaking {
  const id = ++current;
  let stopped = false;
  if (isNative) {
    (async () => {
      const { tts } = await plugin();
      if (!rangeListener) rangeListener = tts.addListener('onRangeStart', (info) => onRange?.(info.start, info.end));
      await rangeListener;
      onRange = (s, e) => id === current && !stopped && onWord(s, e);
      let voice: number | undefined;
      let lang = speechLang;
      if (voiceId) {
        const list = await allVoices().catch(() => [] as PluginVoice[]);
        const i = list.findIndex((v) => v.voiceURI === voiceId);
        if (i >= 0) {
          voice = i;
          lang = list[i].lang || lang;
        }
      }
      if (stopped) return;
      const say = (l: string) => whenReady((t) => t.speak({ text, lang: l, rate, voice }));
      try {
        await say(lang);
      } catch (e) {
        // Some engines (Samsung's) only know the plain language, not every region (es-US, pt-BR).
        const base = lang.split(/[-_]/)[0];
        if (stopped || base === lang || !/language is not supported/i.test(String(e instanceof Error ? e.message : e))) throw e;
        await say(base);
      }
      if (id === current && !stopped) onEnd();
    })().catch((e) => id === current && !stopped && onError(e instanceof Error ? e : new Error(String(e))));
    return {
      stop() {
        stopped = true;
        plugin()
          .then(({ tts }) => tts.stop())
          .catch(() => undefined);
      },
    };
  }
  // Browser preview
  const u = new SpeechSynthesisUtterance(text);
  u.lang = speechLang;
  u.rate = rate;
  const v = speechSynthesis.getVoices().find((x) => x.voiceURI === voiceId);
  if (v) u.voice = v;
  u.onboundary = (e) => {
    if (stopped || e.name !== 'word') return;
    const len = e.charLength || (text.slice(e.charIndex).match(/^[\p{L}\p{N}'’-]+/u)?.[0].length ?? 1);
    onWord(e.charIndex, e.charIndex + len);
  };
  u.onend = () => !stopped && onEnd();
  u.onerror = (e) => {
    if (stopped || e.error === 'interrupted' || e.error === 'canceled') return;
    onError(new Error(e.error));
  };
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  return {
    stop() {
      stopped = true;
      speechSynthesis.cancel();
    },
  };
}
