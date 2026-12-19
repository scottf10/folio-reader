/**
 * Backing up and restoring the library, as one ordinary zip file that belongs to you:
 *
 *   folio-backup.json        everything Folio knows: books, places, highlights and notes,
 *                            collections, audiobook positions, translations, settings
 *   README.txt               what's in it, in plain words
 *   highlights/<book>.md     your highlights and notes, readable anywhere
 *   books/<title>.epub|pdf   the book files themselves (optional)
 *   audiobooks/<title>/...   imported audiobook files, as they were (optional)
 *   narration/<id>.ogg|...   saved narration from online voices (optional)
 *   covers/<id>.jpg|png      covers
 *
 * API keys are never put in a backup. Restoring merges with what's on the device: nothing is
 * deleted, and for anything on both, the newer of the two wins. A book whose file isn't in the
 * backup (and isn't on the device) keeps its highlights and place: they come back when that
 * book is added again (a book's id is a fingerprint of its file).
 */
import {
  db,
  type AnnotationRecord,
  type AudioTrackRecord,
  type BookRecord,
  type CollectionRecord,
  type TranslationRecord,
  type TtsAudioRecord,
} from './db';
import { annotationsMarkdown } from '../reader/exportNotes';
import { makeZip, readZip, type ZipEntry, type ZipInput } from './zip';

export const BACKUP_FORMAT = 'folio-backup';
export const BACKUP_VERSION = 1;
const MANIFEST = 'folio-backup.json';

/**
 * Settings that go in a backup. An allow-list, so a key added later (an API key, say) is left
 * out unless it's named here. Per-book settings use the prefixes.
 */
const SETTINGS = [
  'folio.reader.settings',
  'folio.tts.prefs',
  'folio.audio.prefs',
  'folio.appearance',
  'folio.appTheme',
  'folio.layout',
  'folio.sort',
  'folio.filter',
  'folio.hlColor',
  'folio.translateTo',
  'folio.audioCacheLimit',
  'folio.voicesUsed',
];
const SETTING_PREFIXES = ['folio.readIn.', 'folio.bookLang.'];
const isBackedUpSetting = (k: string) => SETTINGS.includes(k) || SETTING_PREFIXES.some((p) => k.startsWith(p));

/** Books (and their highlights) waiting for their file to be added again, by book id */
const PENDING = 'folio.pendingRestore';

export interface BackupChoice {
  /** The EPUB and PDF files */
  books: boolean;
  /** Imported audiobook files */
  audiobooks: boolean;
  /** Narration saved from online voices */
  narration: boolean;
}

export interface BackupSizes {
  /** Places, highlights, settings... (always included) */
  data: number;
  books: number;
  audiobooks: number;
  narration: number;
  counts: { books: number; highlights: number; audiobooks: number };
}

type BookEntry = Omit<BookRecord, 'coverBlob'> & { file?: string; cover?: string };
type TrackEntry = Omit<AudioTrackRecord, 'files'> & {
  files?: (NonNullable<AudioTrackRecord['files']>[number] & { path?: string })[];
};
type NarrationEntry = Omit<TtsAudioRecord, 'audio'> & { path?: string; mime: string };

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  app: string;
  created: string;
  includes: BackupChoice;
  books: BookEntry[];
  collections: CollectionRecord[];
  annotations: AnnotationRecord[];
  translations: TranslationRecord[];
  audioTracks: TrackEntry[];
  narration: NarrationEntry[];
  settings: Record<string, string>;
}

const README = `Folio backup
============

This is an ordinary zip file. Everything in it is yours, in open formats:

- folio-backup.json: your library as Folio keeps it: books, where you are in each one,
  highlights and notes, collections, audiobook positions, translations and settings (JSON).
- highlights/: your highlights and notes for each book, as Markdown text files.
- books/: the book files (EPUB or PDF), if you chose to include them.
- audiobooks/: your imported audiobook files, as they were, if you chose to include them.
- narration/: audio saved from online voices, if you chose to include it.
- covers/: book covers.

No API keys or passwords are ever included.

To restore: Folio > Storage & Downloads > Restore from a Backup. Restoring adds to what's
already in Folio; it never deletes anything.
`;

