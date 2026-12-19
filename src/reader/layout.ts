import type { CSSProperties } from 'react';
import { FONTS, THEMES, type ReaderSettings } from './settings';
import { indexText, locate } from './text';

export interface PageLayout {
  /** Page box size */
  width: number;
  height: number;
  /** Text column box */
  colWidth: number;
  colHeight: number;
  /** Distance between the start of one page's column and the next */
  stride: number;
  left: number;
  top: number;
  /** Changes whenever pagination must be redone */
  key: string;
}

const HEADER = 50;
const FOOTER = 50;

export function computeLayout(width: number, height: number, s: ReaderSettings, fixed = false): PageLayout {
  // A PDF page is already designed with its own margins: give it as much of the screen as possible.
  const margin = fixed ? 10 : Math.min(s.margin, Math.floor(width * 0.12));
  const header = fixed ? 34 : HEADER;
  const footer = fixed ? 30 : FOOTER;
  const colWidth = Math.max(160, Math.floor(width - margin * 2));
  const colHeight = Math.max(160, Math.floor(height - header - footer));
  const gap = margin * 2;
  return {
    width,
    height,
    colWidth,
    colHeight,
    stride: colWidth + gap,
    left: margin,
    top: header,
    key: fixed ? [width, height, 'fixed'].join('|') : [width, height, s.font, s.fontSize, s.lineHeight, s.margin, s.justify].join('|'),
  };
}

/** CSS variables shared by the visible pages and the offscreen measurer. */
export function bookStyle(layout: PageLayout, s: ReaderSettings): CSSProperties {
  const t = THEMES[s.theme];
  return {
    '--book-font': FONTS[s.font].css,
    '--book-size': `${s.fontSize}px`,
    '--book-lh': String(s.lineHeight),
    '--book-ink': t.ink,
    '--book-bg': t.bg,
    '--book-muted': t.muted,
    '--book-align': s.justify ? 'justify' : 'left',
    '--col-w': `${layout.colWidth}px`,
    '--col-h': `${layout.colHeight}px`,
    '--col-gap': `${layout.stride - layout.colWidth}px`,
  } as CSSProperties;
}

export interface ChapterLayout {
  html: string;
  pages: number;
  /** Element id -> page index, for table-of-contents and footnote links */
  anchors: Record<string, number>;
  /** Character offset at which each page starts (see text.ts) */
  pageStarts: number[];
}

/** The page holding character `offset`. */
export function pageForOffset(cl: ChapterLayout, offset: number, hint?: number): number {
  let p = 0;
  while (p + 1 < cl.pages && cl.pageStarts[p + 1] <= offset) p++;
  // Pages with no text on them (a full-page picture) start where the next page's text does, so an
  // offset alone can't name them: `hint` (a page number) picks one of those pages.
  if (hint != null && hint >= 0 && hint < p && cl.pageStarts[hint] === cl.pageStarts[p] && cl.pageStarts[p] === offset) return hint;
  return p;
}

/** Lay a chapter out offscreen and count its pages. */
export async function measureChapter(html: string, layout: PageLayout, s: ReaderSettings): Promise<ChapterLayout> {
  await document.fonts.load(`${s.fontSize}px ${FONTS[s.font].css}`).catch(() => undefined);

  const host = document.createElement('div');
  host.className = 'measure';
  for (const [k, v] of Object.entries(bookStyle(layout, s))) host.style.setProperty(k, String(v));
  const cols = document.createElement('div');
  cols.className = 'book-columns';
  cols.innerHTML = html;
  host.appendChild(cols);
  document.body.appendChild(host);

  // Images change the layout once they have a size.
  await Promise.all(
    Array.from(cols.querySelectorAll('img')).map((img) => img.decode().catch(() => undefined)),
  );

  const gap = layout.stride - layout.colWidth;
  const pages = Math.max(1, Math.round((cols.scrollWidth + gap) / layout.stride));
  const origin = cols.getBoundingClientRect().left;
  const anchors: Record<string, number> = {};
  for (const el of Array.from(cols.querySelectorAll('[id]'))) {
    const x = el.getBoundingClientRect().left - origin;
    anchors[el.id] = Math.min(pages - 1, Math.max(0, Math.floor((x + 1) / layout.stride)));
  }

  // Page start offsets: binary search for the first character laid out on each page.
  const idx = indexText(cols);
  const pageOfChar = (k: number): number => {
    for (let j = k; j < Math.min(idx.total, k + 80); j++) {
      const at = locate(idx, j);
      if (!at || at.offset >= at.node.data.length) continue;
      const r = document.createRange();
      r.setStart(at.node, at.offset);
      r.setEnd(at.node, at.offset + 1);
      const rect = r.getBoundingClientRect();
      if (rect.width || rect.height) return Math.floor((rect.left - origin + 1) / layout.stride);
    }
    return pages; // only invisible text from here on
  };
  const pageStarts = [0];
  let lo = 0;
  for (let p = 1; p < pages; p++) {
    let a = lo;
    let b = idx.total;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (pageOfChar(mid) >= p) b = mid;
      else a = mid + 1;
    }
    pageStarts.push(a);
    lo = a;
  }

  host.remove();
  return { html, pages, anchors, pageStarts };
}

/** Just the number of pages a chapter takes (for book-wide page numbers): one layout, nothing more. */
export async function countPages(html: string, layout: PageLayout, s: ReaderSettings): Promise<number> {
  await document.fonts.load(`${s.fontSize}px ${FONTS[s.font].css}`).catch(() => undefined);
  const host = document.createElement('div');
  host.className = 'measure';
  for (const [k, v] of Object.entries(bookStyle(layout, s))) host.style.setProperty(k, String(v));
  const cols = document.createElement('div');
  cols.className = 'book-columns';
  cols.innerHTML = html;
  host.appendChild(cols);
  document.body.appendChild(host);
  try {
    await Promise.all(Array.from(cols.querySelectorAll('img')).map((img) => img.decode().catch(() => undefined)));
    const gap = layout.stride - layout.colWidth;
    return Math.max(1, Math.round((cols.scrollWidth + gap) / layout.stride));
  } finally {
    host.remove();
  }
}
