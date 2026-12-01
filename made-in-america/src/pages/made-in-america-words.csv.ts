// The word list as a CSV file.
import { words, chapterTitle } from '../lib/data';

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const source: Record<string, string> = { stated: 'Book', era: 'Supplied', '': '' };
const tone: Record<string, string> = { satire: 'Satire', opinion: 'Editorial', '': '' };

export function GET() {
  const head = ['Word or Phrase', 'When', 'Date Source', 'Chapter', 'Chapter Title', 'Page', 'Summary', 'Tone', 'Supplied Definition', 'Correction'];
  const lines = [head, ...words.map((w) => [w.term, w.when, source[w.date_source], w.chapter, chapterTitle(w.chapter), w.pdf_page, w.summary, tone[w.tone], w.gloss ?? '', (w.note ?? '').replace(/^Correction: /, '')])];
  const body = lines.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
}
