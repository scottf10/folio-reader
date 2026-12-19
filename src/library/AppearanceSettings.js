import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { APP_THEMES, setAppearance, setAppTheme, useAppTheme } from '../theme';
const MODES = [
    { value: 'auto', label: 'Automatic' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
];
/** Settings → Appearance: the app's theme and light/dark mode. */
export function AppearanceSettings() {
    const { theme, appearance, dark } = useAppTheme();
    return (_jsxs("section", { className: "settings-section", children: [_jsx("h2", { children: "Appearance" }), _jsx("p", { className: "settings-help", children: "The look of your library and notes. Book pages keep their own reading themes, chosen with Aa while reading." }), _jsx("div", { className: "seg small mode-seg", role: "radiogroup", "aria-label": "Light or dark", children: MODES.map((m) => (_jsx("button", { role: "radio", "aria-checked": appearance === m.value, className: appearance === m.value ? 'on' : '', onClick: () => setAppearance(m.value), children: m.label }, m.value))) }), appearance === 'auto' && _jsx("p", { className: "settings-help small", children: "Automatic follows your device\u2019s dark mode." }), _jsx("div", { className: "theme-grid", role: "radiogroup", "aria-label": "Theme", children: Object.keys(APP_THEMES).map((id) => (_jsxs("button", { role: "radio", "aria-checked": theme === id, className: `theme-card ${theme === id ? 'on' : ''}`, onClick: () => setAppTheme(id), children: [_jsx(ThemePreview, { theme: APP_THEMES[id], dark: dark }), _jsxs("span", { className: "theme-name", children: [APP_THEMES[id].label, theme === id && _jsx("span", { className: "theme-check", "aria-hidden": "true", children: "\u2713" })] }), _jsx("span", { className: "theme-blurb", children: APP_THEMES[id].blurb })] }, id))) })] }));
}
/** A tiny drawing of the library in a theme's colours. */
function ThemePreview({ theme, dark }) {
    const p = dark ? theme.dark : theme.light;
    const r = Math.max(3, theme.radius / 3);
    const style = { '--p-bg': p.bg, '--p-panel': p.panel, '--p-card': p.card, '--p-ink': p.ink, '--p-muted': p.muted, '--p-accent': p.accent, '--p-line': p.line, '--p-r': `${r}px` };
    return (_jsxs("span", { className: "theme-preview", style: style, "aria-hidden": "true", children: [_jsxs("span", { className: "tp-side", children: [_jsx("span", { className: "tp-nav on" }), _jsx("span", { className: "tp-nav" }), _jsx("span", { className: "tp-nav" })] }), _jsxs("span", { className: "tp-main", children: [_jsx("span", { className: "tp-title", style: { fontFamily: theme.heading }, children: "Aa" }), _jsxs("span", { className: "tp-card", children: [_jsx("span", { className: "tp-line" }), _jsx("span", { className: "tp-line short" }), _jsx("span", { className: "tp-btn" })] }), _jsxs("span", { className: "tp-books", children: [_jsx("span", {}), _jsx("span", {}), _jsx("span", {})] })] })] }));
}