const safe = (s: string, max = 60) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'Untitled';
const extOf = (mime: string, fallback: string) =>
  ({
    'application/epub+zip': 'epub',
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/wave': 'wav',
    'audio/mp4': 'm4a',
  })[mime.split(';')[0].trim()] ?? fallback;

/** How big each part of a backup would be, to choose what to include. */
export async function backupSizes(): Promise<BackupSizes> {
  const [books, files, tracks, audioFiles, saved, annotations, translations] = await Promise.all([
    db.books.toArray(),
    db.files.toArray(),
    db.audioTracks.toArray(),
    db.audioFiles.toArray(),
    db.ttsAudio.filter((r) => !!r.tracks?.length).toArray(),
    db.annotations.count(),
    db.translations.toArray(),
  ]);
  const covers = books.reduce((s, b) => s + (b.coverBlob?.size ?? 0), 0);
  return {
    data: covers + translations.reduce((s, t) => s + t.html.length, 0) + annotations * 400 + books.length * 600,
    books: files.reduce((s, f) => s + f.blob.size, 0),
    audiobooks: audioFiles.reduce((s, f) => s + f.blob.size, 0),
    narration: saved.reduce((s, r) => s + r.audio.size, 0),
    counts: { books: books.length, highlights: annotations, audiobooks: tracks.filter((t) => t.kind === 'imported').length },
  };
}

/** Make a backup. Returns the zip and a name for it. */
export async function makeBackup(choice: BackupChoice, onProgress?: (fraction: number) => void): Promise<{ blob: Blob; name: string }> {
  const [books, collections, annotations, translations, tracks] = await Promise.all([
    db.books.toArray(),
    db.collections.toArray(),
    db.annotations.toArray(),
    db.translations.toArray(),
    db.audioTracks.toArray(),
  ]);
  const files: ZipInput[] = [];
  const used = new Set<string>();
  /** A file name not used yet in the zip */
  const unique = (path: string) => {
    let p = path;
    for (let n = 2; used.has(p.toLowerCase()); n++) p = path.replace(/(\.[^./]+)?$/, ` (${n})$1`);
    used.add(p.toLowerCase());
    return p;
  };

  const bookEntries: BookEntry[] = [];
  for (const b of books) {
    const { coverBlob, ...rest } = b;
    const entry: BookEntry = { ...rest };
    if (coverBlob) {
      entry.cover = unique(`covers/${b.id}.${extOf(coverBlob.type, 'jpg')}`);
      files.push({ name: entry.cover, data: coverBlob });
    }
    if (choice.books && b.format !== 'audio') {
      const f = await db.files.get(b.id);
      if (f) {
        entry.file = unique(`books/${safe(b.title)}${b.author ? ` - ${safe(b.author, 40)}` : ''}.${extOf(f.blob.type, b.format === 'pdf' ? 'pdf' : 'epub')}`);
        files.push({ name: entry.file, data: f.blob });
      }
    }
    bookEntries.push(entry);
  }

  const trackEntries: TrackEntry[] = [];
  for (const t of tracks) {
    const entry: TrackEntry = { ...t, files: t.files?.map((f) => ({ ...f })) };
    if (t.kind === 'imported' && choice.audiobooks && entry.files) {
      const title = books.find((b) => b.id === t.bookId)?.title ?? 'Audiobook';
      for (const f of entry.files) {
        const rec = await db.audioFiles.get(f.id);
        if (!rec) continue;
        f.path = unique(`audiobooks/${safe(title)}/${safe(f.name, 100)}`);
        files.push({ name: f.path, data: rec.blob });
      }
    }
    trackEntries.push(entry);
  }

  const narration: NarrationEntry[] = [];
  if (choice.narration) {
    await db.ttsAudio
      .filter((r) => !!r.tracks?.length)
      .each((r) => {
        const { audio, ...rest } = r;
        const path = unique(`narration/${r.id}.${extOf(audio.type, 'audio')}`);
        files.push({ name: path, data: audio });
        narration.push({ ...rest, path, mime: audio.type });
      });
  }

  const settings: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (isBackedUpSetting(k)) settings[k] = localStorage.getItem(k)!;
  }

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    app: 'Folio',
    created: new Date().toISOString(),
    includes: choice,
    books: bookEntries,
    collections,
    annotations,
    translations,
    audioTracks: trackEntries,
    narration,
    settings,
  };

  // Highlights and notes as plain Markdown, one file per book
  const notes: ZipInput[] = [];
  for (const b of books) {
    const mine = annotations.filter((a) => a.bookId === b.id);
    if (!mine.length) continue;
    const md = annotationsMarkdown(b.title, b.author, mine, (spine) => mine.find((a) => a.spine === spine && a.chapter)?.chapter ?? `Chapter ${spine + 1}`);
    notes.push({ name: unique(`highlights/${safe(b.title)}.md`), data: md });
  }

  const all: ZipInput[] = [
    { name: 'README.txt', data: README },
    { name: MANIFEST, data: JSON.stringify(manifest, null, 1) },
    ...notes,
    ...files,
  ];
  const blob = await makeZip(all, (done, total) => onProgress?.(total ? done / total : 1));
  const day = new Date().toISOString().slice(0, 10);
  return { blob, name: `Folio backup ${day}.zip` };
}

