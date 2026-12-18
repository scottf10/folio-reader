import type { Book } from '../epub/parse';
import { bookLang, type Lang } from './translator';

/**
 * Tell English, Spanish and Portuguese apart by their most common words (and a few letters
 * only one of them uses). Reliable on a paragraph or more; a few words may be too few to tell.
 */
const COMMON: Record<Lang, string> = {
  en: 'the and of to is was that it with he she you his her for not this but have had are were which they from what would there been said were their them then when will',
  es: 'el los las del que y es por una con para pero como más sus fue muy también cuando ella él está era yo hay porque sin sobre pues esta lo le se al ya ni ese eso',
  pt: 'o os as do da dos das que e é não uma um com para mas como mais seus foi muito também quando ela ele está era eu há porque sem sobre isso em no na ao pelo pela você já num numa ao',
};
const SETS = Object.fromEntries(Object.entries(COMMON).map(([l, w]) => [l, new Set(w.split(' '))])) as Record<Lang, Set<string>>;

export function detectLang(text: string): Lang | null {
  const lower = text.toLowerCase();
  const words = lower.match(/\p{L}+/gu) ?? [];
  if (words.length < 4) return null;
  const score: Record<Lang, number> = { en: 0, es: 0, pt: 0 };
  for (const w of words) for (const l of ['en', 'es', 'pt'] as Lang[]) if (SETS[l].has(w)) score[l]++;
  const count = (re: RegExp) => lower.match(re)?.length ?? 0;
  score.pt += 2 * count(/[ãõç]/g) + count(/\bnão\b|ção|ções/g);
  score.es += 2 * count(/[ñ¿¡]/g) + count(/ción|ciones/g);
  const [best, second] = (Object.entries(score) as [Lang, number][]).sort((a, b) => b[1] - a[1]);
  const enough = Math.max(3, words.length * 0.06);
  return best[1] >= enough && best[1] >= second[1] * 1.6 ? best[0] : null;
}

const cacheKey = (bookId: string) => `folio.bookLang.${bookId}`;

/** A book's language from what was already worked out, without reading it again (or null). */
export function knownBookLang(bookId: string, book: Book): Lang | null {
  const saved = localStorage.getItem(cacheKey(bookId));
  if (saved === 'en' || saved === 'es' || saved === 'pt') return saved;
  return book.language ? bookLang(book.language) : null;
}

/**
 * Work out a book's language from its text: a few chapters (or PDF pages) from across the book,
 * skipping the very start, where title pages and front matter may be in another language.
 * The book's own setting is used when the text doesn't clearly say otherwise. Remembered per book.
 */
export async function detectBookLang(bookId: string, book: Book): Promise<Lang | null> {
  const saved = localStorage.getItem(cacheKey(bookId));
  if (saved === 'en' || saved === 'es' || saved === 'pt') return saved;
  if (saved === 'none') return book.language ? bookLang(book.language) : null;
  const n = book.spine.length;
  const picks = [...new Set([0.35, 0.5, 0.65, 0.2, 0.8].map((f) => Math.min(n - 1, Math.floor(n * f))))];
  let sample = '';
  for (const i of picks) {
    if (sample.length > 12000) break;
    sample += ' ' + (await book.sampleText(i).catch(() => ''));
  }
  const found = detectLang(sample.slice(0, 20000));
  localStorage.setItem(cacheKey(bookId), found ?? 'none');
  return found ?? (book.language ? bookLang(book.language) : null);
}
