import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AiError, translate as geminiTranslate, useGemini } from '../ai/gemini';
import { LANGS, canTranslate, downloadLanguage, langName, missingFor, ready, translateText, useModels } from './translator';
const PREF = 'folio.translateTo';
/** The language to translate into by default: the last one chosen, or Spanish (English for non-English books). */
export function defaultTarget(from) {
    const saved = localStorage.getItem(PREF);
    if (saved && saved !== from && LANGS.some((l) => l.code === saved))
        return saved;
    return from === 'en' || from == null ? 'es' : 'en';
}
/** Missing on-device languages, with a button to download them. */
export function DownloadNeeded({ langs }) {
    const m = useModels();
    const busy = langs.some((l) => m.downloading.has(l));
    const names = langs.map(langName).join(' and ');
    return (_jsxs("div", { className: "tr-download", children: [_jsx("p", { children: busy
                    ? `Downloading ${names}… This needs Wi-Fi and can take a minute.`
                    : `To translate this, download ${names} (about ${langs.length * 30} MB, over Wi-Fi). After that it works offline.` }), busy ? (_jsx("span", { className: "spinner", "aria-label": "Downloading" })) : (_jsx("button", { className: "btn primary", onClick: () => langs.forEach((l) => downloadLanguage(l)), children: "Download" })), m.error && _jsx("p", { className: "lang-error", children: m.error })] }));
}
const message = (e) => (e instanceof Error ? e.message : String(e));
/**
 * A small card by the selection with its translation. Gemini (Flash-Lite) translates when a key
 * is connected; without a key, offline, over the free limit or on any other failure, the
 * built-in on-device translator takes over.
 */
export function QuickTranslate({ text, from, rects, onCopy, onClose, }) {
    const { key } = useGemini();
    const m = useModels();
    const [to, setTo] = useState(() => defaultTarget(from));
    const [result, setResult] = useState(null);
    const [partial, setPartial] = useState('');
    /** Why Gemini couldn't translate into `to`, when it failed */
    const [geminiFailed, setGeminiFailed] = useState(null);
    const [error, setError] = useState(null);
    // 1. Gemini first.
    useEffect(() => {
        setResult(null);
        setPartial('');
        setGeminiFailed(null);
        setError(null);
        if (!key)
            return;
        const ctl = new AbortController();
        geminiTranslate(text, to, setPartial, ctl.signal).then((t) => setResult({ to, text: t.trim(), via: 'gemini' }), (e) => {
            if (e.name !== 'AbortError')
                setGeminiFailed({ to, why: e instanceof AiError ? e.message : message(e) });
        });
        return () => ctl.abort();
    }, [text, to, key]);
    // 2. The built-in translator, when Gemini isn't there or didn't work.
    const needDevice = !key || geminiFailed?.to === to;
    const deviceOk = canTranslate && !!from && from !== to;
    const deviceReady = deviceOk && ready(m, from, to);
    useEffect(() => {
        if (!needDevice || !deviceReady)
            return;
        let live = true;
        translateText(text, from, to).then((t) => live && setResult({ to, text: t, via: 'device' }), (e) => live && setError(`Couldn’t translate: ${message(e)}`));
        return () => {
            live = false;
        };
    }, [needDevice, deviceReady, text, from, to]);
    // Beside the selection: below it when it's in the top half of the screen, else above.
    const cardRef = useRef(null);
    const [place, setPlace] = useState(null);
    useLayoutEffect(() => {
        const w = cardRef.current?.offsetWidth ?? 380;
        const pad = 12;
        if (!rects.length) {
            setPlace({ left: (innerWidth - w) / 2, bottom: 24 });
            return;
        }
        const top = Math.min(...rects.map((r) => r.y));
        const bottom = Math.max(...rects.map((r) => r.y + r.h));
        const cx = (Math.min(...rects.map((r) => r.x)) + Math.max(...rects.map((r) => r.x + r.w))) / 2;
        const left = Math.max(pad, Math.min(cx - w / 2, innerWidth - w - pad));
        setPlace(top + bottom < innerHeight ? { left, top: bottom + 14 } : { left, bottom: innerHeight - top + 14 });
    }, [rects]);
    const done = result?.to === to ? result : null;
    let body;
    if (done)
        body = _jsx("p", { className: "qt-text", lang: to, children: done.text });
    else if (error)
        body = _jsx("p", { className: "ai-error", children: error });
    else if (!needDevice)
        body = partial ? (_jsx("p", { className: "qt-text streaming", lang: to, children: partial })) : (_jsxs("p", { className: "tr-wait", children: [_jsx("span", { className: "spinner" }), " Translating\u2026"] }));
    else if (!deviceOk)
        body = (_jsx("p", { className: "ai-error", children: geminiFailed
                ? geminiFailed.why
                : 'Connect your Gemini key in Settings → Context (AI) to translate here.' }));
    else if (m.downloaded === null)
        body = _jsxs("p", { className: "tr-wait", children: [_jsx("span", { className: "spinner" }), " Checking languages\u2026"] });
    else if (!deviceReady)
        body = (_jsxs(_Fragment, { children: [geminiFailed && _jsxs("p", { className: "qt-why", children: ["Gemini couldn\u2019t translate this (", geminiFailed.why.replace(/\.$/, ''), ")."] }), _jsx(DownloadNeeded, { langs: missingFor(m, from, to) })] }));
    else
        body = _jsxs("p", { className: "tr-wait", children: [_jsx("span", { className: "spinner" }), " Translating on this device\u2026"] });
    return (_jsx("div", { className: "qt-scrim", onPointerDown: onClose, children: _jsxs("div", { ref: cardRef, className: "qt-card", role: "dialog", "aria-label": "Translation", style: place ?? { visibility: 'hidden' }, onPointerDown: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "qt-head", children: [_jsx("div", { className: "qt-targets", role: "radiogroup", "aria-label": "Translate into", children: LANGS.filter((l) => l.code !== from).map((l) => (_jsx("button", { role: "radio", "aria-checked": to === l.code, className: to === l.code ? 'on' : '', onClick: () => {
                                    setTo(l.code);
                                    localStorage.setItem(PREF, l.code);
                                }, children: l.native }, l.code))) }), _jsx("button", { className: "qt-close", "aria-label": "Close", onClick: onClose, children: "\u00D7" })] }), _jsx("p", { className: "qt-source", children: text.length > 160 ? `${text.slice(0, 160)}…` : text }), _jsx("div", { className: "qt-body", children: body }), _jsxs("div", { className: "qt-foot", children: [_jsx("span", { className: "qt-via", children: done?.via === 'gemini'
                                ? 'Gemini'
                                : done?.via === 'device'
                                    ? geminiFailed
                                        ? 'Built-in translator · Gemini unavailable'
                                        : 'Built-in translator'
                                    : '' }), _jsx("button", { className: "qt-copy", disabled: !done, onClick: () => done && onCopy(done.text), children: "Copy" })] })] }) }));
}
