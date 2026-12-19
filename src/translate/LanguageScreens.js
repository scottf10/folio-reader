import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from 'react';
import { Dialog } from '../library/ui';
import { LANGS, canTranslate, downloadLanguage, langName, removeLanguage, useModels, } from './translator';
const PROMPTED = 'folio.translate.prompted';
export const shouldOfferLanguages = () => canTranslate && !localStorage.getItem(PROMPTED);
/** One row per language: status, plus Download or Remove. */
export function LanguageList() {
    const m = useModels();
    const [confirmRemove, setConfirmRemove] = useState(null);
    return (_jsxs("div", { className: "lang-list", children: [LANGS.map(({ code, name, native }) => {
                const has = m.downloaded?.has(code);
                const busy = m.downloading.has(code);
                return (_jsxs("div", { className: "lang-row", children: [_jsx("span", { className: "lang-code", children: code.toUpperCase() }), _jsxs("div", { className: "lang-info", children: [_jsxs("div", { className: "lang-name", children: [name, " ", native !== name && _jsxs("span", { className: "lang-native", children: ["\u00B7 ", native] })] }), _jsx("div", { className: `lang-status ${has ? 'ok' : ''}`, children: !canTranslate
                                        ? 'Available in the Android app'
                                        : m.downloaded === null
                                            ? 'Checking…'
                                            : busy
                                                ? 'Downloading… (waits for Wi-Fi)'
                                                : has
                                                    ? '✓ Downloaded, works offline'
                                                    : 'Not downloaded · about 30 MB' })] }), canTranslate && m.downloaded !== null && !busy &&
                            (has ? (_jsx("button", { className: "btn ghost", onClick: () => setConfirmRemove(code), children: "Remove" })) : (_jsx("button", { className: "btn primary", onClick: () => downloadLanguage(code), children: "Download" }))), busy && _jsx("span", { className: "spinner", "aria-label": "Downloading" })] }, code));
            }), m.error && _jsx("p", { className: "lang-error", children: m.error }), confirmRemove && (_jsx(Dialog, { title: `Remove ${langName(confirmRemove)}?`, onClose: () => setConfirmRemove(null), actions: _jsxs(_Fragment, { children: [_jsx("button", { className: "btn", onClick: () => setConfirmRemove(null), children: "Cancel" }), _jsx("button", { className: "btn danger", onClick: () => {
                                removeLanguage(confirmRemove);
                                setConfirmRemove(null);
                            }, children: "Remove" })] }), children: _jsx("p", { children: "Translations you\u2019ve already saved stay. You can download it again any time." }) }))] }));
}
/** Settings page section. */
export function TranslationSettings() {
    return (_jsxs("section", { className: "settings-section", children: [_jsx("h2", { children: "Translation Languages" }), _jsx("p", { className: "settings-help", children: "Folio translates highlights and whole books between English, Spanish and Portuguese right on your tablet. Each language is a one-time download over Wi-Fi; after that, translation works offline. English is needed for every translation." }), !canTranslate && (_jsx("p", { className: "settings-note", children: "Translation runs on your Android tablet, so it isn\u2019t available in this browser preview." })), _jsx(LanguageList, {})] }));
}
/** Shown once, the first time the app starts: offers to download the languages. */
export function LanguageOffer({ onDone }) {
    const [pick, setPick] = useState(new Set(['en', 'es', 'pt']));
    const finish = (download) => {
        localStorage.setItem(PROMPTED, '1');
        if (download)
            [...pick].forEach((l) => downloadLanguage(l));
        onDone();
    };
    return (_jsxs(Dialog, { title: "Translate books offline", onClose: () => finish(false), actions: _jsxs(_Fragment, { children: [_jsx("button", { className: "btn", onClick: () => finish(false), children: "Not Now" }), _jsxs("button", { className: "btn primary", disabled: !pick.size, onClick: () => finish(true), children: ["Download", pick.size ? ` (about ${pick.size * 30} MB)` : ''] })] }), children: [_jsx("p", { children: "Folio can translate highlights and whole books between English, Spanish and Portuguese, right on this tablet. Choose the languages to download now; they\u2019ll download over Wi-Fi in the background." }), _jsx("div", { className: "lang-picks", children: LANGS.map(({ code, name, native }) => (_jsxs("label", { className: "lang-pick", children: [_jsx("input", { type: "checkbox", checked: pick.has(code), onChange: () => setPick((s) => {
                                const n = new Set(s);
                                if (n.has(code))
                                    n.delete(code);
                                else
                                    n.add(code);
                                return n;
                            }) }), _jsxs("span", { children: [name, native !== name && _jsxs("span", { className: "lang-native", children: [" \u00B7 ", native] }), code === 'en' && _jsx("small", { children: "Needed for every translation" })] })] }, code))) }), _jsx("p", { className: "lang-later", children: "You can change this later in Settings." })] }));
}
