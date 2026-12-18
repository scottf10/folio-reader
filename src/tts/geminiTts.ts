import { geminiCall, geminiKey, geminiModelNames } from '../ai/gemini';
import { base64ToBytes, estimateTimes, pcmToWav, type Synth } from './audio';
import type { EngineId } from './prefs';

/** Gemini's speech models (Flash and Flash-Lite TTS), with the reader's Gemini key. */

/** Gemini's built-in voices (they speak every language) */
export const GEMINI_VOICES: { name: string; style: string }[] = [
  { name: 'Kore', style: 'Firm' },
  { name: 'Charon', style: 'Informative' },
  { name: 'Aoede', style: 'Breezy' },
  { name: 'Puck', style: 'Upbeat' },
  { name: 'Zephyr', style: 'Bright' },
  { name: 'Fenrir', style: 'Excitable' },
  { name: 'Leda', style: 'Youthful' },
  { name: 'Orus', style: 'Firm' },
  { name: 'Callirrhoe', style: 'Easy-going' },
  { name: 'Autonoe', style: 'Bright' },
  { name: 'Enceladus', style: 'Breathy' },
  { name: 'Iapetus', style: 'Clear' },
  { name: 'Umbriel', style: 'Easy-going' },
  { name: 'Algieba', style: 'Smooth' },
  { name: 'Despina', style: 'Smooth' },
  { name: 'Erinome', style: 'Clear' },
  { name: 'Algenib', style: 'Gravelly' },
  { name: 'Rasalgethi', style: 'Informative' },
  { name: 'Laomedeia', style: 'Upbeat' },
  { name: 'Achernar', style: 'Soft' },
  { name: 'Alnilam', style: 'Firm' },
  { name: 'Schedar', style: 'Even' },
  { name: 'Gacrux', style: 'Mature' },
  { name: 'Pulcherrima', style: 'Forward' },
  { name: 'Achird', style: 'Friendly' },
  { name: 'Zubenelgenubi', style: 'Casual' },
  { name: 'Vindemiatrix', style: 'Gentle' },
  { name: 'Sadachbia', style: 'Lively' },
  { name: 'Sadaltager', style: 'Knowledgeable' },
  { name: 'Sulafat', style: 'Warm' },
];

const CACHE = 'folio.geminiTtsModels';
let found: Promise<{ flash?: string; lite?: string }> | null = null;

/** The speech models this key offers: the newest stable Flash TTS and Flash-Lite TTS. */
export function geminiTtsModels(): Promise<{ flash?: string; lite?: string }> {
  const key = geminiKey();
  if (!key) return Promise.resolve({});
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as { k: string; flash?: string; lite?: string; at: number } | null;
    if (c && c.k === key.slice(-6) && Date.now() - c.at < 7 * 86400_000) return Promise.resolve(c);
  } catch {
    /* look again */
  }
  if (!found) {
    found = geminiModelNames()
      .then((names) => {
        const tts = names.filter((n) => /tts/i.test(n) && /flash/i.test(n));
        const version = (n: string) => Number(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
        const best = (list: string[]) =>
          list.sort((a, b) => version(b) - version(a) || Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)))[0];
        const out = { flash: best(tts.filter((n) => !/lite/i.test(n))), lite: best(tts.filter((n) => /lite/i.test(n))) };
        localStorage.setItem(CACHE, JSON.stringify({ ...out, k: key.slice(-6), at: Date.now() }));
        return out;
      })
      .finally(() => (found = null));
  }
  return found;
}

export class GeminiTtsError extends Error {
  quota = false;
}

/** Speak a passage with Gemini. Its audio has no word timings, so they're estimated. */
export async function geminiSynth(engine: EngineId, voice: string, text: string, signal?: AbortSignal): Promise<Synth> {
  const models = await geminiTtsModels();
  const model = engine === 'gemini-lite' ? models.lite : models.flash;
  if (!model) throw new GeminiTtsError(`Your Gemini key doesn’t offer ${engine === 'gemini-lite' ? 'Flash-Lite' : 'Flash'} speech yet.`);
  let res: Response;
  try {
    res = await geminiCall(`${model}:generateContent`, {
      method: 'POST',
      signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Read this passage from a book aloud, as a warm, natural audiobook narrator:\n\n${text}` }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || 'Kore' } } },
        },
      }),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    const err = new GeminiTtsError((e as Error).message);
    err.quota = /limit/i.test(err.message);
    throw err;
  }
  const body = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { mimeType: string; data: string } }[] } }[] };
  const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!part) throw new GeminiTtsError('Gemini didn’t send any audio back.');
  const rate = Number(part.mimeType.match(/rate=(\d+)/)?.[1] ?? 24000);
  const bytes = base64ToBytes(part.data);
  return { audio: /wav|mpeg|mp3|ogg/.test(part.mimeType) ? new Blob([bytes as BlobPart], { type: part.mimeType }) : pcmToWav(bytes, rate), words: estimateTimes(text) };
}
