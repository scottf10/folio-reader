import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type AudioChapter, type BookRecord } from './db';
import { Dialog } from './ui';
import { forgetCover } from './Cover';
import { fmtClock } from './format';

/**
 * Fix a book's details: title, author, cover; for an imported audiobook also the narrator,
 * chapter names, and which e-book (if any) it belongs with.
 */
export function EditDetails({ book, books, onClose, onToast }: { book: BookRecord; books: BookRecord[]; onClose: () => void; onToast: (m: string) => void }) {
  const tracks = useLiveQuery(() => db.audioTracks.where('bookId').equals(book.id).toArray(), [book.id]);
  const track = tracks?.find((t) => t.kind === 'imported');
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author);
  const [cover, setCover] = useState<Blob | undefined>(book.coverBlob);
  const [narrator, setNarrator] = useState('');
  const [chapters, setChapters] = useState<AudioChapter[] | null>(null);
  const [belongs, setBelongs] = useState<string>(book.id);
  const [showChapters, setShowChapters] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const textBooks = useMemo(() => books.filter((b) => b.format !== 'audio' && b.id !== book.id).sort((a, b) => a.title.localeCompare(b.title)), [books, book.id]);

  useEffect(() => {
    if (track && chapters == null) {
      setNarrator(track.narrator ?? '');
      setChapters(track.chapters ?? []);
    }
  }, [track, chapters]);

  const coverUrl = useMemo(() => (cover ? URL.createObjectURL(cover) : undefined), [cover]);
  useEffect(() => () => void (coverUrl && URL.revokeObjectURL(coverUrl)), [coverUrl]);

  const save = async () => {
    await db.transaction('rw', db.books, db.audioTracks, async () => {
      await db.books.update(book.id, { title: title.trim() || book.title, author: author.trim(), coverBlob: cover });
      if (track && chapters) await db.audioTracks.update(track.id, { narrator: narrator.trim() || undefined, chapters });
      if (track && belongs !== book.id) {
        if (belongs === '') {
          // Make the audiobook a library entry of its own (the e-book stays as it is).
          const id = `au${track.id.slice(2, 26).replace(/[^\w]/g, '')}`;
          await db.books.put({
            id,
            title: title.trim() || book.title,
            author: author.trim(),
            coverBlob: cover,
            fileSize: 0,
            addedAt: Date.now(),
            lastOpenedAt: 0,
            progress: 0,
            status: 'none',
            collections: [...book.collections],
            format: 'audio',
          });
          await db.audioTracks.update(track.id, { bookId: id });
        } else {
          // Join an e-book's entry. An audiobook-only entry is no longer needed.
          await db.audioTracks.update(track.id, { bookId: belongs });
          const target = await db.books.get(belongs);
          if (target && !target.coverBlob && cover) await db.books.update(belongs, { coverBlob: cover });
          if (book.format === 'audio') await db.books.delete(book.id);
        }
      }
    });
    forgetCover(book.id);
    onToast('Details saved');
    onClose();
  };

  return (
    <Dialog
      title="Edit Details"
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <div className="edit-details">
        <div className="imp-head">
          <button className="ed-cover" onClick={() => pick.current?.click()} aria-label="Change the cover">
            {coverUrl ? <img src={coverUrl} alt="" /> : <span>Add cover</span>}
          </button>
          <input
            ref={pick}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setCover(f);
              e.target.value = '';
            }}
          />
          <div className="imp-fields">
            <label>
              Title
              <input className="text-input" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              Author
              <input className="text-input" value={author} onChange={(e) => setAuthor(e.target.value)} />
            </label>
            {track && (
              <label>
                Narrator
                <input className="text-input" value={narrator} onChange={(e) => setNarrator(e.target.value)} />
              </label>
            )}
          </div>
        </div>
        {track && (
          <>
            <label className="imp-attach">
              Audiobook belongs with
              <select className="text-input" value={belongs} onChange={(e) => setBelongs(e.target.value)}>
                <option value={book.id}>{book.format === 'audio' ? 'Itself (audiobook only)' : `This book (“${book.title}”)`}</option>
                {book.format !== 'audio' && <option value="">Its own library entry</option>}
                {textBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                    {b.author ? ` — ${b.author}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn ghost small" onClick={() => setShowChapters((v) => !v)}>
              {showChapters ? 'Hide Chapters' : `Edit Chapter Names (${chapters?.length ?? 0})`}
            </button>
            {showChapters && chapters && (
              <ol className="ed-chapters">
                {chapters.map((c, i) => (
                  <li key={i}>
                    <input
                      className="text-input"
                      value={c.title}
                      onChange={(e) => setChapters((cs) => cs!.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                    />
                    <span>{fmtClock(c.duration)}</span>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
