# Agent Instructions

Instructions for coding agents, and anyone else, working in this repository.

## Layout

The repository holds the Bryson Shelf: `index.html` is the shelf's home page, and each app is a folder that builds on its own. The one app so far is `made-in-america/`, an Astro site served under `/made-in-america/`. Its [README](made-in-america/README.md) has the commands, and its [NOTES](made-in-america/NOTES.md) document the data fields, search rules and card viewer.

The Pages workflow in `.github/workflows/pages.yml` builds every app listed in its loop and publishes them together. Add a new app's folder to that loop.

## Content Rules

- The books are Bill Bryson's. Don't add their text to the repository: no passages, chapters or extracted page text. Card summaries paraphrase the book in one sentence and don't name the author.
- Some cards record slurs, because the book gives their histories. Never write a spelled-out slur anywhere in the repository, including code, comments, tests, commit messages and docs. Masked cards show the first and last letters (`k**e`) and keep the spelling in the `reveal` field, base64-encoded, so search can find it and the card can show it on request.
- Cards carrying the note "A slur still in active use." mark slurs still in use; keep the note on any such card.
- The `bowdlerize` field marks what the Bowdlerize switch hides: `epithet` (slurs), `sex` (sexual terms) and `profanity`.
- Dates and definitions that don't come from the book appear in brackets on the cards. Keep that distinction in the data: `date_source` is `stated` or `era`, and `gloss` holds a supplied definition.
- Figures in the colophon come from the data at build time. Compute a new figure the same way rather than typing it in.

## The Typewriter

The Shelf List's typewriter (the `<svg class="tw-svg">` block in `made-in-america/src/pages/shelf-list.astro`) is generated outside this repository. Don't edit it by hand; describe the change in an issue instead.

## Checking

Build, then run `npm run check` in the app's folder. It serves `dist/` and tests the built site in headless Chrome, including search, the card viewer's motion and the Shelf List. A build replaces `dist/`, so don't build while a check is running.

## Commits

- Subjects follow Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Bullets start with `* ` and continue with two-space indentation. Keep them short and about what the diff can't show.
- Group a change set by kind: data, site code, the Shelf List, docs, checks.
