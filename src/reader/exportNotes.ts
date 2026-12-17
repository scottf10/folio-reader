import { Capacitor } from '@capacitor/core';
import type { AnnotationRecord } from '../library/db';

export function annotationsMarkdown(
  title: string,
  author: string,
  annotations: AnnotationRecord[],
  chapterLabel: (spine: number) => string,
): string {
  const byOrder = [...annotations].sort((a, b) => a.spine - b.spine || a.start - b.start);
  const highlights = byOrder.filter((a) => a.kind === 'highlight');
  const bookmarks = byOrder.filter((a) => a.kind === 'bookmark');
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

  const lines = [`# ${title}`, '', `*${author}*`, '', `Highlights and notes exported from Folio on ${date}.`, ''];
  let lastSpine = -1;
  for (const h of highlights) {
    if (h.spine !== lastSpine) {
      lines.push(`## ${chapterLabel(h.spine)}`, '');
      lastSpine = h.spine;
    }
    lines.push(...h.text.split('\n').map((l) => `> ${l}`), '');
    if (h.note) lines.push(`**Note:** ${h.note.replace(/\n+/g, ' ')}`, '');
  }
  if (bookmarks.length) {
    lines.push('## Bookmarks', '');
    for (const b of bookmarks) lines.push(`- **${chapterLabel(b.spine)}** — “${b.text}…”`);
    lines.push('');
  }
  return lines.join('\n');
}

const safeName = (title: string) => `${title.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 60) || 'Book'} - Highlights.md`;

/** Save or share the Markdown: the Android share sheet in the app, a download in the browser. */
export async function shareMarkdown(title: string, markdown: string): Promise<'shared' | 'downloaded'> {
  const name = safeName(title);
  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);
    const { uri } = await Filesystem.writeFile({
      path: name,
      data: markdown,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    await Share.share({ title: `${title}: highlights`, files: [uri], dialogTitle: 'Share highlights' });
    return 'shared';
  }
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
