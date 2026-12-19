import type { Lang } from '../translate/translator';
import { detectLang } from '../translate/detect';
import { alignSynth } from './align';
import { pcmToWav, resolveTimes, type Synth } from './audio';
import { isNative } from '../native';
import { audioId, getAudio, hasAudio, noteVoice, putAudio, type AudioOrigin } from './cache';
import { compressSpeech } from './opus';
import { cloudKey, cloudSynth } from './cloud';
import { deviceSpeak, type Speaking } from './device';
import { geminiSynth } from './geminiTts';
import { geminiKey } from '../ai/gemini';
import { SPEECH_LANG, engineInfo, getPrefs, overFreeLimit, recordUse, voiceFor, type EngineId } from './prefs';

/**
 * Reads a book aloud from a position: splits chapters into passages, speaks them with the chosen
 * engine (fetching the next passage while the current one plays), reports each word as it's
 * spoken, and moves on through the book. If an online voice fails, is offline or reaches its free
 * limit, Android's voice carries on from the same word.
 */

export interface NarratorHost {
  /** The library entry being read (spoken audio is noted against it, so it can be saved later) */
  bookId?: string;
  /** Voices with audio stored for this book (saved narration, cache): stored audio plays first */
  sources?(): StoredVoice[];
  /** A chapter's plain text, offsets matching the reader's (null past the end of the book) */
  chapterText(spine: number): Promise<string | null>;
  /** The word being spoken, and the sentence it's in (start === -1: none) */
  onWord(spine: number, start: number, end: number, sentenceStart: number, sentenceEnd: number): void;
  onState(s: NarratorState): void;
  onNotice(msg: string): void;
}

export interface NarratorState {
  active: boolean;
  paused: boolean;
  /** Waiting for audio */
  loading: boolean;
  engine: EngineId;
  /** The language being read (null: one Folio has no voice settings for) */
  lang: Lang | null;
  /** The online voice that failed, when Android's voice took over */
  fellBackFrom?: EngineId;
}

export interface StoredVoice {
  engine: EngineId;
  voice: string;
  lang: Lang;
}

/** Online voices from best to plainest: stored audio in a better voice is played first. */
export const QUALITY: EngineId[] = ['gemini-flash', 'gemini-lite', 'chirp3', 'standard'];
export const qualityRank = (e: EngineId) => {
  const i = QUALITY.indexOf(e);
  return i < 0 ? QUALITY.length : i;
};

export interface Seg {
  spine: number;
  start: number;
  end: number;
  text: string;
}

