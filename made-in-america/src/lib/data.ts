// Loads the word list and chapters and gives every record its address.
import wordsJson from '../../data/words.json';
import chaptersJson from '../../data/chapters.json';
import { fold, slugBase } from './text';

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
  slug: string;
  folded: string;
  index: number;
}

export const chapters = chaptersJson as Chapter[];

const reserved = new Set(['shelf-list', '404', 'headwords', 'made-in-america-words']);
const seen = new Map<string, number>();

export const words: Word[] = (wordsJson as Omit<Word, 'slug' | 'folded' | 'index'>[])
  .slice()
  .sort((a, b) => a.chapter - b.chapter || a.pdf_page - b.pdf_page)
  .map((w, index) => {
    let base = slugBase(w.term);
    if (reserved.has(base) || /^chapter-\d+$/.test(base)) base = `${base}-term`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...w, slug: n === 1 ? base : `${base}-${n}`, folded: fold(w.term), index };
  });

export function chapterTitle(n: number): string {
  return chapters[n - 1]?.title ?? '';
}

/** Drawer label title: the chapter title before any colon, without curly quotes. */
export function shortTitle(n: number): string {
  return chapterTitle(n).split(':')[0].replace(/[“”]/g, '');
}

export function wordsInChapter(n: number): Word[] {
  return words.filter((w) => w.chapter === n);
}

/** Other records with the same headword. */
export function seeAlso(w: Word): Word[] {
  return words.filter((o) => o !== w && o.folded === w.folded);
}

export const url = (path = ''): string => `${import.meta.env.BASE_URL}${path}`;
export const cardUrl = (w: Word): string => url(`${w.slug}/`);
export const drawerUrl = (n: number): string => url(`chapter-${n}/`);
