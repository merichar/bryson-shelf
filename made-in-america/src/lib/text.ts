// Text helpers shared by build-time pages and browser scripts.

/** The public origin of the site, for card addresses people share and report. */
export const siteOrigin = 'https://bryson.merichar.org';

/** Lowercase, strip accents, treat hyphens and slashes as spaces and drop other punctuation. */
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

/** Make a kebab-case address segment for a term, folding accents and spelling "&" as "and". */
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

/** Fold a term for search, adding its hyphenated words run together, so "hellbent" finds hell-bent, and its subject headings. */
export function searchKey(term: string, subjects: string[] = []): string {
  return [term, ...subjects].map((t) => {
    const key = fold(t);
    const joined = fold(t.replace(/[-‐-―]+/g, ''));
    return joined === key ? key : `${key} ${joined}`;
  }).join(' ');
}

/** The shortest query that searches. */
export const SEARCH_MIN = 2;
/** The shortest query that also matches inside words. */
export const INSIDE_MIN = 3;
/** The most matches the cabinet opens as trays of card tops. */
export const OPEN_LIMIT = 40;
/** Rank a search match: 1 when the query starts a word, 2 when it sits inside a word (queries of three or more characters), 0 for no match. */
export function matchTier(folded: string, q: string): 0 | 1 | 2 {
  if (q.length < SEARCH_MIN) return 0;
  if ((' ' + folded).includes(' ' + q)) return 1;
  if (q.length >= INSIDE_MIN && folded.includes(q)) return 2;
  return 0;
}

/** Write a date as a cataloger does: "about 1620" becomes "c. 1620", and a supplied date goes in brackets. */
export function stampLabel(when: string, source: string): string {
  const date = when.replace(/^about /, 'c. ');
  return source === 'era' ? `[${date}]` : date;
}

/** Join an affix's leading hyphen to its letters, so "-n" or "-gate" never wraps after the hyphen. */
export function keepAffixes(s: string): string {
  return s.replace(/(^|[\s("\u201C\u2018])-(?=\p{L})/gu, '$1-\u2060');
}

/** Make the filing key for alphabetical order, as catalogs file: ignore accents and punctuation, and skip a leading "the," "a," "an," "to" or hyphen. */
export function fileKey(term: string): string {
  return fold(term).replace(/^(the|a|an|to) /, '');
}

/** Compare two terms in filing order. */
export function byFiling(a: string, b: string): number {
  return fileKey(a).localeCompare(fileKey(b), 'en');
}

/** Bowdlerize, the reader's choice to hide slurs, sexual terms and profanity, kept in the browser for every page. */
const BOWDLERIZE_KEY = 'mia-bowdlerize';
export function bowdlerizeOn(): boolean {
  try { return localStorage.getItem(BOWDLERIZE_KEY) === '1'; } catch { return false; }
}
export function setBowdlerize(on: boolean) {
  try { localStorage.setItem(BOWDLERIZE_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}

/** Decode a masked headword's stored spelling. */
export function revealed(encoded: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
}
