// The word list as a CSV file.
import { words, chapterTitle } from '../lib/data';

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const source: Record<string, string> = { stated: 'Stated', era: 'Era of passage', '': '' };

export function GET() {
  const head = ['Word or Phrase', 'When', 'Date Source', 'Chapter', 'Chapter Title', 'Page', 'Summary'];
  const lines = [head, ...words.map((w) => [w.term, w.when, source[w.date_source], w.chapter, chapterTitle(w.chapter), w.pdf_page, w.summary])];
  const body = lines.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
}
