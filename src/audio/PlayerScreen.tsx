import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../library/db';
import { Cover } from '../library/Cover';
import { Icon } from '../library/icons';
import { MenuItem, Popover } from '../library/ui';
import { fmtClock, fmtDuration } from '../library/format';
import { onBack } from '../native';
import { SkipIcon } from './SkipIcon';
import {
  RATE_CHOICES,
  SKIP_CHOICES,
  closePlayer,
  nextChapter,
  prevChapter,
  seekTo,
  setAudioPrefs,
  setSleep,
  skip,
  togglePlay,
  useAudioPrefs,
  usePlayer,
  type PlayerState,
} from './player';

// ---- Whether the full player is showing (the mini player shows otherwise) ----
let expanded = false;
const subs = new Set<() => void>();
export function showPlayer(v: boolean) {
  expanded = v;
  subs.forEach((s) => s());
}
const usePlayerShown = () =>
  useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => expanded,
  );

const rateLabel = (r: number) => `${r}×`;
const SLEEP_CHOICES: { label: string; v: number | 'chapter' }[] = [
  { label: '5 minutes', v: 5 },
  { label: '10 minutes', v: 10 },
  { label: '15 minutes', v: 15 },
  { label: '30 minutes', v: 30 },
  { label: '45 minutes', v: 45 },
  { label: '1 hour', v: 60 },
  { label: 'End of chapter', v: 'chapter' },
];

/** Time left on the sleep timer, ticking */
function useSleepLeft(p: PlayerState | null): string | null {
  const [, tick] = useState(0);
  const until = p?.sleep && 'until' in p.sleep ? p.sleep.until : null;
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [until]);
  if (!p?.sleep) return null;
  if ('chapterEnd' in p.sleep) return 'End of chapter';
  return fmtClock(Math.max(0, (p.sleep.until - Date.now()) / 1000));
}

/** Everything about the audiobook that's playing: shown over the library. */
export function PlayerLayer({ onRead }: { onRead: (bookId: string) => void }) {
  const p = usePlayer();
  const shown = usePlayerShown();
  if (!p) return null;
  return shown ? <PlayerScreen p={p} onRead={onRead} /> : <MiniPlayer p={p} />;
}

