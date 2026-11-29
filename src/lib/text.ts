// Text helpers shared by build-time pages and browser scripts.

/** Lowercases, strips accents, treats hyphens and slashes as spaces and drops other punctuation. */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[-‐-―/]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Kebab-case address segment for a term: accents folded, "&" as "and". */
export function slugBase(term: string): string {
  const s = term
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['‘’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'term';
}

/** Search tiers: 1 when the query starts a word, 2 when it sits inside a word (queries of three or more characters), 0 for no match. */
export const SEARCH_MIN = 2;
export const INSIDE_MIN = 3;
export const OPEN_LIMIT = 40;
export function matchTier(folded: string, q: string): 0 | 1 | 2 {
  if (q.length < SEARCH_MIN) return 0;
  if ((' ' + folded).includes(' ' + q)) return 1;
  if (q.length >= INSIDE_MIN && folded.includes(q)) return 2;
  return 0;
}

/** Stamp text: "about 1620" becomes "c. 1620". */
export function stampLabel(when: string, source: string): string {
  return source === 'era' ? when.replace(/^about /, 'c. ') : when;
}
