// Offline translation between English, Spanish and Portuguese.
// On Android this uses Google's on-device translator (ML Kit): each language is a one-time
// ~30 MB download over Wi-Fi, after which everything works offline. The browser preview has
// no translator, so the features are hidden there.
import { useSyncExternalStore } from 'react';
import { isNative } from '../native';
import { db } from '../library/db';
export const LANGS = [
    { code: 'en', name: 'English', native: 'English' },
    { code: 'es', name: 'Spanish', native: 'Español' },
    { code: 'pt', name: 'Portuguese', native: 'Português' },
];
export const langName = (l) => LANGS.find((x) => x.code === l).name;
export const langNative = (l) => LANGS.find((x) => x.code === l).native;
/** The book's language if it's one we translate, else null. "pt-BR", "es-419" → "pt", "es". */
export function bookLang(code) {
    const base = code.toLowerCase().slice(0, 2);
    return base === 'en' || base === 'es' || base === 'pt' ? base : null;
}
// A stand-in translator for testing the screens in a browser: set localStorage
// "folio.mockTranslate" to "1". It marks text instead of translating it.
const mock = typeof localStorage !== 'undefined' && localStorage.getItem('folio.mockTranslate') === '1';
/** Whether this device can translate (the Android app). */
export const canTranslate = isNative || mock;
let enginePromise = null;
function engine() {
    if (!enginePromise)
        enginePromise = mock ? Promise.resolve(mockEngine()) : nativeEngine();
    return enginePromise;
}
async function nativeEngine() {
    const { Translation, Language } = await import('@capacitor-mlkit/translation');
    const L = (l) => (l === 'en' ? Language.English : l === 'es' ? Language.Spanish : Language.Portuguese);
    return {
        downloaded: async () => (await Translation.getDownloadedModels()).languages,
        download: (l) => Translation.downloadModel({ language: L(l) }),
        remove: (l) => Translation.deleteDownloadedModel({ language: L(l) }),
        translate: async (text, from, to) => (await Translation.translate({ text, sourceLanguage: L(from), targetLanguage: L(to) })).text,
    };
}
function mockEngine() {
    const key = 'folio.mockTranslate.models';
    const get = () => JSON.parse(localStorage.getItem(key) ?? '["en"]');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    return {
        downloaded: async () => get(),
        download: async (l) => {
            await wait(800);
            localStorage.setItem(key, JSON.stringify([...new Set([...get(), l])]));
        },
        remove: async (l) => localStorage.setItem(key, JSON.stringify(get().filter((x) => x !== l))),
        translate: async (text, _from, to) => {
            await wait(5);
            return `[${to}] ${text}`;
        },
    };
}
let state = { downloaded: null, downloading: new Set(), error: null };
const listeners = new Set();
const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
};
export async function refreshModels() {
    if (!canTranslate)
        return;
    try {
        const langs = await (await engine()).downloaded();
        set({ downloaded: new Set(langs.filter((l) => l === 'en' || l === 'es' || l === 'pt')) });
    }
    catch (e) {
        set({ downloaded: new Set(), error: message(e) });
    }
}
export async function downloadLanguage(l) {
    if (state.downloading.has(l))
        return;
    set({ downloading: new Set([...state.downloading, l]), error: null });
    try {
        await (await engine()).download(l);
    }
    catch (e) {
        set({ error: `Couldn’t download ${langName(l)}: ${message(e)}` });
    }
    finally {
        const d = new Set(state.downloading);
        d.delete(l);
        set({ downloading: d });
        await refreshModels();
    }
}
export async function removeLanguage(l) {
    try {
        await (await engine()).remove(l);
    }
    catch (e) {
        set({ error: `Couldn’t remove ${langName(l)}: ${message(e)}` });
    }
    await refreshModels();
}
export function useModels() {
    return useSyncExternalStore((cb) => {
        listeners.add(cb);
        if (!state.downloaded)
            refreshModels();
        return () => listeners.delete(cb);
    }, () => state);
}
/** Whether both languages of a translation are on the device. English is needed for every pair. */
export const ready = (m, from, to) => !!m.downloaded && [from, to, 'en'].every((l) => m.downloaded.has(l));
export const missingFor = (m, from, to) => [...new Set([from, to, 'en'])].filter((l) => !m.downloaded?.has(l));
const message = (e) => (e instanceof Error ? e.message : String(e));
// ---------- Translating ----------
/** Translate a passage. Long text is split at sentence ends so each piece stays a manageable size. */
export async function translateText(text, from, to) {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean || from === to)
        return clean;
    const e = await engine();
    const parts = splitLong(clean, 1500);
    const out = [];
    for (const p of parts)
        out.push(await e.translate(p, from, to));
    return out.join(' ');
}
function splitLong(text, max) {
    if (text.length <= max)
        return [text];
    const sentences = text.match(/[^.!?…]+[.!?…]+["'”’)\]]*\s*|[^.!?…]+$/g) ?? [text];
    const out = [];
    let cur = '';
    for (const s of sentences) {
        if (cur && cur.length + s.length > max) {
            out.push(cur.trim());
            cur = '';
        }
        cur += s;
    }
    if (cur.trim())
        out.push(cur.trim());
    return out;
}
const BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,dt,dd,td,th,caption,pre,div';
/**
 * Translate a chapter's HTML paragraph by paragraph. Each paragraph's text is replaced by its
 * translation (inline styling like italics inside a paragraph is lost); images are kept.
 * Saved per book, language and chapter, so it's translated only once.
 */
export async function translateChapter(bookId, spine, html, from, to, onProgress) {
    const id = `${bookId}:${to}:${spine}`;
    const saved = await db.translations.get(id);
    if (saved)
        return saved.html;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    // Innermost text blocks: a block that contains another block is handled through its children.
    const blocks = Array.from(tpl.content.querySelectorAll(BLOCKS)).filter((el) => !el.querySelector(BLOCKS) && el.textContent.trim());
    // Text sitting directly in a container that also holds blocks (rare) is translated node by node.
    const loose = [];
    const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.data.trim() && !blocks.some((b) => b.contains(n)))
            loose.push(n);
    }
    const jobs = [
        ...blocks.map((el) => async () => {
            const t = await translateText(el.textContent, from, to);
            const media = el.querySelectorAll('img, svg, image');
            if (media.length) {
                // Keep pictures: put the translation first, then the images.
                el.textContent = t + ' ';
                media.forEach((m) => el.appendChild(m));
            }
            else
                el.textContent = t;
        }),
        ...loose.map((n) => async () => {
            const lead = n.data.match(/^\s*/)[0];
            const trail = n.data.match(/\s*$/)[0];
            n.data = lead + (await translateText(n.data, from, to)) + trail;
        }),
    ];
    let done = 0;
    onProgress?.(0, jobs.length);
    // A few at a time keeps the device responsive.
    let next = 0;
    const worker = async () => {
        while (next < jobs.length) {
            const job = jobs[next++];
            await job();
            onProgress?.(++done, jobs.length);
        }
    };
    await Promise.all([worker(), worker(), worker()]);
    const out = tpl.innerHTML;
    await db.translations.put({ id, bookId, lang: to, spine, html: out, createdAt: Date.now() });
    return out;
}
/** Chapters of a book already translated into a language. */
export async function translatedChapters(bookId, lang) {
    const rows = await db.translations.where({ bookId, lang }).toArray();
    return new Set(rows.map((r) => r.spine));
}
export async function deleteTranslations(bookId, lang) {
    await db.translations.where({ bookId, lang }).delete();
}
