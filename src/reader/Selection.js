import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useLayoutEffect, useRef, useState } from 'react';
import { HIGHLIGHT_COLORS } from '../library/db';
/** Shaded selection plus two drag handles. Coordinates are relative to the reader. */
export function SelectionLayer({ rects, dragging }) {
    if (!rects.length)
        return null;
    const first = rects[0];
    const last = rects[rects.length - 1];
    return (_jsxs("div", { className: `sel-layer ${dragging ? 'dragging' : ''}`, children: [_jsx("div", { className: "sel-rects", children: rects.map((r, i) => (_jsx("div", { className: "sel-rect", style: { left: r.x, top: r.y, width: r.w, height: r.h } }, i))) }), _jsx("div", { className: "sel-handle start", "data-handle": "start", style: { left: first.x, top: first.y, height: first.h }, children: _jsx("span", {}) }), _jsx("div", { className: "sel-handle end", "data-handle": "end", style: { left: last.x + last.w, top: last.y, height: last.h }, children: _jsx("span", {}) })] }));
}
const I = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' };
const NoteIcon = () => (_jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", "aria-hidden": "true", ...I, children: [_jsx("path", { d: "M5 4h14v11l-5 5H5z" }), _jsx("path", { d: "M14 20v-5h5M8.5 9h7M8.5 12.5h4" })] }));
const ShareIcon = () => (_jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", "aria-hidden": "true", ...I, children: [_jsx("path", { d: "M12 3v12M7.5 7.5 12 3l4.5 4.5" }), _jsx("path", { d: "M8 11H6v9h12v-9h-2" })] }));
const TranslateGlyph = () => (_jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", "aria-hidden": "true", ...I, children: [_jsx("path", { d: "M3 5h9M7.5 3v2M5 5c.6 3 2.7 5.6 5.5 7M10 5c-.6 3-2.8 5.7-6 7.2" }), _jsx("path", { d: "m12.5 20 4-9 4 9M14 17h5" })] }));
const SparkIcon = () => (_jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true", children: [_jsx("path", { d: "M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5z" }), _jsx("path", { d: "M19 15.5c.25 1.9 1.1 2.75 3 3-1.9.25-2.75 1.1-3 3-.25-1.9-1.1-2.75-3-3 1.9-.25 2.75-1.1 3-3z" })] }));
const SpeakerIcon = () => (_jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", "aria-hidden": "true", ...I, children: [_jsx("path", { d: "M4 9.5h3.5L12 5.5v13l-4.5-4H4z" }), _jsx("path", { d: "M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" })] }));
const TrashIcon = () => (_jsx("svg", { width: "20", height: "20", viewBox: "0 0 24 24", "aria-hidden": "true", ...I, children: _jsx("path", { d: "M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l1 13.5h9l1-13.5M10.5 10.5v6M13.5 10.5v6" }) }));
/**
 * The pop-up over a selection. Fresh text gets a row of actions (Highlight, Note, Copy, Share);
 * a highlight gets the colour palette, underline, note, share and delete.
 */
export function SelectionMenu(p) {
    const ref = useRef(null);
    const [pos, setPos] = useState(null);
    /** The mode whose row didn't fit across the screen, so it wraps onto more rows */
    const [stackFor, setStackFor] = useState(null);
    const stacked = stackFor === p.mode;
    const top = Math.min(...p.rects.map((r) => r.y));
    const bottom = Math.max(...p.rects.map((r) => r.y + r.h));
    const left = Math.min(...p.rects.map((r) => r.x));
    const right = Math.max(...p.rects.map((r) => r.x + r.w));
    useLayoutEffect(() => {
        const el = ref.current;
        const pad = 10;
        if (!stacked && el.scrollWidth > window.innerWidth - 2 * pad) {
            setStackFor(p.mode);
            return;
        }
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const cx = (left + right) / 2;
        // Above the selection when there's room (leaving space for the start handle), else below.
        const above = top - h - 22;
        setPos({
            left: Math.max(pad, Math.min(cx - w / 2, window.innerWidth - w - pad)),
            top: above > pad ? above : Math.min(bottom + 26, window.innerHeight - h - pad),
            below: above <= pad,
        });
    }, [top, bottom, left, right, p.mode, stacked]);
    return (_jsx("div", { ref: ref, className: `sel-menu mode-${p.mode}${stacked ? ' stacked' : ''}`, role: "toolbar", "aria-label": p.mode === 'palette' ? 'Highlight colour' : 'Selection', style: pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden', left: 0, top: 0 }, onPointerDown: (e) => e.stopPropagation(), onPointerUp: (e) => e.stopPropagation(), children: p.mode === 'actions' ? (_jsxs(_Fragment, { children: [p.annotate && (_jsxs(_Fragment, { children: [_jsxs("button", { className: "act", onClick: p.onHighlight, children: [_jsx("span", { className: `mini-dot hl-${p.color}` }), "Highlight"] }), _jsx("span", { className: "sep" }), _jsx("button", { className: "act", onClick: p.onNote, children: "Note" }), _jsx("span", { className: "sep" })] })), _jsx("button", { className: "act", onClick: p.onCopy, children: "Copy" }), _jsx("span", { className: "sep" }), _jsx("button", { className: "act", onClick: p.onAsk, children: "Context" }), p.onTranslate && (_jsxs(_Fragment, { children: [_jsx("span", { className: "sep" }), _jsx("button", { className: "act", onClick: p.onTranslate, children: "Translate" })] })), _jsx("span", { className: "sep" }), _jsx("button", { className: "act", onClick: p.onListen, children: "Read Aloud" }), _jsx("span", { className: "sep" }), _jsx("button", { className: "act", onClick: p.onShare, children: "Share" })] })) : (_jsxs(_Fragment, { children: [HIGHLIGHT_COLORS.map((c) => {
                    const on = p.color === c && !p.underline;
                    return (_jsx("button", { className: `dot hl-${c} ${on ? 'on' : ''}`, "aria-label": `${c[0].toUpperCase()}${c.slice(1)}`, "aria-pressed": on, onClick: () => p.onColor(c) }, c));
                }), _jsx("button", { className: `dot underline hl-${p.color} ${p.underline ? 'on' : ''}`, "aria-label": "Underline", "aria-pressed": p.underline, onClick: p.onUnderline, children: _jsx("span", { children: "a" }) }), _jsx("span", { className: "sep" }), _jsx("button", { className: `icon ${p.hasNote ? 'has' : ''}`, "aria-label": p.hasNote ? 'Edit note' : 'Add note', onClick: p.onNote, children: _jsx(NoteIcon, {}) }), _jsx("button", { className: "icon", "aria-label": "Context", onClick: p.onAsk, children: _jsx(SparkIcon, {}) }), p.onTranslate && (_jsx("button", { className: "icon", "aria-label": "Translate", onClick: p.onTranslate, children: _jsx(TranslateGlyph, {}) })), _jsx("button", { className: "icon", "aria-label": "Read aloud", onClick: p.onListen, children: _jsx(SpeakerIcon, {}) }), _jsx("button", { className: "icon", "aria-label": "Share", onClick: p.onShare, children: _jsx(ShareIcon, {}) }), _jsx("button", { className: "icon", "aria-label": "Delete highlight", onClick: p.onDelete, children: _jsx(TrashIcon, {}) })] })) }));
}
export function NoteEditor({ quote, initial, onSave, onClose, }) {
    const [text, setText] = useState(initial);
    return (_jsx("div", { className: "note-scrim", onClick: onClose, children: _jsxs("div", { className: "note-sheet", role: "dialog", "aria-label": "Note", onClick: (e) => e.stopPropagation(), children: [_jsx("blockquote", { children: quote.length > 280 ? `${quote.slice(0, 280)}…` : quote }), _jsx("textarea", { autoFocus: true, value: text, placeholder: "Add a note", onChange: (e) => setText(e.target.value), rows: 5 }), _jsxs("div", { className: "note-actions", children: [_jsx("button", { onClick: onClose, children: "Cancel" }), _jsx("button", { className: "primary", onClick: () => onSave(text.trim()), children: "Save" })] })] }) }));
}