// ---------- Restoring ----------

export interface BackupPreview {
  manifest: BackupManifest;
  entries: Map<string, ZipEntry>;
  /** What it holds, and how it compares with this device */
  summary: {
    created: string;
    books: number;
    newBooks: number;
    /** Books whose file isn't in the backup or on this device */
    withoutFile: number;
    highlights: number;
    audiobooks: number;
    narration: number;
    settings: number;
  };
}

export class BackupError extends Error {}

/** Open a backup and say what's in it, without changing anything. */
export async function readBackup(file: Blob): Promise<BackupPreview> {
  let entries: Map<string, ZipEntry>;
  try {
    entries = await readZip(file);
  } catch {
    throw new BackupError('This file isn’t a Folio backup (it isn’t a zip file).');
  }
  const m = entries.get(MANIFEST);
  if (!m) throw new BackupError('This zip file isn’t a Folio backup (it has no folio-backup.json).');
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(await m.text()) as BackupManifest;
  } catch {
    throw new BackupError('This backup is damaged: its folio-backup.json can’t be read.');
  }
  if (manifest.format !== BACKUP_FORMAT) throw new BackupError('This zip file isn’t a Folio backup.');
  if (manifest.version > BACKUP_VERSION) throw new BackupError('This backup was made by a newer version of Folio. Update Folio to restore it.');
  for (const k of ['books', 'collections', 'annotations', 'translations', 'audioTracks', 'narration'] as const)
    if (!Array.isArray(manifest[k])) manifest[k] = [] as never;
  manifest.settings = manifest.settings && typeof manifest.settings === 'object' ? manifest.settings : {};
  const have = new Set(await db.books.toCollection().primaryKeys());
  const books = manifest.books.filter((b) => b && typeof b.id === 'string');
  return {
    manifest,
    entries,
    summary: {
      created: manifest.created,
      books: books.length,
      newBooks: books.filter((b) => !have.has(b.id)).length,
      withoutFile: books.filter((b) => !have.has(b.id) && !(b.file && entries.has(b.file)) && b.format !== 'audio').length,
      highlights: manifest.annotations.length,
      audiobooks: manifest.audioTracks.filter((t) => t.kind === 'imported').length,
      narration: manifest.narration.length,
      settings: Object.keys(manifest.settings).filter(isBackedUpSetting).length,
    },
  };
}

