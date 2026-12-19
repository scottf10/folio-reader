import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Book } from '../epub/parse';
import { holdPdfRendering } from '../epub/pdf';
import {
  addBookmark,
  addHighlight,
  db,
  deleteAnnotation,
  updateAnnotation,
  type AnnotationRecord,
  type HighlightColor,
} from '../library/db';
import { bookStyle, computeLayout, countPages, measureChapter, pageForOffset, type ChapterLayout, type PageLayout } from './layout';
import { findChapterLabel } from '../epub/toc';
import { decorate, fullText, htmlText, indexText, offsetOf, rangeFor, wordAt } from './text';
import { NoteEditor, SelectionLayer, SelectionMenu, type Rect } from './Selection';
import { annotationsMarkdown, shareMarkdown } from './exportNotes';
import { isNative, onBack, setBarsForBackground, setImmersive, shareText } from '../native';
import { bookLang, canTranslate, langNative, translateChapter, type Lang } from '../translate/translator';
import { QuickTranslate } from '../translate/QuickTranslate';
import { detectBookLang, detectLang, knownBookLang } from '../translate/detect';
import { useGemini } from '../ai/gemini';
import { AskSheet, type AskContext } from '../ai/AskSheet';
import { BookTranslatePanel, stopBookTranslation } from '../translate/BookTranslatePanel';
import { constrain, curlGeometry, easeInOut, easeOut, type Pt } from './curl';
import { PageView } from './PageView';
import { useReaderSettings, THEMES } from './settings';
import { SettingsPanel } from './SettingsPanel';
import { TocPanel } from './TocPanel';
import { Narrator, type NarratorState, type StoredVoice } from '../tts/narrator';
import { voicesUsed } from '../tts/cache';
import { engineInfo, getPrefs, setPrefs, type EngineId } from '../tts/prefs';
import { SkipIcon } from '../audio/SkipIcon';
import { pause as pauseAudiobook } from '../audio/player';
import { NarrationDialog } from '../tts/NarrationDialog';
import { logEvent, trail } from '../diag/log';

interface Pos {
  spine: number;
  page: number;
}
/** Where the reader is, independent of pagination (survives font/size changes). */
interface Loc {
  spine: number;
  frac: number;
  /** Character offset of the page start; preferred over frac when present */
  offset?: number;
}
interface Sel {
  spine: number;
  start: number;
  end: number;
  /** Set when the selection is an existing highlight being edited */
  editId?: string;
}
interface Turn {
  dir: 'fwd' | 'back';
  upper: Pos;
  under: Pos;
  corner: Pt;
}

const posKey = (p: Pos) => `${p.spine}:${p.page}`;
/** How long a page turned to by Read Aloud stays up before the next turn (ms) */
const FOLLOW_DWELL = 1100;
/**
 * React key for a page on the stage. Each page holds its whole chapter, shifted to one page, so
 * the pages of a chapter share six slots: after a turn, the page that went out of use is
 * reused for the new next page by shifting it, instead of building the chapter again.
 */
const viewKey = (p: Pos) => `${p.spine}:${((p.page % 6) + 6) % 6}`;
/**
 * First page of the PDF spread holding page `s`. As in a printed book, the cover sits alone on
 * the right, then pages pair up as 2–3, 4–5, … (spine indexes 1–2, 3–4, …).
 */
const spreadStart = (s: number) => (s <= 0 ? 0 : s % 2 ? s : s - 1);
/** First page of the spread after the one starting at `s`, and before it. */
const spreadNext = (s: number) => (s === 0 ? 1 : s + 2);
const spreadPrev = (s: number) => (s <= 1 ? 0 : s - 2);
const TAP_ZONE = 0.3;

/** One smooth bar per line of text (a line's rectangles can come back in several pieces). */
function mergeLines(parts: Rect[]): Rect[] {
  const lines: Rect[] = [];
  for (const r of [...parts].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const l = lines.find((x) => Math.abs(x.y + x.h / 2 - (r.y + r.h / 2)) < Math.min(x.h, r.h) / 2 && r.x <= x.x + x.w + 40 && r.x + r.w >= x.x - 40);
    if (!l) lines.push({ ...r });
    else {
      const right = Math.max(l.x + l.w, r.x + r.w);
      const bottom = Math.max(l.y + l.h, r.y + r.h);
      l.x = Math.min(l.x, r.x);
      l.y = Math.min(l.y, r.y);
      l.w = right - l.x;
      l.h = bottom - l.y;
    }
  }
  return lines;
}

/** The sentence around a character offset, as [start, end) without trailing spaces. */
function sentenceAround(text: string, off: number): [number, number] {
  const re = /[.!?…]+["'”’)\]]*\s+|\n+/g;
  let a = 0;
  let b = text.length;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (end <= off) a = end;
    else {
      b = end;
      break;
    }
  }
  while (b > a && /\s/.test(text[b - 1])) b--;
  return [a, b];
}
/** How far a finger must move sideways before a touch counts as a drag, not a tap (CSS px) */
const DRAG_SLOP = 24;
/** A drag shorter and quicker than this turns the page like a tap */
const QUICK_MS = 500;
const QUICK_PX = 60;

interface ReaderProps {
  book: Book;
  bookId: string;
  initialLoc?: Loc;
  /** Called (debounced) as the reading position changes. */
  onProgress?: (loc: Loc, progress: number, atEnd: boolean) => void;
  onClose: () => void;
  /** Start Read Aloud once the book is showing */
  listen?: boolean;
}

