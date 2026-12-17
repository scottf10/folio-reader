import { memo } from 'react';
import type { ChapterLayout, PageLayout } from './layout';

interface Props {
  chapter: ChapterLayout;
  /** Chapter HTML with highlights drawn in */
  html: string;
  page: number;
  layout: PageLayout;
  runningHead: string;
  bookmarked: boolean;
  /** `flap`: the back of the turning page */
  role: 'current' | 'upper' | 'under' | 'hidden' | 'flap';
  /** Position in a two-page spread */
  side: 'single' | 'left' | 'right';
  /** Empty right-hand page at the end of a chapter */
  blank: boolean;
  dataKey: string;
  /** Replaces "page of pages" (PDFs count pages across the whole document) */
  pageLabel?: string;
}

/** One page: the chapter's columns, shifted so only column `page` shows. */
function PageViewImpl({ chapter, html, page, layout, runningHead, bookmarked, role, side, blank, dataKey, pageLabel }: Props) {
  return (
    <div
      className={`page-view role-${role} side-${side} ${blank ? 'blank' : ''}`}
      data-key={dataKey}
      aria-hidden={role === 'hidden' || role === 'under' || role === 'flap'}
    >
      <div className="running-head">{runningHead}</div>
      {bookmarked && <div className="ribbon" aria-label="Bookmarked page" />}
      <div
        className="page-window"
        style={{ left: layout.left, top: layout.top, width: layout.colWidth, height: layout.colHeight }}
      >
        <div
          className="book-columns"
          style={{ transform: `translateX(${-page * layout.stride}px)` }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
      {!blank && (
        <div className="page-number">
          {pageLabel ?? `${page + 1} of ${chapter.pages}`}
        </div>
      )}
    </div>
  );
}

export const PageView = memo(PageViewImpl);
