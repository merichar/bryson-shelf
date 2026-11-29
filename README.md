# Made in America

A card catalog of the 3,477 words and phrases explained in Bill Bryson's *Made in America: An Informal History of the English Language in the United States*. Each chapter is a drawer, each word is a catalog card, and the shelf list shows every card in one sortable table.

The site is static, built with [Astro](https://astro.build/) and served under `/made-in-america/`.

## Commands

```
npm install
npm run dev      # local server at http://localhost:4321/made-in-america/
npm run build    # static site in dist/
npm run check    # serves dist/ and checks it in Chrome (run after build)
```

`npm run check` takes an optional screenshot folder: `npm run check -- /path/to/folder`. It uses `puppeteer-core` and Chrome from the paths in `scripts/check-site.mjs`, overridable with `PUPPETEER_CORE`, `CHROME` and `PORT`.

See [NOTES.md](NOTES.md) for the data fields and how the pages are built from them.
