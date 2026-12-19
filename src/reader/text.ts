/**
 * Character offsets into a chapter's text.
 *
 * Highlights, bookmarks and the reading position are stored as offsets into the
 * concatenated text of a chapter (every text node, in document order). That text
 * doesn't change with font or page size, so anchors stay put when pages reflow.
 * Highlight <mark> elements split text nodes but never add or remove text, so
 * offsets read from a decorated page match those of the plain chapter.
 */

export interface TextIndex {
  nodes: Text[];
  /** Offset at which each node starts */
  starts: number[];
  total: number;
}

export function indexText(root: Node): TextIndex {
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  const starts: number[] = [];
  let total = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n as Text);
    starts.push(total);
    total += (n as Text).data.length;
  }
  return { nodes, starts, total };
}

/** The text node and local offset holding character `offset`. */
export function locate(idx: TextIndex, offset: number): { node: Text; offset: number } | null {
  if (!idx.nodes.length) return null;
  const o = Math.max(0, Math.min(offset, idx.total));
  let lo = 0;
  let hi = idx.nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (idx.starts[mid] <= o) lo = mid;
    else hi = mid - 1;
  }
  // Prefer the end of the previous node over the start of an empty one.
  return { node: idx.nodes[lo], offset: Math.min(o - idx.starts[lo], idx.nodes[lo].data.length) };
}

export function rangeFor(idx: TextIndex, start: number, end: number): Range | null {
  const a = locate(idx, start);
  const b = locate(idx, end);
  if (!a || !b) return null;
  const r = document.createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}

/** Character offset of a DOM position (e.g. from caretPositionFromPoint) inside root. */
export function offsetOf(root: Node, node: Node, nodeOffset: number): number {
  const r = document.createRange();
  r.setStart(root, 0);
  r.setEnd(node, nodeOffset);
  return r.toString().length;
}

const WORD = /[\p{L}\p{N}\p{M}'’_-]/u;

/** Expand an offset to the word around it. Returns [start, end). */
export function wordAt(text: string, offset: number): [number, number] {
  let s = Math.min(offset, text.length - 1);
  if (s < 0) return [0, 0];
  if (!WORD.test(text[s])) {
    // Pressed on punctuation or space: take the nearest word character to the left.
    if (s > 0 && WORD.test(text[s - 1])) s -= 1;
    else return [s, s + 1];
  }
  let e = s;
  while (s > 0 && WORD.test(text[s - 1])) s--;
  while (e < text.length && WORD.test(text[e])) e++;
  // Don't include trailing apostrophes/dashes.
  while (e > s + 1 && /['’_-]/.test(text[e - 1])) e--;
  return [s, e];
}

export function fullText(idx: TextIndex): string {
  return idx.nodes.map((n) => n.data).join('');
}

export interface Decoration {
  id: string;
  start: number;
  end: number;
  className: string;
}

/** Wrap each decoration's text in <mark> elements. Returns new HTML. */
const INLINE = new Set(['A', 'ABBR', 'B', 'CITE', 'CODE', 'EM', 'FONT', 'I', 'MARK', 'Q', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'U']);
const isInline = (n: Node | null) => !!n && (n.nodeType === Node.TEXT_NODE || INLINE.has((n as Element).tagName?.toUpperCase()));
/** Whitespace inside running text (e.g. between two spans), as opposed to between paragraphs. */
function betweenInline(t: Text) {
  const parent = t.parentElement;
  if (parent && INLINE.has(parent.tagName.toUpperCase())) return true;
  return isInline(t.previousSibling) && isInline(t.nextSibling);
}

export function decorate(html: string, decorations: Decoration[]): string {
  if (!decorations.length) return html;
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  for (const d of [...decorations].sort((a, b) => a.start - b.start)) {
    // Re-index each time: wrapping splits text nodes.
    const idx = indexText(tpl.content);
    for (let i = 0; i < idx.nodes.length; i++) {
      const node = idx.nodes[i];
      const ns = idx.starts[i];
      const ne = ns + node.data.length;
      if (ne <= d.start || ns >= d.end) continue;
      let target = node;
      const from = Math.max(0, d.start - ns);
      const to = Math.min(node.data.length, d.end - ns);
      if (from > 0) target = target.splitText(from);
      if (to - from < target.data.length) target.splitText(to - from);
      if (!target.data.trim() && !betweenInline(target)) continue; // leave whitespace between blocks alone
      const mark = document.createElement('mark');
      mark.className = d.className;
      mark.dataset.id = d.id;
      target.parentNode!.insertBefore(mark, target);
      mark.appendChild(target);
    }
  }
  return tpl.innerHTML;
}

/** A chapter's plain text from its HTML, with the same character offsets the reader uses. */
export function htmlText(html: string): string {
  const t = document.createElement('template');
  t.innerHTML = html;
  return fullText(indexText(t.content));
}
