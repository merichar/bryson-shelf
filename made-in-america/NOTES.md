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

`scripts/parse-index.py` reads the book's index into term-to-page data. `scripts/calibrate-print-pages.py` builds anchors and `print_page` values from it. Both scripts take the folder holding `index.txt` and `main.txt` (text extracted from the PDF with `pdftotext`).

- **Anchors:** every index term that appears on exactly one PDF page gives a pair (x, y), PDF page and printed page: 324 pairs.
- **Outlier filter:** a pair is kept when |y_i - median(y_{i-6} ... y_{i+6})| <= 6. 290 pairs survive.
- **Why not a line:** a linear fit is close (y = 0.3726x - 5.63, R^2 = 0.99992), but residuals reach 8 pages around chapter openings and notes.
- **Estimate:** linear interpolation between the two nearest anchors, y^(x) = y_i + (y_{i+1} - y_i)(x - x_i) / (x_{i+1} - x_i).
- **Accuracy:** leave-one-out over the anchors gives a median error of 0.33 pages, 92.4% within one page and 98.6% within four.
- **Assignment:** a record gets the index page closest to y^(x) among its term's index pages, only if within four pages. 416 records get one.

## Card Viewer Physics

`src/lib/viewer.ts` moves the deck with one damped spring on a fractional deck position x (in cards). Every card's offset, scale, turn and shade is a function of its distance from x.

- **Deck spring, Carousel:** m = 1, c = 24, k = 170. That gives omega_0 = sqrt(k/m) = 13.0 rad/s and damping ratio zeta = c / (2 sqrt(km)) = 0.92, so overshoot is exp(-zeta pi / sqrt(1 - zeta^2)) = 0.06% and the 2% settling time is about 4 / (zeta omega_0) = 0.33 s.
- **Deck spring, Shuffle:** m = 1, c = 18, k = 90: omega_0 = 9.5 rad/s, zeta = 0.95, settling about 0.45 s, slower than Carousel because its path is a card height up and back.
- **Carousel poses:** each card's offset, scale, turn and shade blend monotonically from the center pose (distance 0) to the wing pose (distance 1) by smoothstep, 3a^2 - 2a^3, so the path is C1 with no outward excursion. Cards pass by stacking order alone, the nearer card on top. The card moving away from the center dips 3% deeper in scale and gains shade as it passes behind. From distance 1 to 2 a card only fades.
- **Carousel drag:** a drag of max(wing offset, 0.45w) moves the deck one card, so on phones the card moves less than the finger.
- **Lift spring:** k = 400, c = 40 (zeta = 1, critically damped).
- **Integration:** semi-implicit Euler, v += h(-k(x - target) - cv)/m then x += hv, in substeps of at most 1/240 s, with the frame delta capped at 50 ms; the clock starts when a move begins, so the first frame already moves the deck.
- **Shuffle path:** a card leaving the top (progress p from 0 to 1) follows one smooth arc: height = peek x smoothstep(p) + (clearance - peek / 2) x sin(pi p), a 4% drift right with the sine, and a turn of sin(pi p) degrees plus the rear peek's turn eased in over the second half. It peaks clear of the stack with no vertical speed; its stacking order changes at that peak. Drags follow the arc 1:1 by inverting it. Stack cards change slots by position: a card coming into slot 1 arrives in the first half of a move, and the card leaving slot 1 for the top holds its fanned pose for the first 40%, so a corner always fans out under the top card's bottom-right edge. A card sliding out of view behind the stack eases its turn to 0 so it ends squarely behind the top card. The previous card waits behind the stack, raised by its measured head height (call number plus one line of term) and turned clockwise, 3.5 degrees (2.5 on phones), about its bottom-left corner; the tuck path ends in that pose. The next card (slot 1) turns 2.5 degrees counterclockwise (1.5 on phones), with its hole 4 px right and 16 px down from the top card's (4 and 20 on phones), so its bottom-left corner peeks out with its term written there. With the holes lined up across, a card's upper-left corner sticks out by (height - 26 px) x sin(turn), which caps the turn; nothing is clipped; the card after it (slot 2) sits 12 px (9 on phones) up and right, turned 2 degrees counterclockwise, so its top-right corner peeks out. Poses between slots blend linearly. Back runs the same path in reverse. A vertical drag of the clearance covers the lift, 1:1.
- **Release:** pointer speed over the last 100 ms becomes the spring's initial velocity. A release pages above 0.5 px/ms, or past 30% of the card width (Carousel and horizontal Shuffle swipes) or 40% of the clearance (vertical Shuffle drags).
- **Ends:** past either end the drag is rubber-banded: x' = 0.3dL / (L + 0.3|d|), with L = w/4.
- **Interruption:** a new target keeps the current position and velocity.
- **Settled:** the dialog gets `data-settled` when position and velocity are near zero; the checks wait on it.
