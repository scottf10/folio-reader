import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type AudioTrackRecord, type BookRecord } from './db';
import { temporaryByBook, useAudioVersion } from '../tts/cache';

/**
 * What each library entry holds besides its text: imported audiobooks, saved AI narration,
 * saved translations and temporarily cached audio. One entry per book, with these hung off it.
 */
export interface BookAssets {
  imported: AudioTrackRecord[];
  narration: AudioTrackRecord[];
  /** Languages with saved translations */
  translations: string[];
  /** Temporary (cached, not saved) Read Aloud audio */
  cached: number;
}

const EMPTY: BookAssets = { imported: [], narration: [], translations: [], cached: 0 };
export const assetsOf = (m: Map<string, BookAssets> | undefined, id: string) => m?.get(id) ?? EMPTY;

/** Chapters of a track with saved narration, in book order */
export const savedSpines = (t: AudioTrackRecord) =>
  Object.entries(t.saved ?? {})
    .filter(([, s]) => s.done > 0)
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);
export const savedChapters = (t: AudioTrackRecord) => savedSpines(t).length;
/** Narration of the whole book, finished */
export const isWholeNarration = (t: AudioTrackRecord) => !!t.wholeBook && !!t.complete;
/** Some chapters narrated, not the whole book */
export const hasPartialNarration = (a: BookAssets) => a.narration.some((t) => !isWholeNarration(t) && savedChapters(t) > 0);

export function useLibraryAssets(): Map<string, BookAssets> | undefined {
  const tracks = useLiveQuery(() => db.audioTracks.toArray(), []);
  const trKeys = useLiveQuery(() => db.translations.orderBy('[bookId+lang]').uniqueKeys(), []);
  const audioVersion = useAudioVersion();
  const [cached, setCached] = useState<Map<string, { bytes: number }>>(new Map());
  useEffect(() => {
    let live = true;
    temporaryByBook()
      .then((m) => live && setCached(m))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [audioVersion]);

  if (!tracks || !trKeys) return undefined;
  const m = new Map<string, BookAssets>();
  const get = (id: string) => {
    let a = m.get(id);
    if (!a) m.set(id, (a = { imported: [], narration: [], translations: [], cached: 0 }));
    return a;
  };
  for (const t of tracks) {
    if (t.kind === 'imported') get(t.bookId).imported.push(t);
    else if (Object.keys(t.saved ?? {}).length) get(t.bookId).narration.push(t);
  }
  for (const k of trKeys as unknown as [string, string][]) get(k[0]).translations.push(k[1]);
  for (const [id, c] of cached) if (id) get(id).cached = c.bytes;
  return m;
}

export type Filter = 'all' | 'books' | 'audio' | 'offline' | 'translated';
export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'books', label: 'Books' },
  { id: 'audio', label: 'Audiobooks' },
  { id: 'offline', label: 'Offline' },
  { id: 'translated', label: 'Translated' },
];

export const hasText = (b: BookRecord) => b.format !== 'audio';
export const hasAudio = (a: BookAssets) => a.imported.length > 0 || a.narration.length > 0;

export function passes(f: Filter, b: BookRecord, a: BookAssets): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'books':
      return hasText(b);
    // Whole books only: imported audiobooks and books narrated from start to end.
    case 'audio':
      return a.imported.length > 0 || a.narration.some(isWholeNarration);
    // Listenable with no connection: imported audio, or narration saved to the device.
    case 'offline':
      return a.imported.length > 0 || a.narration.some((t) => savedChapters(t) > 0);
    case 'translated':
      return a.translations.length > 0;
  }
}
