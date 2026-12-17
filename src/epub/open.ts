import { openEpub, type Book } from './parse';
import { isPdf, openPdf } from './pdf';

export type BookFormat = 'epub' | 'pdf';

export async function detectFormat(data: ArrayBuffer | Blob): Promise<BookFormat | null> {
  const head = new Uint8Array(await (data instanceof Blob ? data.slice(0, 1024).arrayBuffer() : data.slice(0, 1024)));
  if (isPdf(head)) return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b) return 'epub'; // "PK": a zip file
  return null;
}

/** Open an EPUB or PDF. `name` is the file name (a PDF without a title uses it); `password` is for locked PDFs. */
export async function openBook(data: ArrayBuffer | Blob, opts: { name?: string; password?: string } = {}): Promise<Book> {
  const format = await detectFormat(data);
  if (format === 'pdf') return openPdf(data, opts);
  if (format === 'epub') return openEpub(data);
  throw new Error(looksLikeKindle(opts.name) ? KINDLE : 'it isn’t an EPUB or PDF file.');
}

const looksLikeKindle = (name = '') => /\.(mobi|azw\d?|kfx|prc)$/i.test(name);
const KINDLE =
  'it’s a Kindle file. Folio reads EPUB and PDF; a DRM-free Kindle book can be converted to EPUB with the free Calibre app.';
