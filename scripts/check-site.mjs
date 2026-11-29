// Serves dist/ at /made-in-america/ and checks the built site in Chrome.
//
// Usage: npm run build && node scripts/check-site.mjs [screenshot-folder]
// Environment: PUPPETEER_CORE (path to puppeteer-core), CHROME (browser binary), PORT (server port).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_CORE ?? `${process.env.HOME}/projects/tli/syllabus-registry/dev/shot/node_modules/puppeteer-core`);
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
const port = Number(process.env.PORT ?? 48931);
const shots = process.argv[2];
const root = `http://127.0.0.1:${port}/made-in-america/`;
if (shots) mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, root).pathname);
  if (!path.startsWith('/made-in-america/')) { res.writeHead(404).end(); return; }
  let file = normalize(join(dist, path.slice('/made-in-america/'.length)));
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  try { if (statSync(file).isDirectory()) file = join(file, 'index.html'); } catch { /* falls through to 404 */ }
  try {
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  } catch {
    res.writeHead(404, { 'Content-Type': types['.html'] }).end(readFileSync(join(dist, '404.html')));
  }
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location()?.url ?? ''}`); });

  const headwords = await (await fetch(`${root}headwords.json`)).json();
  const longest = (rows, i) => rows.reduce((a, r) => (r[i].length > a[i].length ? r : a));
  const csv = await (await fetch(`${root}made-in-america-words.csv`)).text();
  check(csv.split('\r\n').length - 2 === headwords.length, `CSV has ${headwords.length} rows`);

  // The longest summary and the longest headword, found from the card pages' own data.
  const words = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../data/words.json', import.meta.url), 'utf8'));
  const bySummary = words.reduce((a, w) => (w.summary.length > a.summary.length ? w : a));
  const byTerm = longest(headwords, 0);
  const slugFor = (term) => headwords.find((h) => h[0] === term)[1];
  const hard = [slugFor(bySummary.term), byTerm[1]];

  for (const [width, height, scheme] of [[1280, 900, 'light'], [400, 860, 'dark']]) {
    await page.setViewport({ width, height });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    const tag = `${width}`;

    for (const slug of hard) {
      await page.goto(`${root}${slug}/`, { waitUntil: 'networkidle0' });
      const [client, scroll] = await page.$eval('.card', (el) => [el.clientHeight, el.scrollHeight]);
      check(scroll <= client, `card ${slug} fits at ${tag} (${scroll} <= ${client})`);
    }
    if (shots) await page.screenshot({ path: join(shots, `card-${width}-${scheme}.png`) });

    await page.goto(root, { waitUntil: 'networkidle0' });
    const slips = await page.$$eval('.slip', (els) => els.map((e) => e.offsetHeight));
    check(Math.max(...slips) - Math.min(...slips) < 1, `drawer labels all one height at ${tag} (${Math.min(...slips)}-${Math.max(...slips)})`);
    for (const [q, expect] of [['ok', /^\d+ cards? match in/], ['teria', /^18 cards match/], ['gate', /^12 cards match/], ['a', /two letters/], ['an', /Keep typing to open/]]) {
      await page.$eval('#q', (el) => { el.value = ''; });
      await page.type('#q', q);
      await wait(700);
      const status = await page.$eval('#status', (el) => el.textContent);
      check(expect.test(status), `search "${q}" at ${tag}: ${status}`);
      if (q === 'gate') {
        check((await page.$$('.tray .tab')).length === 12, `trays show the 12 "gate" cards at ${tag}`);
        if (shots) await page.screenshot({ path: join(shots, `home-gate-${width}-${scheme}.png`), fullPage: width < 800 });
      }
    }
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on home at ${tag}`);

    await page.$eval('#q', (el) => { el.value = ''; });
    await page.type('#q', 'skedaddle');
    await page.keyboard.press('Enter');
    await wait(1200);
    check(page.url().endsWith('/skedaddle/'), `Enter pulls the single match at ${tag}`);

    await page.goto(`${root}chapter-5/`, { waitUntil: 'networkidle0' });
    check((await page.$$('.tab')).length === words.filter((w) => w.chapter === 5).length, `drawer 5 lists all its cards at ${tag}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on drawer at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `drawer-${width}-${scheme}.png`) });

    await page.goto(`${root}shelf-list/`, { waitUntil: 'networkidle0' });
    await page.click('th[data-key="y"] button');
    const years = await page.$$eval('tbody tr', (rs) => rs.slice(0, 50).map((r) => Number(r.dataset.y)));
    check(years.every((y, i) => i === 0 || y >= years[i - 1]), `shelf list sorts by year at ${tag}`);
    await page.click('th[data-key="t"] button');
    const first = await page.$eval('tbody tr td', (td) => td.textContent);
    check(Boolean(first), `shelf list sorts by word at ${tag} (first: ${first})`);
    await page.type('#sq', 'teria');
    await wait(400);
    check(/^18 of/.test(await page.$eval('#shelf-status', (el) => el.textContent)), `shelf list search "teria" at ${tag}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on shelf list at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `shelf-list-${width}-${scheme}.png`) });
  }
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
} finally {
  await browser.close();
  server.close();
}

console.log(failures.length ? `\n${failures.length} check(s) failed.` : '\nAll checks passed.');
process.exit(failures.length ? 1 : 0);
