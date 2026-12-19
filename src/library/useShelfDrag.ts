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
 * The books make way only once the finger is this far inside another book's place (fraction of
 * its width and height): side by side books touch, so the margin across is the larger one.
 */
const INSET_X = 0.2;
const INSET_Y = 0.1;
/** How long the books take to slide to their new places, and the book to settle when dropped (ms) */
const SLIDE_MS = 220;
const SETTLE_MS = 220;

export interface Ghost {
  id: string;
  width: number;
  /** Lifted and following the finger, or settling into its place */
  phase: 'drag' | 'drop';
}

interface Press {
  id: string;
  pointerId: number;
  touch: boolean;
  x0: number;
  y0: number;
  x: number;
  y: number;
  /** Finger position inside the book when it was picked up */
  dx: number;
  dy: number;
  lifted: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Drag-and-drop for the books in `section`, like arranging apps on a phone's home screen: press
 * and hold (or drag with a mouse) to pick a book up; it follows the finger, the others slide
 * aside to make room, and when let go it settles into its place. While dragging, `order` holds
 * the ids in their new order; `onDrop` receives the final order and the book that moved.
 *
 * The floating book is moved directly (ghostRef), not by re-rendering the library on every
 * move, so it keeps up with the finger.
 */
export function useShelfDrag(enabled: boolean, ids: string[], onDrop: (order: string[], moved: string) => void) {
  const sectionRef = useRef<HTMLElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const orderRef = useRef<string[] | null>(null);
  orderRef.current = order;
  const [ghost, setGhost] = useState<Ghost | null>(null);
  /** Set after a drop, so the click that follows doesn't open the book */
  const swallowClick = useRef(false);
  const scrollLoop = useRef(0);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const idsRef = useRef(ids);
  idsRef.current = ids;
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const items = () => Array.from(sectionRef.current?.querySelectorAll<HTMLElement>('.book-item[data-id]') ?? []);
  const itemEl = (id: string) => sectionRef.current?.querySelector<HTMLElement>(`.book-item[data-id="${CSS.escape(id)}"]`) ?? null;
  /** Where a book sits in the layout (window coordinates), ignoring any slide in progress */
  const slotRect = (el: HTMLElement) => {
    const parent = el.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return { left: parent.left + el.offsetLeft, top: parent.top + el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
  };

  /** The book whose place is under a point, well inside it (so a finger near an edge doesn't flip two books back and forth) */
  const slotAt = (x: number, y: number): string | null => {
    for (const el of items()) {
      const r = slotRect(el);
      const ix = r.width * INSET_X;
      const iy = r.height * INSET_Y;
      if (x >= r.left + ix && x < r.left + r.width - ix && y >= r.top + iy && y < r.top + r.height - iy) return el.dataset.id!;
    }
    return null;
  };

  const placeGhost = (x: number, y: number) => {
    const g = ghostRef.current;
    if (g) g.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  };

  /** Where each book is drawn just before the books move (for sliding them from there) */
  const first = useRef(new Map<string, { x: number; y: number }>());
  /** Move the dragged book to the place of the book under the pointer. */
  const reorderAt = (x: number, y: number) => {
    const p = press.current;
    const cur = orderRef.current;
    if (!p?.lifted || !cur) return;
    const target = slotAt(x, y);
    if (!target || target === p.id) return;
    const from = cur.indexOf(p.id);
    const to = cur.indexOf(target);
    if (from < 0 || to < 0) return;
    const next = [...cur];
    next.splice(from, 1);
    next.splice(to, 0, p.id);
    first.current = new Map(
      items().map((el) => {
        const r = el.getBoundingClientRect();
        return [el.dataset.id!, { x: r.left, y: r.top }];
      }),
    );
    orderRef.current = next;
    setOrder(next);
  };

  // Slide the books from where they were drawn to their new places. Measured from where each
  // one actually was on screen, so a book still sliding carries on smoothly instead of jumping.
  useLayoutEffect(() => {
    const was = first.current;
    if (!order || !was.size) return;
    first.current = new Map();
    for (const el of items()) {
      const before = was.get(el.dataset.id!);
      if (!before || el.classList.contains('lifted')) continue;
      el.style.transition = 'none';
      el.style.transform = '';
      const now = el.getBoundingClientRect();
      const dx = before.x - now.left;
      const dy = before.y - now.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      void el.offsetWidth; // start from there
      el.style.transition = `transform ${SLIDE_MS}ms cubic-bezier(.2,.8,.2,1)`;
      el.style.transform = '';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);

  const lift = () => {
    const p = press.current;
    if (!p || p.lifted) return;
    const el = itemEl(p.id);
    if (!el) return;
    const r = el.getBoundingClientRect();
    p.lifted = true;
    p.dx = p.x0 - r.left;
    p.dy = p.y0 - r.top;
    try {
      sectionRef.current!.setPointerCapture(p.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    navigator.vibrate?.(12);
    clearTimeout(settleTimer.current);
    setOrder([...idsRef.current]);
    setGhost({ id: p.id, width: r.width, phase: 'drag' });
    // Near the top or bottom of the window, keep scrolling while the book is held there.
    // Each frame, also make room for the book at the spot under the finger.
    const tick = () => {
      const q = press.current;
      if (!q?.lifted) return;
      const v = q.y < EDGE ? -(EDGE - q.y) : q.y > innerHeight - EDGE ? q.y - (innerHeight - EDGE) : 0;
      if (v) window.scrollBy(0, Math.round(v / 5));
      // Books slide under a still finger (and the page scrolls under it): check again each frame.
      reorderAt(q.x, q.y);
      scrollLoop.current = requestAnimationFrame(tick);
    };
    scrollLoop.current = requestAnimationFrame(tick);
  };
  // Put the floating book under the finger as soon as it's on screen.
  useLayoutEffect(() => {
    const p = press.current;
    if (ghost?.phase === 'drag' && p?.lifted) placeGhost(p.x - p.dx, p.y - p.dy);
  }, [ghost]);

  const end = (commit: boolean) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    clearTimeout(p.timer);
    cancelAnimationFrame(scrollLoop.current);
    if (!p.lifted) return;
    swallowClick.current = true;
    setTimeout(() => (swallowClick.current = false), 400);
    const final = commit ? orderRef.current : null;
    if (!final) setOrder(null);
    else if (final.join() !== idsRef.current.join()) {
      // Keep showing the new order until the saved one comes back from the library.
      settling.current = final.join();
      setTimeout(() => {
        if (settling.current === final.join()) {
          settling.current = null;
          setOrder(null);
        }
      }, 1500);
      onDropRef.current(final, p.id);
    } else setOrder(null);
    // Let the book settle into its place, then show it there.
    const g = ghostRef.current;
    const home = itemEl(p.id);
    if (!g || !home) return setGhost(null);
    requestAnimationFrame(() => {
      const r = itemEl(p.id)?.getBoundingClientRect() ?? home.getBoundingClientRect();
      g.style.transition = `transform ${SETTLE_MS}ms cubic-bezier(.2,.8,.2,1)`;
      placeGhost(r.left, r.top);
      setGhost((x) => x && { ...x, phase: 'drop' });
      settleTimer.current = setTimeout(() => setGhost(null), SETTLE_MS + 30);
    });
  };
  /** Order just dropped, shown until the library catches up */
  const settling = useRef<string | null>(null);
  useEffect(() => {
    if (settling.current && settling.current === ids.join()) {
      settling.current = null;
      setOrder(null);
    }
  });

  // Stop a held book from scrolling the page as the finger moves. The listener has to be in
  // place (and not passive) before the finger lands, or the browser won't let it stop scrolling.
  useEffect(() => {
    if (!enabled) return;
    const onTouchMove = (e: TouchEvent) => {
      if (press.current?.lifted && e.cancelable) e.preventDefault();
    };
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => window.removeEventListener('touchmove', onTouchMove);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) end(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  useEffect(
    () => () => {
      end(false);
      clearTimeout(settleTimer.current);
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handlers = enabled
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          if (press.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
          const t = e.target as HTMLElement;
          const item = t.closest<HTMLElement>('.book-item[data-id]');
          if (!item || t.closest('button')) return;
          const touch = e.pointerType !== 'mouse';
          press.current = {
            id: item.dataset.id!,
            pointerId: e.pointerId,
            touch,
            x0: e.clientX,
            y0: e.clientY,
            x: e.clientX,
            y: e.clientY,
            dx: 0,
            dy: 0,
            lifted: false,
            timer: touch ? setTimeout(lift, HOLD_MS) : undefined,
          };
        },
        onPointerMove: (e: React.PointerEvent) => {
          const p = press.current;
          if (!p || e.pointerId !== p.pointerId) return;
          p.x = e.clientX;
          p.y = e.clientY;
          if (!p.lifted) {
            const moved = Math.hypot(p.x - p.x0, p.y - p.y0);
            if (p.touch && moved > TOUCH_SLOP) end(false); // scrolling the shelf
            else if (!p.touch && moved > MOUSE_SLOP) lift();
            return;
          }
          placeGhost(p.x - p.dx, p.y - p.dy);
          reorderAt(p.x, p.y);
        },
        onPointerUp: (e: React.PointerEvent) => {
          if (press.current?.pointerId === e.pointerId) end(true);
        },
        onPointerCancel: (e: React.PointerEvent) => {
          if (press.current?.pointerId === e.pointerId) end(true);
        },
        onClickCapture: (e: React.MouseEvent) => {
          if (swallowClick.current) {
            e.stopPropagation();
            e.preventDefault();
            swallowClick.current = false;
          }
        },
        // A held finger also asks for the book's menu; while arranging books, holding means "pick up".
        onContextMenuCapture: (e: React.MouseEvent) => {
          if (press.current?.touch || press.current?.lifted) {
            e.preventDefault();
            e.stopPropagation();
          }
        },
        onDragStart: (e: React.DragEvent) => e.preventDefault(),
      }
    : {};

  return { sectionRef, ghostRef, order, ghost, handlers };
}
