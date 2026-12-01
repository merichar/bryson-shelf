// Load the word list and chapters and give every record its address.
import wordsJson from '../../data/words.json';
import chaptersJson from '../../data/chapters.json';
import { byFiling, fold, siteOrigin, slugBase } from './text';

export interface Chapter {
  number: number;
  title: string;
  pdf_pages: [number, number];
}

export interface Word {
  term: string;
  when: string;
  date_source: '' | 'stated' | 'era';
  year: number | null;
  chapter: number;
  pdf_page: number;
  print_page: number | null;
  summary: string;
  /** "satire" for a parody coinage, "opinion" for a summary that reports the book's judgment, "" otherwise. */
  tone: '' | 'opinion' | 'satire';
  /** Information supplied from outside the book, such as a correction, shown in brackets. */
  note?: string;
  /** A short definition supplied from a dictionary when the book doesn't define the term, shown in brackets. */
  gloss?: string;
  /** Slugs of related cards, listed under See Also on both cards. */
  see?: string[];
  /** Subject headings that the searches also match, listed on the card. */
  subjects?: string[];
  /** A masked headword's spelling, base64-encoded, so search can find it and the card can show it on request. */
  reveal?: string;
  /** A slur, sexual term or profanity, which Bowdlerize hides. */
  bowdlerize?: 'epithet' | 'sex' | 'profanity';
  slug: string;
  folded: string;
  index: number;
}

export const chapters = chaptersJson as Chapter[];

const reserved = new Set(['colophon', 'shelf-list', '404', 'headwords', 'made-in-america-words']);
const seen = new Map<string, number>();

// A record may carry a fixed slug, so a masked headword's spelling stays out of its address.
export const words: Word[] = (wordsJson as (Omit<Word, 'slug' | 'folded' | 'index'> & { slug?: string })[])
  .slice()
  .sort((a, b) => a.chapter - b.chapter || a.pdf_page - b.pdf_page)
  .map((w, index) => {
    let base = w.slug ?? slugBase(w.term);
    if (reserved.has(base) || /^chapter-\d+$/.test(base)) base = `${base}-term`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...w, slug: n === 1 ? base : `${base}-${n}`, folded: fold(w.term), index };
  });

export function chapterTitle(n: number): string {
  return chapters[n - 1]?.title ?? '';
}

/** Return the drawer label title: the chapter title before any colon, without curly quotes. */
export function shortTitle(n: number): string {
  return chapterTitle(n).split(':')[0].replace(/[“”]/g, '');
}

export function wordsInChapter(n: number): Word[] {
  return words.filter((w) => w.chapter === n);
}

/** Return a drawer's cards in filing order, with page order breaking ties. */
export function filedInChapter(n: number): Word[] {
  return wordsInChapter(n).sort((a, b) => byFiling(a.term, b.term) || a.pdf_page - b.pdf_page);
}

/** Reduce a folded term to its singular, so "picayunes" and "picayune" match. Leave words of four letters or fewer alone. */
function singular(folded: string): string {
  if (folded.length <= 4) return folded;
  return folded.replace(/(?<=[^s])es$/, (m, i) => (/(ch|sh|x|z|ss)$/.test(folded.slice(0, i)) ? '' : 'e')).replace(/(?<=[^su])s$/, '');
}

/** Return other records with the same headword, counting singular and plural forms as the same. */
export function seeAlso(w: Word): Word[] {
  const key = singular(w.folded);
  const same = words.filter((o) => o !== w && singular(o.folded) === key);
  const related = words.filter((o) => o !== w && !same.includes(o) && (w.see?.includes(o.slug) || o.see?.includes(w.slug)));
  return [...same, ...related];
}

export const url = (path = ''): string => `${import.meta.env.BASE_URL}${path}`;
/** The parent folder of the site's base, where the shelf of sister apps lives. */
export const parentUrl = import.meta.env.BASE_URL.replace(/[^/]+\/$/, '');
export const cardUrl = (w: Word): string => url(`${w.slug}/`);
export const drawerUrl = (n: number): string => url(`chapter-${n}/`);

export { siteOrigin } from './text';

/** Return a GitHub issue form for a card, prefilled with its title and address. */
export function reportUrl(w: Word): string {
  const q = new URLSearchParams({ template: 'card.yml', title: `Card: ${w.term} (page ${w.pdf_page})`, card: `${siteOrigin}${cardUrl(w)}` });
  return `https://github.com/merichar/bryson-shelf/issues/new?${q}`;
}
