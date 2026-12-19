import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Fragment, useEffect, useRef, useState } from 'react';
import { AiError, ask, translateWithLite, useGemini } from './gemini';
import { KeySetup } from './KeySetup';
const CONTEXT = {
    label: 'Context',
    question: 'Add context to this passage: what is happening here, who or what is mentioned, and any historical, cultural or literary references a reader might not know. Don’t spoil anything later in the book.',
};
/** Quick looks: a definition (short, so the faster Flash-Lite answers it) and a plain explanation */
const QUICK = [
    {
        label: 'Define',
        lite: true,
        question: 'Define the highlighted word or phrase as it is used in this passage: a short dictionary-style entry with its part of speech, the meaning here, and (briefly) any other common meaning. If several words are highlighted, define the ones a reader is least likely to know. Keep it short.',
    },
    {
        label: 'Explain',
        lite: false,
        question: 'Explain this passage in plain, simple language: what it is saying and what it means, as you would to a friend. Don’t spoil anything later in the book.',
    },
];
/** Translation by Gemini, into the same varieties as the on-device translator */
const TRANSLATIONS = [
    { code: 'es', label: 'Spanish', into: 'Latin American Spanish' },
    { code: 'pt', label: 'Portuguese', into: 'Brazilian Portuguese' },
    { code: 'en', label: 'English', into: 'English' },
];
const translateQuestion = (into) => `Translate the highlighted passage into ${into}. Give the translation first, on its own. Then, only if something was hard to translate (an idiom, a pun, an old-fashioned word), add one or two short notes about it.`;
const system = (c) => [
    'You are a reading companion inside an e-reader app.',
    `The reader is reading “${c.title}”${c.author ? ` by ${c.author}` : ''}${c.chapter ? `, in “${c.chapter}”` : ''}.`,
    'They highlighted a passage and have a question about it.',
    'Answer helpfully and concisely, in about 120–250 words unless they ask for more, using short paragraphs or bullet points.',
    'Don’t reveal what happens later in the book unless they ask.',
    'Don’t quote long stretches of the book back.',
    'Reply in the language of their question.',
].join(' ');
const firstMessage = (c, question) => `Highlighted passage:\n"""\n${c.passage}\n"""\n\nThe text around it, for context:\n"""\n${c.surrounding}\n"""\n\n${question}`;
/** Bottom sheet: ask Gemini about a passage, with follow-up questions. */
export function AskSheet({ context, onSaveNote, onCopy, onClose, }) {
    const { key } = useGemini();
    /** Questions as shown to the reader, with the answers */
    const [qa, setQa] = useState([]);
    const [draft, setDraft] = useState('');
    const abort = useRef(null);
    const endRef = useRef(null);
    const busy = qa.length > 0 && !qa[qa.length - 1].done;
    const last = qa[qa.length - 1];
    useEffect(() => () => abort.current?.abort(), []);
    useEffect(() => {
        endRef.current?.scrollIntoView({ block: 'nearest' });
    }, [qa.length, last?.done]);
    const send = async (question, label, lite = false) => {
        if (busy || !question.trim())
            return;
        // The whole conversation so far: the first question carries the passage.
        const turns = [];
        qa.forEach((x, i) => {
            if (x.error)
                return;
            turns.push({ role: 'user', text: i === 0 ? firstMessage(context, x.q) : x.q });
            turns.push({ role: 'model', text: x.a });
        });
        turns.push({ role: 'user', text: turns.length ? question : firstMessage(context, question) });
        const i = qa.length;
        setQa((cur) => [...cur, { q: question, label, a: '', done: false }]);
        setDraft('');
        const ctl = new AbortController();
        abort.current = ctl;
        const update = (patch) => setQa((cur) => cur.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        try {
            const answer = await ask(system(context), turns, (soFar) => update({ a: soFar }), ctl.signal, { lite });
            update({ a: answer, done: true });
        }
        catch (e) {
            if (e.name === 'AbortError')
                return;
            update({ done: true, error: e instanceof AiError ? e.message : `Something went wrong: ${e.message}` });
        }
    };
    const lastAnswer = last?.done && !last.error ? last : undefined;
    return (_jsx("div", { className: "note-scrim", onClick: onClose, children: _jsxs("div", { className: "note-sheet ai-sheet", role: "dialog", "aria-label": "Context", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "ai-head", children: [_jsx(SparkIcon, {}), _jsx("h3", { children: "Context" }), _jsx("span", { className: "ai-by", children: "Gemini" })] }), _jsx("blockquote", { children: context.passage.length > 300 ? `${context.passage.slice(0, 300)}…` : context.passage }), !key ? (_jsxs(_Fragment, { children: [_jsx("p", { className: "ai-intro", children: "Connect a free Gemini API key to ask about passages. You only need to do this once." }), _jsx(KeySetup, { compact: true })] })) : (_jsxs(_Fragment, { children: [_jsxs("div", { className: "ai-thread", children: [qa.map((x, i) => (_jsxs("div", { className: "ai-turn", children: [_jsx("div", { className: "ai-q", children: x.label ?? x.q }), x.error ? (_jsx("p", { className: "ai-error", children: x.error })) : x.a ? (_jsx("div", { className: "ai-a", children: renderMarkdown(x.a) })) : (_jsxs("p", { className: "tr-wait", children: [_jsx("span", { className: "spinner" }), " Thinking\u2026"] }))] }, i))), _jsx("div", { ref: endRef })] }), _jsxs("div", { className: "ai-presets", children: [_jsx("button", { className: "ai-context", disabled: busy, onClick: () => send(CONTEXT.question, CONTEXT.label), children: CONTEXT.label }), QUICK.map((q) => (_jsx("button", { disabled: busy, onClick: () => send(q.question, q.label, q.lite), children: q.label }, q.label))), _jsxs("span", { className: "ai-tr-group", children: [_jsx("span", { className: "ai-group", children: "Translate" }), TRANSLATIONS.filter((t) => !context.language?.toLowerCase().startsWith(t.code)).map((t) => (_jsx("button", { disabled: busy, onClick: () => send(translateQuestion(t.into), `Translate into ${t.label}`, translateWithLite()), children: t.label }, t.code)))] })] }), _jsxs("form", { className: "ai-ask", onSubmit: (e) => {
                                e.preventDefault();
                                send(draft);
                            }, children: [_jsx("input", { value: draft, onChange: (e) => setDraft(e.target.value), placeholder: qa.length ? 'Ask a follow-up, or your own question…' : 'Ask your own question…', "aria-label": "Your question", enterKeyHint: "send" }), _jsx("button", { type: "submit", className: "ai-send", disabled: busy || !draft.trim(), "aria-label": "Ask", children: "\u2191" })] })] })), _jsxs("div", { className: "note-actions", children: [_jsx("button", { onClick: onClose, children: "Close" }), lastAnswer && _jsx("button", { onClick: () => onCopy(lastAnswer.a), children: "Copy" }), lastAnswer && onSaveNote && (_jsx("button", { className: "primary", onClick: () => onSaveNote(`${lastAnswer.label ?? lastAnswer.q}\n\n${lastAnswer.a.trim()}`), children: "Save to Note" }))] })] }) }));
}
function SparkIcon() {
    return (_jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true", children: [_jsx("path", { d: "M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5z" }), _jsx("path", { d: "M19 15.5c.25 1.9 1.1 2.75 3 3-1.9.25-2.75 1.1-3 3-.25-1.9-1.1-2.75-3-3 1.9-.25 2.75-1.1 3-3z" })] }));
}
// ---- A little Markdown: paragraphs, lists, headings, bold, italics and code (as text, never HTML) ----
function inline(text) {
    const out = [];
    const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|_[^_\s][^_]*_|`[^`]+`)/g;
    let at = 0;
    let m;
    while ((m = re.exec(text))) {
        if (m.index > at)
            out.push(text.slice(at, m.index));
        const t = m[0];
        if (t.startsWith('**') || t.startsWith('__'))
            out.push(_jsx("strong", { children: t.slice(2, -2) }, m.index));
        else if (t.startsWith('`'))
            out.push(_jsx("code", { children: t.slice(1, -1) }, m.index));
        else
            out.push(_jsx("em", { children: t.slice(1, -1) }, m.index));
        at = m.index + t.length;
    }
    if (at < text.length)
        out.push(text.slice(at));
    return out;
}
export function renderMarkdown(md) {
    const blocks = [];
    const lines = md.replace(/\r/g, '').split('\n');
    let para = [];
    let list = null;
    const flush = () => {
        if (para.length)
            blocks.push(_jsx("p", { children: inline(para.join(' ')) }, blocks.length));
        para = [];
        if (list) {
            const items = list.items.map((it, i) => _jsx("li", { children: inline(it) }, i));
            blocks.push(list.ordered ? _jsx("ol", { children: items }, blocks.length) : _jsx("ul", { children: items }, blocks.length));
        }
        list = null;
    };
    for (const raw of lines) {
        const line = raw.trim();
        const bullet = line.match(/^[-*•]\s+(.*)$/);
        const num = line.match(/^\d+[.)]\s+(.*)$/);
        const head = line.match(/^#{1,6}\s+(.*)$/);
        if (!line)
            flush();
        else if (head) {
            flush();
            blocks.push(_jsx("h4", { children: inline(head[1]) }, blocks.length));
        }
        else if (bullet || num) {
            const ordered = !!num;
            if (para.length || (list && list.ordered !== ordered))
                flush();
            if (!list)
                list = { ordered, items: [] };
            list.items.push((bullet ?? num)[1]);
        }
        else if (list && /^\s{2,}/.test(raw))
            list.items[list.items.length - 1] += ` ${line}`;
        else {
            if (list)
                flush();
            para.push(line);
        }
    }
    flush();
    return _jsx(Fragment, { children: blocks });
}
