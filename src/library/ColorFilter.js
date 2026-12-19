import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { HIGHLIGHT_COLORS } from './db';
export const matchesFilter = (a, f) => f === 'all'
    ? true
    : f === 'underline'
        ? a.style === 'underline'
        : f === 'notes'
            ? !!a.note
            : (a.color ?? 'yellow') === f && a.style !== 'underline';
const LABELS = {
    all: 'All',
    yellow: 'Yellow',
    green: 'Green',
    blue: 'Blue',
    pink: 'Pink',
    purple: 'Purple',
    underline: 'Underlined',
    notes: 'Notes',
};
/** A row of round colour chips (plus All, Underlined and Notes) with counts. Empty ones are hidden. */
export function ColorFilter({ value, onChange, items, }) {
    const all = ['all', ...HIGHLIGHT_COLORS, 'underline', 'notes'];
    const count = (f) => items.filter((a) => matchesFilter(a, f)).length;
    return (_jsx("div", { className: "color-filter", role: "radiogroup", "aria-label": "Show highlights", children: all.map((f) => {
            const n = count(f);
            if (!n && f !== 'all' && f !== value)
                return null;
            const swatch = f !== 'all' && f !== 'notes';
            return (_jsxs("button", { role: "radio", "aria-checked": value === f, "aria-label": `${LABELS[f]} (${n})`, title: LABELS[f], className: `cf ${value === f ? 'on' : ''} ${swatch ? 'swatch' : 'word'} ${f === 'underline' ? 'ul' : ''} ${HIGHLIGHT_COLORS.includes(f) ? `hl-${f}` : ''}`, onClick: () => onChange(f), children: [f === 'all' ? 'All' : f === 'notes' ? 'Notes' : f === 'underline' ? _jsx("span", { children: "a" }) : null, _jsx("em", { children: n })] }, f));
        }) }));
}
