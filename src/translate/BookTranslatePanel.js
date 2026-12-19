import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState, useSyncExternalStore } from 'react';
import { DownloadNeeded } from './QuickTranslate';
import { LANGS, deleteTranslations, langName, missingFor, ready, translateChapter, translatedChapters, useModels, } from './translator';
let job = null;
let cancelled = false;
const subs = new Set();
const emit = (j) => {
    job = j;
    subs.forEach((s) => s());
};
const useJob = () => useSyncExternalStore((cb) => {
    subs.add(cb);
    return () => subs.delete(cb);
}, () => job);
async function translateWholeBook(book, bookId, from, to) {
    if (job?.running)
        return;
    cancelled = false;
    const have = await translatedChapters(bookId, to);
    const total = book.spine.length;
    let done = have.size;
    emit({ bookId, lang: to, done, total, running: true });
    try {
        for (let i = 0; i < total && !cancelled; i++) {
            if (have.has(i))
                continue;
            await translateChapter(bookId, i, await book.loadChapter(i), from, to);
            emit({ bookId, lang: to, done: ++done, total, running: true });
        }
        emit({ bookId, lang: to, done, total, running: false });
    }
    catch (e) {
        emit({ bookId, lang: to, done, total, running: false, error: e instanceof Error ? e.message : String(e) });
    }
}
/** Stop a whole-book translation (e.g. when the book is closed). */
export function stopBookTranslation() {
    cancelled = true;
}
// ---------- Panel ----------
export function BookTranslatePanel({ book, bookId, from, viewLang, onChange, }) {
    const m = useModels();
    const j = useJob();
    const [pick, setPick] = useState(viewLang);
    const [saved, setSaved] = useState(0);
    const target = pick;
    const isReady = target ? ready(m, from, target) : true;
    const jobHere = j && j.bookId === bookId && j.lang === target ? j : null;
    useEffect(() => {
        if (!target)
            return;
        let live = true;
        // Chapters also get saved as you read, so keep the count fresh while the panel is open.
        const check = () => translatedChapters(bookId, target).then((s) => live && setSaved(s.size));
        check();
        const t = setInterval(check, 1500);
        return () => {
            live = false;
            clearInterval(t);
        };
    }, [bookId, target, j?.done]);
    const choose = (l) => {
        setPick(l);
        if (!l || ready(m, from, l))
            onChange(l);
    };
    // Once the missing languages arrive, switch the book over.
    useEffect(() => {
        if (pick && pick !== viewLang && ready(m, from, pick))
            onChange(pick);
    }, [m, pick, viewLang, from, onChange]);
    const total = book.spine.length;
    const pct = (n) => Math.round((n / total) * 100);
    return (_jsxs("aside", { className: "sheet tr-panel", role: "dialog", "aria-label": "Read in another language", children: [_jsx("div", { className: "settings-head", children: _jsx("h3", { children: "Read In" }) }), _jsxs("div", { className: "tr-options", role: "radiogroup", "aria-label": "Language", children: [_jsxs("button", { role: "radio", "aria-checked": !pick, className: `tr-option ${!pick ? 'on' : ''}`, onClick: () => choose(null), children: [_jsx("strong", { children: "Original" }), _jsx("span", { children: langName(from) })] }), LANGS.filter((l) => l.code !== from).map((l) => (_jsxs("button", { role: "radio", "aria-checked": pick === l.code, className: `tr-option ${pick === l.code ? 'on' : ''}`, onClick: () => choose(l.code), children: [_jsx("strong", { children: l.native }), _jsxs("span", { children: [l.name, ", translated"] })] }, l.code)))] }), target && !isReady && _jsx(DownloadNeeded, { langs: missingFor(m, from, target) }), target && isReady && (_jsxs("div", { className: "tr-book", children: [_jsx("p", { className: "settings-help", children: "Chapters are translated as you reach them and saved for offline reading. Highlights and bookmarks are made in the original text." }), _jsxs("div", { className: "tr-progress", children: [_jsx("div", { className: "progress-track", children: _jsx("div", { className: "progress-fill", style: { width: `${pct(jobHere?.done ?? saved)}%` } }) }), _jsx("span", { children: jobHere?.running
                                    ? `Translating whole book… ${jobHere.done} of ${total} chapters`
                                    : `${saved} of ${total} chapters saved in ${langName(target)}` })] }), jobHere?.error && _jsxs("p", { className: "lang-error", children: ["Stopped: ", jobHere.error] }), _jsxs("div", { className: "tr-book-actions", children: [jobHere?.running ? (_jsx("button", { className: "foot-btn", onClick: stopBookTranslation, children: "Stop" })) : (saved < total && (_jsx("button", { className: "foot-btn primary", onClick: () => translateWholeBook(book, bookId, from, target), children: "Translate Whole Book" }))), saved > 0 && !jobHere?.running && (_jsx("button", { className: "foot-btn", onClick: async () => {
                                    await deleteTranslations(bookId, target);
                                    setSaved(0);
                                    onChange(null);
                                    setPick(null);
                                }, children: "Delete Translation" }))] })] }))] }));
}
