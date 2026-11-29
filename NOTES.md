# Notes

## Data

- `data/words.json` is the canonical word list: one record per line, sorted by chapter and page.
- `data/chapters.json` lists the 21 chapters with their page ranges.
- `scripts/export-csv.py` writes a CSV with print pages for local use. The site builds its own CSV at `/made-in-america/made-in-america-words.csv` without them.

## Fields

- **term:** the word or phrase as the book writes it.
- **when:** the date as text ("1857," "about 1620," "1840s," "18th century"); empty when the book gives no time.
- **date_source:** `stated` when the book gives the date, `era` when it comes from the period the passage covers, empty when undated.
- **year:** a number for sorting, derived from `when`.
- **pdf_page:** the page in the PDF edition. The site shows it as "Page."
- **print_page:** the printed edition's page, set only where the book's index lists the term. The site doesn't show it.
- **summary:** one sentence that states the book's content without naming the author. Two rows carry a parenthetical correction where the book is wrong (mill, Tree Planters State).

## Site

- `src/lib/data.ts` loads the data and gives each record a slug. Slugs are kebab case with accents folded; repeated terms get `-2`, `-3` in page order (`o-k`, `o-k-2`). Slugs that would collide with a site page get `-term`.
- `src/lib/text.ts` holds the search rules shared by the cabinet and the shelf list: a query of two or more characters matches the start of a word, and three or more also match inside words, listed after word-start matches. Hyphens and slashes count as word breaks. The cabinet opens trays of card tops at 40 matches or fewer.
- Pages: the cabinet (`/`), a drawer per chapter (`/chapter-N/`), a card per record (`/<slug>/`), the shelf list (`/shelf-list/`), `headwords.json` for the cabinet search and the CSV.
- A card's tab and the card page share a `view-transition-name`, so following a tab animates the card out of the drawer. The animation is off under reduced motion.

## Print Pages

`scripts/parse-index.py` reads the book's index into term-to-page data. `scripts/calibrate-print-pages.py` matches index terms that appear on exactly one PDF page to build a PDF-to-print page curve; a row gets the index page closest to the curve's estimate, within four pages. Both scripts take the folder holding `index.txt` and `main.txt` (text extracted from the PDF with `pdftotext`).
