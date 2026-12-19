import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
// Small line icons, drawn with SVG so they look the same on every device.
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' };
const icons = {
    books: _jsxs(_Fragment, { children: [_jsx("path", { d: "M4 4h4v16H4zM10 4h4v16h-4z" }), _jsx("path", { d: "m16.5 5 3.6-.9 3 15.6-3.6.9z", transform: "translate(-2 .3)" })] }),
    reading: _jsxs(_Fragment, { children: [_jsx("path", { d: "M3 5.5C5.5 4.3 9 4.3 12 6c3-1.7 6.5-1.7 9-.5v13c-2.5-1.2-6-1.2-9 .5-3-1.7-6.5-1.7-9-.5z" }), _jsx("path", { d: "M12 6v13" })] }),
    star: _jsx("path", { d: "m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" }),
    check: _jsxs(_Fragment, { children: [_jsx("circle", { cx: "12", cy: "12", r: "9" }), _jsx("path", { d: "m8 12.3 2.7 2.7L16.2 9.5" })] }),
    collection: _jsxs(_Fragment, { children: [_jsx("path", { d: "M4 7h16v12H4z" }), _jsx("path", { d: "M6 4h12M8 4v0" })] }),
    highlight: _jsxs(_Fragment, { children: [_jsx("path", { d: "m14.5 4.5 5 5L10 19H5v-5z" }), _jsx("path", { d: "M4 21h16", opacity: ".55" })] }),
    settings: _jsxs(_Fragment, { children: [_jsx("circle", { cx: "12", cy: "12", r: "3" }), _jsx("path", { d: "M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" })] }),
    plus: _jsx("path", { d: "M12 5v14M5 12h14" }),
    search: _jsxs(_Fragment, { children: [_jsx("circle", { cx: "11", cy: "11", r: "6.5" }), _jsx("path", { d: "m16 16 4 4" })] }),
    grid: _jsxs(_Fragment, { children: [_jsx("rect", { x: "4", y: "4", width: "6.5", height: "6.5", rx: "1" }), _jsx("rect", { x: "13.5", y: "4", width: "6.5", height: "6.5", rx: "1" }), _jsx("rect", { x: "4", y: "13.5", width: "6.5", height: "6.5", rx: "1" }), _jsx("rect", { x: "13.5", y: "13.5", width: "6.5", height: "6.5", rx: "1" })] }),
    list: _jsx("path", { d: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" }),
};
export function Icon({ name, size = 18 }) {
    return (_jsx("svg", { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": "true", ...P, children: icons[name] }));
}
