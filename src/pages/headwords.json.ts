// Headword index for the cabinet search: [term, slug, chapter, page, when].
import { words } from '../lib/data';

export function GET() {
  const rows = words.map((w) => [w.term, w.slug, w.chapter, w.pdf_page, w.when]);
  return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
}
