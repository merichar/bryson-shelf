# Bryson Shelf

Reference sites built from Bill Bryson's books, published at https://bryson.merichar.org/.

**License:** code under the GNU General Public License 3.0 ([LICENSE](LICENSE)); each app's cards and data under Creative Commons Attribution-ShareAlike 4.0 (the `LICENSE` file in its `data/` folder). The books themselves are Bill Bryson's and are not covered by either license.

## Apps

- [Made in America](made-in-america/): a card catalog of the words and phrases explained in *Made in America: An Informal History of the English Language in the United States*.

## Layout

Each app is a folder with its own `package.json` and builds to its own `dist/`, served at `/<folder>/`. `index.html` is the shelf's home page. The Pages workflow in `.github/workflows/pages.yml` builds every app listed in its loop and publishes them together; add a new app's folder to that loop.

Copyright 2026 Meg Richards.
