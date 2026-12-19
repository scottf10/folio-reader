import { db, newId, type AudioChapter, type AudioTrackRecord, type BookRecord } from '../library/db';
import { trail } from '../diag/log';

/**
 * Importing audiobooks: one file (an M4B with chapters, say), or several files that together make
 * one book (a chapter per file, in order). Titles, authors, covers, lengths and chapters come from
 * the files' own tags where they have them; the import dialog lets the reader fix them.
 *
 * Imported audio is stored as it came (never re-encoded) and never deleted automatically.
 */

export const AUDIO_ACCEPT = '.mp3,.m4b,.m4a,.aac,.wav,.flac,.ogg,.oga,.opus,.weba,.webm,audio/*';
const AUDIO_EXT = /\.(mp3|m4b|m4a|mp4|aac|wav|flac|ogg|oga|opus|weba|webm)$/i;
export const isAudioFile = (f: File) => /^audio\//.test(f.type) || AUDIO_EXT.test(f.name);

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4b: 'audio/mp4',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg; codecs=opus',
  weba: 'audio/webm',
  webm: 'audio/webm',
};
const mimeOf = (f: File) => {
  const ext = f.name.match(AUDIO_EXT)?.[1]?.toLowerCase();
  return (f.type && f.type !== 'application/octet-stream' ? f.type : '') || (ext ? MIME[ext] : '') || 'audio/mpeg';
};

/** What a file says about itself */
export interface Probed {
  file: File;
  name: string;
  mime: string;
  size: number;
  title?: string;
  album?: string;
  artist?: string;
  narrator?: string;
  track?: number;
  disc?: number;
  /** Seconds */
  duration: number;
  cover?: Blob;
  chapters: { title: string; start: number }[];
  /** This device can play it */
  playable: boolean;
  /** Why not */
  problem?: string;
  /** Content fingerprint (to spot the same file imported twice) */
  hash: string;
}