export interface RestoreResult {
  booksAdded: number;
  booksUpdated: number;
  /** Books waiting for their file: their highlights and place come back when it's added */
  booksWaiting: number;
  highlights: number;
  audiobooks: number;
  narration: number;
  /** Audiobooks left out because their audio wasn't in the backup */
  skipped: number;
}

/** Newer of two: by a time field */
const newer = <T,>(a: T | undefined, b: T, at: (x: T) => number) => !a || at(b) > at(a);

/** Restore a backup into the library, merging with what's there. */
export async function restoreBackup(
  preview: BackupPreview,
  opts: { settings: boolean },
  onProgress?: (fraction: number) => void,
): Promise<RestoreResult> {
  const { manifest: m, entries } = preview;
  const res: RestoreResult = { booksAdded: 0, booksUpdated: 0, booksWaiting: 0, highlights: 0, audiobooks: 0, narration: 0, skipped: 0 };
  const blobAt = async (path: string | undefined, type?: string) => {
    const e = path ? entries.get(path) : undefined;
    if (!e) return undefined;
    const b = await e.blob();
    return type && b.type !== type ? new Blob([b], { type }) : b;
  };
  const steps = m.books.length + m.audioTracks.length + m.narration.length + 3;
  let step = 0;
  const tick = () => onProgress?.(++step / steps);

  // Books
  const pending = readPending();
  const present = new Set<string>();
  for (const e of m.books) {
    tick();
    if (!e || typeof e.id !== 'string') continue;
    const { file, cover, ...rec } = e;
    const existing = await db.books.get(e.id);
    if (existing) {
      present.add(e.id);
      // Merge: the place, progress and status of whichever was read more recently
      const take = (e.lastOpenedAt ?? 0) > (existing.lastOpenedAt ?? 0);
      await db.books.update(e.id, {
        ...(take ? { loc: rec.loc, progress: rec.progress, status: rec.status, finishedAt: rec.finishedAt, lastOpenedAt: rec.lastOpenedAt } : {}),
        collections: [...new Set([...(existing.collections ?? []), ...(rec.collections ?? [])])],
        shelf: existing.shelf ?? rec.shelf,
      });
      res.booksUpdated++;
      continue;
    }
    const audioOnly = e.format === 'audio';
    if (audioOnly) {
      // An audiobook with no text comes back only with its audio files.
      const t = m.audioTracks.find((x) => x?.bookId === e.id && x.kind === 'imported');
      if (!t?.files?.length || !t.files.every((f) => f.path && entries.has(f.path))) {
        res.skipped++;
        continue;
      }
    }
    const blob = audioOnly ? undefined : await blobAt(file, e.format === 'pdf' ? 'application/pdf' : 'application/epub+zip');
    if (!blob && !audioOnly) {
      // No file: keep its place until the book is added again.
      pending[e.id] = { title: rec.title, loc: rec.loc, progress: rec.progress, status: rec.status, finishedAt: rec.finishedAt, collections: rec.collections, shelf: rec.shelf, lastOpenedAt: rec.lastOpenedAt };
      res.booksWaiting++;
      continue;
    }
    const coverBlob = await blobAt(cover);
    await db.transaction('rw', db.books, db.files, async () => {
      if (blob) await db.files.put({ id: e.id, blob });
      await db.books.put({ ...rec, collections: rec.collections ?? [], coverBlob } as BookRecord);
    });
    present.add(e.id);
    res.booksAdded++;
  }
  writePending(pending);

  // Collections, highlights and translations (kept even for books waiting for their file)
  tick();
  for (const c of m.collections) if (c?.id && !(await db.collections.get(c.id))) await db.collections.put(c);
  for (const a of m.annotations) {
    if (!a?.id || !a.bookId) continue;
    const cur = await db.annotations.get(a.id);
    if (newer(cur, a, (x) => x.updatedAt ?? 0)) {
      await db.annotations.put(a);
      res.highlights++;
    }
  }
  tick();
  for (const t of m.translations) if (t?.id && !(await db.translations.get(t.id))) await db.translations.put(t);

  // Audiobooks and saved narration, for books that are here now
  for (const t of m.audioTracks) {
    tick();
    if (!t?.id || !present.has(t.bookId)) continue;
    const cur = await db.audioTracks.get(t.id);
    if (cur) {
      // Keep the more recent listening position, and every saved chapter from either
      const merged: Partial<AudioTrackRecord> = {};
      if ((t.lastPlayed ?? 0) > (cur.lastPlayed ?? 0)) Object.assign(merged, { pos: t.pos, lastPlayed: t.lastPlayed });
      if (t.saved) {
        const saved = { ...(cur.saved ?? {}) };
        for (const [k, v] of Object.entries(t.saved)) if (!saved[+k] || saved[+k].done < v.done) saved[+k] = v;
        merged.saved = saved;
        merged.labels = { ...(t.labels ?? {}), ...(cur.labels ?? {}) };
      }
      await db.audioTracks.update(t.id, merged);
      continue;
    }
    if (t.kind === 'imported') {
      // Only with its audio files
      const files = t.files ?? [];
      const blobs = await Promise.all(files.map((f) => blobAt(f.path, f.mime)));
      if (!files.length || blobs.some((b) => !b)) continue;
      await db.transaction('rw', db.audioTracks, db.audioFiles, async () => {
        for (let i = 0; i < files.length; i++) await db.audioFiles.put({ id: files[i].id, trackId: t.id, blob: blobs[i]!, size: blobs[i]!.size });
        await db.audioTracks.put({ ...t, files: files.map(({ path: _, ...f }) => f) } as AudioTrackRecord);
      });
      res.audiobooks++;
    } else await db.audioTracks.put({ ...t } as AudioTrackRecord);
  }
  const tracksHere = new Set(await db.audioTracks.toCollection().primaryKeys());
  for (const n of m.narration) {
    tick();
    if (!n?.id || !n.tracks?.some((t) => tracksHere.has(t))) continue;
    const cur = await db.ttsAudio.get(n.id);
    if (cur) {
      const tracks = [...new Set([...(cur.tracks ?? []), ...n.tracks])];
      await db.ttsAudio.update(n.id, { tracks });
      continue;
    }
    const audio = await blobAt(n.path, n.mime);
    if (!audio) continue;
    const { path: _, mime: __, ...rec } = n;
    await db.ttsAudio.put({ ...rec, audio, size: audio.size, tracks: n.tracks.filter((t) => tracksHere.has(t)) } as TtsAudioRecord);
    res.narration++;
  }

  if (opts.settings)
    for (const [k, v] of Object.entries(m.settings)) if (isBackedUpSetting(k) && typeof v === 'string') localStorage.setItem(k, v);
  tick();
  return res;
}

// ---------- Books waiting for their file ----------

type Pending = Record<string, Partial<BookRecord> & { title: string }>;
function readPending(): Pending {
  try {
    return JSON.parse(localStorage.getItem(PENDING) ?? '{}') as Pending;
  } catch {
    return {};
  }
}
function writePending(p: Pending) {
  if (Object.keys(p).length) localStorage.setItem(PENDING, JSON.stringify(p));
  else localStorage.removeItem(PENDING);
}

/** Books from a backup still waiting for their file */
export const waitingBooks = () => Object.entries(readPending()).map(([id, b]) => ({ id, title: b.title }));

/**
 * A book was just added: if a backup was waiting for it, give it back its place, status and
 * collections (its highlights are already there, under the same id).
 */
export async function claimPending(bookId: string): Promise<boolean> {
  const all = readPending();
  const p = all[bookId];
  if (!p) return false;
  const { title: _, ...rest } = p;
  const changes = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Partial<BookRecord>;
  await db.books.update(bookId, changes);
  delete all[bookId];
  writePending(all);
  return true;
}
