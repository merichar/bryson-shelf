# Made in America

A card catalog of the 3,472 words and phrases explained in Bill Bryson's *Made in America: An Informal History of the English Language in the United States*. Each chapter is a drawer, each word is a catalog card, and the shelf list shows every card in one sortable table.

The site is static, built with [Astro](https://astro.build/) and served under `/made-in-america/`.

## Commands

```
npm install
npm run dev      # local server at http://localhost:4321/made-in-america/
npm run build    # static site in dist/
npm run check    # serves dist/ and checks it in Chrome (run after build)
```

`npm run check` takes an optional screenshot folder: `npm run check -- /path/to/folder`. It loads `puppeteer-core` by package name and Chrome from `/usr/bin/google-chrome`; set `PUPPETEER_CORE`, `CHROME` or `PORT` to override them.

See [NOTES.md](NOTES.md) for the data fields and how the pages are built from them.

## License

The code is under the GNU General Public License 3.0 (see the repository's [LICENSE](../LICENSE)). The cards in `data/` and the CSV built from them are under Creative Commons Attribution-ShareAlike 4.0 ([data/LICENSE](data/LICENSE)). *Made in America* is Bill Bryson's and is not covered by either license.
