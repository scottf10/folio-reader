import JSZip from 'jszip';
import DOMPurify from 'dompurify';

export interface TocItem {
  label: string;
  /** Index into book.spine */
  spineIndex: number;
  /** Element id inside that chapter, if the link points to one */
  fragment?: string;
  children: TocItem[];
}

export interface Book {
  format: 'epub' | 'pdf';
  /** Pages with a fixed design (PDF): one spine item per page, no reflowing. */
  fixedLayout: boolean;
  title: string;
  author: string;
  spine: SpineItem[];
  toc: TocItem[];
  coverUrl?: string;
  /** Language code from the book's metadata, lower-case (e.g. "en", "es", "pt-br"), or "" */
  language: string;
  /** Load a chapter's sanitized HTML body (images rewritten to blob URLs). */
  loadChapter(index: number): Promise<string>;
  /** A chapter's plain text, without laying it out or drawing it (used to tell its language). */
  sampleText(index: number): Promise<string>;
  /** Free blob URLs. */
  close(): void;
}

export interface SpineItem {
  href: string;
  /** Approximate size in bytes, used to estimate whole-book progress. */
  size: number;
}

const XML = 'application/xml';

function resolve(base: string, rel: string): string {
  // Resolve a relative path inside the zip, e.g. ("OPS/text/a.xhtml", "../img/b.png").
  const clean = decodeURIComponent(rel.split('#')[0]);
  const parts = base.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

function text(el: Element | null | undefined): string {
  return el?.textContent?.trim() ?? '';
}

/** Find an element by local name regardless of XML namespace prefix (dc:title, opf:item...). */
function byName(root: Document | Element, name: string): Element[] {
  return Array.from(root.getElementsByTagName('*')).filter((e) => e.localName === name);
}

export async function openEpub(data: ArrayBuffer | Blob): Promise<Book> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error('it isn’t a valid EPUB file.');
  }
  const read = async (path: string) => {
    const f = zip.file(path);
    if (!f) throw new Error(`Missing file in EPUB: ${path}`);
    return f.async('string');
  };
  const parse = (s: string, type: DOMParserSupportedType = XML) =>
    new DOMParser().parseFromString(s, type);

  // 1. container.xml -> package document
  const container = parse(await read('META-INF/container.xml'));
  const opfPath = byName(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!opfPath) throw new Error('it isn’t a valid EPUB file (no package document).');
  const opf = parse(await read(opfPath));

  // Encrypted parts of the book. Font scrambling ("obfuscation") isn't copy protection, and Folio
  // uses its own fonts anyway, so only real encryption counts; it only matters if it covers chapters.
  const encrypted = new Set<string>();
  if (zip.file('META-INF/encryption.xml')) {
    const enc = parse(await read('META-INF/encryption.xml'));
    for (const ed of byName(enc, 'EncryptedData')) {
      const algo = byName(ed, 'EncryptionMethod')[0]?.getAttribute('Algorithm') ?? '';
      const uri = byName(ed, 'CipherReference')[0]?.getAttribute('URI');
      const fontScrambling = /idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC|obfuscation/i.test(algo);
      if (uri && !fontScrambling) encrypted.add(decodeURIComponent(uri.replace(/^\//, '')));
    }
  }
  const drmName = zip.file('META-INF/sinf.xml')
    ? 'Apple Books'
    : zip.file('META-INF/rights.xml')
      ? 'Adobe'
      : zip.file('META-INF/license.lcpl')
        ? 'Readium LCP'
        : '';

  // 2. Metadata
  const title = text(byName(opf, 'title')[0]) || 'Untitled';
  const author = byName(opf, 'creator').map(text).filter(Boolean).join(', ') || 'Unknown author';
  const language = (text(byName(opf, 'language')[0]) || '').toLowerCase();

  // 3. Manifest + spine
  const manifest = new Map<string, { href: string; type: string; props: string }>();
  for (const item of byName(opf, 'item')) {
    manifest.set(item.getAttribute('id')!, {
      href: resolve(opfPath, item.getAttribute('href') ?? ''),
      type: item.getAttribute('media-type') ?? '',
      props: item.getAttribute('properties') ?? '',
    });
  }
  const spine: SpineItem[] = [];
  for (const ref of byName(opf, 'itemref')) {
    const m = manifest.get(ref.getAttribute('idref') ?? '');
    if (!m || !/html/.test(m.type)) continue;
    // @ts-expect-error _data is JSZip's internal record; uncompressedSize is a good size estimate.
    const size: number = zip.file(m.href)?._data?.uncompressedSize ?? 10000;
    spine.push({ href: m.href, size });
  }
  if (!spine.length) throw new Error('This EPUB has no readable chapters.');
  const lockedChapters = spine.filter((s) => encrypted.has(s.href)).length;
  if (lockedChapters && lockedChapters === spine.length) {
    throw new Error(
      `this book is copy-protected${drmName ? ` with ${drmName} DRM` : ''}, so its text is encrypted and Folio can’t read it. ` +
        'If you bought it, check whether the store offers a DRM-free download.',
    );
  }
  const spineIndexOf = (href: string) => spine.findIndex((s) => s.href === href);

  // 4. Blob URLs for images (created lazily, cached)
  const blobUrls = new Map<string, string>();
  const blobFor = async (path: string) => {
    if (blobUrls.has(path)) return blobUrls.get(path)!;
    const f = zip.file(path);
    if (!f) return '';
    const type = [...manifest.values()].find((m) => m.href === path)?.type || '';
    const url = URL.createObjectURL(new Blob([await f.async('arraybuffer')], { type }));
    blobUrls.set(path, url);
    return url;
  };

  // 5. Cover
  let coverUrl: string | undefined;
  const coverItem =
    [...manifest.values()].find((m) => m.props.includes('cover-image')) ??
    manifest.get(byName(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content') ?? '');
  if (coverItem && coverItem.type.startsWith('image/')) coverUrl = await blobFor(coverItem.href);

  // 6. Table of contents: EPUB 3 nav document, else EPUB 2 NCX
  const toTarget = (base: string, href: string) => {
    const [, frag] = href.split('#');
    return { spineIndex: spineIndexOf(resolve(base, href)), fragment: frag || undefined };
  };
  let toc: TocItem[] = [];
  const nav = [...manifest.values()].find((m) => m.props.split(' ').includes('nav'));
  if (nav) {
    const doc = parse(await read(nav.href), 'application/xhtml+xml');
    const navEl =
      byName(doc, 'nav').find((n) => /toc/.test(n.getAttribute('epub:type') ?? n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? '')) ??
      byName(doc, 'nav')[0];
    const walk = (ol: Element | undefined): TocItem[] =>
      ol
        ? Array.from(ol.children)
            .filter((li) => li.localName === 'li')
            .map((li) => {
              const a = Array.from(li.children).find((c) => c.localName === 'a' || c.localName === 'span');
              const href = a?.getAttribute('href') ?? '';
              const t = href ? toTarget(nav.href, href) : { spineIndex: -1 };
              return {
                label: text(a) || 'Untitled',
                ...t,
                children: walk(Array.from(li.children).find((c) => c.localName === 'ol')),
              };
            })
        : [];
    toc = walk(navEl && byName(navEl, 'ol')[0]);
  } else {
    const ncxId = byName(opf, 'spine')[0]?.getAttribute('toc');
    const ncx = ncxId ? manifest.get(ncxId) : [...manifest.values()].find((m) => m.type.includes('ncx'));
    if (ncx) {
      const doc = parse(await read(ncx.href));
      const walk = (parent: Element | undefined): TocItem[] =>
        parent
          ? Array.from(parent.children)
              .filter((c) => c.localName === 'navPoint')
              .map((np) => ({
                label: text(byName(np, 'text')[0]),
                ...toTarget(ncx.href, byName(np, 'content')[0]?.getAttribute('src') ?? ''),
                children: walk(np),
              }))
          : [];
      toc = walk(byName(doc, 'navMap')[0]);
    }
  }
  if (!toc.length) toc = spine.map((_, i) => ({ label: `Section ${i + 1}`, spineIndex: i, children: [] }));

  // 7. Chapter loader
  const chapterCache = new Map<number, Promise<string>>();
  const loadChapter = (index: number) => {
    if (!chapterCache.has(index)) {
      chapterCache.set(
        index,
        (async () => {
          const { href } = spine[index];
          if (encrypted.has(href))
            return '<p><em>This part of the book is copy-protected, so Folio can’t show it.</em></p>';
          const raw = await read(href);
          let doc = parse(raw, 'application/xhtml+xml');
          if (doc.getElementsByTagName('parsererror').length) doc = parse(raw, 'text/html');
          const body = doc.getElementsByTagName('body')[0] ?? doc.documentElement;

          // Rewrite images (img src, svg image href) to blob URLs.
          for (const img of Array.from(body.querySelectorAll('img, image'))) {
            const attr = img.localName === 'img' ? 'src' : img.hasAttribute('href') ? 'href' : 'xlink:href';
            const src = img.getAttribute(attr) ?? img.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
            if (src && !/^(data|blob|https?):/.test(src)) img.setAttribute(attr, await blobFor(resolve(href, src)));
          }
          // Rewrite internal links to "#folio:<spineIndex>:<fragment>" so the reader can follow them.
          for (const a of Array.from(body.querySelectorAll('a[href]'))) {
            const h = a.getAttribute('href')!;
            if (/^[a-z]+:/i.test(h)) continue;
            const t = h.startsWith('#')
              ? { spineIndex: index, fragment: h.slice(1) }
              : toTarget(href, h);
            a.setAttribute('href', `#folio:${t.spineIndex}:${t.fragment ?? ''}`);
          }
          // Nothing in a book loads from the internet: a remote picture would tell its server who is
          // reading what, and when. (Links stay; they open only when tapped.)
          for (const el of Array.from(body.querySelectorAll('[src], [srcset], [poster], [href], [*|href]'))) {
            if (el.localName === 'a') continue;
            for (const attr of Array.from(el.attributes)) {
              if (attr.name === 'srcset' || (/^(src|poster|href|xlink:href)$/.test(attr.name) && /^\s*(https?:)?\/\//i.test(attr.value)))
                el.removeAttributeNode(attr);
            }
          }
          // Serialize as HTML (not XML) so empty elements like <a id="x"/> don't swallow what follows.
          const htmlDoc = document.implementation.createHTMLDocument('');
          for (const n of Array.from(body.childNodes)) htmlDoc.body.appendChild(htmlDoc.importNode(n, true));
          return DOMPurify.sanitize(htmlDoc.body.innerHTML, {
            FORBID_TAGS: ['style', 'link', 'form', 'input', 'button', 'iframe', 'object', 'embed'],
            FORBID_ATTR: ['style'],
            ALLOWED_URI_REGEXP: /^(?:blob:|https?:|mailto:|#)/i,
          });
        })(),
      );
    }
    return chapterCache.get(index)!;
  };

  return {
    format: 'epub',
    fixedLayout: false,
    title,
    author,
    spine,
    toc,
    coverUrl,
    language,
    loadChapter,
    async sampleText(index: number) {
      const { href } = spine[index] ?? {};
      if (!href || encrypted.has(href)) return '';
      const raw = await read(href);
      let doc = parse(raw, 'application/xhtml+xml');
      if (doc.getElementsByTagName('parsererror').length) doc = parse(raw, 'text/html');
      return (doc.getElementsByTagName('body')[0] ?? doc.documentElement).textContent ?? '';
    },
    close() {
      blobUrls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}
