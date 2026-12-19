import { useEffect, useState } from 'react';
import type { AudioTrackRecord, BookRecord } from './db';
import { Dialog } from './ui';
import { Icon } from './icons';
import { fmtBytes } from './format';
import { savedSpines, type BookAssets } from './assets';
import { trackLabel } from './StorageSettings';
import { chapterList } from '../tts/downloads';
import { qualityRank } from '../tts/narrator';
import type { EngineId } from '../tts/prefs';

/**
 * A partly narrated book: pick one of its downloaded chapters to listen to. It opens the book at
 * that chapter and reads it aloud with the saved audio; after it, the voice in Settings carries on.
 */
export function DownloadedChapters({
  book,
  assets,
  onChapter,
  onContinue,
  onAudiobook,
  onClose,
}: {
  book: BookRecord;
  assets: BookAssets;
  onChapter: (spine: number, edition: string | undefined) => void;
  onContinue: () => void;
  onAudiobook?: () => void;
  onClose: () => void;
}) {
  const tracks = [...assets.narration]
    .filter((t) => savedSpines(t).length)
    .sort((a, b) => qualityRank(a.engine as EngineId) - qualityRank(b.engine as EngineId));
  // Chapter names for narration saved before they were noted
  const [names, setNames] = useState<Map<number, string>>(new Map());
  const missing = tracks.some((t) => savedSpines(t).some((s) => !t.labels?.[s]));
  useEffect(() => {
    if (!missing) return;
    chapterList(book.id)
      .then((c) => setNames(new Map(c.map((x) => [x.spine, x.label]))))
      .catch(() => undefined);
  }, [book.id, missing]);
  const label = (t: AudioTrackRecord, s: number) => (t.labels?.[s] ?? names.get(s) ?? `Section ${s + 1}`).replace(/[.:;,]+$/, '');

  return (
    <Dialog
      title="Downloaded Chapters"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" onClick={onContinue}>
            Open Where I Left Off
          </button>
        </>
      }
    >
      <div className="dl-chapters">
        <p className="dl-book">
          {book.title}
          {book.author ? <span> · {book.author}</span> : null}
        </p>
        {onAudiobook && (
          <button className="dl-row" onClick={onAudiobook}>
            <Icon name="headphones" size={18} />
            <span className="dl-name">Imported audiobook</span>
            <span className="dl-meta">Play</span>
          </button>
        )}
        {tracks.map((t) => (
          <section key={t.id}>
            <h4 className="dl-track">
              <span className="sb-ai">AI</span> {trackLabel(t)} · {fmtBytes(t.size)}
            </h4>
            {savedSpines(t).map((s) => {
              const v = t.saved![s];
              return (
                <button key={s} className="dl-row" onClick={() => onChapter(s, t.edition)}>
                  <Icon name="play" size={16} />
                  <span className="dl-name">{label(t, s)}</span>
                  {v.total > 0 && v.done < v.total && <span className="dl-meta">partly saved</span>}
                </button>
              );
            })}
          </section>
        ))}
        <p className="settings-help small">
          The book opens at the chapter and reads it aloud with the saved audio. After it, Read Aloud
          carries on with your voice from Settings.
        </p>
      </div>
    </Dialog>
  );
}
