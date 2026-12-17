import { useEffect, useState } from 'react';
import { openEpub, type Book } from './epub/parse';
import Library from './library/Library';
import { db, loadBookFile, saveProgress, seedSamples, type BookRecord } from './library/db';
import Reader from './reader/Reader';

interface OpenBook {
  record: BookRecord;
  book: Book;
}

export default function App() {
  const [open, setOpen] = useState<OpenBook | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    seedSamples();
  }, []);

  const openBook = async (id: string) => {
    setError(null);
    try {
      const [record, blob] = await Promise.all([db.books.get(id), loadBookFile(id)]);
      if (!record || !blob) throw new Error('This book’s file is missing. Try adding it again.');
      const book = await openEpub(blob);
      await db.books.update(id, { lastOpenedAt: Date.now() });
      setOpen({ record, book });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (open) {
    return (
      <Reader
        key={open.record.id}
        book={open.book}
        bookId={open.record.id}
        initialLoc={open.record.loc}
        onProgress={(loc, progress, atEnd) => saveProgress(open.record.id, loc, progress, atEnd)}
        onClose={() => {
          open.book.close();
          setOpen(null);
        }}
      />
    );
  }

  return (
    <>
      <Library onOpen={openBook} />
      {error && (
        <div className="toast error-toast" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </>
  );
}
