import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
/** A menu that pops up next to a point and closes on outside tap or Escape. */
export function Popover({ at, onClose, children, }) {
    const ref = useRef(null);
    const [pos, setPos] = useState({ left: at.x, top: at.y });
    useLayoutEffect(() => {
        const el = ref.current;
        const r = el.getBoundingClientRect();
        const pad = 8;
        setPos({
            left: Math.max(pad, Math.min(at.x, window.innerWidth - r.width - pad)),
            top: at.y + r.height + pad > window.innerHeight ? Math.max(pad, at.y - r.height) : at.y,
        });
    }, [at.x, at.y]);
    useEffect(() => {
        const key = (e) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [onClose]);
    return (_jsxs(_Fragment, { children: [_jsx("div", { className: "popover-scrim", onClick: onClose, onContextMenu: (e) => (e.preventDefault(), onClose()) }), _jsx("div", { ref: ref, className: "popover", role: "menu", style: pos, children: children })] }));
}
export function MenuItem({ children, onClick, danger, icon, }) {
    return (_jsxs("button", { role: "menuitem", className: `menu-item ${danger ? 'danger' : ''}`, onClick: onClick, children: [_jsx("span", { children: children }), icon && _jsx("span", { className: "menu-icon", children: icon })] }));
}
export function Dialog({ title, children, onClose, actions, }) {
    useEffect(() => {
        const key = (e) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [onClose]);
    return (_jsx("div", { className: "dialog-scrim", onClick: onClose, children: _jsxs("div", { className: "dialog", role: "dialog", "aria-label": title, onClick: (e) => e.stopPropagation(), children: [_jsx("h3", { children: title }), children, _jsx("div", { className: "dialog-actions", children: actions })] }) }));
}
/** Ask for a name (new / renamed collection). */
export function NameDialog({ title, initial = '', confirm, onDone, onClose, }) {
    const [name, setName] = useState(initial);
    const submit = () => name.trim() && onDone(name.trim());
    return (_jsx(Dialog, { title: title, onClose: onClose, actions: _jsxs(_Fragment, { children: [_jsx("button", { className: "btn", onClick: onClose, children: "Cancel" }), _jsx("button", { className: "btn primary", disabled: !name.trim(), onClick: submit, children: confirm })] }), children: _jsx("input", { className: "text-input", autoFocus: true, value: name, placeholder: "Collection name", maxLength: 60, onChange: (e) => setName(e.target.value), onKeyDown: (e) => e.key === 'Enter' && submit() }) }));
}
