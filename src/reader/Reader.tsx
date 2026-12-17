import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Book, TocItem } from '../epub/parse';
import { bookStyle, computeLayout, measureChapter, type ChapterLayout, type PageLayout } from './layout';
import { constrain, curlGeometry, easeInOut, easeOut, type Pt } from './curl';
import { PageView } from './PageView';
import { useReaderSettings, THEMES } from './settings';
import { SettingsPanel } from './SettingsPanel';
import { TocPanel } from './TocPanel';

interface Pos {
  spine: number;
  page: number;
}
/** Where the reader is, independent of pagination (survives font/size changes). */
interface Loc {
  spine: number;
  frac: number;
}
interface Turn {
  dir: 'fwd' | 'back';
  upper: Pos;
  under: Pos;
  corner: Pt;
}

const posKey = (p: Pos) => `${p.spine}:${p.page}`;
const TAP_ZONE = 0.3;

interface ReaderProps {
  book: Book;
  initialLoc?: Loc;
  /** Called (debounced) as the reading position changes. */
  onProgress?: (loc: Loc, progress: number, atEnd: boolean) => void;
  onClose: () => void;
}

export default function Reader({ book, initialLoc, onProgress, onClose }: ReaderProps) {
  const [settings, updateSettings] = useReaderSettings();
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = viewportRef.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Single page: full width in portrait; a book-shaped page in landscape.
  const pageW = size.w <= 900 ? size.w : Math.min(size.w, Math.round(size.h * 0.78));
  const layout = useMemo<PageLayout | null>(
    () => (size.w ? computeLayout(pageW, size.h, settings) : null),
    [pageW, size.h, size.w, settings],
  );

  // ---- Chapter cache (reset whenever pagination changes) ----
  const cache = useRef({ key: '', map: new Map<number, ChapterLayout>(), pending: new Map<number, Promise<ChapterLayout>>() });
  if (layout && cache.current.key !== layout.key) {
    cache.current = { key: layout.key, map: new Map(), pending: new Map() };
  }
  const [, setVersion] = useState(0);
  const ensure = useCallback(
    (i: number): Promise<ChapterLayout> | null => {
      if (!layout || i < 0 || i >= book.spine.length) return null;
      const c = cache.current;
      const hit = c.map.get(i);
      if (hit) return Promise.resolve(hit);
      if (!c.pending.has(i)) {
        const key = c.key;
        c.pending.set(
          i,
          book
            .loadChapter(i)
            .then((html) => measureChapter(html, layout, settings))
            .then((cl) => {
              if (cache.current.key === key) {
                cache.current.map.set(i, cl);
                setVersion((v) => v + 1);
              }
              return cl;
            }),
        );
      }
      return c.pending.get(i)!;
    },
    [book, layout, settings],
  );
  const chapter = (i: number) => cache.current.map.get(i);

  // ---- Position ----
  const [loc, setLoc] = useState<Loc>(() =>
    initialLoc && initialLoc.spine < book.spine.length ? initialLoc : { spine: 0, frac: 0 },
  );

  const cur = chapter(loc.spine);
  const page = cur ? Math.min(cur.pages - 1, Math.max(0, Math.round(loc.frac * cur.pages))) : 0;
  const curPos: Pos = { spine: loc.spine, page };
  const posToLoc = (p: Pos): Loc => ({ spine: p.spine, frac: p.page / (chapter(p.spine)?.pages ?? 1) });

  useEffect(() => {
    ensure(loc.spine);
    ensure(loc.spine + 1);
    ensure(loc.spine - 1);
  }, [ensure, loc.spine]);

  const nextPos: Pos | null = !cur
    ? null
    : page + 1 < cur.pages
      ? { spine: loc.spine, page: page + 1 }
      : chapter(loc.spine + 1)
        ? { spine: loc.spine + 1, page: 0 }
        : null;
  const prevChapter = chapter(loc.spine - 1);
  const prevPos: Pos | null = !cur
    ? null
    : page > 0
      ? { spine: loc.spine, page: page - 1 }
      : prevChapter
        ? { spine: loc.spine - 1, page: prevChapter.pages - 1 }
        : null;

  // ---- Chrome & panels ----
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<'none' | 'toc' | 'settings'>('none');

  // ---- Page turning ----
  const [turn, setTurn] = useState<Turn | null>(null);
  const turnRef = useRef<Turn | null>(null);
  turnRef.current = turn;
  const busy = useRef(false);
  const pendingStart = useRef<{ p: Pt; then?: () => void } | null>(null);
  const flapRef = useRef<HTMLDivElement>(null);
  const flapShadeRef = useRef<HTMLDivElement>(null);
  const castRef = useRef<HTMLDivElement>(null);

  const upperEl = () =>
    turnRef.current ? stageRef.current?.querySelector<HTMLElement>(`[data-key="${posKey(turnRef.current.upper)}"]`) : null;

  /** Draw the turning page with its corner at P. */
  const applyP = useCallback(
    (raw: Pt) => {
      const t = turnRef.current;
      const upper = upperEl();
      if (!t || !layout || !upper) return;
      const W = layout.width;
      const H = layout.height;
      if (settings.turn === 'slide') {
        const progress = Math.min(1, Math.max(0, (W - raw.x) / (2 * W)));
        upper.style.transform = `translateX(${-progress * W}px)`;
        upper.style.boxShadow = progress > 0 && progress < 1 ? '8px 0 24px rgba(0,0,0,.25)' : '';
        return;
      }
      const P = constrain(raw, t.corner, W, H);
      const g = curlGeometry(P, t.corner, W, H);
      const flap = flapRef.current;
      const shade = flapShadeRef.current;
      const cast = castRef.current;
      if (!g) {
        upper.style.clipPath = '';
        if (flap) flap.style.visibility = 'hidden';
        if (cast) cast.style.opacity = '0';
        return;
      }
      upper.style.clipPath = g.frontClip;
      const diag = Math.hypot(W, H);
      const strip = (el: HTMLElement, width: number) => {
        el.style.left = `${g.mid.x}px`;
        el.style.top = `${g.mid.y - diag}px`;
        el.style.width = `${Math.max(1, width)}px`;
        el.style.height = `${diag * 2}px`;
        el.style.transformOrigin = `0 ${diag}px`;
        el.style.transform = `rotate(${g.angleDeg}deg)`;
      };
      if (flap && shade) {
        flap.style.visibility = 'visible';
        flap.style.clipPath = g.flapClip;
        flap.style.transform = g.flapTransform;
        strip(shade, g.reach / 2);
      }
      if (cast) {
        // Shadow the turning page casts on the page beneath, strongest mid-turn.
        const t01 = g.reach / (2 * W);
        cast.style.opacity = String(Math.min(1, Math.sin(Math.PI * Math.min(1, t01)) * 1.6));
        strip(cast, Math.min(90, g.reach / 3 + 10));
      }
    },
    [layout, settings.turn],
  );

  useLayoutEffect(() => {
    if (turn && pendingStart.current) {
      const { p, then } = pendingStart.current;
      pendingStart.current = null;
      applyP(p);
      then?.();
    }
    if (!turn) {
      stageRef.current?.querySelectorAll<HTMLElement>('.page-view').forEach((el) => {
        el.style.clipPath = '';
        el.style.transform = '';
        el.style.boxShadow = '';
      });
    }
  }, [turn, applyP]);

  const animate = (from: Pt, to: Pt, ms: number, lift: number, done: () => void) => {
    busy.current = true;
    const start = performance.now();
    const ease = lift ? easeInOut : easeOut;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const e = ease(t);
      applyP({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - Math.sin(Math.PI * e) * lift });
      if (t < 1) requestAnimationFrame(step);
      else {
        busy.current = false;
        done();
      }
    };
    requestAnimationFrame(step);
  };

  const finish = (complete: boolean) => {
    const t = turnRef.current;
    if (t && complete) setLoc(posToLoc(t.dir === 'fwd' ? t.under : t.upper));
    setTurn(null);
  };

  /** Begin a turn; calls `then` once the turning page is on screen. */
  const beginTurn = (dir: 'fwd' | 'back', cornerY: number, then?: () => void): boolean => {
    if (!layout || busy.current || turnRef.current) return false;
    const target = dir === 'fwd' ? nextPos : prevPos;
    if (!target) return false;
    const corner = { x: layout.width, y: cornerY };
    const startP = dir === 'fwd' ? corner : { x: -layout.width, y: cornerY };
    pendingStart.current = { p: startP, then };
    setTurn(dir === 'fwd' ? { dir, upper: curPos, under: target, corner } : { dir, upper: target, under: curPos, corner });
    return true;
  };

  const turnPage = (dir: 'fwd' | 'back') => {
    if (!layout) return;
    setChrome(false);
    if (settings.turn === 'none') {
      const target = dir === 'fwd' ? nextPos : prevPos;
      if (target && !busy.current) setLoc(posToLoc(target));
      return;
    }
    const W = layout.width;
    const H = layout.height;
    const C = { x: W, y: H };
    const away = { x: -W, y: H };
    const slide = settings.turn === 'slide';
    beginTurn(dir, H, () => {
      if (dir === 'fwd') animate(C, away, slide ? 280 : 620, slide ? 0 : H * 0.22, () => finish(true));
      else animate(away, C, slide ? 280 : 620, slide ? 0 : H * 0.22, () => finish(true));
    });
  };

  // ---- Gestures ----
  const gesture = useRef<{
    x: number;
    y: number;
    lastX: number;
    lastT: number;
    vx: number;
    dragging: boolean;
    blocked: boolean;
    target: EventTarget | null;
    P: Pt | null;
  } | null>(null);

  const stageXY = (e: React.PointerEvent) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (panel !== 'none' || busy.current || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    gesture.current = {
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastT: e.timeStamp,
      vx: 0,
      dragging: false,
      blocked: false,
      target: e.target,
      P: null,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !layout || g.blocked) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const dt = Math.max(1, e.timeStamp - g.lastT);
    g.vx = (e.clientX - g.lastX) / dt;
    g.lastX = e.clientX;
    g.lastT = e.timeStamp;

    if (!g.dragging) {
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy)) return;
      if (settings.turn === 'none') {
        g.blocked = true;
        turnPage(dx < 0 ? 'fwd' : 'back');
        return;
      }
      const startY = g.y - stageRef.current!.getBoundingClientRect().top;
      const ok = beginTurn(dx < 0 ? 'fwd' : 'back', startY > layout.height / 2 ? layout.height : 0);
      if (!ok) {
        g.blocked = true;
        return;
      }
      g.dragging = true;
      setChrome(false);
    }
    const t = turnRef.current;
    if (!t) return;
    const W = layout.width;
    // Twice the finger travel, so the fold line (halfway between corner and P) tracks the finger.
    const baseX = t.dir === 'fwd' ? W : -W;
    const startY = g.y - stageRef.current!.getBoundingClientRect().top;
    g.P = { x: baseX + 2 * dx, y: t.corner.y + (stageXY(e).y - startY) * 0.6 };
    if (pendingStart.current) pendingStart.current.p = g.P;
    else applyP(g.P);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || !layout) return;
    const W = layout.width;
    if (g.dragging) {
      const t = turnRef.current;
      if (!t) return;
      const P = g.P ?? (t.dir === 'fwd' ? t.corner : { x: -W, y: t.corner.y });
      const progress = t.dir === 'fwd' ? (W - P.x) / (2 * W) : (P.x + W) / (2 * W);
      const flick = t.dir === 'fwd' ? g.vx < -0.4 : g.vx > 0.4;
      const complete = progress > 0.3 || flick;
      const away = { x: -W, y: t.corner.y };
      const target = (t.dir === 'fwd') === complete ? away : t.corner;
      const ms = 160 + 360 * (Math.hypot(target.x - P.x, target.y - P.y) / (2 * W));
      animate(P, target, ms, 0, () => finish(complete));
      return;
    }
    if (g.blocked) return;
    // Tap
    const link = (g.target as HTMLElement | null)?.closest?.('a[href]');
    if (link) {
      const href = link.getAttribute('href')!;
      const m = href.match(/^#folio:(-?\d+):(.*)$/);
      if (m) goTo(Number(m[1]), m[2] || undefined);
      else if (/^https?:/.test(href)) window.open(href, '_blank', 'noopener');
      return;
    }
    const vw = viewportRef.current!.clientWidth;
    const x = e.clientX - viewportRef.current!.getBoundingClientRect().left;
    if (x > vw * (1 - TAP_ZONE)) turnPage('fwd');
    else if (x < vw * TAP_ZONE) turnPage('back');
    else setChrome((c) => !c);
  };

  // ---- Navigation ----
  const goTo = useCallback(
    async (spine: number, fragment?: string) => {
      if (spine < 0) return;
      setPanel('none');
      setChrome(false);
      const cl = await ensure(spine);
      if (!cl) return;
      const p = fragment ? (cl.anchors[fragment] ?? 0) : 0;
      setLoc({ spine, frac: p / cl.pages });
    },
    [ensure],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (panel !== 'none') {
        if (e.key === 'Escape') setPanel('none');
        return;
      }
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') turnPage('fwd');
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') turnPage('back');
      else if (e.key === 'Escape') onClose();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- Derived display info ----
  const runningHead = (spine: number) => findChapterLabel(book.toc, spine) ?? book.title;
  const totalSize = book.spine.reduce((s, x) => s + x.size, 0);
  const doneSize = book.spine.slice(0, loc.spine).reduce((s, x) => s + x.size, 0) + book.spine[loc.spine].size * loc.frac;
  const percent = Math.round((doneSize / totalSize) * 100);
  const pagesLeft = cur ? cur.pages - page - 1 : 0;
  const atEnd = !!cur && loc.spine === book.spine.length - 1 && page === cur.pages - 1;

  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const latest = useRef<[Loc, number, boolean] | null>(null);
  useEffect(() => {
    if (!cur) return;
    latest.current = [loc, atEnd ? 1 : doneSize / totalSize, atEnd];
    const t = setTimeout(() => {
      if (latest.current) onProgressRef.current?.(...latest.current);
      latest.current = null;
    }, 400);
    return () => clearTimeout(t);
  }, [loc, cur, atEnd, doneSize, totalSize]);
  // Save straight away when the book is closed.
  useEffect(
    () => () => {
      if (latest.current) onProgressRef.current?.(...latest.current);
    },
    [],
  );

  const views: { pos: Pos; role: 'current' | 'upper' | 'under' | 'hidden' }[] = [];
  const add = (pos: Pos | null, role: (typeof views)[number]['role']) => {
    if (pos && chapter(pos.spine) && !views.some((v) => posKey(v.pos) === posKey(pos))) views.push({ pos, role });
  };
  if (turn) {
    add(turn.upper, 'upper');
    add(turn.under, 'under');
  } else {
    add(curPos, 'current');
  }
  add(prevPos, 'hidden');
  add(nextPos, 'hidden');
  add(curPos, 'hidden');

  const theme = THEMES[settings.theme];
  const flapChapter = turn && chapter(turn.upper.spine);

  return (
    <div
      className={`reader theme-${settings.theme}`}
      style={{ ...(layout ? bookStyle(layout, settings) : {}), background: theme.chrome, color: theme.ink }}
    >
      <div
        ref={viewportRef}
        className="reader-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {layout && (
          <div ref={stageRef} className="stage" style={{ width: layout.width, height: layout.height }}>
            {views.map(({ pos, role }) => (
              <PageView
                key={posKey(pos)}
                dataKey={posKey(pos)}
                chapter={chapter(pos.spine)!}
                page={pos.page}
                layout={layout}
                runningHead={runningHead(pos.spine)}
                role={role}
              />
            ))}
            {turn && settings.turn === 'curl' && (
              <>
                <div ref={castRef} className="cast-shadow" />
                {flapChapter && (
                  <div className="flap-wrap">
                    <div ref={flapRef} className="flap">
                      <PageView
                        dataKey="flap"
                        chapter={flapChapter}
                        page={turn.upper.page}
                        layout={layout}
                        runningHead={runningHead(turn.upper.spine)}
                        role="current"
                      />
                      <div className="flap-paper" />
                      <div ref={flapShadeRef} className="flap-shade" />
                    </div>
                  </div>
                )}
              </>
            )}
            {!cur && <div className="loading">Opening…</div>}
          </div>
        )}
      </div>

      <header className={`reader-bar top ${chrome ? 'shown' : ''}`}>
        <button className="bar-btn" onClick={onClose} aria-label="Back to library">
          ‹ Library
        </button>
        <div className="bar-title">{book.title}</div>
        <div className="bar-actions">
          <button className="bar-btn" onClick={() => setPanel('toc')} aria-label="Contents">
            ☰
          </button>
          <button className="bar-btn aa" onClick={() => setPanel('settings')} aria-label="Appearance">
            <span>A</span>A
          </button>
        </div>
      </header>

      <footer className={`reader-bar bottom ${chrome ? 'shown' : ''}`}>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <div className="progress-text">
          {cur ? (pagesLeft === 0 ? 'Last page in chapter' : `${pagesLeft} page${pagesLeft === 1 ? '' : 's'} left in chapter`) : ''}
          <span>{percent}%</span>
        </div>
      </footer>

      {panel !== 'none' && <div className="scrim" onClick={() => setPanel('none')} />}
      {panel === 'toc' && <TocPanel book={book} current={loc.spine} onPick={(i) => goTo(i.spineIndex, i.fragment)} />}
      {panel === 'settings' && <SettingsPanel settings={settings} update={updateSettings} />}
    </div>
  );
}

function findChapterLabel(items: TocItem[], spine: number): string | undefined {
  let best: string | undefined;
  const walk = (list: TocItem[]) => {
    for (const it of list) {
      if (it.spineIndex === spine && !best) best = it.label;
      walk(it.children);
    }
  };
  walk(items);
  return best;
}
