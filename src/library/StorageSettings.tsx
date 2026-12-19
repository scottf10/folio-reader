import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type AudioTrackRecord } from './db';
import { fmtBytes, fmtDuration } from './format';
import { Dialog } from './ui';
import { assetsOf, useLibraryAssets } from './assets';
import { CACHE_LIMITS, audioUsage, cacheLimit, clearTemporary, setCacheLimit, useAudioVersion, type AudioUsage } from '../tts/cache';
import { cancelDownload, chapterList, deleteNarration, dismissJob, keepCached, pauseDownload, resumeDownload, useJobs, type Job } from '../tts/downloads';
import { engineInfo, type EngineId } from '../tts/prefs';
import { LANGS } from '../translate/translator';
import { cleanOrphans, deleteImported } from '../audio/importAudio';
import { closePlayer, currentTrackId } from '../audio/player';
import { isNative } from '../native';
import { BackupSection } from './BackupSection';

const langName = (code?: string) => LANGS.find((l) => l.code === code)?.name ?? code ?? '';

/** A narration track as people would describe it: "English · Chirp 3 HD · Aoede" */
export function trackLabel(t: AudioTrackRecord): string {
  const parts = [langName(t.lang)];
  if (t.edition) parts[0] += ' translation';
  if (t.engine) parts.push(engineInfo(t.engine as EngineId)?.name ?? t.engine);
  if (t.voice) parts.push(t.voice.replace(/^[a-z]{2}-[A-Z]{2}-/, '').replace(/^Chirp3-HD-/, ''));
  return parts.filter(Boolean).join(' · ') || 'Narration';
}

interface Usage {
  books: number;
  translations: number;
  imported: number;
  audio: AudioUsage;
  device?: { usage: number; quota: number };
}

async function measure(): Promise<Usage> {
  let books = 0;
  await db.books.each((b) => (books += b.format === 'audio' ? 0 : b.fileSize || 0));
  let translations = 0;
  // Text is stored as UTF-16 by most browsers: count two bytes a character.
  await db.translations.each((t) => (translations += t.html.length * 2));
  let imported = 0;
  await db.audioTracks.where('kind').equals('imported').each((t) => (imported += t.size));
  const audio = await audioUsage();
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  return {
    books,
    translations,
    imported,
    audio,
    device: est?.usage != null && est.quota != null ? { usage: est.usage, quota: est.quota } : undefined,
  };
}

type Confirm = { title: string; body: string; action: () => Promise<unknown>; label: string } | null;

