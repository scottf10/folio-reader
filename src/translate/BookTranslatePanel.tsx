import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Book } from '../epub/parse';
import { DownloadNeeded } from './TranslateSheet';
import {
  LANGS,
  deleteTranslations,
  langName,
  missingFor,
  ready,
  translateChapter,
  translatedChapters,
  useModels,
  type Lang,
} from './translator';

// ---------- Whole-book translation job (kept outside the panel so it runs while you read) ----------

interface Job {
  bookId: string;
  lang: Lang;
  done: number;
  total: number;
  running: boolean;
  error?: string;
}
let job: Job | null = null;
let cancelled = false;
const subs = new Set<() => void>();
const emit = (j: Job | null) => {
  job = j;
  subs.forEach((s) => s());
};
const useJob = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => job,
  );

async function translateWholeBook(book: Book, bookId: string, from: Lang, to: Lang) {
  if (job?.running) return;
  cancelled = false;
  const have = await translatedChapters(bookId, to);
  const total = book.spine.length;
  let done = have.size;
  emit({ bookId, lang: to, done, total, running: true });
  try {
    for (let i = 0; i < total && !cancelled; i++) {
      if (have.has(i)) continue;
      await translateChapter(bookId, i, await book.loadChapter(i), from, to);
      emit({ bookId, lang: to, done: ++done, total, running: true });
    }
    emit({ bookId, lang: to, done, total, running: false });
  } catch (e) {
    emit({ bookId, lang: to, done, total, running: false, error: e instanceof Error ? e.message : String(e) });
  }
}

/** Stop a whole-book translation (e.g. when the book is closed). */
export function stopBookTranslation() {
  cancelled = true;
}

// ---------- Panel ----------

export function BookTranslatePanel({
  book,
  bookId,
  from,
  viewLang,
  onChange,
}: {
  book: Book;
  bookId: string;
  from: Lang;
  viewLang: Lang | null;
  onChange: (lang: Lang | null) => void;
}) {
  const m = useModels();
  const j = useJob();
  const [pick, setPick] = useState<Lang | null>(viewLang);
  const [saved, setSaved] = useState(0);
  const target = pick;
  const isReady = target ? ready(m, from, target) : true;
  const jobHere = j && j.bookId === bookId && j.lang === target ? j : null;

  useEffect(() => {
    if (!target) return;
    let live = true;
    // Chapters also get saved as you read, so keep the count fresh while the panel is open.
    const check = () => translatedChapters(bookId, target).then((s) => live && setSaved(s.size));
    check();
    const t = setInterval(check, 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [bookId, target, j?.done]);

  const choose = (l: Lang | null) => {
    setPick(l);
    if (!l || ready(m, from, l)) onChange(l);
  };
  // Once the missing languages arrive, switch the book over.
  useEffect(() => {
    if (pick && pick !== viewLang && ready(m, from, pick)) onChange(pick);
  }, [m, pick, viewLang, from, onChange]);

  const total = book.spine.length;
  const pct = (n: number) => Math.round((n / total) * 100);

  return (
    <aside className="sheet tr-panel" role="dialog" aria-label="Read in another language">
      <div className="settings-head">
        <h3>Read In</h3>
      </div>
      <div className="tr-options" role="radiogroup" aria-label="Language">
        <button role="radio" aria-checked={!pick} className={`tr-option ${!pick ? 'on' : ''}`} onClick={() => choose(null)}>
          <strong>Original</strong>
          <span>{langName(from)}</span>
        </button>
        {LANGS.filter((l) => l.code !== from).map((l) => (
          <button
            key={l.code}
            role="radio"
            aria-checked={pick === l.code}
            className={`tr-option ${pick === l.code ? 'on' : ''}`}
            onClick={() => choose(l.code)}
          >
            <strong>{l.native}</strong>
            <span>{l.name}, translated</span>
          </button>
        ))}
      </div>

      {target && !isReady && <DownloadNeeded langs={missingFor(m, from, target)} />}

      {target && isReady && (
        <div className="tr-book">
          <p className="settings-help">
            Chapters are translated as you reach them and saved for offline reading. Highlights and bookmarks are made in
            the original text.
          </p>
          <div className="tr-progress">
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${pct(jobHere?.done ?? saved)}%` }} />
            </div>
            <span>
              {jobHere?.running
                ? `Translating whole book… ${jobHere.done} of ${total} chapters`
                : `${saved} of ${total} chapters saved in ${langName(target)}`}
            </span>
          </div>
          {jobHere?.error && <p className="lang-error">Stopped: {jobHere.error}</p>}
          <div className="tr-book-actions">
            {jobHere?.running ? (
              <button className="foot-btn" onClick={stopBookTranslation}>
                Stop
              </button>
            ) : (
              saved < total && (
                <button className="foot-btn primary" onClick={() => translateWholeBook(book, bookId, from, target)}>
                  Translate Whole Book
                </button>
              )
            )}
            {saved > 0 && !jobHere?.running && (
              <button
                className="foot-btn"
                onClick={async () => {
                  await deleteTranslations(bookId, target);
                  setSaved(0);
                  onChange(null);
                  setPick(null);
                }}
              >
                Delete Translation
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
