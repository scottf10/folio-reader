import { HIGHLIGHT_COLORS, type AnnotationRecord, type HighlightColor } from './db';

export type HighlightFilter = 'all' | HighlightColor | 'underline' | 'notes';

export const matchesFilter = (a: AnnotationRecord, f: HighlightFilter) =>
  f === 'all'
    ? true
    : f === 'underline'
      ? a.style === 'underline'
      : f === 'notes'
        ? !!a.note
        : (a.color ?? 'yellow') === f && a.style !== 'underline';

const LABELS: Record<HighlightFilter, string> = {
  all: 'All',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  pink: 'Pink',
  purple: 'Purple',
  underline: 'Underlined',
  notes: 'Notes',
};

/** A row of round colour chips (plus All, Underlined and Notes) with counts. Empty ones are hidden. */
export function ColorFilter({
  value,
  onChange,
  items,
}: {
  value: HighlightFilter;
  onChange: (f: HighlightFilter) => void;
  items: AnnotationRecord[];
}) {
  const all: HighlightFilter[] = ['all', ...HIGHLIGHT_COLORS, 'underline', 'notes'];
  const count = (f: HighlightFilter) => items.filter((a) => matchesFilter(a, f)).length;
  return (
    <div className="color-filter" role="radiogroup" aria-label="Show highlights">
      {all.map((f) => {
        const n = count(f);
        if (!n && f !== 'all' && f !== value) return null;
        const swatch = f !== 'all' && f !== 'notes';
        return (
          <button
            key={f}
            role="radio"
            aria-checked={value === f}
            aria-label={`${LABELS[f]} (${n})`}
            title={LABELS[f]}
            className={`cf ${value === f ? 'on' : ''} ${swatch ? 'swatch' : 'word'} ${f === 'underline' ? 'ul' : ''} ${
              HIGHLIGHT_COLORS.includes(f as HighlightColor) ? `hl-${f}` : ''
            }`}
            onClick={() => onChange(f)}
          >
            {f === 'all' ? 'All' : f === 'notes' ? 'Notes' : f === 'underline' ? <span>a</span> : null}
            <em>{n}</em>
          </button>
        );
      })}
    </div>
  );
}
