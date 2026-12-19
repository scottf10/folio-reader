import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { FONTS, THEMES } from './settings';
const SPACING = [
    { label: 'Tight', value: 1.35 },
    { label: 'Normal', value: 1.55 },
    { label: 'Loose', value: 1.8 },
];
const MARGINS = [
    { label: 'Narrow', value: 24 },
    { label: 'Normal', value: 44 },
    { label: 'Wide', value: 72 },
];
const TURNS = [
    { label: 'Curl', value: 'curl' },
    { label: 'Slide', value: 'slide' },
    { label: 'None', value: 'none' },
];
export function SettingsPanel({ settings, update, fixedLayout = false, }) {
    return (_jsxs("aside", { className: "sheet settings", role: "dialog", "aria-label": "Appearance", children: [!fixedLayout && _jsxs("div", { className: "size-row", children: [_jsx("button", { onClick: () => update({ fontSize: Math.max(12, settings.fontSize - 1) }), "aria-label": "Smaller text", children: _jsx("span", { style: { fontSize: 14 }, children: "A" }) }), _jsx("div", { className: "size-value", children: settings.fontSize }), _jsx("button", { onClick: () => update({ fontSize: Math.min(40, settings.fontSize + 1) }), "aria-label": "Larger text", children: _jsx("span", { style: { fontSize: 24 }, children: "A" }) })] }), _jsx("div", { className: "swatches", children: Object.keys(THEMES).map((id) => (_jsxs("button", { className: `swatch ${settings.theme === id ? 'on' : ''}`, style: { background: THEMES[id].bg, color: THEMES[id].ink }, onClick: () => update({ theme: id }), children: ["Aa", _jsx("small", { children: THEMES[id].label })] }, id))) }), !fixedLayout && (_jsxs(_Fragment, { children: [_jsx("div", { className: "font-list", children: Object.keys(FONTS).map((id) => (_jsxs("button", { className: `font-item ${settings.font === id ? 'on' : ''}`, style: { fontFamily: FONTS[id].css }, onClick: () => update({ font: id }), children: [FONTS[id].label, settings.font === id && _jsx("span", { children: "\u2713" })] }, id))) }), _jsx(Segmented, { label: "Line spacing", options: SPACING, value: settings.lineHeight, onChange: (v) => update({ lineHeight: v }) }), _jsx(Segmented, { label: "Margins", options: MARGINS, value: settings.margin, onChange: (v) => update({ margin: v }) }), _jsx(Segmented, { label: "Text", options: [
                            { label: 'Justified', value: true },
                            { label: 'Left', value: false },
                        ], value: settings.justify, onChange: (v) => update({ justify: v }) })] })), _jsx(Segmented, { label: "Page turn", options: TURNS, value: settings.turn, onChange: (v) => update({ turn: v }) }), _jsx(Segmented, { label: "Landscape", options: [
                    { label: 'Two Pages', value: true },
                    { label: 'One Page', value: false },
                ], value: settings.spread, onChange: (v) => update({ spread: v }) })] }));
}
function Segmented({ label, options, value, onChange, }) {
    return (_jsxs("div", { className: "seg-row", children: [_jsx("div", { className: "seg-label", children: label }), _jsx("div", { className: "seg", children: options.map((o) => (_jsx("button", { className: o.value === value ? 'on' : '', onClick: () => onChange(o.value), children: o.label }, o.label))) })] }));
}
