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

const CACHE = 'folio.geminiTtsModels.v2';
const WORKS = 'folio.geminiTtsWorks';
type Found = { flash: string[]; lite: string[] };
let found: Promise<Found> | null = null;

/** All the speech models this key offers, best first: Flash TTS and Flash-Lite TTS. */
function listModels(): Promise<Found> {
  const key = geminiKey();
  if (!key) return Promise.resolve({ flash: [], lite: [] });
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as (Found & { k: string; at: number }) | null;
    if (c && c.k === key.slice(-6) && Date.now() - c.at < 7 * 86400_000) return Promise.resolve(c);
  } catch {
    /* look again */
  }
  if (!found) {
    found = geminiModelNames()
      .then((names) => {
        const tts = names.filter((n) => /tts/i.test(n) && /flash/i.test(n));
        const version = (n: string) => Number(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
        const order = (list: string[]) =>
          list.sort((a, b) => version(b) - version(a) || Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)));
        const out = { flash: order(tts.filter((n) => !/lite/i.test(n))), lite: order(tts.filter((n) => /lite/i.test(n))) };
        localStorage.setItem(CACHE, JSON.stringify({ ...out, k: key.slice(-6), at: Date.now() }));
        return out;
      })
      .finally(() => (found = null));
  }
  return found;
}

const works = (): Partial<Record<EngineId, string>> => {
  try {
    return JSON.parse(localStorage.getItem(WORKS) ?? '{}');
  } catch {
    return {};
  }
};

/** The speech model each Gemini voice will use (the one that last worked, else the newest). */
export async function geminiTtsModels(): Promise<{ flash?: string; lite?: string }> {
  const f = await listModels();
  const w = works();
  return { flash: w['gemini-flash'] ?? f.flash[0], lite: w['gemini-lite'] ?? f.lite[0] };
}

export class GeminiTtsError extends Error {
  quota = false;
}

/** Google's answer when a model can't do speech this way (a newer model may want a different request). */
const refusedShape = (m: string) => /invalid json payload|unknown name|cannot find field|not found|not supported|modalit/i.test(m);
const short = (m: string) => m.replace(/^models\//, '');

async function request(model: string, voice: string, text: string, signal?: AbortSignal): Promise<Response> {
  return geminiCall(`${model}:generateContent`, {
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
}

/**
 * Speak a passage with Gemini. Its audio has no word timings, so they're estimated.
 * If a model refuses the request (newer models can change what they accept), the key's other
 * speech models are tried, and the one that works is remembered.
 */
export async function geminiSynth(engine: EngineId, voice: string, text: string, signal?: AbortSignal): Promise<Synth> {
  const f = await listModels();
  const list = engine === 'gemini-lite' ? f.lite : f.flash;
  const w = works()[engine];
  const tries = w && list.includes(w) ? [w, ...list.filter((m) => m !== w)] : list;
  if (!tries.length) throw new GeminiTtsError(`Your Gemini key doesn’t offer ${engine === 'gemini-lite' ? 'Flash-Lite' : 'Flash'} speech yet.`);
  let res: Response | null = null;
  let last = '';
  for (const model of tries) {
    try {
      res = await request(model, voice, text, signal);
      if (w !== model) localStorage.setItem(WORKS, JSON.stringify({ ...works(), [engine]: model }));
      break;
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      const msg = (e as Error).message;
      if (refusedShape(msg)) {
        last = `${short(model)}: ${msg}`;
        continue;
      }
      const err = new GeminiTtsError(msg);
      err.quota = /limit/i.test(msg);
      throw err;
    }
  }
  if (!res) throw new GeminiTtsError(`Gemini’s speech models refused the request (${last})`);
  const body = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { mimeType: string; data: string } }[] } }[] };
  const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!part) throw new GeminiTtsError('Gemini didn’t send any audio back.');
  const rate = Number(part.mimeType.match(/rate=(\d+)/)?.[1] ?? 24000);
  const bytes = base64ToBytes(part.data);
  return { audio: /wav|mpeg|mp3|ogg/.test(part.mimeType) ? new Blob([bytes as BlobPart], { type: part.mimeType }) : pcmToWav(bytes, rate), words: estimateTimes(text) };
}
