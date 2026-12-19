import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../library/ui';
import { fmtBytes, fmtDuration, fmtUsd } from '../library/format';
import { LANGS, type Lang } from '../translate/translator';
import { chapterList, downloadSpec, engineReady, estimate, startDownload, type Estimate, type NarrationSpec } from './downloads';
import { ENGINES, engineInfo, getPrefs, voiceFor, type EngineId } from './prefs';
import { VoiceSelect } from './ReadAloudSettings';

type Scope = 'book' | 'chapter' | 'pick';

/**
 * Save narration for offline listening: choose the whole book, the chapter being read, or some
 * chapters; see the listening time, the space it needs, what's already on the device and what it
 * would cost, before anything is generated.
 */
export function NarrationDialog({
  bookId,
  edition = null,
  chapter,
  onClose,
  onStarted,
}: {
  bookId: string;
  /** Reading a translation: save the narration of that */
  edition?: Lang | null;
  /** The chapter being read (offers "This chapter") */
  chapter?: { spine: number; label: string };
  onClose: () => void;
  onStarted?: (message: string) => void;
}) {
  const [base, setBase] = useState<NarrationSpec | null>(null);
  // The voice to save with: starts as Read Aloud's, and can be changed here (Settings stay as they are).
  const [choice, setChoice] = useState<{ engine: EngineId; voice: string } | null>(null);
  const spec = useMemo<NarrationSpec | null>(() => (base && choice ? { ...base, ...choice } : base), [base, choice]);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>(chapter ? 'chapter' : 'book');
  const [chapters, setChapters] = useState<{ spine: number; label: string }[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set(chapter ? [chapter.spine] : []));
  const [est, setEst] = useState<Estimate | null>(null);
  const [checking, setChecking] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    let live = true;
    downloadSpec(bookId, edition)
      .then((s) => live && ('error' in s ? setError(s.error) : setBase(s)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    chapterList(bookId)
      .then((c) => live && setChapters(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [bookId, edition]);

  const spines =
    scope === 'chapter' && chapter ? [chapter.spine] : scope === 'pick' ? [...picked].sort((a, b) => a - b) : (chapters?.map((c) => c.spine) ?? []);

  // Work out the estimate for the chosen chapters (reading every chapter takes a moment).
  const key = `${scope}|${spines.join(',')}`;
  useEffect(() => {
    if (!spec || !spines.length) return setEst(null);
    let live = true;
    setEst(null);
    const t = setTimeout(() => {
      setChecking({ done: 0, total: spines.length });
      estimate(spec, spines, (done, total) => live && setChecking({ done, total }))
        .then((e) => live && setEst(e))
        .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
        .finally(() => live && setChecking(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec, key]);

  const info = spec && engineInfo(spec.engine);
  const ready = !!spec && engineReady(spec.engine);
  const lackSpace = est?.available != null && est.bytes * 1.1 > est.available;
  const allStored = est && est.passages > 0 && est.storedPassages === est.passages;

  const start = async () => {
    if (!spec || !est) return;
    await startDownload(spec, spines, scope === 'book');
    onStarted?.(
      allStored
        ? 'Saved for offline listening (it was already on this device)'
        : `Saving narration${scope === 'book' ? ' for the whole book' : ''}… You can follow it in Settings → Storage & Downloads.`,
    );
    onClose();
  };

  return (
    <Dialog
      title="Download Narration"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          {!error && (
            <button className="btn primary" disabled={!ready || !est || !est.passages || lackSpace} onClick={start}>
              {allStored ? 'Keep Offline' : 'Download'}
            </button>
          )}
        </>
      }
    >
      {error ? (
        <p className="ai-error">{error}</p>
      ) : !spec ? (
        <p className="settings-help">Checking the book…</p>
      ) : (
        <div className="narr-dialog">
          <div className="narr-pick">
            <label className="narr-model">
              <span>
                Voice model · {LANGS.find((l) => l.code === spec.lang)?.name}
                {edition ? ' (translation)' : ''}
              </span>
              <select
                className="text-input"
                value={spec.engine}
                onChange={(e) => {
                  const engine = e.target.value as EngineId;
                  setChoice({ engine, voice: voiceFor(spec.lang, engine) });
                }}
              >
                {ENGINES.filter((e) => e.id !== 'native').map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                    {engineReady(e.id) ? '' : ' — needs a key'}
                  </option>
                ))}
              </select>
            </label>
            <VoiceSelect
              lang={spec.lang}
              engine={spec.engine}
              value={spec.voice}
              onChange={(voice) => setChoice({ engine: spec.engine, voice })}
            />
            {!ready && (
              <p className="ai-error">
                {info!.name} needs your {info!.needs === 'cloud' ? 'Google Cloud' : 'Gemini'} key. Add it in Settings → Read Aloud.
              </p>
            )}
          </div>
          <div className="seg narr-scope" role="radiogroup" aria-label="What to save">
            <button className={scope === 'book' ? 'on' : ''} onClick={() => setScope('book')}>
              Whole Book
            </button>
            {chapter && (
              <button className={scope === 'chapter' ? 'on' : ''} onClick={() => setScope('chapter')}>
                This Chapter
              </button>
            )}
            <button className={scope === 'pick' ? 'on' : ''} onClick={() => setScope('pick')}>
              Choose…
            </button>
          </div>
          {scope === 'chapter' && chapter && <p className="settings-note">{chapter.label}</p>}
          {scope === 'pick' && (
            <div className="narr-chapters">
              {chapters?.map((c) => (
                <label key={c.spine}>
                  <input
                    type="checkbox"
                    checked={picked.has(c.spine)}
                    onChange={() =>
                      setPicked((p) => {
                        const n = new Set(p);
                        if (n.has(c.spine)) n.delete(c.spine);
                        else n.add(c.spine);
                        return n;
                      })
                    }
                  />
                  {c.label}
                </label>
              )) ?? 'Loading chapters…'}
            </div>
          )}
          {checking && !est && (
            <p className="settings-help">
              Checking the text… {checking.total > 1 ? `${checking.done} of ${checking.total} chapters` : ''}
            </p>
          )}
          {est && (
            <dl className="narr-est">
              <dt>Listening time</dt>
              <dd>about {fmtDuration(est.seconds) || 'a minute'}</dd>
              {est.storedPassages > 0 && (
                <>
                  <dt>Already on this device</dt>
                  <dd>
                    {Math.round((est.storedChars / Math.max(1, est.chars)) * 100)}% — kept as is, no new requests
                  </dd>
                </>
              )}
              <dt>Space needed</dt>
              <dd className={lackSpace ? 'warn' : ''}>
                {allStored ? 'none' : `about ${fmtBytes(est.bytes)}`}
                {est.available != null && ` · ${fmtBytes(est.available)} free`}
                {lackSpace && ' — not enough space'}
              </dd>
              <dt>Cost</dt>
              <dd>
                {allStored
                  ? 'Free (already saved or cached)'
                  : est.cost <= 0
                    ? info!.freeChars
                      ? `Free — within this month’s allowance (${(est.freeChars / 1e6).toFixed(1)}M characters left)`
                      : 'Free'
                    : `about ${fmtUsd(est.cost)}${info!.freeChars ? ' beyond this month’s free allowance' : ''}`}
              </dd>
            </dl>
          )}
          {est && info!.needs === 'gemini' && !allStored && (
            <p className="settings-note">
              Gemini bills by audio length; Google’s free tier covers a little a day. Prices are estimates
              {Date.now() < Date.UTC(2027, 0, 1) ? ' and Gemini’s double on January 1, 2027' : ''}.
            </p>
          )}
          {est && est.freeOnlyStops != null && !allStored && (
            <p className="settings-note">
              “Free voices only” is on, so the download will pause when the free allowance runs out
              {est.freeOnlyStops > 0 ? ` — after about ${Math.max(1, Math.round(est.freeOnlyStops * 100))}% of this` : ' — that’s used up for now'}.
              {getPrefs().freeOnly && ' Turn it off in Settings → Read Aloud to save it all.'}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