export default function Reader({ book, bookId, initialLoc, onProgress, onClose, listen }: ReaderProps) {
  const [settings, updateSettings] = useReaderSettings();
  useEffect(() => {
    trail(`opened “${book.title}” (${book.spine.length} chapters${book.fixedLayout ? ', PDF' : ''})`);
    return () => trail('closed the book');
  }, [book]);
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
  // Two pages side by side when a tablet is held sideways (and both pages stay a readable width).
  const spreadW = Math.min(Math.floor(size.w / 2), Math.round(size.h * 0.75));
  const fixed = book.fixedLayout;
  const spread = settings.spread && size.w > size.h && spreadW >= 330;
  /** PDF in landscape: two consecutive PDF pages (each its own "chapter") side by side. */
  const fixedSpread = spread && fixed;
  const pageW = spread ? spreadW : size.w <= 900 ? size.w : Math.min(size.w, Math.round(size.h * 0.78));
  /** Pages per screen */
  const step = spread ? 2 : 1;
  const layout = useMemo<PageLayout | null>(
    () => (size.w ? computeLayout(pageW, size.h, settings, fixed) : null),
    [pageW, size.h, size.w, settings, fixed],
  );

  // ---- Reading in another language ----
  // The book's language: from its text (worked out once per book, in the background), else its
  // own setting; books that say nothing are treated as English. null: not English/Spanish/Portuguese.
  const [detected, setDetected] = useState<Lang | null>(() => knownBookLang(bookId, book));
  useEffect(() => {
    let live = true;
    detectBookLang(bookId, book).then((l) => live && l && setDetected(l));
    return () => {
      live = false;
    };
  }, [bookId, book]);
  const docLang: Lang | null = detected ?? (book.language ? null : 'en');
  // The language to translate from on this device; null if we can't translate it.
  const srcLang: Lang | null = canTranslate ? docLang : null;
  /** Whole-book translation needs reflowable text; PDFs get passage translation only. */
  const bookSrcLang = fixed ? null : srcLang;
  const readInKey = `folio.readIn.${bookId}`;
  const [viewLang, setViewLangState] = useState<Lang | null>(() => {
    const l = localStorage.getItem(readInKey) as Lang | null;
    return bookSrcLang && l && l !== bookSrcLang ? l : null;
  });
  const [trProgress, setTrProgress] = useState<{ spine: number; done: number; total: number } | null>(null);
  useEffect(() => () => stopBookTranslation(), []);

  // ---- Chapter cache (reset whenever pagination or the reading language changes) ----
  const cacheKey = layout ? `${layout.key}|${viewLang ?? ''}` : '';
  const cache = useRef({ key: '', map: new Map<number, ChapterLayout>(), pending: new Map<number, Promise<ChapterLayout>>() });
  if (layout && cache.current.key !== cacheKey) {
    cache.current = { key: cacheKey, map: new Map(), pending: new Map() };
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
            .then((html) =>
              viewLang && srcLang
                ? translateChapter(bookId, i, html, srcLang, viewLang, (done, total) =>
                    setTrProgress(done < total ? { spine: i, done, total } : null),
                  ).catch((e) => {
                    setTrProgress(null);
                    setToast(`Couldn’t translate: ${e instanceof Error ? e.message : String(e)}`);
                    setViewLang(null);
                    return html;
                  })
                : html,
            )
            .then((html) => {
              const t0 = performance.now();
              return measureChapter(html, layout, settings).then((cl) => {
                const ms = performance.now() - t0;
                trail(`laid out chapter ${i + 1}: ${cl.pages} pages, ${(html.length / 1024).toFixed(0)} KB, ${ms.toFixed(0)} ms`);
                if (ms > 3000) logEvent('warning', `Chapter ${i + 1} took ${(ms / 1000).toFixed(1)} s to lay out (${cl.pages} pages, ${(html.length / 1024).toFixed(0)} KB).`);
                return cl;
              });
            })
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book, layout, settings, viewLang, srcLang],
  );
  const chapter = (i: number) => cache.current.map.get(i);

  // ---- Position ----
  const [loc, setLoc] = useState<Loc>(() => {
    const l = initialLoc && initialLoc.spine < book.spine.length ? initialLoc : { spine: 0, frac: 0 };
    // Character offsets belong to the original text; in a translation, go by position in the chapter.
    return viewLang ? { spine: l.spine, frac: l.frac } : l;
  });
  /** Switch between the original and a translation, keeping roughly the same place. */
  const viewLangRef = useRef(viewLang);
  viewLangRef.current = viewLang;
  const setViewLang = useCallback(
    (l: Lang | null) => {
      if (viewLangRef.current === l) return;
      viewLangRef.current = l;
      if (l) localStorage.setItem(readInKey, l);
      else localStorage.removeItem(readInKey);
      setLoc((p) => ({ spine: p.spine, frac: p.frac }));
      setViewLangState(l);
    },
    [readInKey],
  );
  // Once the book's language is known, "reading in" that same language means reading the original.
  useEffect(() => {
    if (viewLang && viewLang === bookSrcLang) setViewLang(null);
  }, [viewLang, bookSrcLang, setViewLang]);

  /** First page of the screen (in a PDF spread, see spreadStart) */
  const viewSpine = fixedSpread ? spreadStart(loc.spine) : loc.spine;
  const hasSpine = (i: number) => i >= 0 && i < book.spine.length;
  /** A PDF spread is ready once both of its pages are. */
  const screenReady = (i: number) => !!chapter(i) && (!fixedSpread || i === 0 || !hasSpine(i + 1) || !!chapter(i + 1));
  const cur = screenReady(viewSpine) ? chapter(viewSpine) : undefined;
  const rawPage = !cur
    ? 0
    : loc.offset != null
      ? pageForOffset(cur, loc.offset, Math.round(loc.frac * cur.pages))
      : Math.min(cur.pages - 1, Math.max(0, Math.round(loc.frac * cur.pages)));
  // In a spread, `page` is the left-hand page.
  const page = fixedSpread ? 0 : rawPage - (rawPage % step);
  /** First page of the last screen of a chapter */
  const lastScreen = (cl: ChapterLayout) => cl.pages - 1 - ((cl.pages - 1) % step);
  const curPos: Pos = { spine: viewSpine, page };
  const posToLoc = (p: Pos): Loc => {
    const cl = chapter(p.spine);
    return { spine: p.spine, frac: p.page / (cl?.pages ?? 1), offset: cl?.pageStarts[p.page] };
  };

  useEffect(() => {
    // PDF pages are images, so only keep the pages near the reader (the renderer recycles older ones).
    if (fixed) {
      const c = cache.current;
      for (const m of [c.map, c.pending]) for (const i of [...m.keys()]) if (Math.abs(i - loc.spine) > 4) m.delete(i);
    }
    ensure(loc.spine);
    ensure(loc.spine + 1);
    ensure(loc.spine - 1);
    if (fixedSpread) {
      // This spread's other page, and both pages of the spreads either side.
      const v = spreadStart(loc.spine);
      for (const i of [v, v + 1, v + 2, v + 3, v - 1, v - 2]) ensure(i);
    }
  }, [ensure, loc.spine, fixed, fixedSpread]);

  const nextPos: Pos | null = !cur
    ? null
    : fixedSpread
      ? hasSpine(spreadNext(viewSpine)) && screenReady(spreadNext(viewSpine))
        ? { spine: spreadNext(viewSpine), page: 0 }
        : null
      : page + step < cur.pages
      ? { spine: loc.spine, page: page + step }
      : chapter(loc.spine + 1)
        ? { spine: loc.spine + 1, page: 0 }
        : null;
  const prevChapter = chapter(loc.spine - 1);
  const prevPos: Pos | null = !cur
    ? null
    : fixedSpread
      ? viewSpine > 0 && screenReady(spreadPrev(viewSpine))
        ? { spine: spreadPrev(viewSpine), page: 0 }
        : null
      : page > 0
      ? { spine: loc.spine, page: page - step }
      : prevChapter
        ? { spine: loc.spine - 1, page: lastScreen(prevChapter) }
        : null;

  // ---- Chrome & panels ----
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<'none' | 'toc' | 'settings' | 'translate'>('none');
  /** Quick translation card: the passage, and where it was on screen */
  const [translating, setTranslating] = useState<{ text: string; rects: Rect[] } | null>(null);
  const { key: aiKey } = useGemini();
  /** The book's language for the built-in translator (null if it doesn't know it) */
  /** A passage's language: its own words when they say clearly (a Spanish quote in an English book), else the book's. */
  const passageLang = (text: string): Lang | null => detectLang(text) ?? docLang;
  /** Asking AI about a passage: what's sent, and the highlight the answer can be saved to */
  const [asking, setAsking] = useState<{ context: AskContext; sel?: Sel } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    if (/couldn|can.t|failed|error|stopped|not supported|didn.t/i.test(toast)) logEvent('warning', `Reader: ${toast}`);
    const t = setTimeout(() => setToast(null), toast.startsWith('Tip') ? 6000 : 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // ---- Highlights & bookmarks ----
  const annotations = useLiveQuery(
    () => db.annotations.where('bookId').equals(bookId).toArray(),
    [bookId],
    [] as AnnotationRecord[],
  );
  const highlightsBySpine = useMemo(() => {
    const m = new Map<number, AnnotationRecord[]>();
    for (const a of annotations) if (a.kind === 'highlight') m.set(a.spine, [...(m.get(a.spine) ?? []), a]);
    return m;
  }, [annotations]);
  const bookmarks = useMemo(() => annotations.filter((a) => a.kind === 'bookmark'), [annotations]);

  const decoCache = useRef(new Map<number, { base: string; sig: string; out: string }>());
  const htmlFor = (spine: number) => {
    const base = chapter(spine)!.html;
    if (viewLang) return base; // highlights belong to the original text
    const hs = highlightsBySpine.get(spine) ?? [];
    const sig = hs.map((h) => `${h.id}:${h.start}:${h.end}:${h.color}:${h.style}:${h.note ? 1 : 0}`).join('|');
    const hit = decoCache.current.get(spine);
    if (hit && hit.base === base && hit.sig === sig) return hit.out;
    const out = decorate(
      base,
      hs.map((h) => ({
        id: h.id,
        start: h.start,
        end: h.end,
        className: `hl hl-${h.color ?? 'yellow'}${h.style === 'underline' ? ' ul' : ''}${h.note ? ' has-note' : ''}`,
      })),
    );
    decoCache.current.set(spine, { base, sig, out });
    return out;
  };
  const pageRange = (pos: Pos): [number, number] => {
    const cl = chapter(pos.spine)!;
    if (pos.page >= cl.pages) return [Infinity, Infinity]; // blank right-hand page
    return [cl.pageStarts[pos.page], pos.page + 1 < cl.pages ? cl.pageStarts[pos.page + 1] : Infinity];
  };
  /** Pages on screen for a position: one, or two in a spread. */
  const pagesAt = (pos: Pos): Pos[] =>
    !spread
      ? [pos]
      : fixedSpread
        ? pos.spine === 0
          ? [{ spine: -1, page: 0 }, pos] // empty left page beside the cover
          : [pos, { spine: pos.spine + 1, page: 0 }]
        : [pos, { spine: pos.spine, page: pos.page + 1 }];
  const bookmarksOnScreen = (pos: Pos) => pagesAt(pos).flatMap(bookmarksOn);
  const bookmarksOn = (pos: Pos) => {
    if (!chapter(pos.spine) || viewLang) return [];
    if (fixedSpread && !hasSpine(pos.spine)) return [];
    const [s, e] = pageRange(pos);
    return bookmarks.filter((b) => b.spine === pos.spine && b.start >= s && b.start < e);
  };

  /** Text roots of the pages on screen (each holds the whole chapter, shifted to its page). */
  const screenRoots = () =>
    pagesAt(curPos)
      .map((p) => ({
        spine: p.spine,
        root: stageRef.current?.querySelector<HTMLElement>(`[data-key="${posKey(p)}"]:not(.blank) .book-columns`),
      }))
      .filter((r): r is { spine: number; root: HTMLElement } => !!r.root);
  /** Text roots on screen showing chapter `spine` (in a PDF spread, each page is its own chapter). */
  const rootsFor = (spine: number) => screenRoots().filter((r) => r.spine === spine).map((r) => r.root);
  const rootFor = (spine: number) => rootsFor(spine)[0] ?? null;
  /** Text between two offsets of chapter `spine`, read from the page on screen. */
  const textIn = (spine: number) => (start: number, end: number) => {
    const root = rootFor(spine);
    if (!root) return '';
    return rangeFor(indexText(root), start, end)?.toString().replace(/\s+/g, ' ').trim() ?? '';
  };

  const toggleBookmark = async () => {
    if (!cur) return;
    const existing = bookmarksOnScreen(curPos);
    if (existing.length) {
      await Promise.all(existing.map((b) => deleteAnnotation(b.id)));
      setToast('Bookmark removed');
      return;
    }
    const [s] = pageRange(curPos);
    const root = rootFor(curPos.spine);
    const total = root ? indexText(root).total : s;
    await addBookmark(bookId, curPos.spine, s, textIn(curPos.spine)(s, Math.min(total, s + 220)).slice(0, 140));
    setToast('Page bookmarked');
  };

  const [sel, setSel] = useState<Sel | null>(null);
  const [selDone, setSelDone] = useState(false);
  const [selRects, setSelRects] = useState<Rect[]>([]);
  const [noteFor, setNoteFor] = useState<{ sel?: Sel; annotation?: AnnotationRecord; quote: string; initial: string } | null>(
    null,
  );
  const clearSel = () => {
    setSel(null);
    setSelDone(false);
  };
  useEffect(clearSel, [loc]);

  // First book opened: a one-time tip on how to highlight.
  useEffect(() => {
    if (localStorage.getItem('folio.tip.highlight')) return;
    const t = setTimeout(() => {
      localStorage.setItem('folio.tip.highlight', '1');
      setToast(
        matchMedia('(pointer: fine)').matches
          ? 'Tip: drag across text (or double-click a word) to highlight it'
          : 'Tip: press and hold a word to highlight it',
      );
    }, 1500);
    return () => clearTimeout(t);
  }, []);

  // Android: full-screen while reading; status bar back with the toolbars.
  useEffect(() => setImmersive(!chrome && panel === 'none' && !noteFor && !asking), [chrome, panel, noteFor, asking]);
  useEffect(() => setBarsForBackground(['dusk', 'night', 'black'].includes(settings.theme)), [settings.theme]);
  useEffect(() => () => setImmersive(false), []);
  // Android Back: close the innermost thing first, then the book.
  useEffect(() =>
    onBack(() => {
      if (noteFor) setNoteFor(null);
      else if (asking) setAsking(null);
      else if (translating) setTranslating(null);
      else if (sel) clearSel();
      else if (panel !== 'none') setPanel('none');
      else if (narrator.current && tts) stopReading();
      else onClose();
      return true;
    }),
  );

  // Selection rectangles, measured from the text of the page on screen.
  useLayoutEffect(() => {
    const roots = sel ? rootsFor(sel.spine) : [];
    if (!sel || !roots.length) {
      setSelRects([]);
      return;
    }
    // A selection can run from the left page onto the right one: each page contributes
    // the rectangles that fall inside its own window.
    const rects: Rect[] = [];
    for (const root of roots) {
      const win = root.parentElement!.getBoundingClientRect();
      const idx = indexText(root);
      for (let i = 0; i < idx.nodes.length; i++) {
        const ns = idx.starts[i];
        const node = idx.nodes[i];
        if (ns + node.data.length <= sel.start || ns >= sel.end) continue;
        const r = document.createRange();
        r.setStart(node, Math.max(0, sel.start - ns));
        r.setEnd(node, Math.min(node.data.length, sel.end - ns));
        for (const c of Array.from(r.getClientRects())) {
          if (c.width < 0.5 || c.right <= win.left + 1 || c.left >= win.right - 1) continue;
          rects.push({ x: c.left, y: c.top, w: c.width, h: c.height });
        }
      }
    }
    setSelRects(rects);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, page, loc.spine, layout, annotations]);

  const lastColor = () => (localStorage.getItem('folio.hlColor') as HighlightColor) || 'yellow';
  const editing = sel?.editId ? annotations.find((a) => a.id === sel.editId) : undefined;
  const chapterLabel = (spine: number) => findChapterLabel(book.toc, spine, fixed) ?? `Section ${spine + 1}`;
  /** Highlight the selection in the last-used colour and switch the menu to the palette. */
  const highlightSelection = async () => {
    if (!sel) return;
    const id = await addHighlight(bookId, sel.spine, sel.start, sel.end, textIn(sel.spine), {
      color: lastColor(),
      style: 'highlight',
      chapter: chapterLabel(sel.spine),
    });
    setSel((s) => s && { ...s, editId: id });
  };
  const setHighlightStyle = async (fields: { color?: HighlightColor; style: 'highlight' | 'underline' }) => {
    if (!sel) return;
    if (fields.color) localStorage.setItem('folio.hlColor', fields.color);
    if (sel.editId) await updateAnnotation(sel.editId, fields);
    else {
      const id = await addHighlight(bookId, sel.spine, sel.start, sel.end, textIn(sel.spine), {
        color: fields.color ?? lastColor(),
        style: fields.style,
        chapter: chapterLabel(sel.spine),
      });
      setSel((s) => s && { ...s, editId: id });
    }
  };
  const shareQuote = async (quote: string) => {
    const text = `“${quote.trim()}”\n\n— ${book.author ? `${book.author}, ` : ''}${book.title}`;
    if (!(await shareText(text, book.title))) copyText(text, 'Copied (this browser can’t share)');
  };
  const copyText = async (text: string, done = 'Copied') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setToast(done);
  };
  const saveNote = async (note: string) => {
    const n = noteFor;
    setNoteFor(null);
    if (!n) return;
    const id = n.annotation?.id ?? n.sel?.editId;
    if (id) await updateAnnotation(id, { note: note || undefined });
    else if (n.sel && note)
      await addHighlight(bookId, n.sel.spine, n.sel.start, n.sel.end, textIn(n.sel.spine), {
        color: lastColor(),
        note,
        chapter: chapterLabel(n.sel.spine),
      });
  };
  /** Open the Ask AI sheet for the selection, with some of the text around it for context. */
  const askAbout = (s: Sel) => {
    const text = textIn(s.spine);
    const passage = (editing?.text ?? text(s.start, s.end)).trim();
    const before = text(Math.max(0, s.start - 1500), s.start);
    const after = text(s.end, s.end + 1500);
    setAsking({
      context: {
        passage,
        surrounding: `${before} [${passage}] ${after}`.trim(),
        title: book.title,
        author: book.author,
        chapter: chapterLabel(s.spine),
        language: viewLang ?? passageLang(passage) ?? book.language,
      },
      sel: viewLang ? undefined : s,
    });
    clearSel();
  };
  /** Add an answer to the passage's highlight note, highlighting the passage if it isn't yet. */
  const saveAnswer = async (s: Sel, answer: string) => {
    const existing = s.editId ? annotations.find((a) => a.id === s.editId) : undefined;
    if (existing) await updateAnnotation(existing.id, { note: existing.note ? `${existing.note}\n\n${answer}` : answer });
    else
      await addHighlight(bookId, s.spine, s.start, s.end, textIn(s.spine), {
        color: lastColor(),
        note: answer,
        chapter: chapterLabel(s.spine),
      });
    setAsking(null);
    setToast('Saved to the highlight’s note');
  };
  const markdown = () => annotationsMarkdown(book.title, book.author, annotations, chapterLabel);

  // ---- Page turning ----
  const [turn, setTurn] = useState<Turn | null>(null);
  const turnRef = useRef<Turn | null>(null);
  turnRef.current = turn;
  const busy = useRef(false);
  const pendingStart = useRef<{ p: Pt; then?: () => void } | null>(null);
  const flapRef = useRef<HTMLDivElement>(null);
  const flapShadeRef = useRef<HTMLDivElement>(null);
  const castRef = useRef<HTMLDivElement>(null);

  const upperEl = () => {
    const t = turnRef.current;
    if (!t) return null;
    const leaf = pagesAt(t.upper)[spread ? 1 : 0];
    return stageRef.current?.querySelector<HTMLElement>(`[data-key="${posKey(leaf)}"]`) ?? null;
  };

  /** Draw the turning page with its corner at P. */
  const applyP = useCallback(
    (raw: Pt) => {
      const t = turnRef.current;
      const upper = upperEl();
      if (!t || !layout || !upper) return;
      const W = layout.width;
      const H = layout.height;
      if (settings.turn === 'slide') {
        // The whole screen (one page, or both pages of a spread) slides away.
        const progress = Math.min(1, Math.max(0, (W - raw.x) / (2 * W)));
        const dist = W * step;
        stageRef.current!.querySelectorAll<HTMLElement>('.page-view.role-upper').forEach((el) => {
          el.style.transform = `translateX(${-progress * dist}px)`;
          el.style.boxShadow = progress > 0 && progress < 1 ? '8px 0 24px rgba(0,0,0,.25)' : '';
        });
        return;
      }
      const P = constrain(raw, t.corner, W, H);
      const g = curlGeometry(P, t.corner, W, H);
      const flap = flapRef.current;
      const shade = flapShadeRef.current;
      const cast = castRef.current;
      if (!g) {
        upper.style.clipPath = '';
        if (flap) flap.style.opacity = '0';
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
        flap.style.opacity = '1';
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
    [layout, settings.turn, step, spread],
  );

  // Keep background PDF page drawing out of the way while a page turns.
  const turning = !!turn;
  useEffect(() => {
    if (!fixed) return;
    holdPdfRendering(turning);
    return () => holdPdfRendering(false);
  }, [turning, fixed]);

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
      // The leaf stays laid out between turns (see leaf-space below), just out of sight.
      if (flapRef.current) flapRef.current.style.opacity = '0';
      if (castRef.current) castRef.current.style.opacity = '0';
    }
  }, [turn, applyP]);

  const animation = useRef(0);
  const animate = (from: Pt, to: Pt, ms: number, lift: number, done: () => void) => {
    busy.current = true;
    const id = ++animation.current;
    const began = performance.now();
    let ended = false;
    const end = (why?: string) => {
      if (ended || id !== animation.current) return;
      ended = true;
      clearTimeout(watchdog);
      busy.current = false;
      const took = performance.now() - began;
      if (why) logEvent('freeze', `A page turn ${why}; Folio finished it so the page wouldn’t stay stuck.`);
      else if (took > ms + 1500) logEvent('warning', `A page turn took ${(took / 1000).toFixed(1)} s (should take ${(ms / 1000).toFixed(1)} s).`);
      trail(`turned page (${took.toFixed(0)} ms)`);
      done();
    };
    // Never let a turn hold the screen: if the animation stops being drawn (or throws),
    // finish the turn anyway, so taps and the menu keep working.
    const watchdog = setTimeout(() => end('stalled (the screen stopped drawing it)'), ms + 2500);
    // The clock starts at the first frame drawn, so a slow first frame (the browser showing
    // the turning page) delays the animation instead of making it jump ahead.
    let start = -1;
    const ease = lift ? easeInOut : easeOut;
    const step = (now: number) => {
      if (ended) return;
      try {
        if (start < 0) start = now;
        const t = Math.min(1, (now - start) / ms);
        const e = ease(t);
        applyP({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - Math.sin(Math.PI * e) * lift });
        if (t < 1) requestAnimationFrame(step);
        else end();
      } catch (err) {
        end(`failed (${err instanceof Error ? err.message : String(err)})`);
      }
    };
    requestAnimationFrame(step);
  };

  const finish = (complete: boolean) => {
    const t = turnRef.current;
    if (t && complete) setLoc(posToLoc(t.dir === 'fwd' ? t.under : t.upper));
    // The turn is over now, not at the next render: a tap in between must not find a page
    // "left half-turned" (and be thrown away putting it back).
    turnRef.current = null;
    setTurn(null);
  };

  /** Begin a turn; calls `then` once the turning page is on screen. */
  const beginTurn = (dir: 'fwd' | 'back', cornerY: number, then?: () => void): boolean => {
    if (!layout || busy.current || turnRef.current) return false;
    trail(`turn ${dir === 'fwd' ? 'forward' : 'back'} from ch ${curPos.spine + 1} p ${curPos.page + 1}`);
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

  /** A page turn asked for (by a tap) while another was still animating */
  const queuedTurn = useRef<{ dir: 'fwd' | 'back'; n: number } | null>(null);
  useEffect(() => {
    if (turn || !queuedTurn.current) return;
    const { dir, n } = queuedTurn.current;
    queuedTurn.current = n > 1 ? { dir, n: n - 1 } : null;
    turnPage(dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn]);
  const lastPointer = useRef('');

  // ---- Gestures ----
  const gesture = useRef<{
    x: number;
    y: number;
    lastX: number;
    lastT: number;
    /** When the finger (or button) went down */
    t0: number;
    vx: number;
    dragging: boolean;
    blocked: boolean;
    target: EventTarget | null;
    P: Pt | null;
    /** What this gesture is doing */
    mode: 'turn' | 'select' | 'handle-start' | 'handle-end' | 'dismiss' | 'mouse';
    /** Mouse press that began over text, near the page's outer edge */
    edge?: boolean;
    /** Long-press timer */
    lp?: ReturnType<typeof setTimeout>;
    /** Word first selected by the long press, and the chapter text */
    anchor?: [number, number];
    text?: string;
    /** Finger-to-line offset when grabbing a handle */
    grabDy?: number;
    /** Chapter the selection is in (PDF spreads show two) */
    spine?: number;
  } | null>(null);

  /** Character offset under a point on the current page (only in chapter `only`, if given), or null. */
  const caretAt = (x: number, y: number, only?: number): { spine: number; off: number; root: HTMLElement } | null => {
    const found = screenRoots().filter((r) => only == null || r.spine === only);
    const roots = found.map((r) => r.root);
    if (!roots.length) return null;
    let node: Node | null = null;
    let off = 0;
    const d = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    if (d.caretPositionFromPoint) {
      const p = d.caretPositionFromPoint(x, y);
      if (p) [node, off] = [p.offsetNode, p.offset];
    } else if (d.caretRangeFromPoint) {
      const r = d.caretRangeFromPoint(x, y);
      if (r) [node, off] = [r.startContainer, r.startOffset];
    }
    const hit = node && found.find((r) => r.root.contains(node));
    if (!node || !hit) return null;
    return { spine: hit.spine, off: offsetOf(hit.root, node, off), root: hit.root };
  };
  const caretOffset = (x: number, y: number) => caretAt(x, y, gesture.current?.spine ?? sel?.spine)?.off ?? null;

  const startSelection = () => {
    const g = gesture.current;
    if (!g || g.dragging || (g.mode !== 'turn' && g.mode !== 'mouse') || turnRef.current) return;
    const hit = caretAt(g.x, g.y);
    const root = hit && rootFor(hit.spine);
    if (!hit || !root) return;
    const off = hit.off;
    const text = fullText(indexText(root));
    const [a, b] = wordAt(text, off);
    if (b <= a || !text.slice(a, b).trim()) return;
    g.mode = 'select';
    g.anchor = [a, b];
    g.text = text;
    g.spine = hit.spine;
    setSel({ spine: hit.spine, start: a, end: b });
    setSelDone(false);
    setChrome(false);
    navigator.vibrate?.(10);
  };

  const stageXY = (e: React.PointerEvent) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    lastPointer.current = e.pointerType;
    if (busy.current && turnRef.current && panel === 'none' && !noteFor && e.isPrimary) {
      // A tap on an edge while a page is still turning: turn again as soon as it lands.
      const r = viewportRef.current!.getBoundingClientRect();
      const x = e.clientX - r.left;
      const zone = e.pointerType === 'mouse' ? Math.min(r.width * TAP_ZONE, 140) : r.width * TAP_ZONE;
      const dir = x > r.width - zone ? 'fwd' : x < zone ? 'back' : null;
      if (dir) {
        const q = queuedTurn.current;
        queuedTurn.current = { dir, n: q && q.dir === dir ? Math.min(3, q.n + 1) : 1 };
      } else {
        // A tap in the middle always brings up the menu, even mid-turn.
        queuedTurn.current = null;
        setChrome(true);
      }
      return;
    }
    if (turnRef.current && !busy.current && e.isPrimary) {
      // A page left half-turned with nothing moving it (its finger was lost): put it away.
      logEvent('freeze', 'A page was left half-turned; Folio put it back.');
      gesture.current = null;
      setTurn(null);
      return;
    }
    if (panel !== 'none' || noteFor || asking || busy.current || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const g: NonNullable<typeof gesture.current> = {
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastT: e.timeStamp,
      t0: e.timeStamp,
      vx: 0,
      dragging: false,
      blocked: false,
      target: e.target,
      P: null,
      mode: 'turn',
    };
    gesture.current = g;
    const handle = (e.target as HTMLElement).closest?.('[data-handle]') as HTMLElement | null;
    if (sel && handle && selRects.length) {
      const start = handle.dataset.handle === 'start';
      const r = start ? selRects[0] : selRects[selRects.length - 1];
      g.mode = start ? 'handle-start' : 'handle-end';
      g.grabDy = r.y + r.h / 2 - e.clientY;
      setSelDone(false);
      return;
    }
    if (sel) {
      g.mode = 'dismiss';
      return;
    }
    // Mouse: dragging over text selects it, as on any web page. Dragging from near the
    // page's outer edge (or from the margins) still curls the page.
    if (e.pointerType === 'mouse') {
      const r = stageRef.current?.getBoundingClientRect();
      g.edge = !r || e.clientX < r.left + mouseEdge(r.width) || e.clientX > r.right - mouseEdge(r.width);
      if (!g.edge) g.mode = 'mouse';
      return;
    }
    if (!turnRef.current) g.lp = setTimeout(startSelection, 450);
  };

  /** Width of the strip along each outer edge where a mouse grabs the page to turn it. */
  const mouseEdge = (stageW: number) => Math.min(90, stageW * 0.12);

  /** Double-click selects a word. */
  const onDoubleClick = (e: React.MouseEvent) => {
    // Android reports two quick taps as a double-click too: word selection by double-click is for the mouse only.
    if (lastPointer.current !== 'mouse') return;
    if (sel || turnRef.current || panel !== 'none') return;
    const hit = caretAt(e.clientX, e.clientY);
    const root = hit && rootFor(hit.spine);
    if (!hit || !root) return;
    const text = fullText(indexText(root));
    const [a, b] = wordAt(text, hit.off);
    if (b <= a || !text.slice(a, b).trim()) return;
    setSel({ spine: hit.spine, start: a, end: b });
    setSelDone(true);
    setChrome(false);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !layout || g.blocked) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;

    if (g.mode === 'select' && g.anchor && g.text != null) {
      const off = caretOffset(e.clientX, e.clientY);
      if (off == null) return;
      const [a, b] = g.anchor;
      const [ws, we] = wordAt(g.text, off);
      setSel((s) => s && (off >= b ? { ...s, start: a, end: Math.max(we, off) } : off < a ? { ...s, start: Math.min(ws, off), end: b } : { ...s, start: a, end: b }));
      return;
    }
    if (g.mode === 'handle-start' || g.mode === 'handle-end') {
      const off = caretOffset(e.clientX, e.clientY + (g.grabDy ?? 0));
      if (off == null) return;
      setSel((s) =>
        !s ? s : g.mode === 'handle-start' ? (off < s.end ? { ...s, start: off } : s) : off > s.start ? { ...s, end: off } : s,
      );
      return;
    }
    if (g.mode === 'dismiss') return;
    if (g.mode === 'mouse') {
      if (Math.hypot(dx, dy) < 5) return;
      startSelection();
      if (g.mode === 'mouse') g.mode = 'turn'; // pressed on blank space: drag turns the page
      else return;
    }
    if (g.lp && Math.hypot(dx, dy) > 8) {
      clearTimeout(g.lp);
      g.lp = undefined;
    }
    const dt = Math.max(1, e.timeStamp - g.lastT);
    g.vx = (e.clientX - g.lastX) / dt;
    g.lastX = e.clientX;
    g.lastT = e.timeStamp;

    if (!g.dragging) {
      // A finger wobbles a little even in a tap: only a clear sideways move starts a drag.
      const slop = e.pointerType === 'mouse' ? 10 : DRAG_SLOP;
      if (Math.abs(dx) < slop || Math.abs(dx) < Math.abs(dy)) return;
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
    // One page: twice the finger travel, so the fold line (halfway between corner and P) tracks
    // the finger across the narrow screen. Two pages: the screen is as wide as the leaf's whole
    // journey, so the page's corner simply stays under the finger.
    const baseX = t.dir === 'fwd' ? W : -W;
    const startY = g.y - stageRef.current!.getBoundingClientRect().top;
    g.P = { x: baseX + (spread ? 1 : 2) * dx, y: t.corner.y + (stageXY(e).y - startY) * 0.6 };
    if (pendingStart.current) pendingStart.current.p = g.P;
    else applyP(g.P);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g || !layout) return;
    if (g.lp) clearTimeout(g.lp);
    if (g.mode === 'select' || g.mode === 'handle-start' || g.mode === 'handle-end') {
      setSelDone(true);
      return;
    }
    if (g.mode === 'dismiss') {
      clearSel();
      return;
    }
    const W = layout.width;
    if (g.dragging) {
      const t = turnRef.current;
      if (!t) return;
      const P = g.P ?? (t.dir === 'fwd' ? t.corner : { x: -W, y: t.corner.y });
      const progress = t.dir === 'fwd' ? (W - P.x) / (2 * W) : (P.x + W) / (2 * W);
      const flick = t.dir === 'fwd' ? g.vx < -0.4 : g.vx > 0.4;
      // A quick, short swipe is a tap that slid: turn the page the same way a tap does,
      // rather than letting the barely-lifted page fall back.
      const quick = e.timeStamp - g.t0 < QUICK_MS && Math.abs(e.clientX - g.x) < QUICK_PX;
      const complete = progress > 0.3 || flick || quick;
      const away = { x: -W, y: t.corner.y };
      const target = (t.dir === 'fwd') === complete ? away : t.corner;
      if (quick && complete && progress < 0.3) {
        const slide = settings.turn === 'slide';
        animate(P, target, slide ? 280 : 620, slide ? 0 : layout.height * 0.22, () => finish(true));
        return;
      }
      const ms = 160 + 360 * (Math.hypot(target.x - P.x, target.y - P.y) / (2 * W));
      animate(P, target, ms, 0, () => finish(complete));
      return;
    }
    if (g.blocked) return;
    // Reading aloud: a tap on a word carries on reading from there.
    if (tts && !fixed && seekToTap(e.clientX, e.clientY)) return;
    // Tap on a highlight: edit it.
    const mark = (g.target as HTMLElement | null)?.closest?.('mark.hl[data-id]') as HTMLElement | null;
    const tapped = mark && annotations.find((a) => a.id === mark.dataset.id);
    if (tapped) {
      setSel({ spine: tapped.spine, start: tapped.start, end: tapped.end, editId: tapped.id });
      setSelDone(true);
      setChrome(false);
      return;
    }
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
    const zone = e.pointerType === 'mouse' ? Math.min(vw * TAP_ZONE, 140) : vw * TAP_ZONE;
    if (x > vw - zone) turnPage('fwd');
    else if (x < zone) turnPage('back');
    else setChrome((c) => !c);
  };

  // ---- Read Aloud ----
  const narrator = useRef<Narrator | null>(null);
  const [tts, setTts] = useState<NarratorState | null>(null);
  const [ttsWord, setTtsWord] = useState<{ spine: number; start: number; end: number; sStart: number; sEnd: number } | null>(null);
  /** On screen: the sentence being read (one bar per line), the word, and whether the word moved to another line */
  const [ttsRects, setTtsRects] = useState<{ lines: Rect[]; word: Rect[]; jump: boolean }>({ lines: [], word: [], jump: false });
  const [ttsRate, setTtsRate] = useState(() => getPrefs().rate);
  const ensureRef = useRef(ensure);
  ensureRef.current = ensure;
  if (!narrator.current)
    narrator.current = new Narrator({
      bookId,
      sources: () => sourcesRef.current,
      chapterText: async (spine) => {
        if (spine >= book.spine.length) return null;
        const cl = await ensureRef.current(spine);
        if (!cl) return null;
        return htmlText(cl.html);
      },
      onWord: (spine, start, end, sStart, sEnd) => setTtsWord(start < 0 ? null : { spine, start, end, sStart, sEnd }),
      onState: (s) => setTts(s.active ? s : null),
      onNotice: (m) => setToast(m),
    });
  // Stop when the book closes, or when the text changes under it (another language). A new
  // layout (the screen turned, another text size) keeps the same text: keep reading, and bring
  // the page to the voice.
  useEffect(() => () => narrator.current?.stop(), [viewLang]);
  const layoutKey = layout?.key;
  useEffect(() => {
    followJump.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
  // The language to read in: the translation on screen, else the book's (from its text when known).
  // Each passage's own language is checked again as it's read.
  const readingLang: Lang | null = viewLang ?? detected ?? (book.language ? bookLang(book.language) : 'en');
  const startReading = () => {
    if (!cur) return;
    const [s] = pageRange(curPos);
    setChrome(false);
    pauseAudiobook();
    followJump.current = true;
    narrator.current!.start(curPos.spine, Number.isFinite(s) ? s : 0, readingLang, book.language || 'en-US');
  };
  /** Read just the selection aloud. */
  const readSelection = (s: Sel) => {
    clearSel();
    pauseAudiobook();
    followJump.current = true;
    narrator.current!.start(s.spine, s.start, readingLang, book.language || 'en-US', s.end);
  };
  const stopReading = () => narrator.current?.stop();
  const jumpVoice = (seconds: number) => {
    followJump.current = true;
    narrator.current!.jump(seconds);
  };
  // Opened with "Listen": start reading aloud from the saved place once the page is ready.
  const listenStarted = useRef(false);
  useEffect(() => {
    if (!listen || listenStarted.current || !cur) return;
    const t = setTimeout(() => {
      listenStarted.current = true;
      startReading();
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listen, cur]);
  /**
   * Voices with audio stored for this book (saved narration for the text on screen, and cache):
   * Read Aloud plays the best stored audio it finds, and the voice in Settings everywhere else.
   */
  const tracks = useLiveQuery(() => db.audioTracks.where('bookId').equals(bookId).toArray(), [bookId], []);
  const narrationHere = tracks.filter(
    (t) => t.kind === 'narration' && t.engine && t.lang && (t.edition ?? null) === (viewLang ?? null) && Object.keys(t.saved ?? {}).length,
  );
  const sourcesRef = useRef<StoredVoice[]>([]);
  sourcesRef.current = (() => {
    const out: StoredVoice[] = narrationHere.map((t) => ({ engine: t.engine as EngineId, voice: t.voice ?? '', lang: t.lang as Lang }));
    for (const v of voicesUsed(bookId))
      if (!out.some((o) => o.engine === v.engine && o.voice === v.voice && o.lang === v.lang))
        out.push({ engine: v.engine as EngineId, voice: v.voice, lang: v.lang as Lang });
    return out;
  })();
  /** Chapters with saved narration (marked in the contents) */
  const narratedSpines = new Set(narrationHere.flatMap((t) => Object.entries(t.saved ?? {}).filter(([, v]) => v.done > 0).map(([k]) => Number(k))));
  const [saveNarration, setSaveNarration] = useState(false);
  /** Feedback for a tap that moved Read Aloud: the sentence pops, and a ripple where the finger was */
  const [tapPulse, setTapPulse] = useState<{ key: number; lines: Rect[]; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!tapPulse) return;
    const t = setTimeout(() => setTapPulse(null), 1100);
    return () => clearTimeout(t);
  }, [tapPulse]);
  /** If (x, y) is on a word, read on from that word and show it. */
  const seekToTap = (x: number, y: number): boolean => {
    // The page that was tapped: in a two-page spread each page holds its own copy of the chapter.
    const hit = caretAt(x, y);
    const root = hit?.root;
    if (!hit || !root) return false;
    const idx = indexText(root);
    const text = fullText(idx);
    const [a, b] = wordAt(text, hit.off);
    if (b <= a || !text.slice(a, b).trim()) return false;
    // Only a tap on the word itself, not in the blank space beside a line.
    const r = rangeFor(idx, a, b);
    const onWord = r && Array.from(r.getClientRects()).some((c) => x >= c.left - 6 && x <= c.right + 6 && y >= c.top - 6 && y <= c.bottom + 6);
    if (!onWord) return false;
    followJump.current = true;
    narrator.current!.seekTo(hit.spine, a);
    const [sa, sb] = sentenceAround(text, a);
    const win = root.parentElement!.getBoundingClientRect();
    const parts: Rect[] = [];
    const sr = rangeFor(idx, sa, Math.max(sb, b));
    for (const c of sr ? Array.from(sr.getClientRects()) : []) {
      if (c.width < 0.5 || c.right <= win.left + 1 || c.left >= win.right - 1) continue;
      parts.push({ x: Math.max(c.left, win.left), y: c.top, w: Math.min(c.right, win.right) - Math.max(c.left, win.left), h: c.height });
    }
    setTapPulse({ key: Date.now(), lines: mergeLines(parts), x, y });
    navigator.vibrate?.(8);
    trail('Read Aloud: tapped a word to read from there');
    return true;
  };
  const RATES = [0.75, 1, 1.25, 1.5, 2];
  const cycleRate = () => {
    const r = RATES[(RATES.indexOf(ttsRate) + 1) % RATES.length] ?? 1;
    setTtsRate(r);
    setPrefs({ rate: r });
    narrator.current?.setRate(r);
  };
  /**
   * Where a chapter offset is relative to the screen at `pos`: -1 before it, 0 on it, 1 after it
   * (null if the screen isn't laid out). A screen of pictures holds no text, so any word at or
   * past its place counts as after it.
   */
  const relativeTo = (pos: Pos, spine: number, offset: number): -1 | 0 | 1 | null => {
    const shown = pagesAt(pos).filter((p) => hasSpine(p.spine) && chapter(p.spine) && p.page < chapter(p.spine)!.pages);
    if (!shown.length) return null;
    const first = shown[0];
    const last = shown[shown.length - 1];
    const a = pageRange(first)[0];
    const b = pageRange(last)[1];
    if (spine < first.spine || (spine === first.spine && offset < a)) return -1;
    if (spine > last.spine || (spine === last.spine && offset >= b)) return 1;
    return shown.some((p) => {
      if (p.spine !== spine) return false;
      const [x, y] = pageRange(p);
      return offset >= x && offset < y;
    })
      ? 0
      : 1;
  };
  /** A screen with no text on it (pictures only) */
  const screenEmpty = (pos: Pos) =>
    pagesAt(pos).every((p) => {
      if (!hasSpine(p.spine) || !chapter(p.spine) || p.page >= chapter(p.spine)!.pages) return true;
      const [x, y] = pageRange(p);
      return y <= x;
    });
  // ---- Following the voice from page to page ----
  /** The screen the last automatic turn went to, and when */
  const autoTurn = useRef<{ key: string; at: number } | null>(null);
  /** Words heard in a row from before the screen */
  const behind = useRef(0);
  /** The next word may be anywhere (Read Aloud started, a word tapped, a 15-second jump) */
  const followJump = useRef(true);
  const [followTick, setFollowTick] = useState(0);
  const followTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(followTimer.current), []);
  const recheckFollow = (ms: number) => {
    clearTimeout(followTimer.current);
    followTimer.current = setTimeout(() => setFollowTick((n) => n + 1), ms);
  };
  /** The word being read, and the one before it (a re-check after a wait isn't a new word) */
  const words = useRef<{ now: typeof ttsWord; prev: typeof ttsWord }>({ now: null, prev: null });
  useEffect(() => {
    const w = ttsWord;
    if (w && w !== words.current.now) words.current = { now: w, prev: words.current.now };
    const prev = words.current.prev;
    if (!w || !cur) return;
    const here = relativeTo(curPos, w.spine, w.start);
    if (here === null) return;
    if (here === 0) {
      behind.current = 0;
      followJump.current = false;
      return;
    }
    // A turn is still on its way: look again once it has landed.
    if (turn || busy.current) return recheckFollow(150);
    const auto = autoTurn.current;
    const placedByUs = !!auto && auto.key === posKey(curPos);
    // The reader has paged elsewhere while listening: leave them there.
    if (!followJump.current && !placedByUs && prev && relativeTo(curPos, prev.spine, prev.start) !== 0) return;
    // A page turned to by Read Aloud stays up a moment, so its turn can finish and a page of
    // pictures can be seen, before the next one turns.
    const wait = placedByUs ? FOLLOW_DWELL - (performance.now() - auto!.at) : 0;
    if (wait > 0) return recheckFollow(wait + 20);
    const jumpTo = () => {
      followJump.current = false;
      behind.current = 0;
      autoTurn.current = null;
      ensure(w.spine)?.then((cl) => {
        const pg = pageForOffset(cl, w.start);
        trail(`Read Aloud: moved to ch ${w.spine + 1} p ${pg + 1}`);
        setLoc({ spine: w.spine, frac: pg / cl.pages, offset: w.start });
      });
    };
    if (here < 0) {
      // A word from before the page: after a jump back, follow it; otherwise it's likely a stray
      // (audio clocks can wobble as a page turns), so only follow if the voice stays there.
      if (followJump.current || ++behind.current >= 3) jumpTo();
      return;
    }
    behind.current = 0;
    const next = nextPos;
    const ahead = next ? relativeTo(next, w.spine, w.start) : null;
    // Screens from the next one to the word's (same chapter): a few behind is caught up by turning.
    const nextCl = next && !fixedSpread && next.spine === w.spine ? chapter(next.spine) : undefined;
    const lag = nextCl ? Math.floor(pageForOffset(nextCl, w.start) / step) - Math.floor(next!.page / step) : -1;
    if (next && (ahead === 0 || (ahead === 1 && (screenEmpty(next) || (lag >= 0 && lag <= 3))))) {
      // The next page, or one on the way to the voice (pictures, or a page read while the
      // pictures were up): turn to it, one page at a time.
      followJump.current = false;
      autoTurn.current = { key: posKey(next), at: performance.now() };
      turnPage('fwd');
    } else jumpTo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ttsWord, followTick]);
  // Reading along by colouring the text itself: while reading, the page's text fades to grey, the
  // sentence being read is a little darker, and its words turn back to full colour as they're
  // spoken. (PDF pages are pictures, and older browsers can't colour text this way: those get bands.)
  const colourText = !fixed && typeof CSS !== 'undefined' && 'highlights' in CSS;
  useLayoutEffect(() => {
    if (!colourText) return;
    const hl = CSS.highlights;
    const roots = ttsWord && !turn ? rootsFor(ttsWord.spine) : [];
    if (!ttsWord || !roots.length) {
      hl.delete('tts-spoken');
      hl.delete('tts-ahead');
      return;
    }
    const spoken: Range[] = [];
    const ahead: Range[] = [];
    for (const root of roots) {
      const idx = indexText(root);
      const a = rangeFor(idx, ttsWord.sStart, ttsWord.end);
      const b = rangeFor(idx, ttsWord.end, ttsWord.sEnd);
      if (a) spoken.push(a);
      if (b && ttsWord.end < ttsWord.sEnd) ahead.push(b);
    }
    hl.set('tts-spoken', new Highlight(...spoken));
    hl.set('tts-ahead', new Highlight(...ahead));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ttsWord, page, loc.spine, layout, turn, cur, colourText]);
  useEffect(
    () => () => {
      if (typeof CSS !== 'undefined' && 'highlights' in CSS) {
        CSS.highlights.delete('tts-spoken');
        CSS.highlights.delete('tts-ahead');
      }
    },
    [],
  );

  // Where the sentence and word being read are, from the page on screen (the bands, where text can't be coloured).
  useLayoutEffect(() => {
    const roots = ttsWord && !turn && !colourText ? rootsFor(ttsWord.spine) : [];
    if (!ttsWord || !roots.length) return setTtsRects({ lines: [], word: [], jump: false });
    const word: Rect[] = [];
    const parts: Rect[] = [];
    for (const root of roots) {
      const win = root.parentElement!.getBoundingClientRect();
      const idx = indexText(root);
      const collect = (start: number, end: number, out: Rect[]) => {
        const r = rangeFor(idx, start, end);
        if (!r) return;
        for (const c of Array.from(r.getClientRects())) {
          if (c.width < 0.5 || c.right <= win.left + 1 || c.left >= win.right - 1) continue;
          out.push({ x: Math.max(c.left, win.left), y: c.top, w: Math.min(c.right, win.right) - Math.max(c.left, win.left), h: c.height });
        }
      };
      collect(ttsWord.start, ttsWord.end, word);
      collect(ttsWord.sStart, ttsWord.sEnd, parts);
    }
    const lines = mergeLines(parts);
    setTtsRects((prev) => ({ lines, word, jump: !prev.word[0] || !word[0] || Math.abs(prev.word[0].y - word[0].y) > 2 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ttsWord, page, loc.spine, layout, turn, cur, colourText]);

  // ---- Navigation ----
  const goTo = useCallback(
    async (spine: number, fragment?: string, offset?: number) => {
      if (spine < 0) return;
      setPanel('none');
      setChrome(false);
      const cl = await ensure(spine);
      if (!cl) return;
      const p = offset != null ? pageForOffset(cl, offset) : fragment ? (cl.anchors[fragment] ?? 0) : 0;
      setLoc({ spine, frac: p / cl.pages, offset: offset ?? cl.pageStarts[p] });
    },
    [ensure],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (noteFor || asking || translating) return;
      if (sel) {
        if (e.key === 'Escape') clearSel();
        return;
      }
      if (panel !== 'none') {
        if (e.key === 'Escape') setPanel('none');
        return;
      }
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') turnPage('fwd');
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') turnPage('back');
      else if (e.key === 'Escape') (tts ? stopReading() : onClose());
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- Page numbers across the whole book ----
  // Only chapters near the reader are laid out; the rest are counted quietly in the background
  // (one at a time, never during a page turn) and remembered for this book, page size and type.
  const countsKey = `folio.pageCounts.${bookId}`;
  const pageCounts = useRef<{ key: string; counts: (number | null)[] }>({ key: '', counts: [] });
  if (cacheKey && pageCounts.current.key !== cacheKey) {
    let counts: (number | null)[] = book.spine.map(() => null);
    try {
      const saved = JSON.parse(localStorage.getItem(countsKey) ?? 'null') as { key: string; counts: (number | null)[] } | null;
      if (saved?.key === cacheKey && saved.counts.length === book.spine.length) counts = saved.counts;
    } catch {
      // start again
    }
    pageCounts.current = { key: cacheKey, counts };
  }
  // Chapters already laid out for reading give their counts for free.
  for (const [i, cl] of cache.current.map) pageCounts.current.counts[i] = cl.pages;
  useEffect(() => {
    if (!layout || fixed || !cacheKey) return;
    let live = true;
    const key = cacheKey;
    const save = () => {
      if (pageCounts.current.key === key) localStorage.setItem(countsKey, JSON.stringify(pageCounts.current));
    };
    const idle = (ms: number) =>
      new Promise<void>((r) => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 2000 }) : r()), ms));
    (async () => {
      await idle(1500);
      let changed = 0;
      for (let i = 0; i < book.spine.length && live; i++) {
        if (pageCounts.current.counts[i] != null) continue;
        while (live && (busy.current || turnRef.current)) await idle(400);
        if (!live) return;
        let html: string | undefined;
        if (viewLang) {
          // A translation: count only chapters already translated (never pay to count pages).
          html = (await db.translations.get(`${bookId}:${viewLang}:${i}`))?.html;
          if (!html) continue;
        } else html = await book.loadChapter(i);
        if (!live || pageCounts.current.key !== key) return;
        const n = await countPages(html, layout, settings).catch(() => null);
        if (!live || pageCounts.current.key !== key || n == null) return;
        pageCounts.current.counts[i] = chapter(i)?.pages ?? n;
        if (++changed % 8 === 0) save();
        await idle(120);
      }
      save();
      if (live) setVersion((v) => v + 1);
    })().catch(() => undefined);
    return () => {
      live = false;
      save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, fixed]);

  // ---- Derived display info ----
  const runningHead = (spine: number) => {
    const label = findChapterLabel(book.toc, spine, fixed);
    // A PDF without its own contents lists "Page N": the page number already says that.
    return !label || (fixed && /^Page \d+$/.test(label)) ? book.title : label;
  };
  const totalSize = book.spine.reduce((s, x) => s + x.size, 0);
  const doneSize = book.spine.slice(0, loc.spine).reduce((s, x) => s + x.size, 0) + book.spine[loc.spine].size * loc.frac;
  const percent = Math.round((doneSize / totalSize) * 100);
  const pagesLeft = cur ? Math.max(0, cur.pages - page - step) : 0;
  const bookPage = (spine: number, pg: number): number | null => {
    if (fixed) return spine + 1;
    let n = 0;
    for (let i = 0; i < spine; i++) {
      const c = chapter(i)?.pages ?? pageCounts.current.counts[i];
      if (c == null) return null;
      n += c;
    }
    return n + pg + 1;
  };
  const totalPages = (() => {
    if (fixed) return book.spine.length;
    let n = 0;
    for (let i = 0; i < book.spine.length; i++) {
      const c = chapter(i)?.pages ?? pageCounts.current.counts[i];
      if (c == null) return null;
      n += c;
    }
    return n;
  })();
  /** "47 of 612" at the foot of a page: its place in the whole book once every chapter is counted */
  const pageLabelFor = (pos: { spine: number; page: number }) => {
    const n = totalPages != null ? bookPage(pos.spine, pos.page) : null;
    return n != null ? `${n} of ${totalPages}` : undefined;
  };
  const atEnd = !!cur && (fixedSpread ? spreadNext(viewSpine) >= book.spine.length : loc.spine === book.spine.length - 1 && page + step >= cur.pages);

  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const latest = useRef<[Loc, number, boolean] | null>(null);
  useEffect(() => {
    if (!cur) return;
    const saveLoc = viewLang ? { spine: loc.spine, frac: loc.frac } : loc;
    latest.current = [saveLoc, atEnd ? 1 : doneSize / totalSize, atEnd];
    const t = setTimeout(() => {
      if (latest.current) onProgressRef.current?.(...latest.current);
      latest.current = null;
    }, 400);
    return () => clearTimeout(t);
  }, [loc, cur, atEnd, doneSize, totalSize, viewLang]);
  // Save straight away when the book is closed or the app goes to the background.
  useEffect(() => {
    const flush = () => {
      if (latest.current) onProgressRef.current?.(...latest.current);
      latest.current = null;
    };
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  type Role = 'current' | 'upper' | 'under' | 'hidden';
  const views: { pos: Pos; role: Role; side: 'single' | 'left' | 'right'; blank: boolean }[] = [];
  const add = (pos: Pos | null, role: Role, rightRole: Role = role) => {
    if (!pos || !chapter(pos.spine)) return;
    const pages = chapter(pos.spine)!.pages;
    pagesAt(pos).forEach((p, i) => {
      if (views.some((v) => posKey(v.pos) === posKey(p))) return;
      const side = !spread ? 'single' : i === 0 ? 'left' : 'right';
      // Past the end of the chapter (or, in a PDF spread, past the last page): an empty page.
      const blank = fixedSpread ? !hasSpine(p.spine) : p.page >= pages;
      if (fixedSpread && !blank && !chapter(p.spine)) return;
      views.push({ pos: p, role: i === 0 ? role : rightRole, side, blank });
    });
  };
  const curlSpread = spread && settings.turn === 'curl';
  if (turn) {
    if (curlSpread) {
      // The right-hand page is the leaf that turns. The left page stays put until the
      // leaf lands on it; the next spread's left page is printed on the leaf's back.
      add(turn.upper, 'under', 'upper');
      add(turn.under, 'hidden', 'under');
    } else {
      add(turn.upper, 'upper');
      add(turn.under, 'under');
    }
  } else {
    add(curPos, 'current');
  }
  add(prevPos, 'hidden');
  add(nextPos, 'hidden');
  add(curPos, 'hidden');
  // Keep the pages in a fixed order. Which one is on top is set by its role, not its place in
  // the document, and moving an element makes the browser lay out its whole chapter again.
  views.sort((a, b) => a.pos.spine - b.pos.spine || viewKey(a.pos).localeCompare(viewKey(b.pos)));

  const runningHeadFor = (p: Pos, side: 'single' | 'left' | 'right') =>
    side === 'left' ? book.title : runningHead(p.spine);
  // What the back of the turning leaf shows: a faint mirror of the same page when reading
  // one page at a time, or the next spread's left-hand page in a two-page spread.
  // Between turns it's already built for the next forward turn, so a tap only has to show it.
  const backPage = turn ? (curlSpread ? turn.under : turn.upper) : curlSpread ? nextPos : cur ? curPos : null;
  const flapChapter = backPage && chapter(backPage.spine);

  const theme = THEMES[settings.theme];

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className={`reader theme-${settings.theme}${fixed ? ' fixed-layout' : ''}${tts && colourText ? ' reading-aloud' : ''}`}
      style={{ ...(layout ? bookStyle(layout, settings) : {}), background: theme.chrome, color: theme.ink }}
    >
      {colourText && (
        <style>{`
          .reader .book-columns, .reader .book-columns * { transition: color .35s ease; }
          .reader.reading-aloud .book-columns, .reader.reading-aloud .book-columns * { color: color-mix(in srgb, ${theme.ink} 34%, ${theme.bg}) !important; }
          ::highlight(tts-ahead) { color: color-mix(in srgb, ${theme.ink} 58%, ${theme.bg}); }
          ::highlight(tts-spoken) { color: ${theme.ink}; }
        `}</style>
      )}
      <div
        ref={viewportRef}
        className="reader-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      >
        {layout && (
          <div
            ref={stageRef}
            className={`stage ${spread ? 'spread' : ''}`}
            style={{ width: layout.width * step, height: layout.height }}
          >
            {views.map(({ pos, role, side, blank }) => (
              <PageView
                key={viewKey(pos)}
                dataKey={posKey(pos)}
                chapter={chapter(pos.spine) ?? chapter(pos.spine - 1) ?? chapter(pos.spine + 1)!}
                html={blank ? '' : htmlFor(pos.spine)}
                bookmarked={!blank && bookmarksOn(pos).length > 0}
                page={pos.page}
                layout={layout}
                runningHead={blank ? '' : runningHeadFor(pos, side)}
                pageLabel={blank ? undefined : pageLabelFor(pos)}
                role={role}
                side={side}
                blank={blank}
              />
            ))}
            {spread && <div className="gutter" aria-hidden="true" />}
            {settings.turn === 'curl' && backPage && (
              <div
                className={`leaf-space ${turn ? '' : 'idle'}`}
                style={{ left: spread ? layout.width : 0, width: layout.width, height: layout.height }}
              >
                <div ref={castRef} className="cast-shadow" />
                {flapChapter && (
                  <div className="flap-wrap">
                    <div ref={flapRef} className={`flap ${curlSpread ? 'printed' : ''}`}>
                      <div className={curlSpread ? 'mirror' : 'plain'}>
                        <PageView
                          dataKey="flap"
                          chapter={flapChapter}
                          html={htmlFor(backPage.spine)}
                          bookmarked={bookmarksOn(backPage).length > 0}
                          page={backPage.page}
                          layout={layout}
                          runningHead={runningHeadFor(backPage, curlSpread ? 'left' : 'single')}
                          pageLabel={pageLabelFor(backPage)}
                          role="flap"
                          side="single"
                          blank={false}
                        />
                      </div>
                      {!curlSpread && <div className="flap-paper" />}
                      <div ref={flapShadeRef} className="flap-shade" />
                    </div>
                  </div>
                )}
              </div>
            )}
            {!cur && (
              <div className="loading">
                {viewLang && trProgress && trProgress.spine === loc.spine
                  ? `Translating into ${langNative(viewLang)}… ${Math.round((trProgress.done / trProgress.total) * 100)}%`
                  : viewLang
                    ? `Translating into ${langNative(viewLang)}…`
                    : 'Opening…'}
              </div>
            )}
          </div>
        )}
        {sel && !sel.editId && !turn && <SelectionLayer rects={selRects} dragging={!selDone} />}
        {tts && ttsRects.lines.length + ttsRects.word.length > 0 && (
          <div className={`tts-layer${ttsRects.jump ? ' jump' : ''}`} aria-hidden="true">
            <div key={ttsWord?.sStart} className="tts-lines">
              {ttsRects.lines.map((r, i) => (
                <div key={i} className="tts-line" style={{ left: r.x - 3, top: r.y - 4, width: r.w + 6, height: r.h + 8 }} />
              ))}
            </div>
            {ttsRects.word.map((r, i) => (
              <div key={`w${i}`} className="tts-word" style={{ left: r.x - 2, top: r.y, width: r.w + 4, height: r.h }} />
            ))}
          </div>
        )}
      </div>

      {saveNarration && (
        <NarrationDialog
          bookId={bookId}
          edition={viewLang}
          chapter={{ spine: ttsWord?.spine ?? curPos.spine, label: chapterLabel(ttsWord?.spine ?? curPos.spine) }}
          onClose={() => setSaveNarration(false)}
          onStarted={(m) => setToast(m)}
        />
      )}
      {tapPulse && (
        <div key={tapPulse.key} className="tts-pulse-layer" aria-hidden="true">
          {tapPulse.lines.length > 0 && (
            <div
              className="tts-pulse-group"
              style={{
                transformOrigin: `${(Math.min(...tapPulse.lines.map((r) => r.x)) + Math.max(...tapPulse.lines.map((r) => r.x + r.w))) / 2}px ${(Math.min(...tapPulse.lines.map((r) => r.y)) + Math.max(...tapPulse.lines.map((r) => r.y + r.h))) / 2}px`,
              }}
            >
              {tapPulse.lines.map((r, i) => (
                <div key={i} className="tts-pulse" style={{ left: r.x - 4, top: r.y - 5, width: r.w + 8, height: r.h + 10 }} />
              ))}
            </div>
          )}
          <div className="tts-ripple" style={{ left: tapPulse.x, top: tapPulse.y }} />
        </div>
      )}
      {sel && selDone && selRects.length > 0 && (
        <SelectionMenu
          rects={selRects}
          mode={sel.editId ? 'palette' : 'actions'}
          color={editing?.color ?? lastColor()}
          underline={editing?.style === 'underline'}
          hasNote={!!editing?.note}
          annotate={!viewLang}
          onTranslate={!viewLang && (aiKey || srcLang) ? () => {
            setTranslating({ text: editing?.text ?? textIn(sel.spine)(sel.start, sel.end), rects: selRects });
            clearSel();
          } : undefined}
          onAsk={() => askAbout(sel)}
          onListen={() => readSelection(sel)}
          onHighlight={highlightSelection}
          onColor={(color) => setHighlightStyle({ color, style: 'highlight' })}
          onUnderline={() =>
            setHighlightStyle({ color: editing?.color, style: editing?.style === 'underline' ? 'highlight' : 'underline' })
          }
          onNote={() => {
            setNoteFor({ sel, quote: textIn(sel.spine)(sel.start, sel.end), initial: editing?.note ?? '' });
            clearSel();
          }}
          onCopy={() => {
            copyText(textIn(sel.spine)(sel.start, sel.end));
            clearSel();
          }}
          onShare={() => {
            shareQuote(editing?.text ?? textIn(sel.spine)(sel.start, sel.end));
            clearSel();
          }}
          onDelete={() => {
            if (sel.editId) deleteAnnotation(sel.editId);
            clearSel();
          }}
        />
      )}

      <header className={`reader-bar top ${chrome ? 'shown' : ''}`}>
        <button className="bar-btn" onClick={onClose} aria-label="Back to library">
          ‹ Library
        </button>
        <div className="bar-title">{book.title}</div>
        <div className="bar-actions">
          <button
            className={`bar-btn listen ${tts ? 'on' : ''}`}
            onClick={tts ? stopReading : startReading}
            aria-label={tts ? 'Stop reading aloud' : 'Read aloud'}
            aria-pressed={!!tts}
          >
            <HeadphonesIcon />
          </button>
          <button className="bar-btn" onClick={() => setPanel('toc')} aria-label="Contents and highlights">
            ☰
          </button>
          {bookSrcLang && (
            <button
              className={`bar-btn translate ${viewLang ? 'on' : ''}`}
              onClick={() => setPanel('translate')}
              aria-label="Read in another language"
            >
              {viewLang ? <span className="lang-badge">{viewLang.toUpperCase()}</span> : <TranslateIcon />}
            </button>
          )}
          {!viewLang && (
          <button
            className={`bar-btn bookmark ${cur && bookmarksOnScreen(curPos).length ? 'on' : ''}`}
            onClick={toggleBookmark}
            aria-label={cur && bookmarksOnScreen(curPos).length ? 'Remove bookmark' : 'Bookmark this page'}
            aria-pressed={!!(cur && bookmarksOnScreen(curPos).length)}
          >
            <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true">
              <path d="M3 1.5h12v17l-6-4.2-6 4.2z" strokeWidth="1.7" strokeLinejoin="round" />
            </svg>
          </button>
          )}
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
          {!cur
            ? ''
            : fixed
              ? fixedSpread && viewSpine > 0 && hasSpine(viewSpine + 1)
                ? `Pages ${viewSpine + 1}–${viewSpine + 2} of ${book.spine.length}`
                : `Page ${viewSpine + 1} of ${book.spine.length}`
              : `${totalPages != null && bookPage(viewSpine, page) != null ? `Page ${bookPage(viewSpine, page)} of ${totalPages} · ` : ''}${
                  pagesLeft === 0 ? 'Last page in chapter' : `${pagesLeft} page${pagesLeft === 1 ? '' : 's'} left in chapter`
                }`}
          <span>{percent}%</span>
        </div>
      </footer>

      {tts && (
        <div className={`tts-player ${chrome ? 'raised' : ''}`} role="region" aria-label="Read aloud">
          <button className="tts-btn skip15" onClick={() => jumpVoice(-15)} aria-label="Back 15 seconds">
            <SkipIcon dir={-1} />
          </button>
          <button
            className="tts-btn play"
            onClick={() => {
              if (tts.paused) {
                // Carrying on: bring the page back to the voice, wherever the reader paged to.
                followJump.current = true;
                narrator.current!.resume();
              } else narrator.current!.pause();
            }}
            aria-label={tts.paused ? 'Resume' : 'Pause'}
          >
            {tts.loading && !tts.paused ? (
              <span className="tts-spin" />
            ) : tts.paused ? (
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M5 3l10 6-10 6z" /></svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M5 3h3v12H5zM10 3h3v12h-3z" /></svg>
            )}
          </button>
          <button className="tts-btn skip15" onClick={() => jumpVoice(15)} aria-label="Forward 15 seconds">
            <SkipIcon dir={1} />
          </button>
          <button className="tts-rate" onClick={cycleRate} aria-label={`Speed ${ttsRate}×`}>
            {ttsRate}×
          </button>
          <span className="tts-engine-label">
            {tts.engine === 'native' ? (isNative ? 'Android voice' : 'Device voice') : engineInfo(tts.engine).name.replace(/^Google /, '')}
            {tts.lang ? ` · ${tts.lang.toUpperCase()}` : ''}
          </span>
          <button className="tts-btn" onClick={() => setSaveNarration(true)} aria-label="Download narration for offline listening">
            <svg className="line" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 2.5v9M5 8l4 4 4-4M3 15h12" fill="none" />
            </svg>
          </button>
          <button className="tts-btn" onClick={stopReading} aria-label="Stop reading aloud">
            ✕
          </button>
        </div>
      )}

      {panel !== 'none' && <div className="scrim" onClick={() => setPanel('none')} />}
      {panel === 'toc' && (
        <TocPanel
          book={book}
          current={loc.spine}
          annotations={annotations}
          chapterLabel={chapterLabel}
          narrated={narratedSpines}
          onPick={(i) => goTo(i.spineIndex, i.fragment)}
          onPickAnnotation={(a) => {
            setViewLang(null);
            goTo(a.spine, undefined, a.start);
          }}
          onDeleteAnnotation={(a) => deleteAnnotation(a.id)}
          onEditNote={(a) => setNoteFor({ annotation: a, quote: a.text, initial: a.note ?? '' })}
          onCopyAll={() => copyText(markdown(), 'Highlights copied as Markdown')}
          onExport={async () => {
            try {
              const how = await shareMarkdown(book.title, markdown());
              if (how === 'downloaded') setToast('Highlights saved as a Markdown file');
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (!/cancel/i.test(msg)) setToast(`Couldn’t export: ${msg}`);
            }
          }}
        />
      )}
      {noteFor && (
        <NoteEditor quote={noteFor.quote} initial={noteFor.initial} onSave={saveNote} onClose={() => setNoteFor(null)} />
      )}
      {toast && <div className="reader-toast">{toast}</div>}
      {panel === 'settings' && <SettingsPanel settings={settings} update={updateSettings} fixedLayout={fixed} />}
      {panel === 'translate' && bookSrcLang && (
        <BookTranslatePanel book={book} bookId={bookId} from={bookSrcLang} viewLang={viewLang} onChange={setViewLang} />
      )}
      {asking && (
        <AskSheet
          context={asking.context}
          onSaveNote={asking.sel ? (t) => saveAnswer(asking.sel!, t) : undefined}
          onCopy={(t) => copyText(t)}
          onClose={() => setAsking(null)}
        />
      )}
      {translating && (
        <QuickTranslate
          text={translating.text}
          rects={translating.rects}
          from={passageLang(translating.text)}
          onCopy={(t) => {
            copyText(t);
            setTranslating(null);
          }}
          onClose={() => setTranslating(null)}
        />
      )}
    </div>
  );
}

/**
 * The contents entry for a chapter. With `nearest` (PDFs, where each page is a "chapter"),
 * the last entry that starts at or before it: page 8 belongs to a chapter that began on page 5.
 */
function TranslateIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 5h9M7.5 3v2M5 5c.6 3 2.7 5.6 5.5 7M10 5c-.6 3-2.8 5.7-6 7.2" />
      <path d="m12.5 20 4-9 4 9M14 17h5" />
    </svg>
  );
}

function HeadphonesIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 13v-2.5a7 7 0 0 1 14 0V13" strokeLinecap="round" />
      <rect x="2.5" y="11.5" width="4" height="6" rx="1.6" />
      <rect x="13.5" y="11.5" width="4" height="6" rx="1.6" />
    </svg>
  );
}

