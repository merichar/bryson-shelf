// Serve dist/ at /made-in-america/ and check the built site in Chrome.
//
// Usage: npm run build && node scripts/check-site.mjs [screenshot-folder]
// Environment: PUPPETEER_CORE (path to puppeteer-core), CHROME (browser binary), PORT (server port), DIST (built site folder).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_CORE ?? 'puppeteer-core');
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
const port = Number(process.env.PORT ?? 48931);
const shots = process.argv[2];
const root = `http://127.0.0.1:${port}/made-in-america/`;
if (shots) mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Card viewer helpers.
const viewerOpen = (page) => page.evaluate(() => Boolean(document.querySelector('dialog.viewer')?.open));
const viewerPos = (page) => page.evaluate(() => document.querySelector('dialog.viewer[open] .deck-card.active .viewer-pos')?.textContent ?? '');
const wingShown = (page, side) => page.evaluate((side) => Boolean([...document.querySelectorAll(`dialog.viewer .deck-card[data-side="${side}"] .wing`)].find((w) => !w.hidden && w.offsetParent !== null)), side);
const settled = (page) => page.waitForSelector('dialog.viewer[data-settled]', { timeout: 4000 }).then(() => true, () => false);
const flashState = (page) => page.$eval('dialog.viewer', (d) => {
  const s = d.querySelector('.deck-card.active');
  const back = s.querySelector('.flip .back');
  return {
    on: d.querySelector('.viewer-flash input').checked,
    front: Boolean(s.querySelector('.flip .front')),
    summaryOnFront: Boolean(s.querySelector('.front .body')),
    flipped: Boolean(s.querySelector('.flip.flipped')),
    backInert: back ? back.inert : null,
    live: d.querySelector('[data-live]').textContent,
  };
});
/** Start recording each frame's left edge of deck cards `a` and `b`; resolve the result once the deck settles. */
const recordPaging = (page, a, b) => page.evaluate((a, b) => {
  const box = (i) => document.querySelector(`.deck-card[data-i="${i}"]`)?.getBoundingClientRect().x ?? NaN;
  const frames = [];
  let started = false;
  window.__paging = new Promise((done) => {
    const loop = () => {
      frames.push([box(a), box(b)]);
      const settled = document.querySelector('dialog.viewer')?.hasAttribute('data-settled');
      if (!settled) started = true;
      if (started && settled) done(frames);
      else if (frames.length > 300) done(frames);
      else requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
}, a, b).then(() => () => page.evaluate(() => window.__paging));
/** Return the largest rise in a series that should only fall, ignoring missing frames. */
const worstRise = (xs) => {
  let low = Infinity, rise = 0;
  for (const x of xs) { if (Number.isNaN(x)) continue; low = Math.min(low, x); rise = Math.max(rise, x - low); }
  return rise;
};
/** Start recording every visible deck card's shade per frame; resolve the result once the deck settles. */
const recordShades = (page) => page.evaluate(() => {
  const series = {};
  let started = false, frames = 0;
  window.__shades = new Promise((done) => {
    const loop = () => {
      for (const d of document.querySelectorAll('.deck-card')) {
        if (d.style.visibility === 'hidden') continue;
        (series[d.dataset.i] ??= []).push(Number(d.querySelector('.deck-shade').style.opacity || 0));
      }
      const settled = document.querySelector('dialog.viewer')?.hasAttribute('data-settled');
      if (!settled) started = true;
      if ((started && settled) || ++frames > 300) done(series); else requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
}).then(() => () => page.evaluate(() => window.__shades));
/** Return true when every series stays between its first and last values, within a little noise. */
const noShadeSpikes = (series) => Object.values(series).every((s) => { const lo = Math.min(s[0], s.at(-1)) - 0.02, hi = Math.max(s[0], s.at(-1)) + 0.02; return s.every((v) => v >= lo && v <= hi); });
/**
 * Start recording the deck once per update, in step with the spring: each visible card's center, z-index
 * and box, with the frame's own timestamp. Resolve the result once the deck settles.
 */
const recordDeck = (page) => page.evaluate(() => {
  if (!window.__rafWrapped) {
    window.__rafWrapped = true;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => { window.__rafT = t; window.__rafSeq = (window.__rafSeq ?? 0) + 1; cb(t); });
  }
  const d = document.querySelector('dialog.viewer');
  const frames = [];
  let started = false, queued = false;
  const snap = () => {
    const cards = {};
    for (const c of d.querySelectorAll('.deck-card')) {
      if (c.style.visibility === 'hidden') continue;
      const r = c.getBoundingClientRect();
      const note = c.querySelector('.deck-note');
      const shown = note && getComputedStyle(note).display !== 'none' ? Number(getComputedStyle(note).opacity) : 0;
      cards[c.dataset.i] = { x: r.x + r.width / 2, y: r.y + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom, z: Number(c.style.zIndex), note: shown };
    }
    // Measure how much of the stack fans out past the resting top card's bottom-right corner: grid points that land on a card.
    const slot = d.querySelector('.viewer-slot').getBoundingClientRect();
    let fan = 0;
    for (let x = slot.right - 0.4 * slot.width; x <= slot.right + 24; x += 6) for (let y = slot.bottom - 0.3 * slot.height; y <= slot.bottom + 30; y += 4) {
      if (x <= slot.right && y <= slot.bottom) continue;
      if (document.elementFromPoint(x, y)?.closest('.deck-card')) fan++;
    }
    frames.push({ t: window.__rafT ?? performance.now(), seq: window.__rafSeq ?? 0, top: Number(d.querySelector('.deck-card.active')?.dataset.i), cards, fan });
  };
  window.__deck = new Promise((done) => {
    const mo = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        snap();
        // Keep only samples from a new animation frame, since a render outside one (the hand-off on a key press) has a stale timestamp.
        if (frames.length > 1 && frames.at(-1).seq === frames.at(-2).seq) {
          if (frames.at(-2).rest) frames.pop(); else frames.splice(-2, 1);
        }
        const settled = d.hasAttribute('data-settled');
        if (!settled) started = true;
        if ((started && settled) || frames.length > 400) { mo.disconnect(); done(frames); }
      });
    });
    mo.observe(d, { attributes: true, subtree: true, attributeFilter: ['style', 'data-settled'] });
    // Record the deck at rest before the move; its timestamp is stale, so use it only for the resting state.
    snap();
    frames[0].rest = true;
  });
}).then(() => () => page.evaluate(() => window.__deck));

/**
 * Return the time the spring advanced between two samples: the frame gap, capped at 50 ms like the viewer's tick.
 * Count a dropped frame as the one long step the spring took.
 */
const springDt = (a, b) => Math.min(b.t - a.t, 50);

/** Check a recorded page change for jumps and return the problems found. */
function deckJumps(frames, cardW, moving) {
  const problems = [];
  const limit = 0.025 * cardW;
  const ids = new Set(frames.flatMap((f) => Object.keys(f.cards)));
  for (const id of ids) {
    // Compute speed per 16.7 ms frame from the spring's own timestamps.
    const v = [];
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1].rest ? null : frames[i - 1].cards[id], b = frames[i].cards[id], dt = springDt(frames[i - 1], frames[i]);
      v.push(a && b && dt > 1 ? { s: (Math.hypot(b.x - a.x, b.y - a.y) / dt) * 16.7, vy: b.y - a.y } : null);
    }
    if (Number(id) !== moving) {
      const worst = Math.max(0, ...v.filter(Boolean).map((e) => e.s));
      if (worst > limit) problems.push(`card ${id} moves ${worst.toFixed(1)} px in a frame`);
      continue;
    }
    // The card moving to or from the top travels far; it must not spike or stall except at the top of its arc.
    for (let i = 1; i < v.length - 1; i++) {
      const [p, c, n] = [v[i - 1], v[i], v[i + 1]];
      if (!p || !c || !n) continue;
      const apex = Math.sign(p.vy) !== Math.sign(n.vy);
      // Allow sampling noise: 2.5% of the card width, or 15% of the neighboring speed at speed.
      const slack = Math.max(limit, 0.15 * Math.max(p.s, n.s));
      if (c.s > Math.max(p.s, n.s) + slack) problems.push(`card ${id} spikes to ${c.s.toFixed(1)} px at frame ${i}`);
      if (!apex && c.s < Math.min(p.s, n.s) - slack) problems.push(`card ${id} stalls at ${c.s.toFixed(1)} px at frame ${i}`);
    }
  }
  // The bottom-right fan never drops below 80% of its resting area.
  const restFan = frames[0].fan;
  const thinnest = Math.min(...frames.map((f) => f.fan));
  if (restFan > 0 && thinnest < 0.8 * restFan) problems.push(`the bottom-right corner fan drops to ${Math.round((100 * thinnest) / restFan)}% of its resting area`);
  // The next card's note shows at rest, and no note fades faster than 0.15 a frame.
  const first = frames[0], last = frames.at(-1);
  if ((first.cards[first.top + 1]?.note ?? 1) < 0.95) problems.push(`the next card's note is hidden at rest before the move`);
  if ((last.cards[last.top + 1]?.note ?? 1) < 0.95) problems.push(`the next card's note is hidden at rest after the move`);
  for (const id of ids) for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].rest ? null : frames[i - 1].cards[id], b = frames[i].cards[id], dt = springDt(frames[i - 1], frames[i]);
    if (!a || !b || dt <= 1) continue;
    const change = (Math.abs(b.note - a.note) / dt) * 16.7;
    if (change > 0.15) problems.push(`card ${id}'s note changes by ${change.toFixed(2)} in a frame at frame ${i}`);
  }
  // No two cards that visibly overlap swap stacking order between frames.
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].cards, b = frames[i].cards;
    const both = Object.keys(b).filter((k) => a[k]);
    for (let x = 0; x < both.length; x++) for (let y = x + 1; y < both.length; y++) {
      const [p, q] = [both[x], both[y]];
      if (Math.sign(a[p].z - a[q].z) === Math.sign(b[p].z - b[q].z)) continue;
      // Count a swap only if the two overlap on both sides of it, since a dropped frame can show the card already past the swap.
      const overlaps = (f) => {
        const w = Math.min(f[p].r, f[q].r) - Math.max(f[p].l, f[q].l), h = Math.min(f[p].b, f[q].b) - Math.max(f[p].t, f[q].t);
        return w > 0 && h > 0 && w * h > 0.05 * (f[p].r - f[p].l) * (f[p].b - f[p].t);
      };
      if (overlaps(a) && overlaps(b)) problems.push(`cards ${p} and ${q} swap order while overlapping at frame ${i}`);
    }
  }
  return problems;
}

