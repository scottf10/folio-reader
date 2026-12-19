import { useEffect, useRef, useState } from 'react';
import type { Book, TocItem } from '../epub/parse';
import { type AnnotationRecord } from '../library/db';
import { ColorFilter, matchesFilter, type HighlightFilter } from '../library/ColorFilter';

type Tab = 'contents' | 'highlights' | 'bookmarks';

interface Props {
  book: Book;
  current: number;
  annotations: AnnotationRecord[];
  chapterLabel: (spine: number) => string;
  /** Chapters with saved narration */
  narrated?: Set<number>;
  initialTab?: Tab;
  onPick: (item: TocItem) => void;
  onPickAnnotation: (a: AnnotationRecord) => void;
  onDeleteAnnotation: (a: AnnotationRecord) => void;
  onEditNote: (a: AnnotationRecord) => void;
  onExport: () => void;
  onCopyAll: () => void;
}

const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function TocPanel(props: Props) {
  const { book, current, annotations, chapterLabel } = props;
  const [tab, setTab] = useState<Tab>(props.initialTab ?? 'contents');
  const [filter, setFilter] = useState<HighlightFilter>('all');
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tab === 'contents') listRef.current?.querySelector('.toc-item.current')?.scrollIntoView({ block: 'center' });
  }, [tab]);

  const ordered = [...annotations].sort((a, b) => a.spine - b.spine || a.start - b.start);
  const allHighlights = ordered.filter((a) => a.kind === 'highlight');
  const highlights = allHighlights.filter((a) => matchesFilter(a, filter));
  const bookmarks = ordered.filter((a) => a.kind === 'bookmark');

  // The current chapter is the last entry whose spine index is at or before the reading position.
  const flat: { item: TocItem; depth: number }[] = [];
  const walk = (items: TocItem[], depth: number) =>
    items.forEach((item) => {
      flat.push({ item, depth });
      walk(item.children, depth + 1);
    });
  walk(book.toc, 0);
  let currentIdx = -1;
  flat.forEach((f, i) => {
    if (f.item.spineIndex >= 0 && f.item.spineIndex <= current) currentIdx = i;
  });

  const grouped = (list: AnnotationRecord[]) => {
    const out: { spine: number; items: AnnotationRecord[] }[] = [];
    for (const a of list) {
      if (out.at(-1)?.spine !== a.spine) out.push({ spine: a.spine, items: [] });
      out.at(-1)!.items.push(a);
    }
    return out;
  };

  return (
    <aside className="sheet toc" role="dialog" aria-label="Contents and annotations">
      <div className="sheet-head">
        {book.coverUrl && <img src={book.coverUrl} alt="" className="toc-cover" />}
        <div>
          <div className="toc-title">{book.title}</div>
          <div className="toc-author">{book.author}</div>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {(
          [
            ['contents', 'Contents'],
            ['highlights', `Highlights${allHighlights.length ? ` ${allHighlights.length}` : ''}`],
            ['bookmarks', `Bookmarks${bookmarks.length ? ` ${bookmarks.length}` : ''}`],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'highlights' && allHighlights.length > 0 && (
        <ColorFilter value={filter} onChange={setFilter} items={allHighlights} />
      )}
      <div className="toc-list" ref={listRef}>
        {tab === 'contents' &&
          flat.map(({ item, depth }, i) => (
            <button
              key={i}
              className={`toc-item ${i === currentIdx ? 'current' : ''}`}
              style={{ paddingLeft: 20 + depth * 18 }}
              disabled={item.spineIndex < 0}
              onClick={() => props.onPick(item)}
            >
              {item.label}
              {props.narrated?.has(item.spineIndex) && (
                <span className="toc-narrated" title="Narration saved for offline listening" aria-label="Narration saved">
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
                    <rect x="3.5" y="14" width="4" height="6" rx="1.5" />
                    <rect x="16.5" y="14" width="4" height="6" rx="1.5" />
                  </svg>
                </span>
              )}
            </button>
          ))}

        {tab === 'highlights' &&
          (highlights.length ? (
            grouped(highlights).map((g) => (
              <section key={g.spine}>
                <h4 className="anno-chapter">{chapterLabel(g.spine)}</h4>
                {g.items.map((a) => (
                  <div key={a.id} className="anno" onClick={() => props.onPickAnnotation(a)}>
                    <span className={`anno-swatch hl-${a.color ?? 'yellow'} ${a.style === 'underline' ? 'ul' : ''}`} />
                    <div className="anno-body">
                      <div className="anno-text">{a.text}</div>
                      {a.note && <div className="anno-note">{a.note}</div>}
                      <div className="anno-meta">
                        {fmtDate(a.createdAt)}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onEditNote(a);
                          }}
                        >
                          {a.note ? 'Edit Note' : 'Add Note'}
                        </button>
                        <button
                          className="danger"
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onDeleteAnnotation(a);
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </section>
            ))
          ) : allHighlights.length ? (
            <div className="anno-empty">
              <strong>None in this colour</strong>
              Choose another colour above, or All.
            </div>
          ) : (
            <div className="anno-empty">
              <strong>No highlights yet</strong>
              Press and hold a word (or drag across text with a mouse), then choose Highlight.
            </div>
          ))}

        {tab === 'bookmarks' &&
          (bookmarks.length ? (
            bookmarks.map((a) => (
              <div key={a.id} className="anno" onClick={() => props.onPickAnnotation(a)}>
                <span className="anno-ribbon" aria-hidden="true" />
                <div className="anno-body">
                  <div className="anno-chapter-inline">{chapterLabel(a.spine)}</div>
                  <div className="anno-text dim">{a.text}…</div>
                  <div className="anno-meta">
                    {fmtDate(a.createdAt)}
                    <button
                      className="danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onDeleteAnnotation(a);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="anno-empty">
              <strong>No bookmarks yet</strong>
              Tap the bookmark button at the top of the page to mark your place.
            </div>
          ))}
      </div>

      {tab === 'highlights' && highlights.length > 0 && (
        <div className="sheet-foot">
          <button className="foot-btn" onClick={props.onCopyAll}>
            Copy as Markdown
          </button>
          <button className="foot-btn primary" onClick={props.onExport}>
            Export…
          </button>
        </div>
      )}
    </aside>
  );
}
