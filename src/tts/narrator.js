import { detectLang } from '../translate/detect';
import { pcmToWav, resolveTimes } from './audio';
import { isNative } from '../native';
import { audioId, getAudio, putAudio } from './cache';
import { cloudKey, cloudSynth } from './cloud';
import { deviceSpeak } from './device';
import { geminiSynth } from './geminiTts';
import { geminiKey } from '../ai/gemini';
import { SPEECH_LANG, engineInfo, getPrefs, overFreeLimit, recordUse, voiceFor } from './prefs';
/** Split text into passages of whole sentences, up to `max` characters (long sentences at commas or spaces). */
export function passages(text, spine, max) {
    const out = [];
    const re = /[^.!?…\n]+(?:[.!?…]+["'”’)\]]*|\n+|$)/g;
    let cur = null;
    const push = (s, e) => {
        const t = text.slice(s, e);
        if (!t.trim())
            return;
        if (cur && e - cur.start <= max) {
            cur.end = e;
            cur.text = text.slice(cur.start, e);
        }
        else {
            if (cur)
                out.push(cur);
            cur = { spine, start: s, end: e, text: t };
        }
    };
    let m;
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
    if (cur)
        out.push(cur);
    return out;
}
class FallBack extends Error {
}
const needsKey = (e) => engineInfo(e).needs;
/** Passage length for each engine: short for the device voice (quick to stop and restart), longer online. */
const passageLength = (e) => (e === 'native' ? 350 : e === 'standard' ? 1100 : 1500);
/** Fetch (or load from the cache) an online voice's audio for a passage. */
async function synthesize(engine, lang, text, signal) {
    const voice = voiceFor(lang, engine);
    const id = await audioId([engine, voice, lang, text]);
    const cached = await getAudio(id);
    if (cached)
        return cached;
    if (needsKey(engine) === 'cloud' && !cloudKey())
        throw new FallBack(`${engineInfo(engine).name} needs a Google Cloud key`);
    if (needsKey(engine) === 'gemini' && !geminiKey())
        throw new FallBack(`${engineInfo(engine).name} needs your Gemini key`);
    const over = overFreeLimit(engine, Math.round(text.length * 1.15) + 40);
    if (over)
        throw new FallBack(over);
    let s;
    if (needsKey(engine) === 'cloud') {
        const r = await cloudSynth(engine, lang, voice, text, signal);
        recordUse(engine, r.billed);
        s = r;
    }
    else {
        s = await geminiSynth(engine, voice, text, signal);
        recordUse(engine, text.length);
    }
    await putAudio(id, s);
    return s;
}
export class Narrator {
    host;
    gen = 0;
    spine = 0;
    /** Chapter offset to continue from: the start of the word being spoken */
    offset = 0;
    engine = 'native';
    fellBackFrom;
    paused = false;
    loading = false;
    active = false;
    speaking = null;
    audio = null;
    texts = new Map();
    segCache = new Map();
    inflight = new Map();
    /** The book's language, and the language of the passage being read (a quotation can differ) */
    bookLang = null;
    lang = null;
    rawLang = 'en-US';
    /** Passage length for this reading (from the book language's engine) */
    segMax = 350;
    /** Stop here (reading just a selection) */
    until = null;
    constructor(host) {
        this.host = host;
    }
    emit() {
        this.host.onState({ active: this.active, paused: this.paused, loading: this.loading, engine: this.engine, lang: this.lang, fellBackFrom: this.fellBackFrom });
    }
    /**
     * Start reading at a chapter offset (to `end`, if given: a selection). `lang` is the book's
     * language (null: not one we know, use `rawLang`); each passage's own language is checked too.
     */
    start(spine, offset, lang, rawLang, end) {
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
            this.audio.preservesPitch = true;
            this.audio.src = URL.createObjectURL(pcmToWav(new Uint8Array(4800), 24000));
            this.audio.play().catch(() => undefined);
            if (!isNative && typeof speechSynthesis !== 'undefined')
                speechSynthesis.speak(new SpeechSynthesisUtterance(' '));
        }
        this.emit();
        this.run(++this.gen);
    }
    pause() {
        if (!this.active || this.paused)
            return;
        this.paused = true;
        if (this.engine === 'native')
            this.halt();
        else
            this.audio?.pause();
        this.emit();
    }
    resume() {
        if (!this.active || !this.paused)
            return;
        this.paused = false;
        this.emit();
        if (this.engine === 'native')
            this.run(++this.gen);
        else
            this.audio?.play().catch(() => this.run(++this.gen));
    }
    stop() {
        this.halt();
        this.active = false;
        this.paused = false;
        this.loading = false;
        this.host.onWord(-1, -1, -1, -1, -1);
        this.emit();
    }
    /** Jump a passage back or forward. */
    async skip(dir) {
        if (!this.active)
            return;
        const segs = await this.segs(this.spine);
        const i = segs.findIndex((s) => s.end > this.offset);
        const target = segs[Math.max(0, (i < 0 ? segs.length : i) + dir)];
        this.halt();
        if (target)
            this.offset = target.start;
        else if (dir > 0)
            [this.spine, this.offset] = [this.spine + 1, 0];
        this.paused = false;
        this.emit();
        this.run(++this.gen);
    }
    /** New speed: online audio changes at once; the device voice restarts at the current word. */
    setRate(rate) {
        if (this.audio)
            this.audio.playbackRate = rate;
        if (this.active && !this.paused && this.engine === 'native') {
            this.halt();
            this.run(++this.gen);
        }
    }
    /** The engine for a language: the one chosen in Settings, or Android's after a fallback. */
    engineFor(l) {
        return this.fellBackFrom || !l ? 'native' : getPrefs().langs[l].engine;
    }
    /** A passage's language: its own when it's clearly another (a quotation), else the book's. */
    langOf(seg) {
        return (seg.text.length > 60 ? detectLang(seg.text) : null) ?? this.bookLang;
    }
    /** Sentence boundaries of each passage (chapter offsets), for highlighting the sentence being read */
    sentences = new WeakMap();
    say(seg, start, end) {
        let b = this.sentences.get(seg);
        if (!b) {
            b = [seg.start];
            const re = /[.!?…]+["'”’)\]]*\s+|\n+/g;
            let m;
            while ((m = re.exec(seg.text))) {
                const at = seg.start + m.index + m[0].length;
                if (at < seg.end && at > b[b.length - 1])
                    b.push(at);
            }
            b.push(seg.end);
            this.sentences.set(seg, b);
        }
        let i = 0;
        while (i + 1 < b.length - 1 && b[i + 1] <= start)
            i++;
        // The sentence, without the spaces after it
        let sEnd = b[i + 1];
        while (sEnd > b[i] && /\s/.test(seg.text[sEnd - 1 - seg.start] ?? ''))
            sEnd--;
        this.host.onWord(seg.spine, start, end, b[i], sEnd);
    }
    halt() {
        this.gen++;
        this.speaking?.stop();
        this.speaking = null;
        if (this.audio) {
            this.audio.pause();
            this.audio.onended = this.audio.onerror = null;
        }
    }
    text(spine) {
        if (!this.texts.has(spine))
            this.texts.set(spine, this.host.chapterText(spine));
        return this.texts.get(spine);
    }
    async segs(spine) {
        const max = this.segMax;
        const k = `${spine}:${max}`;
        if (!this.segCache.has(k)) {
            const t = await this.text(spine);
            this.segCache.set(k, t == null ? [] : passages(t, spine, max));
        }
        return this.segCache.get(k);
    }
    setLoading(v) {
        if (this.loading !== v) {
            this.loading = v;
            this.emit();
        }
    }
    /** The reading loop: one passage after another until the book ends or something stops it. */
    async run(gen) {
        while (gen === this.gen) {
            const text = await this.text(this.spine);
            if (gen !== this.gen)
                return;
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
            let seg = segs.find((s) => s.end > this.offset);
            if (seg && until && seg.end > until.offset)
                seg = { ...seg, end: until.offset, text: text.slice(seg.start, until.offset) };
            if (!seg) {
                // End of the chapter: on to the next.
                this.spine++;
                this.offset = 0;
                continue;
            }
            let from = Math.max(seg.start, this.offset);
            // Never start mid-word (a page can begin partway through a hyphenated word).
            while (from > seg.start && /[\p{L}\p{N}'’-]/u.test(text[from - 1]))
                from--;
            // Read each passage in its own language, with that language's voice.
            const l = this.langOf(seg);
            const engine = this.engineFor(l);
            if (l !== this.lang || engine !== this.engine) {
                this.lang = l;
                this.engine = engine;
                this.emit();
            }
            let ok;
            try {
                ok = this.engine === 'native' ? await this.playDevice(seg, from, gen) : await this.playOnline(seg, from, gen);
            }
            catch (e) {
                if (gen !== this.gen)
                    return;
                if (this.engine === 'native') {
                    this.host.onNotice(`Read Aloud stopped: ${e.message}`);
                    this.stop();
                    return;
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
            if (!ok || gen !== this.gen)
                return;
            this.offset = seg.end;
        }
    }
    playDevice(seg, from, gen) {
        const speechLang = this.lang ? SPEECH_LANG[this.lang] : this.rawLang;
        const voice = this.lang ? voiceFor(this.lang, 'native') : '';
        const text = seg.text.slice(from - seg.start);
        return new Promise((resolve, reject) => {
            this.speaking = deviceSpeak(text, speechLang, voice, getPrefs().rate, (s, e) => {
                if (gen !== this.gen)
                    return;
                this.offset = from + s;
                this.say(seg, from + s, from + e);
            }, () => resolve(gen === this.gen), reject);
        });
    }
    fetch(seg, engine, lang) {
        const k = `${engine}:${lang}:${seg.spine}:${seg.start}:${seg.end}`;
        if (!this.inflight.has(k)) {
            const p = synthesize(engine, lang, seg.text);
            this.inflight.set(k, p);
            p.catch(() => undefined).finally(() => setTimeout(() => this.inflight.delete(k), 60_000));
        }
        return this.inflight.get(k);
    }
    /** Fetch the passage after `seg` in the background, so it's ready when this one ends. */
    async prefetch(seg) {
        const segs = await this.segs(seg.spine);
        let next = segs.find((s) => s.start >= seg.end);
        if (!next)
            next = (await this.segs(seg.spine + 1))[0];
        if (!next || (this.until && (next.spine !== this.until.spine || next.start >= this.until.offset)))
            return;
        const l = this.langOf(next);
        const e = this.engineFor(l);
        if (l && e !== 'native')
            this.fetch(next, e, l).catch(() => undefined);
    }
    async playOnline(seg, from, gen) {
        if (!this.lang)
            throw new FallBack('This book’s language isn’t one the online voices are set up for');
        this.setLoading(true);
        const s = await this.fetch(seg, this.engine, this.lang);
        if (gen !== this.gen)
            return false;
        this.prefetch(seg);
        const audio = this.audio;
        const url = URL.createObjectURL(s.audio);
        try {
            audio.src = url;
            audio.playbackRate = getPrefs().rate;
            await new Promise((res, rej) => {
                audio.onloadedmetadata = () => res();
                audio.onerror = () => rej(new Error('The audio couldn’t be played'));
            });
            if (gen !== this.gen)
                return false;
            const times = resolveTimes(s, isFinite(audio.duration) ? audio.duration : 0);
            // Starting mid-passage (after a fallback, a pause or a speed change): from the current word.
            const first = s.words.findIndex((w) => seg.start + w.start >= from);
            if (first > 0)
                audio.currentTime = times[first];
            this.setLoading(false);
            if (!this.paused)
                await audio.play();
            let last = -1;
            return await new Promise((resolve, reject) => {
                const tick = () => {
                    if (gen !== this.gen)
                        return resolve(false);
                    const t = audio.currentTime;
                    let i = last;
                    while (i + 1 < times.length && times[i + 1] <= t + 0.03)
                        i++;
                    if (i !== last && i >= 0) {
                        last = i;
                        const w = s.words[i];
                        this.offset = seg.start + w.start;
                        this.say(seg, seg.start + w.start, seg.start + w.end);
                    }
                    if (!audio.ended)
                        requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
                audio.onended = () => resolve(gen === this.gen);
                audio.onerror = () => reject(new Error('The audio couldn’t be played'));
            });
        }
        finally {
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
    }
}
/** Play a short sample of a voice (from the settings). Uses the cache, and counts toward the free limits. */
export async function previewVoice(lang, engine, onDone, onError) {
    const sample = {
        en: 'It was a bright cold day in April, and the city was just waking up.',
        es: 'Era una mañana clara de abril, y la ciudad apenas comenzaba a despertar.',
        pt: 'Era uma manhã clara de abril, e a cidade mal começava a acordar.',
    }[lang];
    if (engine === 'native') {
        const s = deviceSpeak(sample, SPEECH_LANG[lang], voiceFor(lang, 'native'), getPrefs().rate, () => { }, onDone, (e) => {
            onDone();
            onError?.(`The device voice didn't play: ${e.message}`);
        });
        return () => {
            s.stop();
            onDone();
        };
    }
    let s;
    try {
        s = await synthesize(engine, lang, sample);
    }
    catch (e) {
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