/** Settings → Storage & Downloads */
export function StorageSettings({ onToast }: { onToast: (m: string) => void }) {
  const version = useAudioVersion();
  const books = useLiveQuery(() => db.books.toArray(), []);
  const tracks = useLiveQuery(() => db.audioTracks.toArray(), []);
  const trCount = useLiveQuery(() => db.translations.count(), []);
  const assets = useLibraryAssets();
  const jobs = useJobs();
  const [u, setU] = useState<Usage | null>(null);
  const [limit, setLimit] = useState(cacheLimit());
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    measure().then((m) => live && setU(m));
    navigator.storage?.persisted?.().then((p) => live && setPersisted(p)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [version, tracks, trCount, books?.length]);

  const parts = u
    ? [
        { key: 'books', label: 'Books', bytes: u.books, color: 'var(--accent)' },
        { key: 'tr', label: 'Saved translations', bytes: u.translations, color: '#8e6bbf' },
        { key: 'imp', label: 'Imported audiobooks', bytes: u.imported, color: '#d08a2c' },
        { key: 'narr', label: 'Saved narration', bytes: u.audio.saved.bytes, color: '#3b82c4' },
        { key: 'tmp', label: 'Temporary audio cache', bytes: u.audio.temporary.bytes, color: '#9aa3a0' },
      ]
    : [];
  const ours = parts.reduce((s, p) => s + p.bytes, 0);

  const withAssets = (books ?? [])
    .map((b) => ({ b, a: assetsOf(assets, b.id) }))
    .filter(({ a }) => a.imported.length || a.narration.length || a.translations.length || a.cached)
    .sort((x, y) => size(y.a) - size(x.a));

  const ask = (c: NonNullable<Confirm>) => setConfirm(c);

  return (
    <section className="settings-section storage">
      <p className="settings-help">
        What Folio keeps on this device. Imported audiobooks and narration you save are never removed
        automatically; only the temporary audio cache is trimmed to its limit.
      </p>

      {u && (
        <>
          <div className="storage-bar" role="img" aria-label={`Folio is using ${fmtBytes(ours)}`}>
            {parts.map((p) => (
              <span key={p.key} style={{ flexGrow: p.bytes, background: p.color }} />
            ))}
            {!ours && <span style={{ flexGrow: 1, background: 'var(--line)' }} />}
          </div>
          <dl className="storage-legend">
            {parts.map((p) => (
              <div key={p.key}>
                <dt>
                  <i style={{ background: p.color }} />
                  {p.label}
                </dt>
                <dd>{fmtBytes(p.bytes)}</dd>
              </div>
            ))}
            <div className="total">
              <dt>Total</dt>
              <dd>{fmtBytes(ours)}</dd>
            </div>
          </dl>
          {u.device && (
            <p className="settings-help small">{fmtBytes(Math.max(0, u.device.quota - u.device.usage))} available to Folio on this device.</p>
          )}
          <p className={`settings-help small keep-status ${isNative || persisted ? 'safe' : 'risk'}`} data-testid="keep-status">
            {isNative || persisted ? (
              <>
                <strong>Kept safe.</strong> Folio’s data stays on this device until you delete it.
              </>
            ) : (
              <>
                <strong>Not protected yet.</strong> This browser may clear Folio’s data when space runs low or after a
                while unused (Safari on iPhone does after 7 days). Make a backup below, or add Folio to your home screen.{' '}
                {persisted === false && (
                  <button
                    className="link"
                    onClick={async () => {
                      const ok = await navigator.storage?.persist?.().catch(() => false);
                      setPersisted(!!ok);
                      if (!ok) onToast('The browser didn’t allow it this time');
                    }}
                  >
                    Ask to keep it
                  </button>
                )}
              </>
            )}
          </p>
        </>
      )}

      <BackupSection onToast={onToast} />

      {jobs.length > 0 && (
        <>
          <h3 className="storage-h">Downloads</h3>
          <div className="storage-jobs">
            {jobs.map((j) => (
              <JobRow key={j.track} j={j} />
            ))}
          </div>
        </>
      )}

      <h3 className="storage-h">Temporary Audio Cache</h3>
      <p className="settings-help small">
        Read Aloud keeps audio from online voices for a while, so listening again costs nothing. When it’s
        over the limit, what you played longest ago is removed first.
      </p>
      <div className="seg small storage-limit" role="radiogroup" aria-label="Cache limit">
        {CACHE_LIMITS.map((l) => (
          <button
            key={l}
            className={limit === l ? 'on' : ''}
            onClick={async () => {
              setLimit(l);
              await setCacheLimit(l);
            }}
          >
            {l ? fmtBytes(l) : 'No limit'}
          </button>
        ))}
      </div>
      <div className="storage-actions">
        <button
          className="btn small"
          disabled={!u?.audio.temporary.count}
          onClick={() =>
            ask({
              title: 'Clear the temporary cache?',
              body: 'Audio you haven’t saved is removed; listening to it again uses the online voice again. Saved narration and audiobooks stay.',
              label: 'Clear',
              action: async () => {
                await clearTemporary();
                onToast('Temporary audio cleared');
              },
            })
          }
        >
          Clear Temporary Audio{u?.audio.temporary.count ? ` (${fmtBytes(u.audio.temporary.bytes)})` : ''}
        </button>
        <button
          className="btn small"
          onClick={async () => {
            const n = await cleanOrphans();
            onToast(n ? `Removed ${n} leftover item${n === 1 ? '' : 's'}` : 'Nothing left over to clean up');
          }}
        >
          Clean Up Leftovers
        </button>
      </div>

      <h3 className="storage-h">By Book</h3>
      {!withAssets.length && <p className="settings-help small">No audio or saved translations yet.</p>}
      <div className="storage-books">
        {withAssets.map(({ b, a }) => (
          <div key={b.id} className={`storage-book ${open === b.id ? 'open' : ''}`}>
            <button className="storage-book-head" onClick={() => setOpen(open === b.id ? null : b.id)} aria-expanded={open === b.id}>
              <span className="sb-title">{b.title}</span>
              <span className="sb-size">{fmtBytes(size(a))}</span>
              <span className="sb-chev">{open === b.id ? '▴' : '▾'}</span>
            </button>
            {open === b.id && (
              <div className="storage-book-body">
                {a.imported.map((t) => (
                  <div key={t.id} className="sb-row">
                    <span>
                      <strong>Imported audiobook</strong>
                      <small>
                        {fmtDuration(t.duration ?? 0)} · {t.files?.length ?? 0} file{t.files?.length === 1 ? '' : 's'} · {fmtBytes(t.size)}
                      </small>
                    </span>
                    <button
                      className="btn ghost danger small"
                      onClick={() =>
                        ask({
                          title: 'Delete this audiobook?',
                          body:
                            b.format === 'audio'
                              ? 'The audio is removed from this device, along with its entry in your library.'
                              : 'The audio is removed from this device. The e-book, its highlights and reading progress stay.',
                          label: 'Delete',
                          action: async () => {
                            if (currentTrackId() === t.id) await closePlayer();
                            await deleteImported(t.id);
                          },
                        })
                      }
                    >
                      Delete
                    </button>
                  </div>
                ))}
                {a.narration.map((t) => (
                  <NarrationRow key={t.id} t={t} ask={ask} />
                ))}
                {a.cached > 0 && (
                  <div className="sb-row">
                    <span>
                      <strong>Temporary audio</strong>
                      <small>{fmtBytes(a.cached)} · may be removed when the cache is full</small>
                    </span>
                    <span className="sb-btns">
                      <button
                        className="btn ghost small"
                        onClick={async () => {
                          const n = await keepCached(b.id);
                          onToast(n ? `Kept ${n} passage${n === 1 ? '' : 's'} as saved narration` : 'Nothing to keep');
                        }}
                      >
                        Keep
                      </button>
                      <button className="btn ghost danger small" onClick={() => clearTemporary(b.id)}>
                        Clear
                      </button>
                    </span>
                  </div>
                )}
                {a.translations.map((l) => (
                  <div key={l} className="sb-row">
                    <span>
                      <strong>{langName(l)} translation</strong>
                      <small>Saved text</small>
                    </span>
                    <button
                      className="btn ghost danger small"
                      onClick={() =>
                        ask({
                          title: `Delete the ${langName(l)} translation?`,
                          body: 'The original book, highlights and progress stay. Opening the translation again translates it again.',
                          label: 'Delete',
                          action: () => db.translations.where('[bookId+lang]').equals([b.id, l]).delete(),
                        })
                      }
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {confirm && (
        <Dialog
          title={confirm.title}
          onClose={() => setConfirm(null)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="btn danger-fill"
                onClick={async () => {
                  await confirm.action();
                  setConfirm(null);
                }}
              >
                {confirm.label}
              </button>
            </>
          }
        >
          <p>{confirm.body}</p>
        </Dialog>
      )}
    </section>
  );
}

function size(a: ReturnType<typeof assetsOf>) {
  return a.imported.reduce((s, t) => s + t.size, 0) + a.narration.reduce((s, t) => s + t.size, 0) + a.cached;
}

function NarrationRow({ t, ask }: { t: AudioTrackRecord; ask: (c: NonNullable<Confirm>) => void }) {
  const [open, setOpen] = useState(false);
  const [labels, setLabels] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    if (!open || labels.size) return;
    chapterList(t.bookId)
      .then((c) => setLabels(new Map(c.map((x) => [x.spine, x.label]))))
      .catch(() => undefined);
  }, [open, labels.size, t.bookId]);
  const saved = Object.entries(t.saved ?? {})
    .map(([s, v]) => ({ spine: Number(s), ...v }))
    .sort((a, b) => a.spine - b.spine);
  return (
    <div className="sb-row col">
      <div className="sb-row-main">
        <span>
          <strong>
            <span className="sb-ai">AI</span> {trackLabel(t)}
          </strong>
          <small>
            {t.wholeBook ? 'Whole book' : `${saved.length} chapter${saved.length === 1 ? '' : 's'}`} · {fmtBytes(t.size)}
          </small>
        </span>
        <span className="sb-btns">
          <button className="btn ghost small" onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide' : 'Chapters'}
          </button>
          <button
            className="btn ghost danger small"
            onClick={() =>
              ask({
                title: 'Delete this narration?',
                body: 'The saved audio for this voice is removed. The book, translations, highlights and progress stay.',
                label: 'Delete',
                action: () => deleteNarration(t.id),
              })
            }
          >
            Delete
          </button>
        </span>
      </div>
      {open && (
        <ul className="sb-chapters">
          {saved.map((s) => (
            <li key={s.spine}>
              <span>
                {labels.get(s.spine) ?? `Section ${s.spine + 1}`}
                {s.total > 0 && s.done < s.total ? ` · ${s.done} of ${s.total} passages` : ''}
              </span>
              <button className="btn ghost danger small" onClick={() => deleteNarration(t.id, s.spine)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JobRow({ j }: { j: Job }) {
  const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
  const chapters = `${j.finished.length} of ${j.spines.length} chapter${j.spines.length === 1 ? '' : 's'}`;
  const state =
    j.status === 'running'
      ? `Saving · ${chapters}`
      : j.status === 'queued'
        ? 'Waiting'
        : j.status === 'paused'
          ? `Paused · ${chapters}`
          : j.status === 'done'
            ? `Done · ${j.generated} new, ${j.kept} already on the device`
            : 'Stopped';
  return (
    <div className="job-row">
      <div className="job-info">
        <strong>{j.title}</strong>
        <small>
          {engineInfo(j.spec.engine).name} · {state}
        </small>
        {j.message && <small className="job-msg">{j.message}</small>}
        {j.status !== 'done' && (
          <div className="bar">
            <div style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      <div className="sb-btns">
        {(j.status === 'running' || j.status === 'queued') && (
          <button className="btn ghost small" onClick={() => pauseDownload(j.track)}>
            Pause
          </button>
        )}
        {(j.status === 'paused' || j.status === 'failed') && (
          <button className="btn ghost small" onClick={() => resumeDownload(j.track)}>
            Resume
          </button>
        )}
        {j.status === 'done' ? (
          <button className="btn ghost small" onClick={() => dismissJob(j.track)}>
            OK
          </button>
        ) : (
          <button className="btn ghost danger small" onClick={() => cancelDownload(j.track)}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
