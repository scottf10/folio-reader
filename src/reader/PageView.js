import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { memo } from 'react';
/** One page: the chapter's columns, shifted so only column `page` shows. */
function PageViewImpl({ chapter, html, page, layout, runningHead, bookmarked, role, side, blank, dataKey, pageLabel }) {
    return (_jsxs("div", { className: `page-view role-${role} side-${side} ${blank ? 'blank' : ''}`, "data-key": dataKey, "aria-hidden": role === 'hidden' || role === 'under' || role === 'flap', children: [_jsx("div", { className: "running-head", children: runningHead }), bookmarked && _jsx("div", { className: "ribbon", "aria-label": "Bookmarked page" }), _jsx("div", { className: "page-window", style: { left: layout.left, top: layout.top, width: layout.colWidth, height: layout.colHeight }, children: _jsx("div", { className: "book-columns", style: { transform: `translateX(${-page * layout.stride}px)` }, dangerouslySetInnerHTML: { __html: html } }) }), !blank && (_jsx("div", { className: "page-number", children: pageLabel ?? `${page + 1} of ${chapter.pages}` }))] }));
}
export const PageView = memo(PageViewImpl);
