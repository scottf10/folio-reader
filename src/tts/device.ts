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
let pluginVoices: Promise<PluginVoice[]> | null = null;
async function plugin() {
  return (await import('@capacitor-community/text-to-speech')).TextToSpeech;
}

async function allVoices(): Promise<PluginVoice[]> {
  if (isNative) {
    if (!pluginVoices) pluginVoices = plugin().then((p) => p.getSupportedVoices()).then((r) => r.voices as PluginVoice[]);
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

const norm = (l: string) => l.replace('_', '-').toLowerCase();
/** Voices for a language, with the preferred regional ones (US English, Latin American Spanish, Brazilian Portuguese) first. */
export async function deviceVoices(lang: Lang): Promise<DeviceVoice[]> {
  const prefer = { en: ['en-us'], es: ['es-us', 'es-mx', 'es-419'], pt: ['pt-br'] }[lang];
  return (await allVoices())
    .filter((v) => norm(v.lang).startsWith(lang))
    .map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang, local: v.localService }))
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
      const tts = await plugin();
      if (!rangeListener) rangeListener = tts.addListener('onRangeStart', (info) => onRange?.(info.start, info.end));
      await rangeListener;
      onRange = (s, e) => id === current && !stopped && onWord(s, e);
      let voice: number | undefined;
      if (voiceId) {
        const i = (await allVoices()).findIndex((v) => v.voiceURI === voiceId);
        if (i >= 0) voice = i;
      }
      await tts.speak({ text, lang: speechLang, rate, voice });
      if (id === current && !stopped) onEnd();
    })().catch((e) => id === current && !stopped && onError(e instanceof Error ? e : new Error(String(e))));
    return {
      stop() {
        stopped = true;
        plugin().then((p) => p.stop()).catch(() => undefined);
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
