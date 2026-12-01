// Headword index for the cabinet search: [term, slug, chapter, page, date label, subject headings, 1 if Bowdlerize hides it, a masked headword's encoded spelling].
import { words } from '../lib/data';
import { stampLabel } from '../lib/text';

export function GET() {
  const rows = words.map((w) => [w.term, w.slug, w.chapter, w.pdf_page, w.when ? stampLabel(w.when, w.date_source) : '', w.subjects ?? [], w.bowdlerize ? 1 : 0, w.reveal ?? '']);
  return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
}
