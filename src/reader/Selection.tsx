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
  editing: boolean;
  color?: HighlightColor;
  underline: boolean;
  hasNote: boolean;
  onColor: (c: HighlightColor) => void;
  onUnderline: () => void;
  onNote: () => void;
  onCopy: () => void;
  onDelete: () => void;
}

/** The pop-up over a selection: colours, underline, note, copy, delete. */
export function SelectionMenu(p: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const top = Math.min(...p.rects.map((r) => r.y));
  const bottom = Math.max(...p.rects.map((r) => r.y + r.h));
  const left = Math.min(...p.rects.map((r) => r.x));
  const right = Math.max(...p.rects.map((r) => r.x + r.w));

  useLayoutEffect(() => {
    const el = ref.current!;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const pad = 10;
    const cx = (left + right) / 2;
    // Above the selection when there's room (leaving space for the start handle), else below.
    const above = top - h - 26;
    setPos({
      left: Math.max(pad, Math.min(cx - w / 2, window.innerWidth - w - pad)),
      top: above > pad ? above : Math.min(bottom + 30, window.innerHeight - h - pad),
    });
  }, [top, bottom, left, right]);

  return (
    <div
      ref={ref}
      className="sel-menu"
      role="toolbar"
      aria-label="Highlight"
      style={pos ?? { visibility: 'hidden', left: 0, top: 0 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="sel-colors">
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c}
            className={`dot hl-${c} ${p.color === c && !p.underline && p.editing ? 'on' : ''}`}
            aria-label={`Highlight ${c}`}
            onClick={() => p.onColor(c)}
          />
        ))}
        <button
          className={`dot underline ${p.underline && p.editing ? 'on' : ''}`}
          aria-label="Underline"
          onClick={p.onUnderline}
        >
          U
        </button>
      </div>
      <div className="sel-actions">
        <button onClick={p.onNote}>{p.hasNote ? 'Edit Note' : 'Note'}</button>
        <button onClick={p.onCopy}>Copy</button>
        {p.editing && (
          <button className="danger" onClick={p.onDelete}>
            Remove
          </button>
        )}
      </div>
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
