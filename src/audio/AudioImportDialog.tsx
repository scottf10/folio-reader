import { useEffect, useMemo, useState } from 'react';
import type { BookRecord } from '../library/db';
import { Dialog } from '../library/ui';
import { fmtBytes, fmtDuration } from '../library/format';
import { importAudiobook, planImport, probe, type ImportPlan, type Probed } from './importAudio';

/**
 * Adding audiobooks: reads the files' details, then lets you choose one audiobook or several,
 * put the files in order, fix the title, author and narrator, and add it to a book you have.
 */
export function AudioImportDialog({
  files,
  books,
  attachTo,
  onClose,
  onDone,
}: {
  files: File[];
  books: BookRecord[];
  /** Adding to this book (from its menu) */
  attachTo?: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [probed, setProbed] = useState<Probed[] | null>(null);
  const [reading, setReading] = useState(0);
  const [combine, setCombine] = useState(true);
  const [plans, setPlans] = useState<ImportPlan[]>([]);
  const [busy, setBusy] = useState<{ message: string; fraction: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const textBooks = useMemo(
    () => books.filter((b) => b.format !== 'audio').sort((a, b) => a.title.localeCompare(b.title)),
    [books],
  );

  useEffect(() => {
    let live = true;
    (async () => {
      const out: Probed[] = [];
      for (const f of files) {
        if (!live) return;
        setReading(out.length + 1);
        out.push(await probe(f));
      }
      if (!live) return;
      setProbed(out);
      // Files from different albums are probably different books.
      const albums = new Set(out.filter((p) => p.playable).map((p) => p.album ?? p.name));
      setCombine(attachTo != null || albums.size <= 1 || out.every((p) => !p.album));
    })().catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [files, attachTo]);

  useEffect(() => {
    if (!probed) return;
    const p = planImport(probed, books, combine);
    if (attachTo) p.forEach((x) => (x.attachTo = attachTo));
    setPlans(p);
    // Only when the grouping changes: edits in the form are kept otherwise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probed, combine]);

  const bad = probed?.filter((p) => !p.playable) ?? [];
  const edit = (i: number, patch: Partial<ImportPlan>) => setPlans((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const move = (i: number, from: number, to: number) =>
    setPlans((ps) =>
      ps.map((p, j) => {
        if (j !== i || to < 0 || to >= p.files.length) return p;
        const files = [...p.files];
        const [f] = files.splice(from, 1);
        files.splice(to, 0, f);
        return { ...p, files };
      }),
    );

  const run = async () => {
    setError(null);
    const done: string[] = [];
    let dupes = 0;
    // Enough room? (Browsers report what Folio may use; Android's is close to the free space.)
    const need = plans.reduce((s, p) => s + p.files.reduce((t, f) => t + f.size, 0), 0);
    const est = await navigator.storage?.estimate?.().catch(() => undefined);
    if (est?.quota != null && est.usage != null && est.quota - est.usage < need * 1.05) {
      setError(`This needs ${fmtBytes(need)}, but only ${fmtBytes(est.quota - est.usage)} is free for Folio on this device.`);
      return;
    }
    try {
      for (const [i, plan] of plans.entries()) {
        const r = await importAudiobook(plan, (message, fraction) =>
          setBusy({ message: plans.length > 1 ? `${plan.title}: ${message}` : message, fraction: (i + fraction) / plans.length }),
        );
        if (r.duplicate) dupes++;
        else done.push(r.title);
      }
      const parts: string[] = [];
      if (done.length === 1) parts.push(`Added the audiobook “${done[0]}”`);
      else if (done.length) parts.push(`Added ${done.length} audiobooks`);
      if (dupes) parts.push(dupes === 1 ? 'that audiobook was already in your library' : `${dupes} were already in your library`);
      const m = parts.join('; ');
      onDone(m.charAt(0).toUpperCase() + m.slice(1));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/quota|space/i.test(msg) ? 'There isn’t enough space on this device for this audiobook.' : `Couldn’t add it: ${msg}`);
      setBusy(null);
    }
  };

  const playable = probed?.filter((p) => p.playable) ?? [];
  return (
    <Dialog
      title={files.length > 1 ? `Add ${files.length} Audio Files` : 'Add Audiobook'}
      onClose={busy ? () => undefined : onClose}
      actions={
        <>
          <button className="btn" onClick={onClose} disabled={!!busy}>
            Cancel
          </button>
          <button className="btn primary" onClick={run} disabled={!!busy || !plans.length}>
            {plans.length > 1 ? `Add ${plans.length} Audiobooks` : 'Add'}
          </button>
        </>
      }
    >
      <div className="audio-import">
        {!probed ? (
          <p className="settings-help">
            Reading the files… {files.length > 1 ? `${reading} of ${files.length}` : ''}
          </p>
        ) : (
          <>
            {playable.length > 1 && !attachTo && (
              <div className="seg small imp-group" role="radiogroup" aria-label="How to add these files">
                <button className={combine ? 'on' : ''} onClick={() => setCombine(true)}>
                  One audiobook
                </button>
                <button className={!combine ? 'on' : ''} onClick={() => setCombine(false)}>
                  Separate audiobooks
                </button>
              </div>
            )}
            {plans.map((plan, i) => (
              <div key={i} className="imp-plan">
                <div className="imp-head">
                  {plan.cover ? <CoverThumb blob={plan.cover} /> : <div className="imp-cover none">♪</div>}
                  <div className="imp-fields">
                    <label>
                      Title
                      <input className="text-input" value={plan.title} onChange={(e) => edit(i, { title: e.target.value })} />
                    </label>
                    <label>
                      Author
                      <input className="text-input" value={plan.author} onChange={(e) => edit(i, { author: e.target.value })} />
                    </label>
                    <label>
                      Narrator
                      <input className="text-input" value={plan.narrator} onChange={(e) => edit(i, { narrator: e.target.value })} />
                    </label>
                  </div>
                </div>
                <label className="imp-attach">
                  Add to
                  <select
                    className="text-input"
                    value={plan.attachTo ?? ''}
                    onChange={(e) => edit(i, { attachTo: e.target.value || null })}
                  >
                    <option value="">A new library entry (audiobook only)</option>
                    {textBooks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                        {b.author ? ` — ${b.author}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {plan.attachTo && (
                  <p className="settings-help small">
                    It joins the book’s entry: listen or read from one place. Listening and reading keep their own
                    places.
                  </p>
                )}
                <p className="settings-help small">
                  {fmtDuration(plan.files.reduce((s, f) => s + f.duration, 0)) || 'Length unknown'} ·{' '}
                  {fmtBytes(plan.files.reduce((s, f) => s + f.size, 0))}
                  {plan.files.length === 1 && plan.files[0].chapters.length > 1 ? ` · ${plan.files[0].chapters.length} chapters` : ''}
                </p>
                {plan.files.length > 1 && (
                  <ol className="imp-files">
                    {plan.files.map((f, j) => (
                      <li key={f.hash + j}>
                        <span className="imp-file-name">{f.title || f.name}</span>
                        <span className="imp-file-len">{fmtDuration(f.duration)}</span>
                        <button className="icon-btn" aria-label="Move up" disabled={j === 0} onClick={() => move(i, j, j - 1)}>
                          ↑
                        </button>
                        <button
                          className="icon-btn"
                          aria-label="Move down"
                          disabled={j === plan.files.length - 1}
                          onClick={() => move(i, j, j + 1)}
                        >
                          ↓
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
            {bad.length > 0 && (
              <p className="ai-error">
                {bad.length === 1 ? `${bad[0].name} can’t be added: ${bad[0].problem}` : `${bad.length} files can’t be played on this device and will be skipped.`}
              </p>
            )}
            <p className="settings-help small">The audio is kept exactly as it is. Folio never deletes audiobooks to free space.</p>
          </>
        )}
        {busy && (
          <div className="imp-progress">
            <div className="bar">
              <div style={{ width: `${Math.round(busy.fraction * 100)}%` }} />
            </div>
            <span>{busy.message}</span>
          </div>
        )}
        {error && <p className="ai-error">{error}</p>}
      </div>
    </Dialog>
  );
}

function CoverThumb({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return <img className="imp-cover" src={url} alt="" />;
}
