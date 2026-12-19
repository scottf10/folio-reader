// PDF books, drawn with PDF.js. Each PDF page becomes one "chapter" holding a picture of the page
// plus an invisible, correctly placed text layer, so selecting, highlighting, copying and
// translating work the same as in an EPUB (for PDFs that contain text rather than scans).
let lib = null;
function pdfjs() {
    lib ??= (async () => {
        const [m, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
        m.GlobalWorkerOptions.workerSrc = worker.default;
        return m;
    })();
    return lib;
}
/** Thrown when a PDF needs a password (or the one given was wrong). */
let renderHeld = false;
const heldSteps = [];
/**
 * Pause drawing PDF pages in the background (during a page-turn animation, so it stays smooth)
 * and resume it afterwards.
 */
export function holdPdfRendering(hold) {
    renderHeld = hold;
    if (!hold)
        heldSteps.splice(0).forEach((go) => go());
}
export class PdfPasswordError extends Error {
    incorrect;
    constructor(incorrect) {
        super(incorrect ? 'That password isn’t right.' : 'This PDF needs a password.');
        this.incorrect = incorrect;
    }
}
export function isPdf(bytes) {
    // "%PDF" near the start of the file
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
    return head.includes('%PDF-');
}
const asset = (dir) => new URL(`pdfjs/${dir}/`, document.baseURI).href;
/** Longest side of a rendered page, in device pixels: sharp on a high-density tablet screen. */
const RENDER_PX = 2200;
/** Rendered pages kept in memory; older ones are freed and redrawn if you go back. */
const KEEP_PAGES = 24;
export async function openPdf(data, opts = {}) {
    const m = await pdfjs();
    const bytes = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data.slice(0));
    let doc;
    try {
        doc = await m.getDocument({
            data: bytes,
            password: opts.password,
            cMapUrl: asset('cmaps'),
            cMapPacked: true,
            standardFontDataUrl: asset('standard_fonts'),
            wasmUrl: asset('wasm'),
            enableXfa: false,
        }).promise;
    }
    catch (e) {
        if (e instanceof m.PasswordException)
            throw new PdfPasswordError(e.code === m.PasswordResponses.INCORRECT_PASSWORD);
        throw new Error('it isn’t a readable PDF file.');
    }
    // Metadata
    const meta = await doc.getMetadata().catch(() => null);
    const info = (meta?.info ?? {});
    const str = (v) => (typeof v === 'string' ? v.trim() : '');
    const fileTitle = (opts.name ?? '').replace(/^.*[\\/]/, '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
    const title = str(info.Title) || fileTitle || 'Untitled PDF';
    const author = str(info.Author) || 'Unknown author';
    const spine = Array.from({ length: doc.numPages }, (_, i) => ({ href: `page-${i + 1}`, size: 1 }));
    // Contents: the PDF's own outline (bookmarks), else one entry per page.
    const pageOf = async (dest) => {
        try {
            const d = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
            const ref = d?.[0];
            if (typeof ref === 'number')
                return ref;
            if (ref && typeof ref === 'object')
                return await doc.getPageIndex(ref);
        }
        catch {
            /* unresolvable link */
        }
        return -1;
    };
    const outline = await doc.getOutline().catch(() => null);
    const walk = async (items) => Promise.all(items.map(async (it) => ({
        label: it.title || 'Untitled',
        spineIndex: await pageOf(it.dest),
        children: it.items?.length ? await walk(it.items) : [],
    })));
    let toc = outline?.length ? await walk(outline) : [];
    if (!toc.some((t) => t.spineIndex >= 0))
        toc = spine.map((_, i) => ({ label: `Page ${i + 1}`, spineIndex: i, children: [] }));
    // Page rendering
    const blobUrls = new Set();
    const render = async (index, maxPx, type = 'image/jpeg') => {
        const page = await doc.getPage(index + 1);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(4, maxPx / Math.max(base.width, base.height));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        const task = page.render({ canvas, viewport: vp, background: '#fff' });
        // PDF.js draws in short steps on the main thread; hold them while a page is turning.
        task.onContinue = (go) => (renderHeld ? heldSteps.push(go) : go());
        await task.promise;
        const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('render failed'))), type, 0.9));
        canvas.width = canvas.height = 0; // free the pixels now
        const url = URL.createObjectURL(blob);
        blobUrls.add(url);
        return { url, page, base };
    };
    const coverUrl = await render(0, 600)
        .then((r) => r.url)
        .catch(() => undefined);
    const measureCtx = document.createElement('canvas').getContext('2d');
    const pageCache = new Map();
    const loadChapter = (index) => {
        const hit = pageCache.get(index);
        if (hit) {
            // Most recently used last
            pageCache.delete(index);
            pageCache.set(index, hit);
            return hit.html;
        }
        const entry = { html: Promise.resolve('') };
        entry.html = (async () => {
            const { url, page, base } = await render(index, RENDER_PX);
            entry.url = url;
            // Decode the picture now, in the background, so the page doesn't stall the first time
            // it comes into view halfway through a page turn.
            const pre = new Image();
            pre.src = url;
            await pre.decode().catch(() => undefined);
            const W = base.width;
            const H = base.height;
            const text = await page.getTextContent().catch(() => null);
            const spans = [];
            const items = (text?.items ?? []).filter((it) => 'str' in it);
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                if (!it.str)
                    continue;
                const tx = m.Util.transform(base.transform, it.transform);
                const angle = Math.atan2(tx[1], tx[0]);
                if (Math.abs(angle) > 0.01)
                    continue; // rotated text: skipped for now
                const fontH = Math.hypot(tx[2], tx[3]);
                if (fontH < 1)
                    continue;
                const left = tx[4];
                const top = tx[5] - fontH * 0.85; // baseline → top of the letters
                measureCtx.font = `${fontH}px sans-serif`;
                const natural = measureCtx.measureText(it.str).width || 1;
                const sx = (it.width * base.scale) / natural;
                // A space between this run of text and the next, unless they're parts of one word.
                let sep = '';
                const next = items[i + 1];
                if (it.hasEOL)
                    sep = it.str.endsWith('-') ? '' : ' ';
                else if (next?.str && !/\s$/.test(it.str) && !/^\s/.test(next.str)) {
                    const ntx = m.Util.transform(base.transform, next.transform);
                    const gap = ntx[4] - (left + it.width * base.scale);
                    const sameLine = Math.abs(ntx[5] - tx[5]) < fontH * 0.5;
                    if (!sameLine || gap > fontH * 0.15)
                        sep = ' ';
                }
                spans.push(`<span style="left:${pct(left, W)}%;top:${pct(top, H)}%;font-size:${pct(fontH, H)}cqh;transform:scaleX(${sx.toFixed(4)})">${escape(it.str + sep)}</span>`);
            }
            return (`<div class="pdf-page" style="--ar:${(W / H).toFixed(5)}">` +
                `<img class="pdf-img" src="${url}" alt="Page ${index + 1}">` +
                `<div class="pdf-text">${spans.join('')}</div></div>`);
        })();
        pageCache.set(index, entry);
        // Forget the oldest pages beyond the limit.
        while (pageCache.size > KEEP_PAGES) {
            const [oldest, old] = pageCache.entries().next().value;
            pageCache.delete(oldest);
            if (old.url) {
                URL.revokeObjectURL(old.url);
                blobUrls.delete(old.url);
            }
        }
        return entry.html;
    };
    return {
        format: 'pdf',
        fixedLayout: true,
        title,
        author,
        // The PDF's own language setting, when it has one (e.g. "pt-BR")
        language: str(info.Language).toLowerCase(),
        spine,
        toc,
        coverUrl,
        loadChapter,
        async sampleText(index) {
            const page = await doc.getPage(index + 1);
            const text = await page.getTextContent().catch(() => null);
            return (text?.items ?? []).map((it) => ('str' in it ? it.str + (it.hasEOL ? ' ' : '') : '')).join('');
        },
        close() {
            blobUrls.forEach((u) => URL.revokeObjectURL(u));
            doc.loadingTask.destroy();
        },
    };
}
const pct = (v, of) => ((v / of) * 100).toFixed(3);
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
