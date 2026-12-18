import { useLayoutEffect, useRef, useState } from 'react';
import { HIGHLIGHT_COLORS, type HighlightColor } from '../library/db';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Shaded selection plus two drag handles. Coordinates are relative to the reader. */
export function SelectionLayer({ rects, dragging }: { rects: Rect[]; dragging: boolean }) {
  if (!rects.length) return null;
  const first = rects[0];
  const last = rects[rects.length - 1];
  return (
    <div className={`sel-layer ${dragging ? 'dragging' : ''}`}>
      <div className="sel-rects">
        {rects.map((r, i) => (
          <div key={i} className="sel-rect" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />
        ))}
      </div>
      <div className="sel-handle start" data-handle="start" style={{ left: first.x, top: first.y, height: first.h }}>
        <span />
      </div>
      <div className="sel-handle end" data-handle="end" style={{ left: last.x + last.w, top: last.y, height: last.h }}>
        <span />
      </div>
    </div>
  );
}

interface MenuProps {
  rects: Rect[];
  /** 'actions' for fresh text, 'palette' for a highlight */
  mode: 'actions' | 'palette';
  color: HighlightColor;
  underline: boolean;
  hasNote: boolean;
  /** False while reading a translation: highlights and notes belong to the original text */
  annotate: boolean;
  /** Present when the passage can be translated */
  onTranslate?: () => void;
  /** Ask Gemini about the passage */
  onAsk: () => void;
  /** Read the passage aloud */
  onListen: () => void;
  onHighlight: () => void;
  onColor: (c: HighlightColor) => void;
  onUnderline: () => void;
  onNote: () => void;
  onCopy: () => void;
  onShare: () => void;
  onDelete: () => void;
}

const I = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const NoteIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...I}>
    <path d="M5 4h14v11l-5 5H5z" />
    <path d="M14 20v-5h5M8.5 9h7M8.5 12.5h4" />
  </svg>
);
const ShareIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...I}>
    <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" />
    <path d="M8 11H6v9h12v-9h-2" />
  </svg>
);
const TranslateGlyph = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...I}>
    <path d="M3 5h9M7.5 3v2M5 5c.6 3 2.7 5.6 5.5 7M10 5c-.6 3-2.8 5.7-6 7.2" />
    <path d="m12.5 20 4-9 4 9M14 17h5" />
  </svg>
);
const SparkIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5z" />
    <path d="M19 15.5c.25 1.9 1.1 2.75 3 3-1.9.25-2.75 1.1-3 3-.25-1.9-1.1-2.75-3-3 1.9-.25 2.75-1.1 3-3z" />
  </svg>
);
const SpeakerIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...I}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />
  </svg>
);
const TrashIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...I}>
    <path d="M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l1 13.5h9l1-13.5M10.5 10.5v6M13.5 10.5v6" />
  </svg>
);

/**
 * The pop-up over a selection. Fresh text gets a row of actions (Highlight, Note, Copy, Share);
 * a highlight gets the colour palette, underline, note, share and delete.
 */
export function SelectionMenu(p: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  /** The mode whose row didn't fit across the screen, so it wraps onto more rows */
  const [stackFor, setStackFor] = useState<string | null>(null);
  const stacked = stackFor === p.mode;
  const top = Math.min(...p.rects.map((r) => r.y));
  const bottom = Math.max(...p.rects.map((r) => r.y + r.h));
  const left = Math.min(...p.rects.map((r) => r.x));
  const right = Math.max(...p.rects.map((r) => r.x + r.w));

  useLayoutEffect(() => {
    const el = ref.current!;
    const pad = 10;
    if (!stacked && el.scrollWidth > window.innerWidth - 2 * pad) {
      setStackFor(p.mode);
      return;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const cx = (left + right) / 2;
    // Above the selection when there's room (leaving space for the start handle), else below.
    const above = top - h - 22;
    setPos({
      left: Math.max(pad, Math.min(cx - w / 2, window.innerWidth - w - pad)),
      top: above > pad ? above : Math.min(bottom + 26, window.innerHeight - h - pad),
      below: above <= pad,
    });
  }, [top, bottom, left, right, p.mode, stacked]);

  return (
    <div
      ref={ref}
      className={`sel-menu mode-${p.mode}${stacked ? ' stacked' : ''}`}
      role="toolbar"
      aria-label={p.mode === 'palette' ? 'Highlight colour' : 'Selection'}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden', left: 0, top: 0 }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      {p.mode === 'actions' ? (
        <>
          {p.annotate && (
            <>
              <button className="act" onClick={p.onHighlight}>
                <span className={`mini-dot hl-${p.color}`} />
                Highlight
              </button>
              <span className="sep" />
              <button className="act" onClick={p.onNote}>Note</button>
              <span className="sep" />
            </>
          )}
          <button className="act" onClick={p.onCopy}>Copy</button>
          <span className="sep" />
          <button className="act" onClick={p.onAsk}>Context</button>
          {p.onTranslate && (
            <>
              <span className="sep" />
              <button className="act" onClick={p.onTranslate}>Translate</button>
            </>
          )}
          <span className="sep" />
          <button className="act" onClick={p.onListen}>Read Aloud</button>
          <span className="sep" />
          <button className="act" onClick={p.onShare}>Share</button>
        </>
      ) : (
        <>
          {HIGHLIGHT_COLORS.map((c) => {
            const on = p.color === c && !p.underline;
            return (
              <button
                key={c}
                className={`dot hl-${c} ${on ? 'on' : ''}`}
                aria-label={`${c[0].toUpperCase()}${c.slice(1)}`}
                aria-pressed={on}
                onClick={() => p.onColor(c)}
              />
            );
          })}
          <button
            className={`dot underline hl-${p.color} ${p.underline ? 'on' : ''}`}
            aria-label="Underline"
            aria-pressed={p.underline}
            onClick={p.onUnderline}
          >
            <span>a</span>
          </button>
          <span className="sep" />
          <button className={`icon ${p.hasNote ? 'has' : ''}`} aria-label={p.hasNote ? 'Edit note' : 'Add note'} onClick={p.onNote}>
            <NoteIcon />
          </button>
          <button className="icon" aria-label="Context" onClick={p.onAsk}>
            <SparkIcon />
          </button>
          {p.onTranslate && (
            <button className="icon" aria-label="Translate" onClick={p.onTranslate}>
              <TranslateGlyph />
            </button>
          )}
          <button className="icon" aria-label="Read aloud" onClick={p.onListen}>
            <SpeakerIcon />
          </button>
          <button className="icon" aria-label="Share" onClick={p.onShare}>
            <ShareIcon />
          </button>
          <button className="icon" aria-label="Delete highlight" onClick={p.onDelete}>
            <TrashIcon />
          </button>
        </>
      )}
    </div>
  );
}

export function NoteEditor({
  quote,
  initial,
  onSave,
  onClose,
}: {
  quote: string;
  initial: string;
  onSave: (note: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  return (
    <div className="note-scrim" onClick={onClose}>
      <div className="note-sheet" role="dialog" aria-label="Note" onClick={(e) => e.stopPropagation()}>
        <blockquote>{quote.length > 280 ? `${quote.slice(0, 280)}…` : quote}</blockquote>
        <textarea
          autoFocus
          value={text}
          placeholder="Add a note"
          onChange={(e) => setText(e.target.value)}
          rows={5}
        />
        <div className="note-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={() => onSave(text.trim())}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
