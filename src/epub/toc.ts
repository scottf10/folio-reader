import type { TocItem } from './parse';

/** A chapter's title from the table of contents (`nearest`: the last entry before it, for PDF pages). */
export function findChapterLabel(items: TocItem[], spine: number, nearest = false): string | undefined {
  let best: string | undefined;
  let bestAt = -1;
  const walk = (list: TocItem[]) => {
    for (const it of list) {
      if (it.spineIndex === spine && bestAt !== spine) [best, bestAt] = [it.label, spine];
      else if (nearest && it.spineIndex != null && it.spineIndex < spine && it.spineIndex > bestAt) [best, bestAt] = [it.label, it.spineIndex];
      walk(it.children);
    }
  };
  walk(items);
  return best;
}