function MiniPlayer({ p }: { p: PlayerState }) {
  const book = useLiveQuery(() => db.books.get(p.bookId), [p.bookId]);
  const prefs = useAudioPrefs();
  const ch = p.chapters[p.chapter];
  const pct = p.total ? (p.elapsed / p.total) * 100 : 0;
  return (
    <div className="mini-player" role="region" aria-label="Now playing">
      <div className="mini-progress" style={{ width: `${pct}%` }} />
      <button className="mini-main" onClick={() => showPlayer(true)} aria-label="Open the player">
        {book && <Cover book={book} className="mini-cover" />}
        <span className="mini-text">
          <span className="mini-title">{p.title}</span>
          <span className="mini-sub">{p.error ?? ch?.title ?? p.author}</span>
        </span>
      </button>
      <button className="mini-btn" aria-label={`Back ${prefs.back} seconds`} onClick={() => skip(-prefs.back)}>
        <SkipIcon dir={-1} seconds={prefs.back} size={24} />
      </button>
      <button className="mini-btn play" aria-label={p.playing ? 'Pause' : 'Play'} onClick={togglePlay} disabled={p.loading}>
        <Icon name={p.playing ? 'pause' : 'play'} size={22} />
      </button>
      <button className="mini-btn" aria-label="Close the player" onClick={() => closePlayer()}>
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

type Pop = { kind: 'rate' | 'sleep' | 'more'; at: { x: number; y: number } } | null;

function PlayerScreen({ p, onRead }: { p: PlayerState; onRead: (bookId: string) => void }) {
  const book = useLiveQuery(() => db.books.get(p.bookId), [p.bookId]);
  const prefs = useAudioPrefs();
  const [drag, setDrag] = useState<number | null>(null);
  const [pop, setPop] = useState<Pop>(null);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const sleepLeft = useSleepLeft(p);
  const ch = p.chapters[p.chapter];
  const dur = ch?.duration ?? 0;
  const t = drag ?? p.time;

  useEffect(
    () =>
      onBack(() => {
        if (pop) setPop(null);
        else if (chaptersOpen) setChaptersOpen(false);
        else showPlayer(false);
        return true;
      }),
    [pop, chaptersOpen],
  );

  const popAt = (e: React.MouseEvent<HTMLElement>, kind: 'rate' | 'sleep' | 'more') => {
    const r = e.currentTarget.getBoundingClientRect();
    setPop({ kind, at: { x: r.left, y: r.top - 8 } });
  };
  const left = Math.max(0, (p.total - p.elapsed) / prefs.rate);

  return (
    <div className="player-screen" role="dialog" aria-label={`Playing ${p.title}`}>
      <header className="player-top">
        <button className="icon-btn" aria-label="Minimise the player" onClick={() => showPlayer(false)}>
          <Icon name="down" size={24} />
        </button>
        <span className="player-top-title">{book?.format === 'audio' ? 'Audiobook' : 'Imported Audiobook'}</span>
        <button className="icon-btn big" aria-label="More" onClick={(e) => popAt(e, 'more')}>
          ⋯
        </button>
      </header>

      <div className="player-body">
        <div className="player-art">{book && <Cover book={book} />}</div>
        <div className="player-info">
          <div className="player-title">{p.title}</div>
          <div className="player-author">
            {p.author}
            {p.narrator ? ` · Narrated by ${p.narrator}` : ''}
          </div>
          <button className="player-chapter" onClick={() => setChaptersOpen(true)}>
            {ch?.title} <span>· {p.chapter + 1} of {p.chapters.length}</span>
          </button>
        </div>

        <div className="player-scrub">
          <input
            type="range"
            min={0}
            max={Math.max(1, dur)}
            step={1}
            value={Math.min(t, dur)}
            aria-label="Position in chapter"
            style={{ '--fill': `${dur ? (Math.min(t, dur) / dur) * 100 : 0}%` } as React.CSSProperties}
            onChange={(e) => setDrag(Number(e.target.value))}
            onPointerUp={() => drag != null && (seekTo(p.chapter, drag), setDrag(null))}
            onKeyUp={() => drag != null && (seekTo(p.chapter, drag), setDrag(null))}
            onBlur={() => drag != null && (seekTo(p.chapter, drag), setDrag(null))}
          />
          <div className="player-times">
            <span>{fmtClock(t)}</span>
            <span className="player-left">{left > 60 ? `${fmtDuration(left)} left` : ''}</span>
            <span>−{fmtClock(Math.max(0, dur - t))}</span>
          </div>
        </div>

        {p.error && <p className="player-error">{p.error}</p>}

        <div className="player-controls">
          <button className="pc-btn" aria-label="Previous chapter" onClick={() => prevChapter()}>
            <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 5v14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path d="M19 5.5v13L8.5 12z" fill="currentColor" />
            </svg>
          </button>
          <button className="pc-btn" aria-label={`Back ${prefs.back} seconds`} onClick={() => skip(-prefs.back)}>
            <SkipIcon dir={-1} seconds={prefs.back} size={38} />
          </button>
          <button className="pc-btn play" aria-label={p.playing ? 'Pause' : 'Play'} onClick={togglePlay} disabled={p.loading}>
            <Icon name={p.playing ? 'pause' : 'play'} size={36} />
          </button>
          <button className="pc-btn" aria-label={`Forward ${prefs.forward} seconds`} onClick={() => skip(prefs.forward)}>
            <SkipIcon dir={1} seconds={prefs.forward} size={38} />
          </button>
          <button className="pc-btn" aria-label="Next chapter" onClick={() => nextChapter()} disabled={p.chapter >= p.chapters.length - 1}>
            <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M18 5v14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path d="M5 5.5v13L15.5 12z" fill="currentColor" />
            </svg>
          </button>
        </div>

        <div className="player-extras">
          <button className="pe-btn" onClick={(e) => popAt(e, 'rate')} aria-label="Playback speed">
            <span className="pe-rate">{rateLabel(prefs.rate)}</span>
            <small>Speed</small>
          </button>
          <button className={`pe-btn ${p.sleep ? 'on' : ''}`} onClick={(e) => popAt(e, 'sleep')} aria-label="Sleep timer">
            <Icon name="clock" size={22} />
            <small>{sleepLeft ?? 'Sleep'}</small>
          </button>
          <button className="pe-btn" onClick={() => setChaptersOpen(true)} aria-label="Chapters">
            <Icon name="list" size={22} />
            <small>Chapters</small>
          </button>
        </div>
      </div>

      {pop?.kind === 'rate' && (
        <Popover at={pop.at} onClose={() => setPop(null)}>
          {RATE_CHOICES.map((r) => (
            <MenuItem key={r} icon={prefs.rate === r ? '✓' : ' '} onClick={() => (setAudioPrefs({ rate: r }), setPop(null))}>
              {rateLabel(r)}
            </MenuItem>
          ))}
        </Popover>
      )}
      {pop?.kind === 'sleep' && (
        <Popover at={pop.at} onClose={() => setPop(null)}>
          {p.sleep && (
            <MenuItem icon="✕" onClick={() => (setSleep(null), setPop(null))}>
              Turn Off Timer
            </MenuItem>
          )}
          {SLEEP_CHOICES.map((c) => (
            <MenuItem key={c.label} icon=" " onClick={() => (setSleep(c.v), setPop(null))}>
              {c.label}
            </MenuItem>
          ))}
        </Popover>
      )}
      {pop?.kind === 'more' && (
        <Popover at={{ x: pop.at.x, y: pop.at.y + 50 }} onClose={() => setPop(null)}>
          {book && book.format !== 'audio' && (
            <MenuItem icon="📖" onClick={() => (setPop(null), showPlayer(false), onRead(p.bookId))}>
              Read the Book
            </MenuItem>
          )}
          <div className="menu-head">
            <div className="menu-sub">Skip back</div>
          </div>
          <div className="pe-skip">
            {SKIP_CHOICES.map((s) => (
              <button key={s} className={prefs.back === s ? 'on' : ''} onClick={() => setAudioPrefs({ back: s })}>
                {s}s
              </button>
            ))}
          </div>
          <div className="menu-head">
            <div className="menu-sub">Skip forward</div>
          </div>
          <div className="pe-skip">
            {SKIP_CHOICES.map((s) => (
              <button key={s} className={prefs.forward === s ? 'on' : ''} onClick={() => setAudioPrefs({ forward: s })}>
                {s}s
              </button>
            ))}
          </div>
          <MenuItem icon="✕" onClick={() => (setPop(null), showPlayer(false), closePlayer())}>
            Stop &amp; Close
          </MenuItem>
        </Popover>
      )}

      {chaptersOpen && (
        <div className="dialog-scrim" onClick={() => setChaptersOpen(false)}>
          <div className="dialog chapter-sheet" role="dialog" aria-label="Chapters" onClick={(e) => e.stopPropagation()}>
            <h3>Chapters</h3>
            <div className="chapter-list">
              {p.chapters.map((c, i) => (
                <button
                  key={i}
                  className={`chapter-row ${i === p.chapter ? 'on' : ''}`}
                  onClick={() => {
                    seekTo(i, 0);
                    setChaptersOpen(false);
                  }}
                >
                  <span className="chapter-n">{i + 1}</span>
                  <span className="chapter-t">{c.title}</span>
                  <span className="chapter-d">{fmtClock(c.duration)}</span>
                </button>
              ))}
            </div>
            <div className="dialog-actions">
              <button className="btn" onClick={() => setChaptersOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