/** Length of a file, and whether it plays here, by asking the device's own player. */
function playerProbe(blob: Blob): Promise<{ duration: number; ok: boolean }> {
  return new Promise((resolve) => {
    const a = new Audio();
    const url = URL.createObjectURL(blob);
    const done = (r: { duration: number; ok: boolean }) => {
      clearTimeout(t);
      a.removeAttribute('src');
      a.load();
      URL.revokeObjectURL(url);
      resolve(r);
    };
    const t = setTimeout(() => done({ duration: 0, ok: a.readyState > 0 }), 15000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done({ duration: Number.isFinite(a.duration) ? a.duration : 0, ok: true });
    a.onerror = () => done({ duration: 0, ok: false });
    a.src = url;
  });
}

/** Fingerprint from the size and the first and last 256 KB: quick even for a 500 MB file. */
async function fingerprint(f: Blob): Promise<string> {
  const part = 256 * 1024;
  const head = await f.slice(0, part).arrayBuffer();
  const tail = await f.slice(Math.max(0, f.size - part)).arrayBuffer();
  const buf = new Uint8Array(head.byteLength + tail.byteLength + 8);
  buf.set(new Uint8Array(head), 0);
  buf.set(new Uint8Array(tail), head.byteLength);
  new DataView(buf.buffer).setFloat64(buf.length - 8, f.size);
  if (crypto?.subtle) {
    const d = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(d).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0x811c9dc5;
  for (const b of buf) h = Math.imul(h ^ b, 16777619);
  return `${(h >>> 0).toString(16)}${f.size.toString(16)}`;
}

/** "03 - The Boy.mp3" → "The Boy" */
export function titleFromName(name: string): string {
  return (
    name
      .replace(AUDIO_EXT, '')
      .replace(/^[\s\d._-]*(?=\D)/, '')
      .replace(/[_]+/g, ' ')
      .trim() || name
  );
}

export async function probe(file: File): Promise<Probed> {
  const mime = mimeOf(file);
  const base: Probed = { file, name: file.name, mime, size: file.size, duration: 0, chapters: [], playable: false, hash: '' };
  const [tags, player, hash] = await Promise.all([
    import('music-metadata')
      .then((mm) => mm.parseBlob(file, { duration: false, skipPostHeaders: true, includeChapters: true }))
      .catch(() => null),
    playerProbe(file),
    fingerprint(file),
  ]);
  base.hash = hash;
  base.playable = player.ok;
  if (!player.ok) base.problem = 'This device can’t play this kind of audio file.';
  base.duration = player.duration || tags?.format.duration || 0;
  if (tags) {
    const c = tags.common;
    base.title = c.title || undefined;
    base.album = c.album || undefined;
    base.artist = c.albumArtist || c.artist || undefined;
    // Audiobook files often name the narrator as the composer.
    base.narrator = c.composers?.[0] || undefined;
    base.track = c.trackNumber ?? undefined;
    base.disc = c.discNumber ?? undefined;
    const pic = c.picture?.[0];
    if (pic) base.cover = new Blob([pic.data as BlobPart], { type: pic.format || 'image/jpeg' });
    const chapters = c.chapters ?? tags.format.chapters ?? [];
    base.chapters = chapters
      .map((ch, i) => ({
        title: ch.title?.trim() || `Chapter ${i + 1}`,
        start:
          ch.start != null
            ? ch.start / (ch.timeScale ?? 1)
            : ch.sampleOffset != null && tags.format.sampleRate
              ? ch.sampleOffset / tags.format.sampleRate
              : 0,
      }))
      .filter((ch, i, all) => i === 0 || ch.start > all[i - 1].start);
  }
  return base;
}

// ---------- Planning an import ----------

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .split(/[:–—]| - /)[0]
    .replace(/\b(the|a|an|el|la|los|las|o|os|as|um|uma)\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(unabridged|abridged|audiobook|audio book)\b/g, '')
    .trim();

/** One audiobook to create (or add to a book) */
export interface ImportPlan {
  files: Probed[];
  title: string;
  author: string;
  narrator: string;
  cover?: Blob;
  /** Add to this library entry instead of making a new one */
  attachTo: string | null;
}

/** Order files the way the book runs: disc, track number, then file name (1, 2, 10). */
export const orderFiles = (files: Probed[]) =>
  [...files].sort((a, b) => (a.disc ?? 0) - (b.disc ?? 0) || (a.track ?? 1e9) - (b.track ?? 1e9) || natural.compare(a.name, b.name));

/** A sensible default: files of the same album make one book; a lone file is a book of its own. */
export function planImport(probed: Probed[], books: BookRecord[], combine: boolean): ImportPlan[] {
  const ok = probed.filter((p) => p.playable);
  const groups: Probed[][] = [];
  if (combine) groups.push(orderFiles(ok));
  else {
    const byAlbum = new Map<string, Probed[]>();
    for (const p of ok) {
      const k = p.album ? `album:${p.album}` : `file:${p.name}`;
      byAlbum.set(k, [...(byAlbum.get(k) ?? []), p]);
    }
    groups.push(...[...byAlbum.values()].map(orderFiles));
  }
  return groups
    .filter((g) => g.length)
    .map((g) => {
      const first = g[0];
      const title = (g.length > 1 ? first.album : first.album || first.title) || titleFromName(first.name);
      const author = first.artist ?? '';
      return {
        files: g,
        title,
        author,
        narrator: first.narrator ?? '',
        cover: g.find((p) => p.cover)?.cover,
        attachTo: matchBook(title, books)?.id ?? null,
      };
    });
}

/** An e-book already in the library that this audiobook belongs to, by title. */
export function matchBook(title: string, books: BookRecord[]): BookRecord | undefined {
  const t = norm(title);
  if (!t) return undefined;
  return books.find((b) => b.format !== 'audio' && norm(b.title) === t);
}

// ---------- Importing ----------

export type ImportProgress = (message: string, fraction: number) => void;

/** Chapters for a list of files: each file's own chapters, or the file as one chapter. */
function chaptersFor(files: Probed[]): AudioChapter[] {
  const out: AudioChapter[] = [];
  files.forEach((f, file) => {
    if (f.chapters.length > 1) {
      f.chapters.forEach((ch, i) => {
        const end = f.chapters[i + 1]?.start ?? f.duration;
        out.push({ title: ch.title, file, start: ch.start, duration: Math.max(0, end - ch.start) });
      });
    } else {
      out.push({ title: f.title || titleFromName(f.name), file, start: 0, duration: f.duration });
    }
  });
  return out;
}

export interface AudioImportResult {
  bookId: string;
  title: string;
  duplicate: boolean;
}

/**
 * Store an audiobook: its files (as they are), chapters and details, as a new library entry or
 * added to an existing book. The same files imported again return the existing audiobook.
 */
export async function importAudiobook(plan: ImportPlan, onProgress?: ImportProgress): Promise<AudioImportResult> {
  const id = `a:${plan.files.map((f) => f.hash).join('.')}`.slice(0, 120);
  const existing = await db.audioTracks.get(id);
  if (existing) {
    const b = await db.books.get(existing.bookId);
    return { bookId: existing.bookId, title: b?.title ?? plan.title, duplicate: true };
  }
  const now = Date.now();
  const bookId = plan.attachTo ?? `au${plan.files[0].hash}`;
  const total = plan.files.reduce((s, f) => s + f.size, 0);
  const fileIds = plan.files.map(() => newId('af'));
  let copied = 0;
  try {
    // One file at a time: a large audiobook is copied into Folio's storage piece by piece.
    for (const [i, f] of plan.files.entries()) {
      onProgress?.(plan.files.length > 1 ? `Copying file ${i + 1} of ${plan.files.length}…` : 'Copying the audio…', copied / total);
      await db.audioFiles.put({ id: fileIds[i], trackId: id, blob: f.file, size: f.size });
      copied += f.size;
    }
    const track: AudioTrackRecord = {
      id,
      bookId,
      kind: 'imported',
      addedAt: now,
      size: total,
      files: plan.files.map((f, i) => ({ id: fileIds[i], name: f.name, size: f.size, duration: f.duration, mime: f.mime })),
      chapters: chaptersFor(plan.files),
      duration: plan.files.reduce((s, f) => s + f.duration, 0),
      narrator: plan.narrator || undefined,
    };
    await db.transaction('rw', db.audioTracks, db.books, async () => {
      await db.audioTracks.put(track);
      if (plan.attachTo) {
        // Give the e-book the audiobook's cover if it has none.
        const b = await db.books.get(plan.attachTo);
        if (b && !b.coverBlob && plan.cover) await db.books.update(plan.attachTo, { coverBlob: plan.cover });
      } else {
        await db.books.put({
          id: bookId,
          title: plan.title.trim() || 'Untitled Audiobook',
          author: plan.author.trim(),
          coverBlob: plan.cover,
          fileSize: 0,
          addedAt: now,
          lastOpenedAt: 0,
          progress: 0,
          status: 'none',
          collections: [],
          format: 'audio',
        });
      }
    });
    onProgress?.('Done', 1);
    navigator.storage?.persist?.().catch(() => undefined);
    trail(`imported audiobook “${plan.title}” (${plan.files.length} file(s))`);
    return { bookId, title: plan.title, duplicate: false };
  } catch (e) {
    // Don't leave half an audiobook behind.
    await db.audioFiles.bulkDelete(fileIds).catch(() => undefined);
    await db.audioTracks.delete(id).catch(() => undefined);
    throw e;
  }
}

/**
 * Remove an imported audiobook's audio. An audiobook-only entry goes from the library with it;
 * an e-book it was added to stays, with its highlights and reading progress.
 */
export async function deleteImported(trackId: string) {
  await db.transaction('rw', db.audioTracks, db.audioFiles, db.books, async () => {
    const t = await db.audioTracks.get(trackId);
    if (!t) return;
    await db.audioFiles.where('trackId').equals(trackId).delete();
    await db.audioTracks.delete(trackId);
    const b = await db.books.get(t.bookId);
    const others = await db.audioTracks.where('bookId').equals(t.bookId).count();
    if (b?.format === 'audio' && !others) await db.books.delete(t.bookId);
  });
}

/** Clear out storage left behind by interrupted imports and deleted books. */
export async function cleanOrphans(): Promise<number> {
  let removed = 0;
  const trackIds = new Set(await db.audioTracks.toCollection().primaryKeys());
  const orphanFiles: string[] = [];
  await db.audioFiles.each((f) => {
    if (!trackIds.has(f.trackId)) orphanFiles.push(f.id);
  });
  if (orphanFiles.length) await db.audioFiles.bulkDelete(orphanFiles);
  removed += orphanFiles.length;
  const bookIds = new Set(await db.books.toCollection().primaryKeys());
  const orphanTracks = (await db.audioTracks.toArray()).filter((t) => !bookIds.has(t.bookId)).map((t) => t.id);
  if (orphanTracks.length) {
    await db.audioTracks.bulkDelete(orphanTracks);
    await db.audioFiles.where('trackId').anyOf(orphanTracks).delete();
    removed += orphanTracks.length;
  }
  // Saved passages pointing at tracks that no longer exist go back to the temporary cache.
  const live = new Set(await db.audioTracks.toCollection().primaryKeys());
  await db.ttsAudio
    .filter((r) => !!r.tracks?.some((t) => !live.has(t)))
    .modify((r) => {
      r.tracks = (r.tracks ?? []).filter((t) => live.has(t));
      removed++;
    });
  return removed;
}
