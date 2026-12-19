import { useEffect, useLayoutEffect, useRef, useState } from 'react';
/** How long a finger rests on a book before it lifts off the shelf (ms) */
const HOLD_MS = 300;
/** A finger that moves further than this before the book lifts is scrolling, not dragging (px) */
const TOUCH_SLOP = 10;
/** A mouse drag starts after this much movement (px) */
const MOUSE_SLOP = 6;
/** Distance from the top or bottom of the window where a dragged book scrolls the page (px) */
const EDGE = 90;
/**
 * Drag-and-drop for the books in `section`: press and hold (or drag with a mouse) to pick a book
 * up, move it, and let go to drop it. While dragging, `order` holds the ids in their new order;
 * `onDrop` receives the final order and the book that moved.
 */
export function useShelfDrag(enabled, ids, onDrop) {
    const sectionRef = useRef(null);
    const press = useRef(null);
    const [order, setOrder] = useState(null);
    const orderRef = useRef(null);
    orderRef.current = order;
    const [ghost, setGhost] = useState(null);
    /** Set after a drop, so the click that follows doesn't open the book */
    const swallowClick = useRef(false);
    const scrollLoop = useRef(0);
    const idsRef = useRef(ids);
    idsRef.current = ids;
    const onDropRef = useRef(onDrop);
    onDropRef.current = onDrop;
    /**
     * The book whose place on the shelf is under a point. Uses where each book sits in the layout,
     * not where it's drawn: a book sliding to its new place mustn't count as being under the finger.
     */
    const slotAt = (x, y) => {
        const sec = sectionRef.current;
        if (!sec)
            return null;
        for (const el of sec.querySelectorAll('.book-item[data-id]')) {
            const parent = el.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
            const left = parent.left + el.offsetLeft;
            const top = parent.top + el.offsetTop;
            if (x >= left && x < left + el.offsetWidth && y >= top && y < top + el.offsetHeight)
                return el.dataset.id;
        }
        return null;
    };
    /** Move the dragged book to the place of the book under the pointer. */
    const reorderAt = (x, y) => {
        const p = press.current;
        const cur = orderRef.current;
        if (!p?.lifted || !cur)
            return;
        const target = slotAt(x, y);
        if (!target || target === p.id)
            return;
        const from = cur.indexOf(p.id);
        const to = cur.indexOf(target);
        if (from < 0 || to < 0)
            return;
        const next = [...cur];
        next.splice(from, 1);
        next.splice(to, 0, p.id);
        orderRef.current = next;
        setOrder(next);
    };
    const lift = () => {
        const p = press.current;
        if (!p || p.lifted)
            return;
        const el = sectionRef.current?.querySelector(`.book-item[data-id="${CSS.escape(p.id)}"]`);
        if (!el)
            return;
        const r = el.getBoundingClientRect();
        p.lifted = true;
        p.dx = p.x0 - r.left;
        p.dy = p.y0 - r.top;
        p.width = r.width;
        try {
            sectionRef.current.setPointerCapture(p.pointerId);
        }
        catch {
            /* the pointer is already gone */
        }
        navigator.vibrate?.(12);
        setOrder([...idsRef.current]);
        setGhost({ id: p.id, x: p.x - p.dx, y: p.y - p.dy, width: r.width });
        // Near the top or bottom of the window, keep scrolling while the book is held there.
        // Each frame, also make room for the book at the spot under the finger.
        const tick = () => {
            const q = press.current;
            if (!q?.lifted)
                return;
            const v = q.y < EDGE ? -(EDGE - q.y) : q.y > innerHeight - EDGE ? q.y - (innerHeight - EDGE) : 0;
            if (v)
                window.scrollBy(0, Math.round(v / 5));
            // Books slide under a still finger (and the page scrolls under it): check again each frame.
            reorderAt(q.x, q.y);
            scrollLoop.current = requestAnimationFrame(tick);
        };
        scrollLoop.current = requestAnimationFrame(tick);
    };
    const end = (commit) => {
        const p = press.current;
        press.current = null;
        if (!p)
            return;
        clearTimeout(p.timer);
        cancelAnimationFrame(scrollLoop.current);
        if (!p.lifted)
            return;
        swallowClick.current = true;
        setTimeout(() => (swallowClick.current = false), 400);
        const final = orderRef.current;
        setGhost(null);
        if (commit && final && final.join() !== idsRef.current.join()) {
            // Keep showing the new order until the saved one comes back from the library.
            settling.current = final.join();
            setTimeout(() => {
                if (settling.current === final.join()) {
                    settling.current = null;
                    setOrder(null);
                }
            }, 1500);
            onDropRef.current(final, p.id);
        }
        else
            setOrder(null);
    };
    /** Order just dropped, shown until the library catches up */
    const settling = useRef(null);
    useEffect(() => {
        if (settling.current && settling.current === ids.join()) {
            settling.current = null;
            setOrder(null);
        }
    });
    // Stop a held book from scrolling the page as the finger moves. The listener has to be in
    // place (and not passive) before the finger lands, or the browser won't let it stop scrolling.
    useEffect(() => {
        if (!enabled)
            return;
        const onTouchMove = (e) => {
            if (press.current?.lifted && e.cancelable)
                e.preventDefault();
        };
        window.addEventListener('touchmove', onTouchMove, { passive: false });
        return () => window.removeEventListener('touchmove', onTouchMove);
    }, [enabled]);
    useEffect(() => {
        if (!enabled)
            end(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled]);
    useEffect(() => () => end(false), []); // eslint-disable-line react-hooks/exhaustive-deps
    // Slide the other books into their new places instead of letting them jump.
    const lastRects = useRef(new Map());
    useLayoutEffect(() => {
        const sec = sectionRef.current;
        if (!sec)
            return;
        const next = new Map();
        sec.querySelectorAll('.book-item[data-id]').forEach((el) => {
            const r = el.getBoundingClientRect();
            const now = { x: r.left + scrollX, y: r.top + scrollY };
            next.set(el.dataset.id, now);
            const before = lastRects.current.get(el.dataset.id);
            if (!order || !before || (before.x === now.x && before.y === now.y))
                return;
            el.style.transition = 'none';
            el.style.transform = `translate(${before.x - now.x}px, ${before.y - now.y}px)`;
            requestAnimationFrame(() => {
                el.style.transition = 'transform .2s ease';
                el.style.transform = '';
            });
        });
        lastRects.current = next;
    });
    const handlers = enabled
        ? {
            onPointerDown: (e) => {
                if (press.current || (e.pointerType === 'mouse' && e.button !== 0))
                    return;
                const t = e.target;
                const item = t.closest('.book-item[data-id]');
                if (!item || t.closest('button'))
                    return;
                const touch = e.pointerType !== 'mouse';
                press.current = {
                    id: item.dataset.id,
                    pointerId: e.pointerId,
                    touch,
                    x0: e.clientX,
                    y0: e.clientY,
                    x: e.clientX,
                    y: e.clientY,
                    dx: 0,
                    dy: 0,
                    width: 0,
                    lifted: false,
                    timer: touch ? setTimeout(lift, HOLD_MS) : undefined,
                };
            },
            onPointerMove: (e) => {
                const p = press.current;
                if (!p || e.pointerId !== p.pointerId)
                    return;
                p.x = e.clientX;
                p.y = e.clientY;
                if (!p.lifted) {
                    const moved = Math.hypot(p.x - p.x0, p.y - p.y0);
                    if (p.touch && moved > TOUCH_SLOP)
                        end(false); // scrolling the shelf
                    else if (!p.touch && moved > MOUSE_SLOP)
                        lift();
                    return;
                }
                setGhost((g) => g && { ...g, x: p.x - p.dx, y: p.y - p.dy });
                reorderAt(p.x, p.y);
            },
            onPointerUp: (e) => {
                if (press.current?.pointerId === e.pointerId)
                    end(true);
            },
            onPointerCancel: (e) => {
                if (press.current?.pointerId === e.pointerId)
                    end(true);
            },
            onClickCapture: (e) => {
                if (swallowClick.current) {
                    e.stopPropagation();
                    e.preventDefault();
                    swallowClick.current = false;
                }
            },
            // A held finger also asks for the book's menu; while arranging books, holding means "pick up".
            onContextMenuCapture: (e) => {
                if (press.current?.touch || press.current?.lifted) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            },
            onDragStart: (e) => e.preventDefault(),
        }
        : {};
    return { sectionRef, order, ghost, handlers };
}
