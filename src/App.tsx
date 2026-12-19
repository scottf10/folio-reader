import { useCallback, useEffect, useRef, useState } from 'react';
import type { Book } from './epub/parse';
import Library from './library/Library';
import type { OpenAt } from './library/Notebook';
import { db, importEpub, loadBookFile, openBookFile, saveProgress, seedSamples, setPasswordPrompt, type BookRecord } from './library/db';
import { PasswordDialog } from './library/PasswordDialog';
import { useAppTheme } from './theme';
import { installBackButton, listenForOpenedFiles, setBarsForBackground, setImmersive } from './native';
import Reader from './reader/Reader';
import { cleanOrphans } from './audio/importAudio';
import { backfillLabels } from './tts/downloads';

interface OpenBook {
  record: BookRecord;
  book: Book;
  /** Where to open instead of the saved position (from the Highlights page) */
  at?: OpenAt;
  /** Start Read Aloud as it opens ("Listen" in the library) */
  listen?: boolean;
}

export default function App() {
  const [open, setOpen] = useState<OpenBook | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const [error, setError] = useState<string | null>(null);

  // Locked PDFs: a dialog asks for the password.
  const [pwAsk, setPwAsk] = useState<{ name: string; incorrect: boolean; resolve: (p: string | null) => void } | null>(null);
  useEffect(() => {
    setPasswordPrompt((name, incorrect) => new Promise((resolve) => setPwAsk({ name, incorrect, resolve })));
  }, []);
  const passwordDialog = pwAsk && (
    <PasswordDialog
      name={pwAsk.name}
      incorrect={pwAsk.incorrect}
      onDone={(p) => {
        pwAsk.resolve(p);
        setPwAsk(null);
      }}
    />
  );

  useEffect(() => {
    seedSamples();
    // Storage left over by interrupted imports or deleted books.
    setTimeout(() => {
      cleanOrphans().catch(() => undefined);
      backfillLabels().catch(() => undefined);
    }, 4000);
    installBackButton();
  }, []);

  // System bars follow the library's light/dark look when no book is open.
  const { dark: appDark } = useAppTheme();
  useEffect(() => {
    if (open) return;
    setImmersive(false);
    setBarsForBackground(appDark);
  }, [open, appDark]);

  // Closing the reader. Opening a book adds a browser-history entry, so the browser's
  // Back button returns to the library too; closing from the UI removes that entry.
  const closeReader = useCallback((fromHistory = false) => {
    const o = openRef.current;
    if (!o) return;
    o.book.close();
    setOpen(null);
    if (!fromHistory && history.state?.folioReader) history.back();
  }, []);
  useEffect(() => {
    const onPop = () => openRef.current && closeReader(true);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [closeReader]);

  const openBook = useCallback(async (id: string, at?: OpenAt, listen?: boolean) => {
    setError(null);
    try {
      const [record, blob] = await Promise.all([db.books.get(id), loadBookFile(id)]);
      if (!record || !blob) throw new Error('This book’s file is missing. Try adding it again.');
      const book = await openBookFile(blob, record.title, id);
      await db.books.update(id, { lastOpenedAt: Date.now() });
      openRef.current?.book.close(); // switching books (e.g. "Open with" while reading)
      setOpen({ record, book, at, listen });
      if (history.state?.folioReader) history.replaceState({ folioReader: id }, '');
      else history.pushState({ folioReader: id }, '');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/^[a-z]/.test(msg) ? `Couldn’t open this book: ${msg}` : msg);
    }
  }, []);

  // "Open with Folio" from a file manager or another app: add the book, then open it.
  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    listenForOpenedFiles(async (file, name) => {
      const r = await importEpub(file, name);
      if (r.ok) openBook(r.id);
      else setError(`Couldn’t open ${r.name}: ${r.error}`);
    }).then((off) => (cancelled ? off() : (stop = off)));
    return () => {
      cancelled = true;
      stop();
    };
  }, [openBook]);

  if (open) {
    return (
      <Reader
        key={open.record.id}
        book={open.book}
        bookId={open.record.id}
        initialLoc={open.at ? { spine: open.at.spine, frac: 0, offset: open.at.offset } : open.record.loc}
        onProgress={(loc, progress, atEnd) => saveProgress(open.record.id, loc, progress, atEnd)}
        onClose={() => closeReader()}
        listen={open.listen}
      />
    );
  }

  return (
    <>
      <Library onOpen={openBook} />
      {passwordDialog}
      {error && (
        <div className="toast error-toast" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </>
  );
}
