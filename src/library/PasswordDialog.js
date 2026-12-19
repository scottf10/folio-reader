import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useState } from 'react';
import { Dialog } from './ui';
/** Asks for the password of a locked PDF. */
export function PasswordDialog({ name, incorrect, onDone, }) {
    const [pw, setPw] = useState('');
    const short = name.replace(/^.*[\\/]/, '');
    return (_jsxs(Dialog, { title: "Password Required", onClose: () => onDone(null), actions: _jsxs(_Fragment, { children: [_jsx("button", { className: "btn", onClick: () => onDone(null), children: "Cancel" }), _jsx("button", { className: "btn primary", disabled: !pw, onClick: () => onDone(pw), children: "Open" })] }), children: [_jsxs("p", { children: [incorrect ? 'That password isn’t right. ' : '', "\u201C", short, "\u201D is locked. Enter its password to open it."] }), _jsx("input", { className: "text-input", type: "password", autoFocus: true, value: pw, placeholder: "Password", style: { marginTop: 14 }, onChange: (e) => setPw(e.target.value), onKeyDown: (e) => e.key === 'Enter' && pw && onDone(pw) })] }));
}
