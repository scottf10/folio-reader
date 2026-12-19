import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { LANGS } from '../translate/translator';
import { useGemini } from '../ai/gemini';
import { CLOUD_CONSOLE, cloudVoices, forgetCloudKey, saveCloudKey, useCloudKey } from './cloud';
import { deviceVoices } from './device';
import { GEMINI_VOICES, geminiTtsModels } from './geminiTts';
import { cacheSize, clearAudioCache } from './cache';
import { previewVoice } from './narrator';
import { ENGINES, charsUsed, requestsToday, setEngine, setPrefs, setVoice, useTtsPrefs, useUsageVersion, voiceFor, } from './prefs';
/** The Read Aloud section of Settings. */
export function ReadAloudSettings() {
    const prefs = useTtsPrefs();
    useUsageVersion();
    const cloud = useCloudKey();
    const { key: gemini } = useGemini();
    const [lang, setLang] = useState('en');
    const [geminiModels, setGeminiModels] = useState(null);
    const choice = prefs.langs[lang];
    useEffect(() => {
        if (!gemini)
            return setGeminiModels(null);
        let live = true;
        geminiTtsModels()
            .then((m) => live && setGeminiModels(m))
            .catch(() => live && setGeminiModels({}));
        return () => {
            live = false;
        };
    }, [gemini]);
    /** Why an engine can't be chosen right now, or null. */
    const unavailable = (e) => {
        if (e.needs === 'cloud' && !cloud)
            return 'Connect a Google Cloud key below to use this voice.';
        if (e.needs === 'gemini') {
            if (!gemini)
                return 'Connect your Gemini key under Context (AI) to use this voice.';
            if (geminiModels && !(e.id === 'gemini-lite' ? geminiModels.lite : geminiModels.flash))
                return 'Your Gemini key doesn’t offer this voice model right now.';
        }
        return null;
    };
    return (_jsxs("section", { className: "settings-section", children: [_jsx("h2", { children: "Read Aloud" }), _jsxs("p", { className: "settings-help", children: ["Tap the ", _jsx("strong", { children: "headphones" }), " while reading to hear the book from where you are, with each word highlighted as it\u2019s spoken. Choose a voice for each language. If an online voice fails, you\u2019re offline, or it reaches its free limit, the Android voice carries on from the same word."] }), _jsx("div", { className: "seg small tts-langs", role: "tablist", "aria-label": "Language", children: LANGS.map((l) => (_jsx("button", { role: "tab", "aria-selected": lang === l.code, className: lang === l.code ? 'on' : '', onClick: () => setLang(l.code), children: l.native }, l.code))) }), _jsx("div", { className: "tts-engines", role: "radiogroup", "aria-label": `Voice for ${LANGS.find((l) => l.code === lang).name}`, children: ENGINES.map((e) => {
                    const why = unavailable(e);
                    const on = choice.engine === e.id;
                    return (_jsxs("div", { className: `tts-engine ${on ? 'on' : ''} ${why ? 'off' : ''}`, children: [_jsxs("button", { role: "radio", "aria-checked": on, disabled: !!why, className: "tts-engine-pick", onClick: () => setEngine(lang, e.id), children: [_jsx("span", { className: "tts-radio", "aria-hidden": true }), _jsxs("span", { className: "tts-engine-text", children: [_jsx("span", { className: "tts-engine-name", children: e.name }), _jsx("span", { className: "tts-engine-desc", children: e.description }), _jsx("span", { className: "tts-engine-allow", children: e.allowance }), _jsx(Usage, { engine: e }), why && _jsx("span", { className: "tts-engine-why", children: why })] })] }), on && !why && _jsx(VoicePicker, { lang: lang, engine: e.id })] }, e.id));
                }) }), _jsxs("label", { className: "tts-toggle", children: [_jsx("input", { type: "checkbox", checked: prefs.freeOnly, onChange: (e) => setPrefs({ freeOnly: e.target.checked }) }), _jsxs("span", { children: [_jsx("strong", { children: "Free usage only" }), _jsx("span", { className: "settings-help small", children: prefs.freeOnly
                                    ? 'On: Folio stops using an online voice just before its free allowance runs out and switches to the Android voice, so you’re never charged. Usage is counted on this device only.'
                                    : 'Off: online voices keep going past the free allowance. Google Cloud bills your project for the extra characters, and paid Gemini keys are charged per request.' })] })] }), _jsx(CloudKeySetup, {}), _jsx(CacheInfo, {})] }));
}
function Usage({ engine }) {
    if (engine.freeChars) {
        const used = charsUsed(engine.id);
        // About 55,000 characters an hour of speech (1 million ≈ 18 hours).
        const hours = used / 55_500;
        return (_jsxs("span", { className: "tts-engine-usage", children: ["This month: ", used.toLocaleString(), " of ", engine.freeChars.toLocaleString(), " characters (", hours === 0 ? "0 h" : hours < 0.1 ? "under 0.1 h" : `~${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`, ")"] }));
    }
    if (engine.dailyCap)
        return _jsxs("span", { className: "tts-engine-usage", children: ["Today: ", requestsToday(engine.id), " of ", engine.dailyCap, " passages"] });
    return null;
}
/** Choose a voice for an engine and language, and hear it. */
function VoicePicker({ lang, engine }) {
    const [voices, setVoices] = useState(null);
    const [error, setError] = useState(null);
    const [playing, setPlaying] = useState(false);
    const stopRef = useRef(null);
    const voice = voiceFor(lang, engine);
    useTtsPrefs();
    useEffect(() => {
        let live = true;
        setVoices(null);
        setError(null);
        const load = engine === 'native'
            ? deviceVoices(lang).then((v) => v.map((x) => ({ id: x.id, label: `${x.name}${x.local ? '' : ' (online)'}` })))
            : engine.startsWith('gemini')
                ? Promise.resolve(GEMINI_VOICES.map((v) => ({ id: v.name, label: `${v.name} — ${v.style}` })))
                : cloudVoices(engine, lang).then((v) => v.map((x) => ({ id: x.name, label: `${x.name.split('-').slice(2).join(' ')} · ${x.gender.toLowerCase()}` })));
        load.then((v) => live && setVoices(v)).catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
        return () => {
            live = false;
        };
    }, [lang, engine]);
    useEffect(() => () => stopRef.current?.(), [lang, engine]);
    const preview = async () => {
        if (playing)
            return stopRef.current?.();
        setError(null);
        setPlaying(true);
        try {
            stopRef.current = await previewVoice(lang, engine, () => {
                setPlaying(false);
                stopRef.current = null;
            }, setError);
        }
        catch (e) {
            setPlaying(false);
            setError(e instanceof Error ? e.message : String(e));
        }
    };
    return (_jsxs("div", { className: "tts-voice", children: [_jsxs("select", { "aria-label": "Voice", value: voice, disabled: !voices, onChange: (e) => setVoice(lang, engine, e.target.value), children: [_jsx("option", { value: "", children: voices ? (voices.length ? 'Default voice' : 'Default voice (no others found)') : 'Loading voices…' }), voices?.map((v) => (_jsx("option", { value: v.id, children: v.label }, v.id)))] }), _jsx("button", { className: "btn ghost small", onClick: preview, children: playing ? 'Stop' : 'Preview' }), error && _jsx("p", { className: "ai-error", children: error })] }));
}
/** Connect a Google Cloud API key for the Standard and Chirp 3 HD voices. */
function CloudKeySetup() {
    const key = useCloudKey();
    const { key: gemini } = useGemini();
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const connect = async (k) => {
        setBusy(true);
        setError(null);
        try {
            await saveCloudKey(k);
            setDraft('');
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy(false);
        }
    };
    return (_jsxs("div", { className: "tts-cloud", children: [_jsx("div", { className: "ai-pick-title", children: "Google Cloud voices (Standard, Chirp 3 HD)" }), key ? (_jsxs("div", { className: "ai-connected", children: [_jsx("span", { className: "ai-ok", children: "\u2713 Connected" }), _jsxs("span", { className: "ai-model", children: ["Text-to-Speech \u00B7 key ending ", key.slice(-4)] }), _jsx("button", { className: "btn ghost small", onClick: forgetCloudKey, children: "Remove Key" })] })) : (_jsxs("div", { className: "ai-setup compact", children: [_jsxs("ol", { children: [_jsxs("li", { children: ["In the", ' ', _jsx("a", { href: CLOUD_CONSOLE, target: "_blank", rel: "noopener noreferrer", children: "Google Cloud console" }), ", pick or create a project and ", _jsx("strong", { children: "Enable" }), " the Text-to-Speech API. Google requires a billing account on the project, even for the free allowance."] }), _jsxs("li", { children: ["Under ", _jsx("strong", { children: "APIs & Services \u2192 Credentials" }), ", create an API key. Restricting it to the Text-to-Speech API is a good idea."] }), _jsx("li", { children: "Paste it here." })] }), _jsxs("div", { className: "ai-key-row", children: [_jsx("input", { type: "password", autoComplete: "off", spellCheck: false, placeholder: "Paste your Google Cloud API key", value: draft, onChange: (e) => setDraft(e.target.value), onKeyDown: (e) => e.key === 'Enter' && !busy && draft.trim() && connect(draft), "aria-label": "Google Cloud API key" }), _jsx("button", { className: "btn primary", disabled: busy || !draft.trim(), onClick: () => connect(draft), children: busy ? 'Checking…' : 'Connect' })] }), gemini && (_jsx("button", { className: "btn ghost small tts-use-gemini", disabled: busy, onClick: () => connect(gemini), children: "Try my Gemini key instead" })), error && _jsx("p", { className: "ai-error", children: error })] })), _jsx("p", { className: "settings-help small", children: "Your key stays on this device and is only sent to Google." })] }));
}
function CacheInfo() {
    const [size, setSize] = useState(null);
    const refresh = () => cacheSize().then(setSize).catch(() => setSize(null));
    useEffect(() => {
        refresh();
    }, []);
    if (!size)
        return null;
    return (_jsxs("div", { className: "tts-cache", children: [_jsxs("span", { children: ["Saved audio: ", size.count, " passage", size.count === 1 ? '' : 's', ", ", (size.bytes / 1048576).toFixed(1), " MB. Passages you\u2019ve heard play again without a new request."] }), size.count > 0 && (_jsx("button", { className: "btn ghost small", onClick: () => clearAudioCache().then(refresh), children: "Clear" }))] }));
}
