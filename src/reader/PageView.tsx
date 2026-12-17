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
  role: 'current' | 'upper' | 'under' | 'hidden';
  dataKey: string;
}

/** One page: the chapter's columns, shifted so only column `page` shows. */
function PageViewImpl({ chapter, html, page, layout, runningHead, bookmarked, role, dataKey }: Props) {
  return (
    <div className={`page-view role-${role}`} data-key={dataKey} aria-hidden={role === 'hidden' || role === 'under'}>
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
      <div className="page-number">
        {page + 1} of {chapter.pages}
      </div>
    </div>
  );
}

export const PageView = memo(PageViewImpl);