const focusInViewer = (page) => page.evaluate(() => Boolean(document.activeElement?.closest('dialog.viewer')));
const visibleHrefs = (page, sel) => page.$$eval(sel, (as) => as.filter((a) => a.offsetParent).map((a) => a.href));
/** Return the view transition names in use, with any name used twice. */
const duplicateNames = (page) => page.evaluate(() => {
  const seen = new Map();
  for (const el of document.querySelectorAll('*')) {
    const n = getComputedStyle(el).viewTransitionName;
    if (n && n !== 'none') seen.set(n, (seen.get(n) ?? 0) + 1);
  }
  return [...seen].filter(([, c]) => c > 1).map(([n]) => n);
});

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'pass' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const dist = process.env.DIST ? join(process.env.DIST, '/') : fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, root).pathname);
  if (!path.startsWith('/made-in-america/')) { res.writeHead(404).end(); return; }
  let file = normalize(join(dist, path.slice('/made-in-america/'.length)));
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  try { if (statSync(file).isDirectory()) file = join(file, 'index.html'); } catch { /* fall through to 404 */ }
  let body;
  try { body = readFileSync(file); } catch { /* answer with the 404 page below */ }
  if (body) res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
  else res.writeHead(404, { 'Content-Type': types['.html'] }).end(readFileSync(join(dist, '404.html')));
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox'] });
try {
  await browser.defaultBrowserContext().overridePermissions(`http://127.0.0.1:${port}`, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location()?.url ?? ''}`); });

  const headwords = await (await fetch(`${root}headwords.json`)).json();
  const longest = (rows, i) => rows.reduce((a, r) => (r[i].length > a[i].length ? r : a));
  const csv = await (await fetch(`${root}made-in-america-words.csv`)).text();
  check(csv.split('\r\n').length - 2 === headwords.length, `CSV has ${headwords.length} rows`);

  // Find the longest summary and the longest headword from the card pages' own data.
  const words = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../data/words.json', import.meta.url), 'utf8'));
  const bySummary = words.reduce((a, w) => (w.summary.length > a.summary.length ? w : a));
  const byTerm = longest(headwords, 0);
  const slugFor = (term) => headwords.find((h) => h[0] === term)[1];
  const hard = [slugFor(bySummary.term), byTerm[1]];

  for (const [width, height, scheme] of [[1280, 900, 'light'], [400, 860, 'dark']]) {
    await page.setViewport({ width, height, hasTouch: width < 800, isMobile: false });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    const tag = `${width}`;

    // Standalone card pages, as readers without JavaScript see them.
    const plain = page;
    await plain.setJavaScriptEnabled(false);
    for (const slug of hard) {
      await plain.goto(`${root}${slug}/`, { waitUntil: 'networkidle0' });
      const [client, scroll] = await plain.$eval('.card', (el) => [el.clientHeight, el.scrollHeight]);
      check(scroll <= client, `card ${slug} fits at ${tag} (${scroll} <= ${client})`);
    }
    if (shots) await plain.screenshot({ path: join(shots, `card-${width}-${scheme}.png`) });
    await plain.goto(`${root}roanoke/`, { waitUntil: 'networkidle0' });
    const roanokeWord = words.find((w) => w.term === 'Roanoke');
    check(await plain.$eval('article.card', (c, w) => c.innerText.includes(w.term) && c.innerText.includes(w.summary), roanokeWord), `without JavaScript a card's page has its term and summary at ${tag}`);
    await page.setJavaScriptEnabled(true);

    await page.goto(root, { waitUntil: 'networkidle0' });
    // Start each width in listed order, clearing whatever an earlier check left behind.
    await page.evaluate(() => { try { localStorage.removeItem('mia-random'); } catch { /* storage unavailable */ } });
    const slips = await page.$$eval('.slip', (els) => els.map((e) => e.offsetHeight));
    check(Math.max(...slips) - Math.min(...slips) < 1, `drawer labels all one height at ${tag} (${Math.min(...slips)}-${Math.max(...slips)})`);
    for (const [q, expect] of [['ok', /^\S+ cards? match in/], ['teria', /^18 cards match/], ['gate', /^12 cards match/], ['hellbent', /^One card matches/], ['a', /two letters/], ['an', /Keep typing to open/]]) {
      await page.$eval('#q', (el) => { el.value = ''; });
      await page.type('#q', q);
      await wait(700);
      const status = await page.$eval('#status', (el) => el.textContent);
      check(expect.test(status), `search "${q}" at ${tag}: ${status}`);
      if (q === 'gate') {
        check((await page.$$eval('.group .tab', (ts) => ts.filter((x) => x.offsetParent).length)) === 12, `trays show the 12 "gate" cards at ${tag}`);
        if (shots) await page.screenshot({ path: join(shots, `home-gate-${width}-${scheme}.png`), fullPage: width < 800 });
      }
    }
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on home at ${tag}`);

    await page.$eval('#q', (el) => { el.value = ''; });
    await page.type('#q', 'skedaddle');
    await page.keyboard.press('Enter');
    await wait(1200);
    check(page.url().endsWith('/skedaddle/?q=skedaddle'), `Enter pulls the single match at ${tag}`);
    check(await viewerOpen(page), `Enter opens the match in the viewer at ${tag}`);
    await page.keyboard.press('Escape');
    await wait(700);
    check(!(await viewerOpen(page)) && page.url() === root, `Esc closes the viewer and restores the address at ${tag}`);

    // Viewer from an open drawer.
    await page.$eval('#q', (el) => { el.value = ''; });
    await page.type('#q', 'gate');
    await wait(800);
    // The drawer with the most "gate" cards.
    // A search deals one deck from every matching drawer, in drawer order.
    const gate = await page.$$eval('.group', (gs) => gs.filter((g) => g.offsetParent).flatMap((g) => [...g.querySelectorAll('a.tab')].map((a) => a.href)));
    await page.click(`.group a.tab[href="${new URL(gate[3]).pathname}"]`);
    await wait(900);
    check(await viewerOpen(page) && page.url() === `${gate[3]}?q=gate`, `a tab opens its card in the viewer with its address at ${tag}`);
    check(await focusInViewer(page), `focus moves into the viewer at ${tag}`);
    check(await viewerPos(page) === `4 of ${gate.length}`, `viewer shows the card's place in the search's deck at ${tag}`);
    check((await duplicateNames(page)).length === 0, `no duplicate view transition names with the viewer open at ${tag}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll with the viewer open at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `viewer-${width}-${scheme}.png`) });
    // Carousel paging is monotonic: the card in hand slides straight to its wing, the next one straight in.
    await page.select('.viewer-motion select', 'carousel');
    await wait(400);
    const cardW = await page.$eval('.deck-card.active', (c) => c.offsetWidth);
    const here = await page.$eval('.deck-card.active', (c) => Number(c.dataset.i));
    let frames = await recordPaging(page, here, here + 1);
    await page.keyboard.press('ArrowRight');
    let path = await frames();
    check(worstRise(path.map((f) => f[0])) <= 0.02 * cardW + 1 && worstRise(path.map((f) => f[1])) <= 0.02 * cardW + 1, `Carousel paging moves each card one way at ${tag} (rises ${Math.round(worstRise(path.map((f) => f[0])))}, ${Math.round(worstRise(path.map((f) => f[1])))} px)`);
    check(await settled(page), `a page change settles at ${tag}`);
    check(page.url() === `${gate[4]}?q=gate` && await viewerPos(page) === `5 of ${gate.length}`, `Right Arrow moves to the next card at ${tag}`);
    // A drag release follows the same one-way path.
    const fromDrag = await page.$eval('.deck-card.active', (c) => { const r = c.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, Number(c.dataset.i)]; });
    frames = await recordPaging(page, fromDrag[2], fromDrag[2] - 1);
    if (width < 800) {
      await page.touchscreen.touchStart(fromDrag[0] - 60, fromDrag[1]);
      for (let i = 1; i <= 10; i++) { await page.touchscreen.touchMove(fromDrag[0] - 60 + i * 20, fromDrag[1]); await wait(16); }
      await page.touchscreen.touchEnd();
    } else {
      await page.mouse.move(fromDrag[0] - 100, fromDrag[1]);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) { await page.mouse.move(fromDrag[0] - 100 + i * 25, fromDrag[1]); await wait(16); }
      await page.mouse.up();
    }
    path = await frames();
    const rises = [worstRise(path.map((f) => -f[0])), worstRise(path.map((f) => -f[1]))];
    check(page.url() === `${gate[3]}?q=gate` && Math.max(...rises) <= 0.02 * cardW + 1, `a Carousel drag release pages one way at ${tag} (rises ${rises.map(Math.round).join(', ')} px)`);
    await page.keyboard.press('ArrowLeft');
    await wait(900);
    check(page.url() === `${gate[2]}?q=gate`, `Left Arrow moves back at ${tag}`);
    await page.evaluate(() => history.back());
    await wait(900);
    check(!(await viewerOpen(page)) && page.url() === root, `Back closes the viewer at ${tag}`);
    check(await page.evaluate((h) => document.activeElement?.href === h, gate[2]), `focus returns to the current card's tab at ${tag}`);
    check(await page.$eval('#q', (el) => el.value) === 'gate' && (await visibleHrefs(page, '.group a.tab')).length === 12, `the search and open drawer stay after closing at ${tag}`);
    check((await duplicateNames(page)).length === 0, `no duplicate view transition names after closing at ${tag}`);

    await page.click(`.group a.tab[href="${new URL(gate[0]).pathname}"]`);
    await wait(900);
    await page.keyboard.press('ArrowLeft');
    await wait(700);
    check(page.url() === `${gate[0]}?q=gate` && await viewerPos(page) === `1 of ${gate.length}`, `the first card doesn't wrap to the last at ${tag}`);
    await page.click('.viewer-close');
    await wait(900);
    check(!(await viewerOpen(page)) && page.url() === root, `the close button closes the viewer at ${tag}`);
    const last = gate[gate.length - 1];
    await page.click(`.group a.tab[href="${new URL(last).pathname}"]`);
    await wait(900);
    await page.keyboard.press('ArrowRight');
    await wait(700);
    check(page.url() === `${last}?q=gate` && await viewerPos(page) === `${gate.length} of ${gate.length}`, `the last card doesn't wrap to the first at ${tag}`);
    check(await wingShown(page, 'prev') && !(await wingShown(page, 'next')), `the last card has a wing on the left only at ${tag}`);

    if (width < 800) {
      // A finger drag from right to left moves to the next card.
      const box = await page.$eval('.deck-card.active .card', (c) => { const r = c.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
      await page.keyboard.press('ArrowLeft');
      await wait(700);
      const y = box[1] + box[3] / 2;
      await page.touchscreen.touchStart(box[0] + box[2] - 30, y);
      for (let i = 1; i <= 6; i++) { await page.touchscreen.touchMove(box[0] + box[2] - 30 - i * 25, y); await wait(16); }
      if (shots) await page.screenshot({ path: join(shots, `viewer-swipe-${width}-${scheme}.png`) });
      for (let i = 7; i <= 10; i++) { await page.touchscreen.touchMove(box[0] + box[2] - 30 - i * 25, y); await wait(16); }
      await page.touchscreen.touchEnd();
      await wait(900);
      check(page.url() === `${last}?q=gate` && await viewerPos(page) === `${gate.length} of ${gate.length}`, `a swipe moves to the next card at ${tag}`);
      await page.touchscreen.touchStart(box[0] + 30, y);
      for (let i = 1; i <= 10; i++) { await page.touchscreen.touchMove(box[0] + 30, y + i * 8); await wait(16); }
      await page.touchscreen.touchEnd();
      await wait(700);
      check(page.url() === `${last}?q=gate`, `a vertical drag doesn't change the card at ${tag}`);
    }
    await page.mouse.click(width / 2, 6);
    await wait(900);
    check(!(await viewerOpen(page)) && page.url() === root, `a click outside the card closes the viewer at ${tag}`);

    // Wings and Flash Cards.
    await page.click(`.group a.tab[href="${new URL(gate[0]).pathname}"]`);
    await wait(900);
    const nextTerm = await page.$eval(`.group a.tab[href="${new URL(gate[1]).pathname}"]`, (a) => a.title);
    check(!(await wingShown(page, 'prev')) && await wingShown(page, 'next'), `the first card has a wing on the right only at ${tag}`);
    check(await page.$eval('.deck-card[data-side="next"] .wing:not([hidden])', (w) => w.getAttribute('aria-label')) === `Next card: ${nextTerm}`, `the right wing is labeled with the next card at ${tag}`);
    // Click the part of the wing that shows past the card's right edge.
    const peek = await page.evaluate(() => {
      const c = document.querySelector('.deck-card.active').getBoundingClientRect();
      const x = Math.min(innerWidth - 2, c.right + 5), y = c.top + c.height / 2;
      return [x, y, Boolean(document.elementFromPoint(x, y)?.closest('.deck-card[data-side="next"]'))];
    });
    check(peek[2], `the right wing shows past the card at ${tag}`);
    await page.mouse.click(peek[0], peek[1]);
    await wait(900);
    check(page.url() === `${gate[1]}?q=gate` && await viewerPos(page) === `2 of ${gate.length}`, `clicking a wing moves to that card at ${tag}`);
    // Copy Card and Share Card (headless Chrome has no share sheet, so Share copies the address).
    const slugOfUrl = (u) => new URL(u).pathname.split('/').filter(Boolean).pop();
    await page.click('.viewer-copy');
    await wait(300);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const copiedTerm = await page.$eval(`.group a.tab[href="${new URL(gate[1]).pathname}"]`, (a) => a.title.replace(/\u2060/g, ''));
    check(copied.startsWith(`${copiedTerm} (`) && copied.includes('Made in America, page ') && copied.endsWith(`https://bryson.merichar.org/made-in-america/${slugOfUrl(gate[1])}/`) && await page.$eval('[data-live]', (l) => l.textContent) === 'Copied', `Copy Card copies the card in hand as text at ${tag}`);
    await page.keyboard.press('ArrowRight');
    await settled(page);
    await page.click('.viewer-share');
    await wait(300);
    const shared = await page.evaluate(() => navigator.clipboard.readText());
    check(shared === `https://bryson.merichar.org/made-in-america/${slugOfUrl(gate[2])}/` && await page.$eval('[data-live]', (l) => l.textContent) === 'Link copied', `Share Card copies the card's public address without a share sheet at ${tag}`);
    await page.keyboard.press('ArrowLeft');
    await settled(page);
    const report = await page.$eval('.viewer-report a[data-report]', (a) => ({ href: a.href, target: a.target })).catch(() => null);
    check(report && report.target === '_blank' && decodeURIComponent(report.href).includes(`/${new URL(gate[1]).pathname.split('/').filter(Boolean).pop()}/`), `the bottom bar's report link follows the card in hand at ${tag}`);
    // On phones, the bar's settings fold into a panel behind the More button: check that it opens and closes the
    // panel, then keep the panel showing so the checks below can reach its controls.
    if (width < 800) {
      const shown = () => page.$eval('.viewer-foot', (f) => getComputedStyle(f).display !== 'none');
      const hiddenFirst = !(await shown());
      await page.click('.viewer-more');
      await wait(200);
      const opened = await shown() && await page.$eval('.viewer-more', (b) => b.getAttribute('aria-expanded') === 'true');
      await page.click('.viewer-more');
      await wait(200);
      check(hiddenFirst && opened && !(await shown()), `the More button opens and closes the bar's settings at ${tag}`);
      const keepOpen = () => {
        const add = () => {
          const style = document.createElement('style');
          style.textContent = '.viewer .viewer-foot { display: flex !important; }';
          document.head.append(style);
        };
        if (document.head) add(); else document.addEventListener('DOMContentLoaded', add);
      };
      await page.evaluate(keepOpen);
      await page.evaluateOnNewDocument(keepOpen);
    }
    const barBoxes = () => page.evaluate(() => ['.deck-card.active', '.viewer-flash input', '.viewer-motion select'].map((sel) => document.querySelector(sel).getBoundingClientRect().y));
    const beforeFlash = await barBoxes();
    await page.$eval('.viewer-flash input', (b) => b.click());
    await wait(500);
    const afterFlash = await barBoxes();
    check(afterFlash.every((y, i) => Math.abs(y - beforeFlash[i]) <= 0.5) && /flip/.test(await page.$eval('.viewer-note', (n) => n.textContent)), `turning on Flash Cards moves nothing and shows the hint in the note line at ${tag}`);
    await page.$eval('.viewer-flash input', (b) => b.click());
    await wait(500);
    await page.$eval('.viewer-flash input', (b) => b.click());
    await wait(700);
    let f = await flashState(page);
    check(f.on && f.front && !f.summaryOnFront && f.backInert === true, `Flash Cards hides the summary at ${tag}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll in Flash Cards at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `viewer-flash-${width}-${scheme}.png`) });
    await page.keyboard.press('Space');
    await wait(800);
    f = await flashState(page);
    check(f.flipped && f.backInert === false && f.live.length > 10, `Space flips the card and announces the summary at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `viewer-flash-flipped-${width}-${scheme}.png`) });
    await page.keyboard.press('ArrowRight');
    await wait(900);
    f = await flashState(page);
    check(page.url() === `${gate[2]}?q=gate` && f.front && !f.flipped, `moving to another card shows its front at ${tag}`);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.goto(root, { waitUntil: 'networkidle0' });
    await page.$eval('#q', (el) => { el.value = ''; });
    await page.type('#q', 'gate');
    await wait(800);
    await page.click(`.group a.tab[href="${new URL(gate[3]).pathname}"]`);
    await wait(900);
    f = await flashState(page);
    check(f.on && f.front, `Flash Cards stays on after a reload at ${tag}`);
    await page.$eval('.viewer-flash input', (b) => b.click());
    await wait(700);
    f = await flashState(page);
    check(!f.on && !f.front && await page.$('.deck-card.active .deck-face > .card .body') !== null, `turning Flash Cards off shows the whole card at ${tag}`);

    // Card Motion.
    const posNum = async () => Number((await viewerPos(page)).split(' ')[0]);
    check(await page.$eval('.viewer-motion', (l) => l.textContent.includes('Card Motion') && Boolean(l.querySelector('select'))), `the Card Motion select is labeled at ${tag}`);
    await page.select('.viewer-motion select', 'shuffle');
    await wait(300);
    const corners = await page.evaluate(() => {
      const top = document.querySelector('.deck-card.active');
      const t = top.getBoundingClientRect();
      return [...document.querySelectorAll('.deck-card')].filter((d) => Number(d.dataset.i) > Number(top.dataset.i) && d.style.visibility !== 'hidden')
        .map((d) => { const r = d.getBoundingClientRect(); return r.right > t.right + 4 && r.top < t.top - 4; });
    });
    check(corners.some(Boolean), `Shuffle shows a top-right corner peeking from the stack at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `viewer-shuffle-${width}-${scheme}.png`) });
    let n = await posNum();
    await page.keyboard.press('ArrowRight');
    check(await settled(page) && await posNum() === n + 1, `Shuffle pages with the arrow keys at ${tag}`);
    const drag = async (dx, dy) => {
      const b = await page.$eval('.deck-card.active', (c) => { const r = c.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      if (width < 800) {
        await page.touchscreen.touchStart(b[0], b[1]);
        for (let i = 1; i <= 10; i++) { await page.touchscreen.touchMove(b[0] + (dx * i) / 10, b[1] + (dy * i) / 10); await wait(16); }
        await page.touchscreen.touchEnd();
      } else {
        await page.mouse.move(b[0], b[1]);
        await page.mouse.down();
        for (let i = 1; i <= 10; i++) { await page.mouse.move(b[0] + (dx * i) / 10, b[1] + (dy * i) / 10); await wait(16); }
        await page.mouse.up();
      }
    };
    // Shuffle tucks the top card under the stack: up pages forward, down pages back.
    const lift = await page.$eval('.deck-card.active', (c) => c.offsetHeight + 30);
    const stackState = () => page.evaluate(() => {
      const top = document.querySelector('.deck-card.active');
      const k = Number(top.dataset.i);
      const card = (i) => document.querySelector(`.deck-card[data-i="${i}"]`);
      const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), right: Math.round(r.right), z: Number(el.style.zIndex) }; };
      const shown = [...document.querySelectorAll('.deck-card')].filter((d) => d.style.visibility !== 'hidden' && Number(d.dataset.i) >= k - 1);
      const seen = (i) => (card(i) && card(i).style.visibility !== 'hidden' ? card(i) : null);
      return {
        k, top: rect(top), url: location.pathname,
        prev: seen(k - 1) ? rect(seen(k - 1)) : null,
        // The card behind the top one, and the deepest slot's pose (the card two places back sits there too).
        second: seen(k + 1) ? rect(seen(k + 1)) : null,
        deepestPose: seen(k + 2) ? seen(k + 2).style.transform : null,
        prevPose: seen(k - 1) ? seen(k - 1).style.transform : null,
        deepest: Math.min(...shown.filter((d) => Number(d.dataset.i) > k).map((d) => Number(d.style.zIndex))),
      };
    });
    const before = await stackState();
    n = await posNum();
    await drag(0, -0.55 * lift);
    check(await settled(page) && await posNum() === n + 1, `Shuffle pages with an upward drag at ${tag}`);
    const after = await stackState();
    check(after.prev && after.second && after.prev.z < after.second.z && after.prev.y <= after.top.y - 10 && /rotate\((3\.5|2\.5)/.test(after.prevPose ?? '') && after.url !== before.url, `Shuffle tucks the old top card behind the stack, peeking out above at ${tag}`);
    await page.mouse.click(after.top.x + 60, after.prev.y + 5);
    check(await settled(page) && await posNum() === n, `clicking the peek above the stack goes back at ${tag}`);
    await page.keyboard.press('ArrowRight');
    await settled(page);
    n = await posNum();
    await drag(-260, 0);
    check(await settled(page) && await posNum() === n + 1, `Shuffle pages with a left swipe at ${tag}`);
    n = await posNum();
    await drag(0, 0.55 * lift);
    check(await settled(page) && await posNum() === n - 1, `Shuffle pages back with a downward drag at ${tag}`);
    await page.keyboard.press('ArrowRight');
    await settled(page);
    const tucked = await stackState();
    await page.keyboard.press('ArrowLeft');
    await settled(page);
    const back = await stackState();
    check(back.k === tucked.k - 1 && back.top.x === tucked.top.x && back.top.y === tucked.top.y && back.top.z === 100 && back.top.z > back.deepest, `Shuffle Back returns the tucked card to the top at ${tag}`);
    // Mid-path, the lifted card clears the stack.
    {
      const b = await page.$eval('.deck-card.active', (c) => { const r = c.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height - 20]; });
      const steps = 12, dy = -(lift + 80);
      if (width < 800) {
        await page.touchscreen.touchStart(b[0], b[1]);
        for (let i = 1; i <= steps; i++) { await page.touchscreen.touchMove(b[0], b[1] + (dy * i) / steps); await wait(30); }
      } else {
        await page.mouse.move(b[0], b[1]);
        await page.mouse.down();
        for (let i = 1; i <= steps; i++) { await page.mouse.move(b[0], b[1] + (dy * i) / steps); await wait(30); }
      }
      await wait(200);
      const clear = await page.evaluate(() => {
        const top = document.querySelector('.deck-card.active');
        const k = Number(top.dataset.i);
        const stackTop = Math.min(...[...document.querySelectorAll('.deck-card')].filter((d) => Number(d.dataset.i) > k && d.style.visibility !== 'hidden').map((d) => d.getBoundingClientRect().top));
        return top.getBoundingClientRect().bottom < stackTop;
      });
      if (shots) await page.screenshot({ path: join(shots, `viewer-shuffle-lift-${width}-${scheme}.png`) });
      if (width < 800) await page.touchscreen.touchEnd(); else await page.mouse.up();
      await settled(page);
      check(clear, `mid-path the lifted card's bottom edge clears the stack at ${tag}`);
    }
    // Shuffle: Down is next and Up is previous, as in Carousel; the select keeps its own keys.
    n = await posNum();
    await page.keyboard.press('ArrowDown');
    await settled(page);
    const downNext = await posNum() === n + 1;
    await page.keyboard.press('PageUp');
    await settled(page);
    const shufflePageUpPrev = await posNum() === n;
    await page.$eval('.viewer-motion select', (el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
    await wait(300);
    check(downNext && shufflePageUpPrev && await posNum() === n, `in Shuffle Down pages forward, Page Up back, and the select keeps its keys at ${tag}`);
    // No card's shade flashes darker than its start and end poses during a page forward and back.
    {
      let shades = await recordShades(page);
      await page.keyboard.press('ArrowRight');
      const forward = await shades();
      shades = await recordShades(page);
      await page.keyboard.press('ArrowLeft');
      const backward = await shades();
      check(noShadeSpikes(forward) && noShadeSpikes(backward), `Shuffle shades change smoothly with no flashes at ${tag}`);
      // No card jumps between frames, forward or back.
      const cardWidth = await page.$eval('.deck-card.active', (c) => c.offsetWidth);
      const top = await page.$eval('.deck-card.active', (c) => Number(c.dataset.i));
      let deckFrames = await recordDeck(page);
      await page.keyboard.press('ArrowDown');
      const fwd = deckJumps(await deckFrames(), cardWidth, top);
      deckFrames = await recordDeck(page);
      await page.keyboard.press('ArrowUp');
      const bwd = deckJumps(await deckFrames(), cardWidth, top);
      check(fwd.length === 0 && bwd.length === 0, `Shuffle cards move without jumps or overlapping order swaps at ${tag}${fwd.length + bwd.length ? ` (${[...fwd, ...bwd].slice(0, 3).join('; ')})` : ''}`);
      // The same with Random Order on, which rebuilds the deck around the card in hand.
      await page.$eval('.viewer-random input', (b) => b.click());
      await page.waitForSelector('dialog.viewer[data-settled]');
      await page.evaluate(() => document.querySelector('.deck-card.active .deck-face > .card')?.focus());
      const topR = await page.$eval('.deck-card.active', (c) => Number(c.dataset.i));
      deckFrames = await recordDeck(page);
      await page.keyboard.press('ArrowDown');
      const fwdR = deckJumps(await deckFrames(), cardWidth, topR);
      deckFrames = await recordDeck(page);
      await page.keyboard.press('ArrowUp');
      const bwdR = deckJumps(await deckFrames(), cardWidth, topR);
      await page.$eval('.viewer-random input', (b) => b.click());
      await page.waitForSelector('dialog.viewer[data-settled]');
      await page.evaluate(() => document.querySelector('.deck-card.active .deck-face > .card')?.focus());
      check(fwdR.length === 0 && bwdR.length === 0, `with Random Order, Shuffle cards and notes move without jumps at ${tag}${fwdR.length + bwdR.length ? ` (${[...fwdR, ...bwdR].slice(0, 3).join('; ')})` : ''}`);
    }
    // The previous card's peek shows its term above the top card.
    await page.keyboard.press('ArrowRight');
    await settled(page);
    const peekTerm = await page.evaluate(() => {
      const top = document.querySelector('.deck-card.active');
      const prev = document.querySelector(`.deck-card[data-i="${Number(top.dataset.i) - 1}"]`);
      const term = prev?.querySelector('.deck-face .card:not(.front) .card-head h2');
      if (!term) return null;
      // The term's own text: the heading box runs the card's width, and the turned card's right end tucks behind.
      const range = document.createRange();
      range.selectNodeContents(term);
      const t = range.getBoundingClientRect(), c = top.getBoundingClientRect();
      const hit = document.elementFromPoint(t.left + Math.min(t.width / 2, 60), t.top + t.height / 2);
      return { above: t.bottom <= c.top, hit: hit?.closest('.deck-card') === prev, height: Math.round(c.top - prev.getBoundingClientRect().top) };
    });
    check(peekTerm && peekTerm.above && peekTerm.hit, `the peek above the stack shows the previous card's term at ${tag} (${peekTerm?.height} px)`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll in Shuffle at ${tag}`);
    await page.reload({ waitUntil: 'networkidle0' });
    await settled(page);
    check(await viewerOpen(page) && await page.$eval('.viewer-motion select', (s) => s.value) === 'shuffle', `Card Motion stays on Shuffle after a reload at ${tag}`);
    await page.select('.viewer-motion select', 'reduced');
    await wait(300);
    n = await posNum();
    await page.keyboard.press('ArrowRight');
    await wait(400);
    const moved = await page.$$eval('.deck-card', (ds) => ds.filter((d) => getComputedStyle(d).visibility !== 'hidden').map((d) => getComputedStyle(d).transform));
    check(await posNum() === n + 1 && moved.every((t) => t === 'none'), `Reduced Motion pages with no transform on the cards at ${tag}`);
    // Reduced Motion: mid-crossfade, a still blank card sits under the card's center.
    await page.keyboard.press('ArrowLeft');
    const fade = await page.evaluate(() => {
      const card = document.querySelector('.deck-card.active');
      const blank = document.querySelector('.deck-blank-card');
      const r = card.getBoundingClientRect(), b = blank?.getBoundingClientRect();
      const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      return {
        fading: card.getAnimations().some((a) => a.playState === 'running'),
        under: Boolean(b && b.left <= cx && b.right >= cx && b.top <= cy && b.bottom >= cy),
        color: blank && getComputedStyle(blank).backgroundColor === getComputedStyle(card.querySelector('.card')).backgroundColor,
        still: blank && !blank.parentElement.getAnimations().length && getComputedStyle(blank.parentElement).opacity === '1' && getComputedStyle(blank.parentElement).transform === 'none',
      };
    });
    check(fade.fading && fade.under && fade.color && fade.still, `mid-crossfade a still blank card shows under the card at ${tag}`);
    await wait(300);

    // Reduced Motion: the card's outer eighths and the typed links page to the neighbors.
    const at = async (fx, fy = 0.4) => {
      const r = await page.$eval('.deck-card.active', (c) => { const b = c.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; });
      await page.mouse.click(r[0] + r[2] * fx, r[1] + r[3] * fy);
      await wait(400);
    };
    // Start near the middle of the deck so every step below has a neighbor.
    while (await posNum() > 4) { await page.keyboard.press('ArrowLeft'); await wait(250); }
    while (await posNum() < 3) { await page.keyboard.press('ArrowRight'); await wait(250); }
    n = await posNum();
    await at(0.05);
    check(await posNum() === n - 1, `a click on the card's left edge pages back at ${tag}`);
    await at(0.95);
    check(await posNum() === n, `a click on the card's right edge pages forward at ${tag}`);
    await at(0.5);
    check(await posNum() === n, `a click in the middle of the card doesn't page at ${tag}`);
    const links = await page.$$eval('.deck-card.active .deck-nav a', (as) => as.map((a) => (a.hidden ? '' : a.href)));
    check(links[0] === `${gate[n - 2]}?q=gate` && links[1] === `${gate[n]}?q=gate`, `the typed links point to the neighbors at ${tag}`);
    await page.click('.deck-card.active .deck-next');
    await wait(400);
    check(await posNum() === n + 1 && page.url() === `${gate[n]}?q=gate`, `the Next link pages in place at ${tag}`);
    await page.$eval('.viewer-flash input', (b) => b.click());
    await wait(500);
    await at(0.5);
    let fl = await flashState(page);
    check(fl.flipped && await posNum() === n + 1, `in Flash Cards a click in the middle flips at ${tag}`);
    await at(0.95);
    fl = await flashState(page);
    check(await posNum() === n + 2 && !fl.flipped, `in Flash Cards a click on the edge pages at ${tag}`);
    await page.$eval('.viewer-flash input', (b) => b.click());
    await wait(500);
    while (await posNum() > 1) { await page.keyboard.press('ArrowLeft'); await wait(250); }
    const firstLinks = await page.$$eval('.deck-card.active .deck-nav a', (as) => as.map((a) => a.hidden));
    await at(0.05);
    check(firstLinks[0] && !firstLinks[1] && await posNum() === 1, `the first card has no Prev link or left edge at ${tag}`);
    const total = Number((await viewerPos(page)).split(' of ')[1]);
    while (await posNum() < total) { await page.keyboard.press('ArrowRight'); await wait(250); }
    const lastLinks = await page.$$eval('.deck-card.active .deck-nav a', (as) => as.map((a) => a.hidden));
    await at(0.95);
    check(!lastLinks[0] && lastLinks[1] && await posNum() === total, `the last card has no Next link or right edge at ${tag}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll in Reduced Motion at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `viewer-reduced-${width}-${scheme}.png`) });
    await page.select('.viewer-motion select', 'carousel');
    await wait(300);
    check(await page.$eval('.deck-card.active .deck-nav', (n) => n.hidden), `Carousel hides the typed links at ${tag}`);
    // Hand focus back to the card first, since the select keeps arrow keys for itself.
    await page.evaluate(() => document.querySelector('.deck-card.active .deck-face > .card, .deck-card.active .flip > .front')?.focus());
    n = await posNum();
    await page.keyboard.press('PageUp');
    await settled(page);
    const pageUpPrev = await posNum() === n - 1;
    await page.keyboard.press('ArrowDown');
    await settled(page);
    check(pageUpPrev && await posNum() === n, `in Carousel Page Up pages back and Down forward at ${tag}`);
    await page.keyboard.press('Escape');
    await wait(900);

    // Card addresses loaded directly: the card opens over the cabinet, with its whole drawer as the deck.
    // Drawers file alphabetically, as src/lib/text.ts fileKey does: accents and punctuation ignored, a leading article, "to" or hyphen skipped.
    const fileKey = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[-\u2010-\u2015/]+/g, ' ').replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim().replace(/^(the|a|an|to) /, '');
    const ch1 = words.filter((w) => w.chapter === 1).sort((a, b) => fileKey(a.term).localeCompare(fileKey(b.term), 'en') || a.pdf_page - b.pdf_page);
    const roanoke = ch1.findIndex((w) => w.term === 'Roanoke');
    await page.goto(`${root}roanoke/`, { waitUntil: 'networkidle0' });
    check(await settled(page), `a direct load settles at ${tag}`);
    const direct = await page.evaluate(() => ({ url: location.href, cabinet: Boolean(document.getElementById('cabinet')), drawers: [...document.querySelectorAll('.drawer.open')].map((d) => d.closest('li').dataset.ch).join(',') }));
    check(await viewerOpen(page) && direct.cabinet && direct.url === `${root}roanoke/`, `a direct load opens the card over the cabinet at its own address at ${tag}`);
    check(direct.drawers === '1' && await viewerPos(page) === `${roanoke + 1} of ${ch1.length}`, `a direct load opens the card's whole drawer as the deck at ${tag}`);
    check((await duplicateNames(page)).length === 0, `no duplicate view transition names after a direct load at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `direct-${width}-${scheme}.png`) });
    await page.keyboard.press('Escape');
    await wait(900);
    check(!(await viewerOpen(page)) && page.url() === root && await page.$('.drawer.open') === null && await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ch) === '1', `closing a direct load leaves the cabinet's address with the drawer shut and focused at ${tag}`);
    await page.goto(`${root}roanoke/?from=shelf-list`, { waitUntil: 'networkidle0' });
    await settled(page);
    check(await viewerOpen(page) && await page.$('#ledger') !== null && page.url() === `${root}roanoke/?from=shelf-list` && new RegExp(`^\\d+ of ${headwords.length.toLocaleString('en-US').replace(',', ',?')}$`).test(await viewerPos(page)), `?from=shelf-list puts the shelf list behind at ${tag}`);
    // Flash Cards: a front shows its date only when another card in the deck has the same term.
    {
      const key = (t) => t.replace(/\u2060/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      const groups = new Map();
      for (const h of headwords) if (h[4]) { const k = `${h[2]}|${key(h[0])}`; groups.set(k, [...(groups.get(k) ?? []), h]); }
      const twin = [...groups.values()].find((g) => g.length > 1)[0];
      await page.goto(`${root}${twin[1]}/`, { waitUntil: 'networkidle0' });
      await settled(page);
      await page.$eval('.viewer-flash input', (b) => b.click());
      await wait(500);
      const twinStamp = await page.$('.deck-card.active .front .stamp') !== null;
      await page.goto(`${root}roanoke/`, { waitUntil: 'networkidle0' });
      await settled(page);
      const lonely = await page.$eval('.deck-card.active', (c) => ({ front: Boolean(c.querySelector('.front')), stamp: Boolean(c.querySelector('.front .stamp')), back: Boolean(c.querySelector('.back .stamp')) }));
      check(twinStamp && lonely.front && !lonely.stamp && lonely.back, `Flash Cards hides a front's date unless the term repeats at ${tag} (${twin[0]})`);
      await page.$eval('.viewer-flash input', (b) => b.click());
      await wait(400);
      await page.keyboard.press('Escape');
      await wait(700);
    }
    await page.goto(`${root}lancegate/?q=gate`, { waitUntil: 'networkidle0' });
    await settled(page);
    check(await viewerOpen(page) && await page.$eval('#q', (el) => el.value) === 'gate' && /^\d+ of 1\d$/.test(await viewerPos(page)), `?q= restores the search behind the card at ${tag}`);
    await page.keyboard.press('Escape');
    await wait(900);

    await page.goto(`${root}chapter-5/`, { waitUntil: 'networkidle0' });
    check((await page.$$('.tab')).length === words.filter((w) => w.chapter === 5).length, `drawer 5 lists all its cards at ${tag}`);
    // The deck follows the drawer's visible filing order, top to bottom down each column.
    {
      const tabs = await page.$$eval('.drawer-open a.tab', (as) => as.map((a) => { const r = a.getBoundingClientRect(); return { href: a.href, x: Math.round(r.left), y: Math.round(r.top + scrollY) }; }));
      const seen = [...tabs].sort((p, q) => p.x - q.x || p.y - q.y).map((t) => t.href);
      const dom = tabs.map((t) => t.href);
      // Open a tab's card and wait for the viewer to be ready, trying once more if the click lands mid-transition.
      const openTab = async (href) => {
        for (let attempt = 0; attempt < 2; attempt++) {
          await page.click(`.drawer-open a.tab[href="${new URL(href).pathname}"]`);
          // A drawer page's opening transition can take a few seconds headless, with every tab named.
          if (await page.waitForSelector('dialog.viewer[open][data-settled]', { timeout: 8000 }).then(() => true, () => false)) return;
          if (await page.evaluate(() => Boolean(document.querySelector('dialog.viewer')?.open))) return;
        }
      };
      // Close the viewer and wait until it's gone and its transition has ended.
      const closeViewer = async () => {
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('dialog.viewer')?.open, { timeout: 3000 }).catch(() => {});
        await wait(400);
      };
      const walk = async (steps) => { const out = [page.url().split('?')[0]]; for (let i = 0; i < steps; i++) { await page.keyboard.press('ArrowRight'); await settled(page); out.push(page.url().split('?')[0]); } return out; };
      await openTab(dom[0]);
      const deckOrder = await walk(3);
      check(seen.join() === dom.join() && deckOrder.join() === dom.slice(0, 4).join(), `the deck follows the drawer page's visible tab order at ${tag}`);
      await closeViewer();
      // Random Order deals the deck in a new order each time, starting from the card picked.
      const pick = dom[5];
      const deal = async () => {
        await openTab(pick);
        if (!(await page.$eval('.viewer-random input', (b) => b.checked))) { await page.$eval('.viewer-random input', (b) => b.click()); await wait(300); }
        const start = page.url().split('?')[0];
        await page.evaluate(() => document.querySelector('.deck-card.active .deck-face > .card')?.focus());
        return [start, await walk(6)];
      };
      const [start1, first] = await deal();
      check(start1 === pick && first[0] === pick && first.slice(1).join() !== dom.slice(6, 12).join(), `Random Order keeps the card in hand and shuffles the rest at ${tag} (${[pick, start1, first[0]].map((u) => u.split('/').at(-2)).join(' ')})`);
      await closeViewer();
      const [, second] = await deal();
      check(second.slice(1).join() !== first.slice(1).join(), `Random Order deals a new order each time at ${tag}`);
      const here = page.url().split('?')[0];
      await page.$eval('.viewer-random input', (b) => b.click());
      await wait(300);
      const back = await walk(1);
      check(back[0] === here && back[1] === dom[dom.indexOf(here) + 1], `unchecking Random Order restores the listed order around the card in hand at ${tag}`);
      await page.$eval('.viewer-random input', (b) => b.click());
      await wait(300);
      await page.reload({ waitUntil: 'networkidle0' });
      await settled(page);
      check(await page.$eval('.viewer-random input', (b) => b.checked), `Random Order stays on after a reload at ${tag}`);
      await page.$eval('.viewer-random input', (b) => b.click());
      await wait(300);
      await page.keyboard.press('Escape');
      await wait(700);
      await page.goto(`${root}chapter-5/`, { waitUntil: 'networkidle0' });
    }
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
    const rows = await visibleHrefs(page, '.ledger td.w a');
    await page.click(`.ledger td.w a[href="${new URL(rows[0]).pathname}"]`);
    await wait(900);
    check(await viewerOpen(page) && page.url() === `${rows[0]}?from=shelf-list` && await viewerPos(page) === `1 of ${rows.length}`, `a shelf list word opens in the viewer at ${tag}`);
    await page.keyboard.press('ArrowRight');
    await wait(700);
    check(page.url() === `${rows[1]}?from=shelf-list`, `the viewer follows the shelf list's order at ${tag}`);
    await page.keyboard.press('Escape');
    await wait(700);
    check(!(await viewerOpen(page)) && /^18 of/.test(await page.$eval('#shelf-status', (el) => el.textContent)), `closing keeps the shelf list's filter at ${tag}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on shelf list at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `shelf-list-${width}-${scheme}.png`) });

    await page.goto(`${root}colophon/`, { waitUntil: 'networkidle0' });
    check(await page.$eval('a[aria-current="page"]', (a) => a.textContent) === 'Colophon', `Colophon is the current nav item at ${tag}`);
    check(await page.$('a[href^="https://bookshop.org/"]') !== null, `Colophon links to Bookshop.org at ${tag}`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on Colophon at ${tag}`);
    if (shots) await page.screenshot({ path: join(shots, `colophon-${width}-${scheme}.png`) });
  }
  // The fixed bottom bar never covers the card, its peeks or the controls under it.
  for (const [w, h] of [[1280, 800], [400, 860], [400, 700]]) {
    await page.setViewport({ width: w, height: h, hasTouch: w < 800, isMobile: false });
    await page.goto(`${root}lancegate/?q=gate`, { waitUntil: 'networkidle0' });
    await settled(page);
    await page.select('.viewer-motion select', 'shuffle');
    await page.keyboard.press('ArrowRight');
    await settled(page);
    const room = await page.evaluate(() => {
      const d = document.querySelector('dialog.viewer');
      // On phones, the bar folds into the More button in the corner; measure whichever shows.
      const more = d.querySelector('.viewer-more');
      const foot = (getComputedStyle(more).display !== 'none' ? more : d.querySelector('.viewer-foot')).getBoundingClientRect();
      d.scrollTop = d.scrollHeight;
      const bar = d.querySelector('.viewer-bar').getBoundingClientRect();
      const card = d.querySelector('.deck-card.active').getBoundingClientRect();
      d.scrollTop = 0;
      const top = d.querySelector('.deck-card.active').getBoundingClientRect();
      const buttons = ['.viewer-share', '.viewer-copy', '.viewer-close'].map((sel) => d.querySelector(sel).getBoundingClientRect());
      const meets = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return {
        fixed: Math.abs(foot.bottom - innerHeight) <= 17, clear: bar.bottom <= foot.top + 0.5 && card.bottom <= foot.top + 0.5, wide: document.documentElement.scrollWidth <= innerWidth,
        // Copy Card and Share Card sit side by side under the card; Close sits alone at the top.
        row: Math.abs(buttons[0].top - buttons[1].top) < 0.5 && buttons[1].right <= buttons[0].left && buttons[0].top >= top.bottom,
        offCard: buttons.every((b) => !meets(b, top)),
        // The previous card's term in its peek above the stack stays clear of the buttons.
        // The next card's term peeks out below the top card's bottom-left corner.
        note: (() => {
          const k = Number(d.querySelector('.deck-card.active').dataset.i);
          const n = d.querySelector(`.deck-card[data-i="${k + 1}"] .deck-note`);
          if (!n) return null;
          const range = document.createRange();
          range.selectNodeContents(n);
          const t = range.getBoundingClientRect();
          const hit = document.elementFromPoint(t.left + Math.min(t.width / 2, 40), t.top + t.height / 2);
          return { dx: Math.round(t.left - top.left), dy: Math.round(t.top - top.bottom), below: t.top >= top.bottom, left: t.left < top.left + 12, hit: hit?.closest('.deck-card') === n.closest('.deck-card'), inCard: Boolean(n.closest('.deck-card')), text: n.textContent };
        })(),
        termClear: (() => {
          const prev = d.querySelector(`.deck-card[data-i="${Number(d.querySelector('.deck-card.active').dataset.i) - 1}"] .deck-face .card:not(.front) .card-head h2`);
          if (!prev) return false;
          const range = document.createRange();
          range.selectNodeContents(prev);
          const t = range.getBoundingClientRect();
          return t.bottom <= top.top && buttons.every((b) => !meets(b, t));
        })(),
      };
    });
    check(room.fixed && room.clear && room.wide, `the bottom bar, or on phones the More button, sits at the bottom without covering the deck at ${w} x ${h}`);
    if (h !== 700) check(room.row && room.offCard, `Copy Card and Share Card sit side by side under the card, and nothing covers the card, at ${w} x ${h}`);
    check(room.termClear, `the peek's term stays above the card and clear of the top-right buttons at ${w} x ${h}`);
    if (h !== 700) {
      await page.keyboard.press('ArrowRight');
      await settled(page);
      const after = await page.evaluate(() => {
        const k = Number(document.querySelector('.deck-card.active').dataset.i);
        return { note: document.querySelector(`.deck-card[data-i="${k + 1}"] .deck-note`)?.textContent, label: document.querySelector(`.deck-card[data-i="${k + 1}"] .wing`)?.getAttribute('aria-label') };
      });
      check(room.note && room.note.inCard && room.note.below && room.note.left && room.note.hit && after.note && after.label === `Next card: ${after.note}` && after.note !== room.note.text, `the next card's term peeks out at the bottom left and follows paging at ${w} x ${h} (${JSON.stringify({ ...room.note, after: after.note })})`);
    }
    await page.select('.viewer-motion select', 'carousel');
  }

  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
} finally {
  await browser.close();
  server.close();
}

console.log(failures.length ? `\n${failures.length} check(s) failed.` : '\nAll checks passed.');
process.exit(failures.length ? 1 : 0);
