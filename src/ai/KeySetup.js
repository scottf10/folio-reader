import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from 'react';
import { KEY_PAGE, forgetKey, modelLabel, saveKey, setTranslateModel, useGemini } from './gemini';
/** Connect a Gemini API key: how to get one, a field to paste it, and the connected state. */
export function KeySetup({ compact = false }) {
    const { key, model } = useGemini();
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    if (key) {
        return (_jsxs("div", { className: "ai-connected", children: [_jsx("span", { className: "ai-ok", children: "\u2713 Connected" }), _jsxs("span", { className: "ai-model", children: [modelLabel(model), " \u00B7 key ending ", key.slice(-4)] }), _jsx("button", { className: "btn ghost small", onClick: forgetKey, children: "Remove Key" })] }));
    }
    const connect = async () => {
        setBusy(true);
        setError(null);
        try {
            await saveKey(draft);
            setDraft('');
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy(false);
        }
    };
    return (_jsxs("div", { className: `ai-setup ${compact ? 'compact' : ''}`, children: [_jsxs("ol", { children: [_jsxs("li", { children: ["Open", ' ', _jsx("a", { href: KEY_PAGE, target: "_blank", rel: "noopener noreferrer", children: "Google AI Studio" }), ' ', "and sign in with a Google account."] }), _jsxs("li", { children: ["Choose ", _jsx("strong", { children: "Create API key" }), ", then copy the key."] }), _jsx("li", { children: "Paste it here." })] }), _jsxs("div", { className: "ai-key-row", children: [_jsx("input", { type: "password", autoComplete: "off", spellCheck: false, placeholder: "Paste your Gemini API key", value: draft, onChange: (e) => setDraft(e.target.value), onKeyDown: (e) => e.key === 'Enter' && !busy && connect(), "aria-label": "Gemini API key" }), _jsx("button", { className: "btn primary", disabled: busy || !draft.trim(), onClick: connect, children: busy ? 'Checking…' : 'Connect' })] }), error && _jsx("p", { className: "ai-error", children: error })] }));
}
/** The "Context" (AI) section of Settings. */
export function AiSettings() {
    return (_jsxs("section", { className: "settings-section", children: [_jsx("h2", { children: "Context (AI)" }), _jsxs("p", { className: "settings-help", children: ["Select text while reading and choose ", _jsx("strong", { children: "Context" }), " to have Google\u2019s Gemini add context to a passage, translate it into Spanish, Portuguese or English, or answer your own questions about it. It uses your own free Gemini API key."] }), _jsx(KeySetup, {}), _jsx(TranslateModelPicker, {}), _jsx("p", { className: "settings-help small", children: "Your key stays on this device. The passages you ask about are sent to Google to answer. Google\u2019s free tier has usage limits, and Google may use free-tier requests to improve its products." })] }));
}
/** Which Gemini model translates (the Translate card and the Context sheet's translate buttons). */
function TranslateModelPicker() {
    const { translateModel } = useGemini();
    return (_jsxs("div", { className: "ai-model-pick", children: [_jsxs("div", { children: [_jsx("div", { className: "ai-pick-title", children: "Translation model" }), _jsxs("div", { className: "ai-pick-help", children: [translateModel === 'lite'
                                ? 'Flash-Lite: many more free translations a day (about 500).'
                                : 'Flash: richer translations, but only about 20 free requests a day, shared with Context.', ' ', "If Gemini can\u2019t translate (no internet, or the daily limit is reached), the built-in translator takes over."] })] }), _jsx("div", { className: "seg small", role: "radiogroup", "aria-label": "Translation model", children: ['lite', 'flash'].map((m) => (_jsx("button", { role: "radio", "aria-checked": translateModel === m, className: translateModel === m ? 'on' : '', onClick: () => setTranslateModel(m), children: m === 'lite' ? 'Flash-Lite' : 'Flash' }, m))) })] }));
}
