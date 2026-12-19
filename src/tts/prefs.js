import { useSyncExternalStore } from 'react';
export const ENGINES = [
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
export const engineInfo = (id) => ENGINES.find((e) => e.id === id);
/** Speech language codes: Latin American Spanish and Brazilian Portuguese, as in translation */
export const SPEECH_LANG = { en: 'en-US', es: 'es-US', pt: 'pt-BR' };
const KEY = 'folio.tts.prefs';
const DEFAULTS = {
    freeOnly: true,
    rate: 1,
    langs: { en: { engine: 'native', voices: {} }, es: { engine: 'native', voices: {} }, pt: { engine: 'native', voices: {} } },
};
function load() {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
        const langs = { ...DEFAULTS.langs };
        for (const l of ['en', 'es', 'pt']) {
            const c = v.langs?.[l];
            if (!c)
                continue;
            // WaveNet and Neural2 were removed: Google's voices of those kinds sound the same as its
            // Standard ones (and use up the free allowance 4 times as fast). Move to the Standard voice.
            const old = c.engine;
            if (old === 'wavenet' || old === 'neural2') {
                const was = c.voices?.[old];
                c.engine = 'standard';
                c.voices = { ...c.voices, standard: c.voices?.standard || (was ? was.replace(/-(Wavenet|Neural2)-/, '-Standard-') : '') };
            }
            if (ENGINES.some((e) => e.id === c.engine))
                langs[l] = { engine: c.engine, voices: Object.fromEntries(Object.entries(c.voices ?? {}).filter(([k]) => ENGINES.some((e) => e.id === k))) };
        }
        return { ...DEFAULTS, ...v, langs };
    }
    catch {
        return DEFAULTS;
    }
}
let prefs = load();
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => {
    listeners.add(l);
    return () => {
        listeners.delete(l);
    };
};
export const getPrefs = () => prefs;
export function setPrefs(patch) {
    prefs = { ...prefs, ...patch };
    localStorage.setItem(KEY, JSON.stringify(prefs));
    emit();
}
export function setEngine(lang, engine) {
    setPrefs({ langs: { ...prefs.langs, [lang]: { ...prefs.langs[lang], engine } } });
}
export function setVoice(lang, engine, voice) {
    const c = prefs.langs[lang];
    setPrefs({ langs: { ...prefs.langs, [lang]: { ...c, voices: { ...c.voices, [engine]: voice } } } });
}
export const voiceFor = (lang, engine) => prefs.langs[lang].voices[engine] ?? '';
export const useTtsPrefs = () => useSyncExternalStore(subscribe, getPrefs);
const USAGE = 'folio.tts.usage';
const pacificDay = () => new Date(Date.now() - 8 * 3600_000).toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
function usage() {
    let u;
    try {
        u = JSON.parse(localStorage.getItem(USAGE) ?? '');
    }
    catch {
        u = { month: '', chars: {}, day: '', requests: {} };
    }
    if (u.month !== thisMonth())
        u = { ...u, month: thisMonth(), chars: {} };
    if (u.day !== pacificDay())
        u = { ...u, day: pacificDay(), requests: {} };
    return u;
}
let usageVersion = 0;
export const useUsageVersion = () => useSyncExternalStore(subscribe, () => usageVersion);
export const charsUsed = (id) => usage().chars[id] ?? 0;
export const requestsToday = (id) => usage().requests[id] ?? 0;
/** Record a request Google will count (cached audio isn't). */
export function recordUse(id, chars) {
    const u = usage();
    u.chars[id] = (u.chars[id] ?? 0) + chars;
    u.requests[id] = (u.requests[id] ?? 0) + 1;
    localStorage.setItem(USAGE, JSON.stringify(u));
    usageVersion++;
    emit();
}
/** Why a request must not be made in free-only mode, or null if it's fine. */
export function overFreeLimit(id, chars) {
    if (!prefs.freeOnly)
        return null;
    const e = engineInfo(id);
    // Stop a little short of the allowance: Google counts a few characters differently.
    if (e.freeChars && charsUsed(id) + chars > e.freeChars * 0.97)
        return `${e.name}’s free hours for this month are used up`;
    if (e.dailyCap && requestsToday(id) >= e.dailyCap)
        return `${e.name}’s free passages for today are used up`;
    return null;
}