/** Split text into passages of whole sentences, up to `max` characters (long sentences at commas or spaces). */
export function passages(text: string, spine: number, max: number): Seg[] {
  const out: Seg[] = [];
  const re = /[^.!?…\n]+(?:[.!?…]+["'”’)\]]*|\n+|$)/g;
  let cur: Seg | null = null;
  const push = (s: number, e: number) => {
    const t = text.slice(s, e);
    if (!t.trim()) return;
    if (cur && e - cur.start <= max) {
      cur.end = e;
      cur.text = text.slice(cur.start, e);
    } else {
      if (cur) out.push(cur);
      cur = { spine, start: s, end: e, text: t };
    }
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && m[0].length) {
    let s = m.index;
    const e = m.index + m[0].length;
    // A sentence longer than a passage: cut it at commas, else spaces.
    while (e - s > max) {
      const chunk = text.slice(s, s + max);
      const cut = Math.max(chunk.lastIndexOf(', '), chunk.lastIndexOf('; ')) + 2 || chunk.lastIndexOf(' ') + 1 || max;
      push(s, s + cut);
      s += cut;
    }
    push(s, e);
  }
  if (cur) out.push(cur);
  return out;
}

/** An online voice can't be used now (no key, offline, free limit): Android's voice takes over. */
export class FallBack extends Error {}

const needsKey = (e: EngineId) => engineInfo(e).needs;
/** Passage length for each engine: short for the device voice (quick to stop and restart), longer online. */
export const passageLength = (e: EngineId) => (e === 'native' ? 350 : e === 'standard' ? 1100 : 1500);

/** The language a passage is read in: its own when it's clearly another (a quotation), else the book's. */
export const passageLang = (text: string, bookLang: Lang | null): Lang | null => (text.length > 60 ? detectLang(text) : null) ?? bookLang;

/** The stored-audio id of a passage spoken by an engine and voice. Same text, voice and engine: same audio. */
export const passageId = (engine: EngineId, voice: string, lang: Lang, text: string) => audioId([engine, voice, lang, text]);

/**
 * Fetch (or load from the cache) an online voice's audio for a passage. `origin` notes the book
 * and chapter it's for; `track`: store it as part of that saved narration track.
 */
export async function synthesize(
  engine: EngineId,
  lang: Lang,
  text: string,
  opts: { signal?: AbortSignal; origin?: AudioOrigin; track?: string; voice?: string } = {},
): Promise<Synth> {
  const { signal, origin, track } = opts;
  const voice = opts.voice ?? voiceFor(lang, engine);
  const id = await passageId(engine, voice, lang, text);
  const cached = await getAudio(id);
  if (cached) return cached;
  if (needsKey(engine) === 'cloud' && !cloudKey()) throw new FallBack(`${engineInfo(engine).name} needs a Google Cloud key`);
  if (needsKey(engine) === 'gemini' && !geminiKey()) throw new FallBack(`${engineInfo(engine).name} needs your Gemini key`);
  const over = overFreeLimit(engine, Math.round(text.length * 1.15) + 40);
  if (over) throw new FallBack(over);
  let s: Synth;
  if (needsKey(engine) === 'cloud') {
    const r = await cloudSynth(engine, lang, voice, text, signal);
    recordUse(engine, r.billed);
    s = r;
  } else {
    s = await geminiSynth(engine, voice, text, signal);
    recordUse(engine, text.length);
    // Gemini sends uncompressed audio: store it as Opus, a twelfth of the size.
    s = { ...s, audio: await compressSpeech(s.audio) };
  }
  await putAudio(id, s, origin, track);
  if (origin) noteVoice(origin.bookId, { engine, voice, lang });
  return s;
}

export class Narrator {
  private gen = 0;
  private spine = 0;
  /** Chapter offset to continue from: the start of the word being spoken */
  private offset = 0;
  private engine: EngineId = 'native';
  private fellBackFrom?: EngineId;
  private paused = false;
  private loading = false;
  private active = false;
  private speaking: Speaking | null = null;
  private audio: HTMLAudioElement | null = null;
  private texts = new Map<number, Promise<string | null>>();
  private segCache = new Map<string, Seg[]>();
  /** The voice of the passage playing, when it isn't the one in Settings (stored audio in another voice) */
  private voice: string | undefined;
  /** Playing stored audio now; stored voices that wouldn't play are skipped after that */
  private fromStore = false;
  private badStore = new Set<string>();
  private inflight = new Map<string, Promise<Synth>>();
  /** The book's language, and the language of the passage being read (a quotation can differ) */
  private bookLang: Lang | null = null;
  private lang: Lang | null = null;
  private rawLang = 'en-US';
  /** Passage length for this reading (from the book language's engine) */
  private segMax = 350;
  /** Stop here (reading just a selection) */
  private until: { spine: number; offset: number } | null = null;
  /** Measured speaking pace, in characters a second at normal speed (for jumping by time) */
  private cps = 15;
  /** The online passage playing now, so a jump inside it can move the audio exactly */
  private playing: { gen: number; seg: Seg; times: number[]; words: Synth['words'] } | null = null;

  constructor(private host: NarratorHost) {}

  private emit() {
    this.host.onState({ active: this.active, paused: this.paused, loading: this.loading, engine: this.engine, lang: this.lang, fellBackFrom: this.fellBackFrom });
  }

  /**
   * Start reading at a chapter offset (to `end`, if given: a selection). `lang` is the book's
   * language (null: not one we know, use `rawLang`); each passage's own language is checked too.
   */
  start(spine: number, offset: number, lang: Lang | null, rawLang: string, end?: number) {
    this.halt();
    this.texts.clear();
    this.segCache.clear();
    this.bookLang = this.lang = lang;
    this.rawLang = rawLang || 'en-US';
    this.spine = spine;
    this.offset = offset;
    this.until = end != null ? { spine, offset: end } : null;
    this.engine = this.engineFor(lang);
    this.segMax = passageLength(this.engine);
    this.fellBackFrom = undefined;
    this.active = true;
    this.paused = false;
    // Made and started here, in the tap that started reading, so the browser (Safari above all)
    // lets audio and speech play later.
    if (!this.audio) {
      this.audio = new Audio();
      (this.audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
      this.audio.src = URL.createObjectURL(pcmToWav(new Uint8Array(4800), 24000));
      this.audio.play().catch(() => undefined);
      if (!isNative && typeof speechSynthesis !== 'undefined') speechSynthesis.speak(new SpeechSynthesisUtterance(' '));
    }
    this.emit();
    this.run(++this.gen);
  }

  pause() {
    if (!this.active || this.paused) return;
    this.paused = true;
    if (this.engine === 'native') this.halt();
    else this.audio?.pause();
    this.emit();
  }

  resume() {
    if (!this.active || !this.paused) return;
    this.paused = false;
    this.emit();
    // The device voice (or a jump made while paused) starts again from the current word.
    if (this.engine === 'native' || this.playing?.gen !== this.gen) this.run(++this.gen);
    else this.audio?.play().catch(() => this.run(++this.gen));
  }

  stop() {
    this.halt();
    this.active = false;
    this.paused = false;
    this.loading = false;
    this.host.onWord(-1, -1, -1, -1, -1);
    this.emit();
  }

  /**
   * Jump back or forward by about `seconds` of listening. Online voices move the audio itself
   * when the jump stays inside the passage playing; otherwise it goes by the measured pace.
   */
  async jump(seconds: number) {
    if (!this.active) return;
    const rate = getPrefs().rate;
    const a = this.audio;
    const p = this.playing;
    if (p && p.gen === this.gen && a && this.engine !== 'native' && isFinite(a.duration)) {
      const t = a.currentTime + seconds * a.playbackRate;
      if (t >= 0 && t < a.duration - 0.3) {
        a.currentTime = t;
        return;
      }
    }
    let spine = this.spine;
    let offset = this.offset + Math.round(seconds * this.cps * rate);
    while (offset < 0 && spine > 0) {
      const prev = await this.text(spine - 1);
      if (prev == null) break;
      spine--;
      offset += prev.length;
    }
    offset = Math.max(0, offset);
    for (;;) {
      const t = await this.text(spine);
      if (t == null || offset < t.length) break;
      offset -= t.length;
      spine++;
    }
    if (this.until && (spine !== this.until.spine || offset >= this.until.offset)) this.until = null;
    this.restart(spine, offset);
  }

  /** Carry on reading from a chapter offset (a word the reader tapped). */
  seekTo(spine: number, offset: number) {
    if (!this.active) return;
    this.until = null;
    this.paused = false;
    this.restart(spine, offset);
  }

  private restart(spine: number, offset: number) {
    this.halt();
    this.spine = spine;
    this.offset = offset;
    if (this.paused) {
      // Stay paused, but show where reading will pick up.
      this.showAt(spine, offset);
      return;
    }
    this.emit();
    this.run(++this.gen);
  }

  private async showAt(spine: number, offset: number) {
    const t = await this.text(spine);
    const seg = (await this.segs(spine)).find((x) => x.end > offset);
    if (t == null || !seg) return;
    let a = offset;
    while (a > seg.start && /[\p{L}\p{N}'’-]/u.test(t[a - 1])) a--;
    let b = a;
    while (b < seg.end && /[\p{L}\p{N}'’-]/u.test(t[b])) b++;
    this.offset = a;
    this.say(seg, a, Math.max(b, a + 1));
  }

  /** Jump a passage back or forward. */
  async skip(dir: 1 | -1) {
    if (!this.active) return;
    const segs = await this.segs(this.spine);
    const i = segs.findIndex((s) => s.end > this.offset);
    const target = segs[Math.max(0, (i < 0 ? segs.length : i) + dir)];
    this.halt();
    if (target) this.offset = target.start;
    else if (dir > 0) [this.spine, this.offset] = [this.spine + 1, 0];
    this.paused = false;
    this.emit();
    this.run(++this.gen);
  }

  /** New speed: online audio changes at once; the device voice restarts at the current word. */
  setRate(rate: number) {
    if (this.audio) this.audio.playbackRate = rate;
    if (this.active && !this.paused && this.engine === 'native') {
      this.halt();
      this.run(++this.gen);
    }
  }

  /** The engine for a language: the one chosen in Settings, or Android's after a fallback. */
  private engineFor(l: Lang | null): EngineId {
    if (this.fellBackFrom || !l) return 'native';
    return getPrefs().langs[l].engine;
  }
  /**
   * Audio already on the device for this point of the book, in the best voice that has it
   * (saved narration or cache): it plays free and offline. Null: use the voice in Settings.
   */
  private async storedAt(spine: number, offset: number): Promise<(StoredVoice & { seg: Seg }) | null> {
    const srcs = [...(this.host.sources?.() ?? [])].sort((a, b) => qualityRank(a.engine) - qualityRank(b.engine));
    for (const src of srcs) {
      if (src.engine === 'native' || this.badStore.has(src.engine)) continue;
      const seg = (await this.segs(spine, passageLength(src.engine))).find((x) => x.end > offset);
      if (!seg || this.langOf(seg) !== src.lang) continue;
      if (await hasAudio(await passageId(src.engine, src.voice, src.lang, seg.text))) return { ...src, seg };
    }
    return null;
  }
  /** A passage's language: its own when it's clearly another (a quotation), else the book's. */
  private langOf(seg: Seg): Lang | null {
    return passageLang(seg.text, this.bookLang);
  }

  /** Sentence boundaries of each passage (chapter offsets), for highlighting the sentence being read */
  private sentences = new WeakMap<Seg, number[]>();
  private say(seg: Seg, start: number, end: number) {
    let b = this.sentences.get(seg);
    if (!b) {
      b = [seg.start];
      const re = /[.!?…]+["'”’)\]]*\s+|\n+/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(seg.text))) {
        const at = seg.start + m.index + m[0].length;
        if (at < seg.end && at > b[b.length - 1]) b.push(at);
      }
      b.push(seg.end);
      this.sentences.set(seg, b);
    }
    let i = 0;
    while (i + 1 < b.length - 1 && b[i + 1] <= start) i++;
    // The sentence, without the spaces after it
    let sEnd = b[i + 1];
    while (sEnd > b[i] && /\s/.test(seg.text[sEnd - 1 - seg.start] ?? '')) sEnd--;
    this.host.onWord(seg.spine, start, end, b[i], sEnd);
  }

  private halt() {
    this.gen++;
    this.speaking?.stop();
    this.speaking = null;
    if (this.audio) {
      this.audio.pause();
      this.audio.onended = this.audio.onerror = null;
    }
  }

  private text(spine: number) {
    if (!this.texts.has(spine)) this.texts.set(spine, this.host.chapterText(spine));
    return this.texts.get(spine)!;
  }

  private async segs(spine: number, max = this.segMax): Promise<Seg[]> {
    const k = `${spine}:${max}`;
    if (!this.segCache.has(k)) {
      const t = await this.text(spine);
      this.segCache.set(k, t == null ? [] : passages(t, spine, max));
    }
    return this.segCache.get(k)!;
  }

  private setLoading(v: boolean) {
    if (this.loading !== v) {
      this.loading = v;
      this.emit();
    }
  }

  /** The reading loop: one passage after another until the book ends or something stops it. */
  private async run(gen: number) {
    while (gen === this.gen) {
      const text = await this.text(this.spine);
      if (gen !== this.gen) return;
      if (text == null) {
        this.host.onNotice('Finished reading');
        this.stop();
        return;
      }
      const segs = await this.segs(this.spine);
      const until = this.until;
      if (until && (this.spine !== until.spine || this.offset >= until.offset)) {
        this.stop();
        return;
      }
      // Audio already stored here plays first (best voice first); else the voice in Settings.
      let stored = await this.storedAt(this.spine, this.offset);
      if (gen !== this.gen) return;
      if (stored && until && stored.seg.end > until.offset) stored = null;
      let seg = stored?.seg ?? segs.find((s) => s.end > this.offset);
      if (seg && !stored && until && seg.end > until.offset)
        seg = { ...seg, end: until.offset, text: text.slice(seg.start, until.offset) };
      if (!seg) {
        // End of the chapter: on to the next.
        this.spine++;
        this.offset = 0;
        continue;
      }
      let from = Math.max(seg.start, this.offset);
      // Never start mid-word (a page can begin partway through a hyphenated word).
      while (from > seg.start && /[\p{L}\p{N}'’-]/u.test(text[from - 1])) from--;
      // Read each passage in its own language, with that language's voice.
      const l = stored ? stored.lang : this.langOf(seg);
      const engine = stored ? stored.engine : this.engineFor(l);
      this.voice = stored?.voice;
      this.fromStore = !!stored;
      if (l !== this.lang || engine !== this.engine) {
        this.lang = l;
        this.engine = engine;
        this.emit();
      }
      let ok: boolean;
      try {
        ok = this.engine === 'native' ? await this.playDevice(seg, from, gen) : await this.playOnline(seg, from, gen);
      } catch (e) {
        if (gen !== this.gen) return;
        if (this.engine === 'native') {
          this.host.onNotice(`Read Aloud stopped: ${(e as Error).message}`);
          this.stop();
          return;
        }
        // Stored audio that won't play: skip that voice's stored audio and carry on.
        if (this.fromStore) {
          this.badStore.add(this.engine);
          this.setLoading(false);
          continue;
        }
        // An online voice failed: Android's voice carries on from the same word.
        const reason = e instanceof Error ? e.message.replace(/\.$/, '') : String(e);
        this.fellBackFrom = this.engine;
        this.engine = 'native';
        this.setLoading(false);
        this.emit();
        this.host.onNotice(`${reason} — continuing with the Android voice`);
        continue;
      }
      if (!ok || gen !== this.gen) return;
      this.offset = seg.end;
    }
  }

  private playDevice(seg: Seg, from: number, gen: number): Promise<boolean> {
    const speechLang = this.lang ? SPEECH_LANG[this.lang] : this.rawLang;
    const voice = this.lang ? voiceFor(this.lang, 'native') : '';
    const text = seg.text.slice(from - seg.start);
    let first: { t: number; at: number } | null = null;
    return new Promise((resolve, reject) => {
      this.speaking = deviceSpeak(
        text,
        speechLang,
        voice,
        getPrefs().rate,
        (s, e) => {
          if (gen !== this.gen) return;
          this.offset = from + s;
          this.say(seg, from + s, from + e);
          const now = performance.now();
          if (!first) first = { t: now, at: s };
          else if (now - first.t > 4000) this.cps = (s - first.at) / ((now - first.t) / 1000) / getPrefs().rate;
        },
        () => resolve(gen === this.gen),
        reject,
      );
    });
  }

  private fetch(seg: Seg, engine: EngineId, lang: Lang, voice?: string): Promise<Synth> {
    const k = `${engine}:${voice ?? ''}:${lang}:${seg.spine}:${seg.start}:${seg.end}`;
    if (!this.inflight.has(k)) {
      const p = synthesize(engine, lang, seg.text, {
        origin: this.host.bookId ? { bookId: this.host.bookId, spine: seg.spine } : undefined,
        voice,
      });
      this.inflight.set(k, p);
      // Line the words up with the audio while it waits to be played.
      p.then((s) => alignSynth(s, seg.text)).catch(() => undefined);
      p.catch(() => undefined).finally(() => setTimeout(() => this.inflight.delete(k), 60_000));
    }
    return this.inflight.get(k)!;
  }

  /** Fetch the passage after `seg` in the background, so it's ready when this one ends. */
  private async prefetch(seg: Seg) {
    // What plays next: stored audio needs no fetching (and must not be paid for again in another voice).
    let [spine, offset] = [seg.spine, seg.end];
    const t = await this.text(spine);
    if (t != null && offset >= t.trimEnd().length) [spine, offset] = [spine + 1, 0];
    if (await this.storedAt(spine, offset)) return;
    const next = (await this.segs(spine)).find((s) => s.end > offset);
    if (!next || (this.until && (next.spine !== this.until.spine || next.start >= this.until.offset))) return;
    const l = this.langOf(next);
    const e = this.engineFor(l);
    if (l && e !== 'native') this.fetch(next, e, l).catch(() => undefined);
  }

  private async playOnline(seg: Seg, from: number, gen: number): Promise<boolean> {
    if (!this.lang) throw new FallBack('This book’s language isn’t one the online voices are set up for');
    this.setLoading(true);
    const s = await this.fetch(seg, this.engine, this.lang, this.voice);
    if (gen !== this.gen) return false;
    this.prefetch(seg);
    const audio = this.audio!;
    const url = URL.createObjectURL(s.audio);
    try {
      audio.src = url;
      audio.playbackRate = getPrefs().rate;
      await new Promise<void>((res, rej) => {
        audio.onloadedmetadata = () => res();
        audio.onerror = () => rej(new Error('The audio couldn’t be played'));
      });
      if (gen !== this.gen) return false;
      // Word times: lined up with the audio itself (see align.ts), else estimated. The lining up
      // is usually done already (it starts when the clip arrives); if not, don't hold the voice
      // up for it: start with the estimate and switch when it's ready.
      const alignment = alignSynth(s, seg.text);
      const ready = await Promise.race([alignment, new Promise<null>((r) => setTimeout(() => r(null), 400))]);
      if (gen !== this.gen) return false;
      const playing = { gen, seg, times: ready ?? resolveTimes(s, isFinite(audio.duration) ? audio.duration : 0), words: s.words };
      if (!ready) alignment.then((t) => t && (playing.times = t));
      if (isFinite(audio.duration) && audio.duration > 3) this.cps = seg.text.length / audio.duration;
      this.playing = playing;
      // Starting mid-passage (after a fallback, a pause or a speed change): from the current word.
      const first = s.words.findIndex((w) => seg.start + w.start >= from);
      if (first > 0) audio.currentTime = playing.times[first];
      this.setLoading(false);
      if (!this.paused) await audio.play();
      let last = -1;
      return await new Promise<boolean>((resolve, reject) => {
        const tick = () => {
          if (gen !== this.gen) return resolve(false);
          const t = audio.currentTime;
          const times = playing.times;
          let i = last;
          // Jumped back: find the word again from the start.
          if (i >= 0 && times[i] > t + 0.05) i = -1;
          while (i + 1 < times.length && times[i + 1] <= t + 0.05) i++;
          if (i !== last && i >= 0) {
            last = i;
            const w = s.words[i];
            this.offset = seg.start + w.start;
            this.say(seg, seg.start + w.start, seg.start + w.end);
          }
          // Every frame while playing; paused, a few times a second is plenty (and saves battery).
          if (!audio.ended) {
            if (audio.paused) setTimeout(tick, 250);
            else requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
        audio.onended = () => resolve(gen === this.gen);
        audio.onerror = () => reject(new Error('The audio couldn’t be played'));
      });
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

/** Play a short sample of a voice (from the settings). Uses the cache, and counts toward the free limits. */
export async function previewVoice(
  lang: Lang,
  engine: EngineId,
  onDone: () => void,
  onError?: (message: string) => void,
  /** A voice other than the one in Settings */
  voice?: string,
): Promise<() => void> {
  const sample = {
    en: 'It was a bright cold day in April, and the city was just waking up.',
    es: 'Era una mañana clara de abril, y la ciudad apenas comenzaba a despertar.',
    pt: 'Era uma manhã clara de abril, e a cidade mal começava a acordar.',
  }[lang];
  if (engine === 'native') {
    const s = deviceSpeak(sample, SPEECH_LANG[lang], voice ?? voiceFor(lang, 'native'), getPrefs().rate, () => {}, onDone, (e) => {
      onDone();
      onError?.(`The device voice didn't play: ${e.message}`);
    });
    return () => {
      s.stop();
      onDone();
    };
  }
  let s: Synth;
  try {
    s = await synthesize(engine, lang, sample, { voice });
  } catch (e) {
    onDone();
    throw e;
  }
  const a = new Audio(URL.createObjectURL(s.audio));
  a.playbackRate = getPrefs().rate;
  a.onended = onDone;
  await a.play();
  return () => {
    a.pause();
    onDone();
  };
}
