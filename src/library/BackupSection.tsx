import { useEffect, useRef, useState } from 'react';
import { fmtBytes } from './format';
import { Dialog } from './ui';
import {
  BackupError,
  backupSizes,
  makeBackup,
  readBackup,
  restoreBackup,
  waitingBooks,
  type BackupChoice,
  type BackupPreview,
  type BackupSizes,
  type RestoreResult,
} from './backup';
import { saveFile, type SavedFile } from './saveFile';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const CHOICE = 'folio.backupChoice';

function loadChoice(): BackupChoice {
  try {
    return { books: true, audiobooks: false, narration: false, ...JSON.parse(localStorage.getItem(CHOICE) ?? '{}') };
  } catch {
    return { books: true, audiobooks: false, narration: false };
  }
}

/** Settings → Storage & Downloads → Backup: the whole library as one open .zip file. */
export function BackupSection({ onToast }: { onToast: (m: string) => void }) {
  const [sizes, setSizes] = useState<BackupSizes | null>(null);
  const [choice, setChoice] = useState<BackupChoice>(loadChoice);
  const [busy, setBusy] = useState<{ label: string; at: number } | null>(null);
  const [saved, setSaved] = useState<SavedFile | null>(null);
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [withSettings, setWithSettings] = useState(false);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(waitingBooks);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    backupSizes().then(setSizes).catch(() => undefined);
  }, [result]);

  const pick = (k: keyof BackupChoice, on: boolean) => {
    const next = { ...choice, [k]: on };
    setChoice(next);
    localStorage.setItem(CHOICE, JSON.stringify(next));
  };

  const total = sizes
    ? sizes.data + (choice.books ? sizes.books : 0) + (choice.audiobooks ? sizes.audiobooks : 0) + (choice.narration ? sizes.narration : 0)
    : 0;

  const backUp = async () => {
    setError(null);
    setSaved(null);
    try {
      setBusy({ label: 'Packing', at: 0 });
      const { blob, name } = await makeBackup(choice, (f) => setBusy({ label: 'Packing', at: f * 0.5 }));
      setBusy({ label: 'Saving', at: 0.5 });
      const where = await saveFile(blob, name, (f) => setBusy({ label: 'Saving', at: 0.5 + f * 0.5 }));
      setSaved(where);
      onToast(`Backup saved to ${where.where}`);
    } catch (e) {
      setError(`The backup couldn’t be saved. ${e instanceof Error ? e.message : ''}`.trim());
    } finally {
      setBusy(null);
    }
  };

  const open = async (file: File) => {
    setError(null);
    setResult(null);
    try {
      setBusy({ label: 'Reading', at: 0 });
      setPreview(await readBackup(file));
    } catch (e) {
      setError(e instanceof BackupError ? e.message : 'That file couldn’t be read as a Folio backup.');
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    const p = preview;
    if (!p) return;
    setPreview(null);
    try {
      setBusy({ label: 'Restoring', at: 0 });
      const r = await restoreBackup(p, { settings: withSettings }, (f) => setBusy({ label: 'Restoring', at: f }));
      setResult(r);
      setWaiting(waitingBooks());
      if (withSettings) onToast('Restored. Settings apply the next time Folio starts.');
    } catch (e) {
      setError(`Restoring stopped part-way; what was restored stays. ${e instanceof Error ? e.message : ''}`.trim());
    } finally {
      setBusy(null);
    }
  };

  const s = preview?.summary;

  return (
    <div className="backup">
      <h3 className="storage-h">Backup</h3>
      <p className="settings-help small">
        Your library as one ordinary .zip file you keep: your books, places, highlights (also as readable
        Markdown), collections and settings. Restore it on this device or another one. API keys are never
        included.
      </p>
      {sizes && (
        <div className="backup-choice">
          <label className="tts-toggle">
            <input type="checkbox" checked disabled />
            <span>
              <strong>Places, highlights, covers and settings</strong>
              <span className="settings-help small">
                {plural(sizes.counts.highlights, 'highlight')} · {fmtBytes(sizes.data)}
              </span>
            </span>
          </label>
          <label className="tts-toggle">
            <input type="checkbox" checked={choice.books} onChange={(e) => pick('books', e.target.checked)} />
            <span>
              <strong>Book files</strong>
              <span className="settings-help small">
                {plural(sizes.counts.books, 'book')} · {fmtBytes(sizes.books)}
                {!choice.books && ' · Without them, add each book again to get its highlights back'}
              </span>
            </span>
          </label>
          {sizes.audiobooks > 0 && (
            <label className="tts-toggle">
              <input type="checkbox" checked={choice.audiobooks} onChange={(e) => pick('audiobooks', e.target.checked)} />
              <span>
                <strong>Imported audiobooks</strong>
                <span className="settings-help small">
                  {plural(sizes.counts.audiobooks, 'audiobook')} · {fmtBytes(sizes.audiobooks)}
                </span>
              </span>
            </label>
          )}
          {sizes.narration > 0 && (
            <label className="tts-toggle">
              <input type="checkbox" checked={choice.narration} onChange={(e) => pick('narration', e.target.checked)} />
              <span>
                <strong>Saved narration</strong>
                <span className="settings-help small">{fmtBytes(sizes.narration)} · Saves creating it again online</span>
              </span>
            </label>
          )}
        </div>
      )}

      {busy ? (
        <div className="backup-progress" role="status" aria-live="polite">
          <small>
            {busy.label}… {Math.round(busy.at * 100)}%
          </small>
          <div className="bar">
            <div style={{ width: `${busy.at * 100}%` }} />
          </div>
        </div>
      ) : (
        <div className="storage-actions">
          <button className="btn small" onClick={backUp} disabled={!sizes}>
            Back Up Now{sizes ? ` (${fmtBytes(total)})` : ''}
          </button>
          <button className="btn small" onClick={() => input.current?.click()}>
            Restore from a Backup…
          </button>
          {saved?.share && (
            <button className="btn ghost small" onClick={() => saved.share?.()}>
              Share Backup…
            </button>
          )}
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) open(f);
        }}
      />
      {saved && !busy && <p className="settings-help small">Saved to {saved.where}.</p>}
      {error && (
        <p className="settings-help small backup-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <p className="settings-help small backup-result" role="status">
          Restored: {plural(result.booksAdded, 'new book')}, {plural(result.booksUpdated, 'book')} brought up to date,{' '}
          {plural(result.highlights, 'highlight')}
          {result.audiobooks ? `, ${plural(result.audiobooks, 'audiobook')}` : ''}
          {result.narration ? `, ${plural(result.narration, 'narration')}` : ''}.
          {result.skipped ? ` ${plural(result.skipped, 'audiobook')} left out because the backup didn’t include the audio.` : ''}
        </p>
      )}
      {waiting.length > 0 && (
        <p className="settings-help small">
          Waiting for {waiting.length === 1 ? 'its book file' : 'their book files'}:{' '}
          {waiting
            .slice(0, 5)
            .map((w) => `“${w.title}”`)
            .join(', ')}
          {waiting.length > 5 ? ` and ${waiting.length - 5} more` : ''}. Add the same file to your library and its place
          and highlights come back.
        </p>
      )}

      {preview && s && (
        <Dialog
          title="Restore this backup?"
          onClose={() => setPreview(null)}
          actions={
            <>
              <button className="btn" onClick={() => setPreview(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={restore}>
                Restore
              </button>
            </>
          }
        >
          <p>
            Made {new Date(s.created).toLocaleString()}. It holds {plural(s.books, 'book')} ({s.newBooks} not on this
            device), {plural(s.highlights, 'highlight')}
            {s.audiobooks ? `, ${plural(s.audiobooks, 'audiobook')}` : ''}
            {s.narration ? ` and saved narration` : ''}.
          </p>
          <p className="settings-help small">
            Nothing is deleted. It’s merged with your library: for each book the most recently read place is kept, and
            newer edits to a highlight win.
            {s.withoutFile > 0 &&
              ` ${plural(s.withoutFile, 'book')} ${s.withoutFile === 1 ? 'isn’t' : 'aren’t'} in the backup; add ${
                s.withoutFile === 1 ? 'it' : 'them'
              } again later and ${s.withoutFile === 1 ? 'its' : 'their'} highlights come back.`}
          </p>
          {s.settings > 0 && (
            <label className="tts-toggle">
              <input type="checkbox" checked={withSettings} onChange={(e) => setWithSettings(e.target.checked)} />
              <span>
                <strong>Also restore settings</strong>
                <span className="settings-help small">Theme, text, voices and library view from the backup</span>
              </span>
            </label>
          )}
        </Dialog>
      )}
    </div>
  );
}
