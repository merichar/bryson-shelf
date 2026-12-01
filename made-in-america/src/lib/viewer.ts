// Open catalog cards in a dialog over the cabinet, drawer and shelf list pages.
// Give each open card its own address; close it on Back, Esc, the close button or
// a click outside the card. Deal the cards in the list the card was opened from
// into a deck: the neighbors wait in the wings, and swiping, the arrow keys or a
// click on a wing moves through them. Drive the deck's position with one damped
// spring, so every card's pose comes from the same number. In Flash Cards mode,
// show each card's front and flip it to reveal the back.
import { navigate } from 'astro:transitions/client';
import { fold, revealed, siteOrigin } from './text';

// Show Word: unmask a masked headword on its card for a few seconds, on a card page or in the viewer.
const REVEAL_MS = 4000;
const revealTimers = new WeakMap<HTMLButtonElement, number>();
function setRevealed(b: HTMLButtonElement, show: boolean) {
  const head = b.closest('.card')?.querySelector<HTMLElement>(':is(h1, h2)');
  if (!head) return;
  head.textContent = show ? revealed(b.dataset.reveal!) : b.dataset.mask!;
  b.setAttribute('aria-pressed', String(show));
  b.textContent = show ? 'Hide Word' : 'Show Word';
  clearTimeout(revealTimers.get(b));
  if (show) revealTimers.set(b, window.setTimeout(() => setRevealed(b, false), REVEAL_MS));
}

type Item = { slug: string; href: string; el: HTMLAnchorElement };
type ViewState = { base: string; slug: string; direct?: boolean };
/** A card address loaded directly: the card, its drawer and the cabinet search it was opened from. */
export type Boot = { slug: string; ch: number; q: string };

/** Links that open in the viewer. */
const OPENERS = 'a.tab, .ledger td.w a';

/** Deck spring constants: stiffness, damping and mass. Carousel's damping ratio is 0.92; Shuffle's is 0.95, and it settles more slowly. */
const SPRINGS = { carousel: { k: 170, c: 24, m: 1 }, shuffle: { k: 90, c: 18, m: 1 } };
const spring = () => (cardMotion === 'shuffle' ? SPRINGS.shuffle : SPRINGS.carousel);
/** Spring constants for the lift of a dragged card. */
const LIFT = { k: 400, c: 40 };

const cache = new Map<string, Promise<HTMLElement>>();
let dialog: HTMLDialogElement | null = null;
let items: Item[] = [];
let at = -1;
let baseHref = '';
let baseTitle = '';
let pending = '';
let direct = false;
/** Added to each card's address so a reload rebuilds the same view: `?from=shelf-list` or the cabinet's `?q=`. */
let suffix = '';
const BOOT_KEY = 'mia-boot';
const BASE = import.meta.env.BASE_URL.replace(/\/?$/, '/');
let flipped = false;

// Deck state: `pos` is the fractional index at the center, `vel` its speed in cards per second.
let pos = 0;
let vel = 0;
let target = 0;
let lift = 0;
let liftVel = 0;
let liftTarget = 0;
let dragging = false;
/** The direction the deck last moved: 1 toward later cards, -1 toward earlier ones. */
let trend = 0;
let lastPos = 0;
let frame = 0;
let last = 0;
const deck = new Map<number, HTMLElement>();

/** Random Order: the deck as listed, and a seeded shuffle of it that keeps the card in hand first. */
let listed: Item[] = [];
const RANDOM_KEY = 'mia-random';
function randomOn(): boolean {
  try { return localStorage.getItem(RANDOM_KEY) === '1'; } catch { return false; }
}
function shuffled(list: Item[], first: Item, seed: number): Item[] {
  // Drive a Fisher-Yates shuffle with mulberry32, a small seeded generator.
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const rest = list.filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return [first, ...rest];
}
/** Put the deck in listed or random order around the card in hand, keeping that card in hand. */
function order(random: boolean, current: Item) {
  items = random ? shuffled(listed, current, (Date.now() ^ Math.floor(Math.random() * 2 ** 31)) >>> 0) : listed;
  findTwins();
  return items.indexOf(current);
}

const FLASH_KEY = 'mia-flash';
function flashOn(): boolean {
  try { return localStorage.getItem(FLASH_KEY) === '1'; } catch { return false; }
}
function setFlash(on: boolean) {
  try { localStorage.setItem(FLASH_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
}

/** Card Motion: wings on either side, a stack that shuffles, or crossfades only. */
type Motion = 'carousel' | 'shuffle' | 'reduced';
const MOTION_KEY = 'mia-motion';
let cardMotion: Motion = 'shuffle';
function savedMotion(): Motion {
  try {
    const v = localStorage.getItem(MOTION_KEY);
    if (v === 'carousel' || v === 'shuffle' || v === 'reduced') return v;
  } catch { /* storage unavailable */ }
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'shuffle';
}
const motion = () => cardMotion !== 'reduced';

const slugOf = (href: string) => new URL(href, location.href).pathname.replace(/\/$/, '').split('/').pop() ?? '';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Fetch a card's own page and return a copy of its card. */
function fetchCard(href: string): Promise<HTMLElement> {
  const key = new URL(href, location.href).pathname;
  let p = cache.get(key);
  if (!p) {
    p = fetch(key)
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${key}`);
        return r.text();
      })
      .then((html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const card = doc.querySelector<HTMLElement>('article.card');
        if (!card) throw new Error(`No card in ${key}`);
        card.removeAttribute('style');
        const h1 = card.querySelector('h1');
        if (h1) {
          const h2 = doc.createElement('h2');
          h2.className = h1.className;
          h2.textContent = h1.textContent;
          h1.replaceWith(h2);
        }
        card.removeAttribute('aria-labelledby');
        // Keep the card page's prefilled issue link for the report line in the bottom bar.
        const report = doc.querySelector<HTMLAnchorElement>('a[data-report]');
        if (report) card.dataset.report = report.href;
        return card;
      });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
  }
  return p.then((c) => c.cloneNode(true) as HTMLElement);
}

/** Return the links in the same list as a link, in the order they are shown. */
function listFor(link: HTMLAnchorElement): HTMLAnchorElement[] {
  const ledger = link.closest('tbody');
  if (ledger) return [...ledger.querySelectorAll<HTMLAnchorElement>('tr:not([hidden]) td.w a')];
  // Cabinet search: deal from every drawer that matches, in drawer order.
  const cab = link.closest('.group') ? link.closest('#cabinet') : null;
  if (cab) return [...cab.querySelectorAll<HTMLAnchorElement>('.group a.tab')].filter((a) => a.offsetParent);
  const box = link.closest('.group, .drawer-open') ?? link.closest('ul.tabs');
  return box ? [...box.querySelectorAll<HTMLAnchorElement>('a.tab')] : [link];
}

const termOf = (i: number) => {
  const el = items[i].el;
  return (el.title || el.querySelector('.t')?.textContent || el.textContent || '').replace(/\u2060/g, '');
};

/** Cards whose term appears more than once in the deck (O.K. has three). Flash Cards keeps their dates on the front. */
let twins = new Set<number>();
function findTwins() {
  const seen = new Map<string, number[]>();
  items.forEach((_, i) => { const f = fold(termOf(i)); seen.set(f, [...(seen.get(f) ?? []), i]); });
  twins = new Set([...seen.values()].filter((v) => v.length > 1).flat());
}

function build(): HTMLDialogElement {
  const d = document.createElement('dialog');
  d.className = 'viewer';
  d.setAttribute('aria-labelledby', 'viewer-term');
  d.innerHTML = `
    <div class="viewer-stage"><div class="viewer-slot"></div></div>
    <div class="viewer-bar">
      <div class="viewer-controls">
      <button type="button" class="viewer-copy" aria-label="Copy Card" title="Copy Card"><svg class="copy-icon" viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M4 2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm2-1a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V2a1 1 0 0 0-1-1zM2 5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1h1v1a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h1v1z"/></svg><svg class="copied-icon" viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12.736 3.97a.733.733 0 0 1 1.047 0c.286.289.29.756.01 1.05L7.88 12.01a.733.733 0 0 1-1.065.02L3.217 8.384a.757.757 0 0 1 0-1.06.733.733 0 0 1 1.047 0l3.052 3.093 5.4-6.425z"/></svg></button>
      <button type="button" class="viewer-share" aria-label="Share Card" title="Share Card"><svg class="copy-icon" viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M3.5 6a.5.5 0 0 0-.5.5v8a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5v-8a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 1 0-1h2A1.5 1.5 0 0 1 14 6.5v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 14.5v-8A1.5 1.5 0 0 1 3.5 5h2a.5.5 0 0 1 0 1z"/><path fill-rule="evenodd" d="M7.646.146a.5.5 0 0 1 .708 0l3 3a.5.5 0 0 1-.708.708L8.5 1.707V10.5a.5.5 0 0 1-1 0V1.707L5.354 3.854a.5.5 0 1 1-.708-.708z"/></svg><svg class="copied-icon" viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12.736 3.97a.733.733 0 0 1 1.047 0c.286.289.29.756.01 1.05L7.88 12.01a.733.733 0 0 1-1.065.02L3.217 8.384a.757.757 0 0 1 0-1.06.733.733 0 0 1 1.047 0l3.052 3.093 5.4-6.425z"/></svg></button>
      </div>
      <p class="viewer-note"></p>
    </div>
    <div class="viewer-foot" id="viewer-more-panel">
      <div class="viewer-modes">
      <label class="viewer-flash"><input type="checkbox"> Flash Cards</label>
      <label class="viewer-flash viewer-random"><input type="checkbox"> Random Order</label>
      <label class="viewer-motion"><span class="viewer-motion-label">Card Motion</span> <select>
        <option value="shuffle">Shuffle</option>
        <option value="carousel">Carousel</option>
        <option value="reduced">Reduced Motion</option>
      </select></label>
      </div>
      <p class="viewer-report"></p>
    </div>
    <p class="visually-hidden" aria-live="polite" data-live></p>
    <button type="button" class="viewer-more" aria-label="More" title="More" aria-expanded="false" aria-controls="viewer-more-panel">&middot;&middot;&middot;</button>
    <button type="button" class="viewer-close" aria-label="Close" title="Close">&times;</button>`;
  document.body.append(d);
  // On phones, open and close the bottom bar's settings from the More button; Escape and a tap elsewhere close them.
  const more = d.querySelector<HTMLButtonElement>('.viewer-more')!;
  const showMore = (on: boolean) => { d.classList.toggle('more-open', on); more.setAttribute('aria-expanded', String(on)); };
  more.addEventListener('click', () => showMore(!d.classList.contains('more-open')));
  d.addEventListener('pointerdown', (e) => {
    if (d.classList.contains('more-open') && !(e.target as Element).closest('.viewer-foot, .viewer-more')) showMore(false);
  }, true);
  d.addEventListener('close', () => showMore(false));
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (d.classList.contains('more-open')) { showMore(false); more.focus(); } else close();
  });
  d.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t === d || t.matches('.viewer-stage, .viewer-slot, .viewer-bar, .viewer-controls')) close();
  });
  d.querySelector('.viewer-close')!.addEventListener('click', () => close());
  d.querySelector('.viewer-copy')!.addEventListener('click', () => copyCard());
  d.querySelector('.viewer-share')!.addEventListener('click', () => shareCard());
  const mix = d.querySelector<HTMLInputElement>('.viewer-random input')!;
  mix.checked = randomOn();
  mix.addEventListener('change', () => {
    try { localStorage.setItem(RANDOM_KEY, mix.checked ? '1' : '0'); } catch { /* storage unavailable */ }
    const current = items[at];
    if (!current) return;
    // Rebuild the deck around the card in hand.
    const k = order(mix.checked, current);
    for (const [i, el] of deck) if (i !== at) { el.remove(); deck.delete(i); }
    const held = deck.get(at);
    deck.delete(at);
    if (held) { held.dataset.i = String(k); deck.set(k, held); fill(held, k); }
    at = k; pos = k; target = k; vel = 0;
    render();
    setActive();
    // Focus the card again when refilling it took focus out of the dialog.
    if (!dialog!.contains(document.activeElement)) focusCard();
    dialog!.toggleAttribute('data-settled', true);
  });
  const box = d.querySelector<HTMLInputElement>('.viewer-flash:not(.viewer-random) input')!;
  box.checked = flashOn();
  box.addEventListener('change', () => {
    setFlash(box.checked);
    for (const [i, el] of deck) fill(el, i);
    setActive();
    focusCard();
  });
  const pick = d.querySelector<HTMLSelectElement>('.viewer-motion select')!;
  setMotion(savedMotion(), d);
  pick.addEventListener('change', () => {
    try { localStorage.setItem(MOTION_KEY, pick.value); } catch { /* storage unavailable */ }
    setMotion(pick.value as Motion, d);
    pos = target; vel = 0; lift = 0; liftVel = 0; liftTarget = 0;
    render();
    setActive();
    d.toggleAttribute('data-settled', true);
  });
  d.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const inSelect = Boolean((e.target as HTMLElement).closest('select'));
    // Page with Up and Down too in every card motion: Down is next and Up is previous, as in a list.
    const vertical: Record<string, number> = { ArrowUp: -1, PageUp: -1, ArrowDown: 1, PageDown: 1 };
    if (!inSelect && e.key in vertical) {
      e.preventDefault();
      step(vertical[e.key]);
    } else if (inSelect) {
      return;
    } else if ((e.key === 'c' || e.key === 'C') && !e.shiftKey && !(e.target as HTMLElement).closest('input, textarea')) {
      e.preventDefault();
      copyCard();
    } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if ((e.key === ' ' || e.key === 'Enter') && flashMode() && (e.target as HTMLElement).closest('.deck-card.active') && !(e.target as HTMLElement).closest('a, button, input, select')) {
      e.preventDefault();
      flip();
    }
  });
  d.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const wing = t.closest<HTMLElement>('.deck-card:not(.active) .wing');
    if (wing) { if (cardMotion === 'shuffle') step(Number(wing.closest<HTMLElement>('.deck-card')!.dataset.i) < at ? -1 : 1); else moveTo(Number(wing.closest<HTMLElement>('.deck-card')!.dataset.i)); return; }
    // Reduced Motion: page to the neighbors from the outer eighths of the card.
    const zone = edgeZone(e);
    if (zone) { step(zone); return; }
    if (flashMode() && t.closest('.deck-card.active .flip') && !t.closest('a')) flip();
  });
  d.addEventListener('click', onCardLink);
  d.addEventListener('pointermove', (e) => {
    const el = active();
    if (!el) return;
    const zone = e.pointerType === 'mouse' ? edgeZone(e) : 0;
    el.dataset.zone = zone < 0 ? 'prev' : zone > 0 ? 'next' : '';
  });
  swipe(d.querySelector<HTMLElement>('.viewer-stage')!);
  new ResizeObserver(() => footRoom(d)).observe(d.querySelector('.viewer-foot')!);
  // Pose the deck again when the stage changes size, as when a phone turns.
  new ResizeObserver(() => { if (d.open && d === dialog) render(); }).observe(d.querySelector('.viewer-stage')!);
  return d;
}

/** Handle links inside the card: open a card in the same list in place, and leave the viewer before following any other link. */
function onCardLink(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('.deck-card.active a');
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  e.stopPropagation();
  const k = items.findIndex((i) => i.slug === slugOf(a.href));
  if (k >= 0) { moveTo(k); return; }
  pending = a.href;
  close();
}

/** Reserve room under the deck for the fixed bottom bar. */
function footRoom(d = dialog) {
  // Reserve the bottom bar's height, or on phones the More button's corner.
  const more = d?.querySelector<HTMLElement>('.viewer-more');
  const foot = d?.querySelector<HTMLElement>('.viewer-foot');
  if (more && getComputedStyle(more).display !== 'none') d!.style.setProperty('--foot', `${more.offsetHeight + 8}px`);
  else if (foot) d!.style.setProperty('--foot', `${foot.offsetHeight}px`);
}

function setMotion(m: Motion, d = dialog!) {
  cardMotion = m;
  d.querySelector<HTMLSelectElement>('.viewer-motion select')!.value = m;
  d.classList.toggle('shuffle', m === 'shuffle');
  d.classList.toggle('reduced', m === 'reduced');
}

/** Return the element that holds the deck's cards. */
function slot() { return dialog!.querySelector<HTMLElement>('.viewer-slot')!; }
function flashMode() { return Boolean(dialog?.querySelector<HTMLInputElement>('.viewer-flash:not(.viewer-random) input')?.checked); }
function active(): HTMLElement | null { return deck.get(at) ?? null; }

/** Build the face of card `i` inside its deck element: the full card, or a front that flips to it. */
function fill(el: HTMLElement, i: number, card?: HTMLElement) {
  const face = el.querySelector<HTMLElement>('.deck-face')!;
  const show = (c: HTMLElement) => {
    c.querySelector('.viewer-pos')?.remove();
    const posText = `${i + 1} of ${items.length}`;
    const posEl = document.createElement('span');
    posEl.className = 'viewer-pos';
    posEl.textContent = posText;
    c.querySelector('.card-foot')?.append(posEl);
    c.classList.remove('back');
    c.inert = false;
    if (flashMode()) {
      const front = document.createElement('div');
      front.className = 'card front';
      const head = c.querySelector('.card-head')!.cloneNode(true) as HTMLElement;
      // Keep the date on the answer side, unless another card in the deck has the same term.
      if (!twins.has(i)) head.querySelector('.stamp')?.remove();
      front.append(head);
      const foot = document.createElement('div');
      foot.className = 'card-foot';
      foot.append(posEl.cloneNode(true));
      front.append(foot);
      c.classList.add('back');
      const flipper = document.createElement('div');
      flipper.className = 'flip';
      flipper.append(front, c);
      face.replaceChildren(flipper);
    } else {
      face.replaceChildren(c);
    }
    el.dataset.ready = '1';
  };
  if (card) { show(card); return; }
  const held = face.querySelector<HTMLElement>('article.card');
  if (held) { show(held); return; }
  // Show a placeholder with the term until the card arrives.
  const ph = document.createElement('article');
  ph.className = 'card';
  ph.innerHTML = '<div class="card-head"><h2></h2></div>';
  ph.querySelector('h2')!.textContent = termOf(i);
  face.replaceChildren(ph);
  fetchCard(items[i].href).then((c) => {
    if (deck.get(i) !== el || el.dataset.ready) return;
    fill(el, i, c);
    if (i === at) { setActive(); focusCard(); }
  }).catch(() => {});
}

/** Make or return the deck element for card `i`. */
function cardEl(i: number, card?: HTMLElement): HTMLElement {
  let el = deck.get(i);
  if (el) return el;
  el = document.createElement('div');
  el.className = 'deck-card';
  el.dataset.i = String(i);
  el.innerHTML = '<div class="deck-lift"></div><div class="deck-face"></div><div class="deck-shade"></div><div class="deck-edge prev"></div><div class="deck-edge next"></div><nav class="deck-nav" aria-label="Cards in this deck" hidden><a class="deck-prev">&larr; Prev</a><a class="deck-next">Next &rarr;</a></nav><button type="button" class="wing"><span class="wing-term"></span><span class="wing-when"></span></button><div class="deck-note" aria-hidden="true"></div>';
  const when = items[i].el.querySelector('.yr')?.textContent ?? '';
  el.querySelector('.wing-term')!.textContent = termOf(i);
  el.querySelector('.deck-note')!.textContent = termOf(i);
  el.querySelector('.wing-when')!.textContent = when === 'undated' ? '' : when;
  deck.set(i, el);
  fill(el, i, card);
  slot().append(el);
  if (at >= 0) dress(el, i);
  return el;
}

/**
 * Mark the card at `at` as the one in hand and the others as wings, then label the dialog with its term,
 * show its notes and title the page after it.
 */
function setActive() {
  flipped = false;
  for (const [i, el] of deck) dress(el, i);
  const el = active();
  const h = el?.querySelector<HTMLElement>(flashMode() ? '.flip .front h2' : '.deck-face h2');
  if (h) h.id = 'viewer-term';
  noteFor(el);
  dialog!.querySelector<HTMLElement>('[data-live]')!.textContent = '';
  document.title = `${termOf(at)} | Made in America`;
  // Reduced Motion: add typed links to the neighbors at the foot of the card in hand.
  if (el) {
    const nav = el.querySelector<HTMLElement>('.deck-nav')!;
    nav.hidden = cardMotion !== 'reduced';
    for (const [sel, k, label] of [['.deck-prev', at - 1, 'Previous'], ['.deck-next', at + 1, 'Next']] as const) {
      const a = nav.querySelector<HTMLAnchorElement>(sel)!;
      a.hidden = !items[k];
      if (items[k]) {
        a.href = items[k].href + suffix;
        a.setAttribute('aria-label', `${label} card: ${termOf(k)}`);
      }
    }
  }
}

/** Set one card's side, interactivity and wing relative to the card in hand. */
function dress(el: HTMLElement, i: number) {
  const on = i === at;
  el.classList.toggle('active', on);
  if (!on) { el.dataset.zone = ''; el.querySelector<HTMLElement>('.deck-nav')!.hidden = true; }
  el.dataset.side = on ? '' : i < at ? 'prev' : 'next';
  const face = el.querySelector<HTMLElement>('.deck-face')!;
  face.inert = !on;
  face.querySelector('.flip')?.classList.remove('flipped');
  const back = face.querySelector<HTMLElement>('.flip .back');
  if (back) back.inert = true;
  const front = face.querySelector<HTMLElement>('.flip .front');
  if (front) front.inert = false;
  for (const h of face.querySelectorAll('#viewer-term')) h.removeAttribute('id');
  const wing = el.querySelector<HTMLButtonElement>('.wing')!;
  // Flash Cards: show a wing's date only when the term repeats in the deck.
  wing.querySelector<HTMLElement>('.wing-when')!.hidden = flashMode() && !twins.has(i);
  if (cardMotion === 'shuffle') {
    // Page forward from the peeking corners and back from the peek above; put the next and previous cards' peeks in the tab order.
    const own = i === at + 1 || i === at - 1;
    wing.hidden = on;
    wing.tabIndex = own ? 0 : -1;
    wing.toggleAttribute('aria-hidden', !own);
    // Label every wing with the card it pages to: one step back or forward.
    if (i < at) wing.setAttribute('aria-label', `Previous card: ${termOf(at - 1)}`);
    else if (items[at + 1]) wing.setAttribute('aria-label', `Next card: ${termOf(at + 1)}`);
  } else {
    wing.hidden = on || Math.abs(i - at) !== 1 || cardMotion === 'reduced';
    wing.tabIndex = 0;
    wing.removeAttribute('aria-hidden');
    wing.setAttribute('aria-label', `${i < at ? 'Previous' : 'Next'} card: ${termOf(i)}`);
  }
}

/** Return which outer eighth of the card in hand an event is over in Reduced Motion: -1 for the left, 1 for the right, 0 for neither. */
function edgeZone(e: MouseEvent | PointerEvent): number {
  if (cardMotion !== 'reduced') return 0;
  const el = active();
  const t = e.target as HTMLElement;
  if (!el || !el.contains(t) || t.closest('a, button, input, select, label')) return 0;
  const r = el.getBoundingClientRect();
  const f = (e.clientX - r.left) / r.width;
  if (f < 1 / 8 && at > 0) return -1;
  if (f > 7 / 8 && at < items.length - 1) return 1;
  return 0;
}

/** Show the flip hint in Flash Cards in the note line, a single line kept under the controls, and the card's report link in the bottom bar. */
function noteFor(el: HTMLElement | null) {
  const line = dialog?.querySelector<HTMLElement>('.viewer-note');
  if (line) {
    line.textContent = flashMode() ? 'Tap or click the card to flip it.' : '';
    line.classList.toggle('empty', !line.textContent);
  }
  const report = dialog?.querySelector<HTMLElement>('.viewer-report');
  if (!report) return;
  const href = el?.querySelector<HTMLElement>('article.card[data-report]')?.dataset.report;
  if (!href) { report.replaceChildren(); return; }
  const span = document.createElement('span');
  const a = document.createElement('a');
  a.className = 'external';
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  a.dataset.report = '';
  a.textContent = 'Report a Problem';
  span.append(a, ' with this card on GitHub.');
  report.replaceChildren(span);
}

/** Return the card in hand as text: term, date label, summary, page and public address. Return null until the card arrives. */
function cardText() {
  const el = active();
  const card = el?.dataset.ready ? el.querySelector<HTMLElement>('.deck-face article.card:not(.front)') : null;
  if (!card || !items[at]) return null;
  const clean = (t: string | null | undefined) => (t ?? '').replace(/\u2060/g, '').replace(/\s+/g, ' ').trim();
  return {
    term: clean(card.querySelector('.card-head h2')?.textContent),
    date: clean(card.querySelector('.stamp b')?.textContent) || 'undated',
    summary: clean(card.querySelector('.body p')?.textContent),
    page: clean([...card.querySelectorAll('.card-foot span')].find((s) => /^Page /.test(s.textContent ?? ''))?.textContent).replace(/^Page /, ''),
    url: `${siteOrigin}${BASE}${items[at].slug}/`,
  };
}

const copiedTimers = new WeakMap<HTMLElement, number>();
/** Copy text to the clipboard, then announce it and show a check on the button for a moment. */
async function toClipboard(text: string, button: HTMLElement, done: string) {
  const live = dialog!.querySelector<HTMLElement>('[data-live]')!;
  try {
    await navigator.clipboard.writeText(text);
    live.textContent = done;
    button.classList.add('copied');
    clearTimeout(copiedTimers.get(button));
    copiedTimers.set(button, window.setTimeout(() => button.classList.remove('copied'), 1500));
  } catch {
    live.textContent = 'Copy failed.';
  }
}

/** Copy the card in hand as plain text. */
function copyCard() {
  const c = cardText();
  if (c) toClipboard(`${c.term} (${c.date}): ${c.summary} Made in America, page ${c.page}. ${c.url}`, dialog!.querySelector('.viewer-copy')!, 'Copied');
}

/** Share the card's address through the system share sheet, or copy the address where there is none. */
async function shareCard() {
  const c = cardText();
  if (!c) return;
  const data = { title: `${c.term} | Made in America`, text: `${c.term}: ${c.summary}`, url: c.url };
  if (navigator.share && navigator.canShare?.({ url: c.url }) !== false) {
    try { await navigator.share(data); } catch (e) { if ((e as DOMException).name !== 'AbortError') toClipboard(c.url, dialog!.querySelector('.viewer-share')!, 'Link copied'); }
    return;
  }
  toClipboard(c.url, dialog!.querySelector('.viewer-share')!, 'Link copied');
}

/** Return the face that takes focus: the card, or the visible face of a flash card. */
function face(): HTMLElement | null {
  const el = active();
  if (!el) return null;
  return el.querySelector<HTMLElement>(flipped ? '.flip .back' : '.flip .front') ?? el.querySelector<HTMLElement>('.deck-face > .card');
}

/** Focus the visible face of the card in hand. */
function focusCard() {
  const f = face();
  if (!f) return;
  f.tabIndex = -1;
  f.focus({ preventScroll: true });
}

/** Turn the flash card in hand over and announce what it shows. */
function flip() {
  const flipper = active()?.querySelector<HTMLElement>('.flip');
  if (!flipper) return;
  flipped = !flipped;
  flipper.classList.toggle('flipped', flipped);
  const front = flipper.querySelector<HTMLElement>('.front')!;
  const back = flipper.querySelector<HTMLElement>('.back')!;
  front.inert = flipped;
  back.inert = !flipped;
  dialog!.querySelector<HTMLElement>('[data-live]')!.textContent = flipped ? (back.querySelector('.body p')?.textContent ?? '') : (front.querySelector('h2')?.textContent ?? '');
  focusCard();
}

// Geometry of the deck, measured from the stage.
let peekCache = { w: 0, h: 0 };
/** Return the height of the previous card's peek: its head, from the card's top edge to the bottom of its one-line term, plus a little air. Measure the tucked card when there is one, and remember it per card width. */
function peekHeight(w: number) {
  const prev = dialog?.querySelector<HTMLElement>('.deck-card.tucked .deck-face .card:not(.front) .card-head h2');
  // Add for the turn, which lowers the term's right end: about a fifth of the card's width times its sine.
  const tilt = 0.2 * w * Math.sin((prevTurn(w) * Math.PI) / 180);
  if (prev && prev.offsetHeight) peekCache = { w, h: Math.round(prev.offsetTop + prev.offsetHeight + 8 + tilt) };
  if (peekCache.w === w && peekCache.h) return peekCache.h;
  return w < 500 ? 52 : 62;
}

/** Shuffle: the previous card's turn behind the stack, clockwise so its right end drops away; gentler on tall phone cards. */
const prevTurn = (w: number) => (w < 500 ? 2.5 : 3.5);

/** Shuffle: how high a card leaving the top stands at progress p (0 in hand, 1 tucked behind as the rear peek). */
function arcHeight(p: number, g: ReturnType<typeof geometry>) {
  return g.above * smooth(0, 1, p) + (g.clear - g.above / 2) * Math.sin(Math.PI * p);
}

/** Shuffle: return the progress where the arc peaks. */
function arcPeak(g: ReturnType<typeof geometry>) {
  let best = 0.5;
  for (let p = 0.3; p <= 0.8; p += 0.002) if (arcHeight(p, g) > arcHeight(best, g)) best = p;
  return best;
}
/** Shuffle: return the progress in [lo, hi] where the arc stands at height h, by bisection. The arc is monotonic on either side of its peak. */
function arcAt(h: number, lo: number, hi: number, g: ReturnType<typeof geometry>) {
  const rising = arcHeight(hi, g) > arcHeight(lo, g);
  for (let n = 0; n < 40; n++) {
    const mid = (lo + hi) / 2;
    if ((arcHeight(mid, g) < h) === rising) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Shuffle: the deepest slot of the stack, where a tucked card rests. */
const DEEPEST = 2;

function geometry() {
  const w = slot().offsetWidth || 400;
  const peek = clamp((innerWidth - w) / 2 - 24, 10, 190);
  // The wing's offset: the card shrinks to 86% about its center, then shows `peek` pixels past the card in hand.
  const wing = 0.07 * w + peek;
  // Carousel: how far a finger drags to move the deck one card.
  const reach = Math.max(wing, 0.45 * w);
  const h = slot().offsetHeight || w * 0.6;
  // Shuffle: the offset between stack slots, and how far the top card rises to clear the stack.
  // Slot 2, the card after the next, rises up and right.
  const step = w < 500 ? 9 : 12;
  // Lift the top card clear of the deepest slot's offset and 2-degree turn, plus its own 1-degree turn.
  const rad = Math.PI / 180;
  const clear = h + step + 0.5 * w * (Math.sin(2 * rad) + Math.sin(rad)) + 16;
  // How far the previous card peeks out straight above the stack: its call number and one line of its term.
  const above = peekHeight(w);
  return { w, h, wing, reach, peek, step, clear, above };
}

/** Apply diminishing returns past either end of the list. */
const rubber = (d: number, limit: number) => (0.3 * d * limit) / (limit + 0.3 * Math.abs(d));

/** Pose every card from the deck's position: offset, turn, scale, stacking and shade. */
function render() {
  if (!dialog) return;
  const g = geometry();
  slot().style.setProperty('--peek', `${Math.round(g.peek)}px`);
  // Shuffle: lower the stack by half the peek above it to center the whole stack.
  dialog.style.setProperty('--stack-shift', cardMotion === 'shuffle' && at > 0 ? `${Math.round(g.above / 2)}px` : '0px');
  if (Math.abs(pos - lastPos) > 1e-5) trend = Math.sign(pos - lastPos);
  lastPos = pos;
  const lo = Math.max(0, Math.floor(pos) - 2);
  const hi = Math.min(items.length - 1, Math.ceil(pos) + 3);
  for (const [i, el] of deck) if (i < lo || i > hi) { el.remove(); deck.delete(i); }
  for (let i = lo; i <= hi; i++) {
    const r = i - pos;
    const show = cardMotion === 'reduced' ? i === at : cardMotion === 'shuffle' ? r > -2 && r < DEEPEST + 1 : Math.abs(r) < 2;
    if (!show) { const el = deck.get(i); if (el) { el.style.visibility = 'hidden'; el.style.transform = 'none'; } continue; }
    const el = cardEl(i);
    el.style.visibility = '';
    const shade = el.querySelector<HTMLElement>('.deck-shade')!;
    const lifted = el.querySelector<HTMLElement>('.deck-lift')!;
    const wing = el.querySelector<HTMLElement>('.wing')!;
    if (cardMotion === 'reduced') {
      el.style.transform = 'none';
      el.style.zIndex = '100';
      el.style.opacity = '1';
      shade.style.opacity = '0';
      lifted.style.opacity = '0';
      continue;
    }
    if (cardMotion === 'shuffle') poseShuffle(el, r, g, shade, lifted, wing);
    else poseCarousel(el, r, g, shade, lifted, wing);
  }
}

/**
 * Carousel: neighbors wait in the wings. Each card's offset, scale, turn and shade blend smoothly and
 * monotonically from the center pose (r = 0) to the wing pose (|r| = 1); cards pass by stacking order
 * alone, the nearer card on top. Past the wing (|r| from 1 to 2) a card only fades.
 */
function poseCarousel(el: HTMLElement, r: number, g: ReturnType<typeof geometry>, shade: HTMLElement, lifted: HTMLElement, wing: HTMLElement) {
  const ar = Math.abs(r);
  const a = Math.min(1, ar);
  const b = a * a * (3 - 2 * a);
  // The card heading away from the center dips a little deeper as it passes behind.
  const receding = Math.sign(r) === trend && trend !== 0 ? Math.sin(Math.PI * a) : 0;
  const x = Math.sign(r) * g.wing * b;
  const near = ar < 0.5 ? lift * (1 - 2 * ar) : 0;
  const tilt = clamp((x / g.w) * 8, -4, 4) * near;
  const scale = (1 - 0.14 * b - 0.03 * receding) * (1 + 0.025 * near);
  el.style.transform = `translateX(${x.toFixed(2)}px) rotate(${(Math.sign(r) * 3 * b + tilt).toFixed(3)}deg) scale(${scale.toFixed(4)})`;
  el.style.zIndex = String(100 - Math.round(ar * 20));
  el.style.opacity = ar > 1 ? (2 - ar).toFixed(3) : '1';
  shade.style.opacity = (0.3 * b + 0.12 * receding).toFixed(3);
  lifted.style.opacity = near.toFixed(3);
  wing.style.opacity = clamp((b - 0.55) / 0.4, 0, 1).toFixed(3);
  wing.classList.toggle('right', r > 0);
  wing.style.pointerEvents = a > 0.9 ? '' : 'none';
}

const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Shuffle: the next card's pose, given as its turn and where its hole lands relative to the top card's.
 * With the holes lined up across, the card's upper-left corner sticks out by (height - 26 px) x sin(turn).
 */
const NEXT = { narrow: { turn: -1.5, dx: 4, dy: 20 }, wide: { turn: -2.5, dx: 4, dy: 16 } };
function nextPeek(g: ReturnType<typeof geometry>) {
  const p = g.w < 500 ? NEXT.narrow : NEXT.wide;
  const a = (p.turn * Math.PI) / 180;
  // The hole sits 0.7rem + 15 px above the card's bottom; the card turns about 50% 60%.
  const below = 0.4 * g.h - (0.7 * 16 + 15);
  return { x: p.dx + below * Math.sin(a), y: p.dy + below * (1 - Math.cos(a)), turn: p.turn };
}

/**
 * Shuffle: the slot a stack card stands in at distance r from the top. A card coming into slot 1 gets
 * there in the first half of a move, and the card leaving slot 1 for the top holds its fanned pose for
 * the first 40%, so a corner always fans out under the top card's bottom-right edge. Going back, the
 * same function plays in reverse.
 */
function stackSlot(r: number) {
  if (r >= DEEPEST) return DEEPEST;
  if (r >= 1) return 2 - smooth(0, 0.5, 2 - r);
  return 1 - smooth(0.4, 1, 1 - r);
}

/** Shuffle: a card's pose in stack slot `n`, 0 being the top. */
const slotPose = (n: number, g: ReturnType<typeof geometry>) => {
  // Slot 0 is the top; slot 1, the next card, peeks out down and to the left, its term showing near its
  // bottom-left corner; slot 2 peeks out up and to the right. Between slots, poses blend.
  const slots = [{ x: 0, y: 0, turn: 0 }, nextPeek(g), { x: g.step, y: -g.step, turn: -2 }];
  const a = Math.floor(clamp(n, 0, 2)), b = Math.min(2, a + 1), t = clamp(n, 0, 2) - a;
  return { x: slots[a].x + (slots[b].x - slots[a].x) * t, y: slots[a].y + (slots[b].y - slots[a].y) * t, turn: slots[a].turn + (slots[b].turn - slots[a].turn) * t };
};

/**
 * Shuffle: a hand shuffle. The next card waits under the card in hand with its bottom-left corner
 * peeking out, and the card after it with its top-right corner; the previous card waits behind them
 * all, peeking straight out above. Paging forward lifts the top card along an arc until it clears the
 * stack, drops it behind the stack and tucks it into the previous card's place while the stack steps
 * up and the card that was there slides down out of view. Paging back runs the same path in reverse.
 */
function poseShuffle(el: HTMLElement, r: number, g: ReturnType<typeof geometry>, shade: HTMLElement, lifted: HTMLElement, wing: HTMLElement) {
  let x: number, y: number, turn: number, z: number, raise = 0;
  if (r >= 0) {
    // Pose a card waiting in the stack in its slot.
    ({ x, y, turn } = slotPose(stackSlot(r), g));
    // Stack the cards by distance from the top, with no ties at slot boundaries.
    z = Math.round(100 - 20 * r);
    if (r < 0.5) raise = lift * (1 - 2 * r);
    shade.style.opacity = Math.min(0.3, 0.12 * Math.min(r, DEEPEST)).toFixed(3);
  } else if (r > -1) {
    // Pose a card on its way from the top to the back of the stack, or back again.
    const p = -r;
    // Follow one smooth arc: a sine lift that peaks clear of the stack, plus an ease from the top's
    // place up into the previous card's peek.
    const arc = Math.sin(Math.PI * p);
    x = 0.04 * g.w * arc;
    y = -arcHeight(p, g);
    // Turn up to one degree with the arc, and ease in the peek's turn over the second half.
    turn = prevTurn(g.w) * smooth(0.5, 1, p) + arc;
    // Stack the card above the others on the way up and behind them on the way down, switching at the top of the arc.
    z = p < arcPeak(g) ? 200 : 35;
    raise = Math.max(lift * (p < 0.5 ? 1 : 0), Math.sin(Math.PI * p));
    // Leave the card unshaded along the way, as on top and in the peek.
    shade.style.opacity = '0';
  } else {
    // Pose the previous card peeking out above the stack, and slide the one before it down out of view.
    x = 0;
    y = -g.above * smooth(0, 1, 2 + r);
    // Ease the turn out as the card slides down, ending squarely behind the top card.
    turn = prevTurn(g.w) * smooth(0, 1, 2 + r);
    z = Math.round(30 + 10 * (r + 1));
    shade.style.opacity = '0';
  }
  if (r < 0) {
    // Turn cards above or behind the top card about their bottom-left corner.
    const a = (turn * Math.PI) / 180, vx = -g.w / 2, vy = 0.4 * g.h;
    x += vx - (vx * Math.cos(a) - vy * Math.sin(a));
    y += vy - (vx * Math.sin(a) + vy * Math.cos(a));
  }
  el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${turn.toFixed(3)}deg) scale(${(1 + 0.02 * raise).toFixed(4)})`;
  el.style.zIndex = String(z);
  el.style.opacity = '1';
  // Show a card's peek once it is nearly tucked behind the stack: one line of term, from its back face in Flash Cards.
  el.classList.toggle('tucked', r < -0.75);
  lifted.style.opacity = clamp(raise, 0, 1).toFixed(3);
  wing.style.opacity = '0';
  wing.style.pointerEvents = r >= 0.9 || r <= -0.9 ? '' : 'none';
  // Show the next card's term near its bottom-left corner while it sits in that slot, fading it as the card moves on.
  const note = el.querySelector<HTMLElement>('.deck-note')!;
  const shown = r <= 1 ? smooth(0, 1, r) : 1 - smooth(1, 2, r);
  note.style.opacity = shown.toFixed(3);
}

/** Step the springs once per frame until the deck settles. */
function tick(now: number) {
  frame = 0;
  let dt = Math.min(0.05, (now - (last || now)) / 1000);
  last = now;
  while (dt > 0) {
    const h = Math.min(dt, 1 / 240);
    dt -= h;
    if (!dragging) {
      const sp = spring();
      vel += ((-sp.k * (pos - target) - sp.c * vel) / sp.m) * h;
      pos += vel * h;
    }
    liftVel += (-LIFT.k * (lift - liftTarget) - LIFT.c * liftVel) * h;
    lift += liftVel * h;
  }
  const still = !dragging && Math.abs(pos - target) < 0.0005 && Math.abs(vel) < 0.005 && Math.abs(lift - liftTarget) < 0.002 && Math.abs(liftVel) < 0.01;
  if (still) { pos = target; vel = 0; lift = liftTarget; liftVel = 0; }
  render();
  dialog?.toggleAttribute('data-settled', still);
  if (!still) frame = requestAnimationFrame(tick);
  else last = 0;
}

function run() {
  dialog?.removeAttribute('data-settled');
  // Start the clock now, so the first frame already moves the deck.
  if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
}

/** Set which card is in hand and update the address, the title and focus. */
function hand(k: number) {
  if (k === at) return;
  at = k;
  history.replaceState({ ...history.state, miaCard: { base: baseHref, slug: items[at].slug, direct } satisfies ViewState }, '', items[at].href + suffix);
  render();
  setActive();
  focusCard();
  prefetch();
}

/** Move the deck to card `k`, keeping the spring's current position and speed. */
function moveTo(k: number) {
  if (k < 0 || k >= items.length) return;
  target = k;
  if (!motion()) {
    pos = k;
    vel = 0;
    hand(k);
    const el = active();
    el?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
    dialog?.toggleAttribute('data-settled', true);
    return;
  }
  hand(k);
  run();
}

/** Push past the first or last card and let the spring pull back. */
function bounce(dir: number) {
  if (!motion()) return;
  vel += dir * 2.2;
  run();
}

/** Page one card forward (1) or back (-1) from the target, bouncing at either end. */
function step(dir: number) {
  const k = target + dir;
  if (k < 0 || k >= items.length) bounce(dir);
  else moveTo(k);
}

/**
 * Move the deck with the finger: horizontal drags in Carousel, leaving other drags to scroll; in
 * Shuffle, drags in any direction, where up or left lifts the top card along its arc and down or
 * right brings the previous card back.
 */
function swipe(stage: HTMLElement) {
  let id = -1, x0 = 0, y0 = 0, start = 0, base = 0, moved = false, axis: 'x' | 'y' = 'x';
  let samples: { t: number; v: number }[] = [];
  const atEnd = (dir: number) => (dir > 0 ? base >= items.length - 1 : base <= 0);
  // Distance along the drag axis, with forward (the next card) positive.
  const along = (dx: number, dy: number) => (axis === 'y' ? -dy : -dx);
  // Shuffle: the card follows the finger along its arc. Dragging up by d lifts the top card to height d; dragging
  // down by d raises the tucked card d above its peek. Offsets are deck positions relative to `base`.
  const shuffleOffset = (amount: number, g: ReturnType<typeof geometry>) => {
    const peak = arcPeak(g), top = 0.99 * arcHeight(peak, g);
    if (amount >= 0) return arcAt(Math.min(amount, top), 0, peak, g);
    return arcAt(Math.min(g.above - amount, top), peak, 1, g) - 1;
  };
  const shuffleAmount = (offset: number, g: ReturnType<typeof geometry>) => (offset >= 0 ? arcHeight(offset, g) : -(arcHeight(1 + offset, g) - g.above));
  stage.addEventListener('pointerdown', (e) => {
    // Start each press fresh: a touch drag ends without a click, so clear the flag from it.
    moved = false;
    if ((e.pointerType === 'mouse' && e.button !== 0) || !motion()) return;
    if ((e.target as HTMLElement).closest('.deck-card:not(.active) .wing')) return;
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY; samples = [];
  });
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    const shuffle = cardMotion === 'shuffle';
    if (!dragging) {
      if (Math.hypot(mx, my) < 10) return;
      const flat = Math.abs(my) < 0.5 * Math.abs(mx);
      if (!shuffle && !flat) { id = -1; return; }
      stage.setPointerCapture(id);
      // Take hold of the deck where it is, moving or not.
      dragging = true;
      axis = shuffle && Math.abs(my) > Math.abs(mx) ? 'y' : 'x';
      base = Math.round(pos);
      const g = geometry();
      start = shuffle ? shuffleAmount(pos - base, g) : (pos - base) * g.reach;
      x0 = e.clientX; y0 = e.clientY;
      liftTarget = 1;
      run();
    }
    moved = true;
    const g = geometry();
    let amount = start + along(e.clientX - x0, e.clientY - y0);
    samples.push({ t: e.timeStamp, v: amount });
    while (samples.length > 2 && e.timeStamp - samples[0].t > 100) samples.shift();
    const dir = amount > 0 ? 1 : -1;
    if (atEnd(dir)) amount = rubber(amount, g.w * 0.25);
    // Stop Shuffle drags at the top of the lift and let the spring finish the tuck.
    pos = base + (shuffle ? shuffleOffset(amount, g) : amount / g.reach);
    vel = 0;
    render();
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    if (!dragging) return;
    dragging = false;
    liftTarget = 0;
    const g = geometry();
    const first = samples[0], lastS = samples[samples.length - 1];
    // Forward speed in pixels per millisecond, over the last 100 ms.
    const speed = first && lastS && lastS.t > first.t ? (lastS.v - first.v) / (lastS.t - first.t) : 0;
    const shuffle = cardMotion === 'shuffle';
    const amount = shuffle ? shuffleAmount(pos - base, g) : (pos - base) * g.reach;
    const dir = amount > 0 ? 1 : -1;
    const flick = Math.abs(speed) > 0.5 && Math.sign(speed) === dir;
    const far = Math.abs(amount) > (shuffle && axis === 'y' ? 0.4 * g.clear : 0.3 * g.w);
    // Convert finger speed to deck speed in cards per second.
    // Scale by the arc's local slope, which flattens toward the peak past its steep start.
    const slope = shuffle ? Math.max(0.25 * g.clear, Math.abs(shuffleAmount(pos - base + 0.01, g) - shuffleAmount(pos - base - 0.01, g)) / 0.02) : g.reach;
    vel = (speed * 1000) / slope;
    if ((flick || far) && !atEnd(dir)) moveTo(base + dir);
    else moveTo(base);
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  // Drop the click that ends a drag, so links under the finger don't open.
  stage.addEventListener('click', (e) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
  // Reduced Motion: page on a swipe without following the finger.
  let sx = 0, sy = 0, sid = -1;
  stage.addEventListener('pointerdown', (e) => { if (!motion()) { sid = e.pointerId; sx = e.clientX; sy = e.clientY; } });
  stage.addEventListener('pointerup', (e) => {
    if (motion() || e.pointerId !== sid) return;
    sid = -1;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dy) < Math.abs(dx)) step(dx < 0 ? 1 : -1);
  });
}

/** Fetch the cards around the card in hand ahead of time. */
function prefetch() {
  for (const k of [at - 2, at - 1, at + 1, at + 2, at + 3]) if (items[k]) fetchCard(items[k].href).catch(() => {});
}

/** Return the address suffix for a link: the shelf list, or the cabinet's search. */
function suffixFor(link: HTMLAnchorElement, query?: string) {
  if (link.closest('.ledger')) return '?from=shelf-list';
  const q = query ?? (link.closest('#cabinet') ? (document.getElementById('q') as HTMLInputElement | null)?.value.trim() ?? '' : '');
  return q ? `?q=${encodeURIComponent(q)}` : '';
}

/**
 * Open the viewer on a link. `push` adds a history entry for the card's address; `replay` reopens
 * one from history; `direct` opens a card whose address was loaded directly, with no added entry.
 */
let opens = 0;
async function open(link: HTMLAnchorElement, mode: 'push' | 'replay' | 'direct', query?: string) {
  const push = mode === 'push';
  const ticket = ++opens;
  const found = listFor(link);
  const list = found.includes(link) ? found : [link];
  const deckList = list.map((el) => ({ el, href: el.href, slug: slugOf(el.href) }));
  let card: HTMLElement;
  try {
    card = await fetchCard(link.href);
  } catch {
    if (ticket === opens) location.href = link.href;
    return;
  }
  // Open only the card asked for last, when two opens overlap.
  if (ticket !== opens) return;
  listed = deckList;
  // Random Order: deal a new order each time the viewer opens, starting from the card picked.
  const k = order(randomOn(), listed[list.indexOf(link)]);
  if (!dialog || !dialog.isConnected) dialog = build();
  baseTitle = document.title;
  if (mode !== 'replay') {
    direct = mode === 'direct';
    suffix = suffixFor(link, query);
    baseHref = location.href;
    const state = { ...history.state, miaCard: { base: baseHref, slug: items[k].slug, direct } satisfies ViewState };
    if (push) history.pushState(state, '', link.href + suffix);
    else history.replaceState(state, '', link.href + suffix);
  }
  const named = link.style.viewTransitionName;
  const show = () => {
    for (const el of deck.values()) el.remove();
    deck.clear();
    // Reduced Motion: keep a blank card under the deck, so a crossfade shows card on card.
    if (!slot().querySelector('.deck-blank')) slot().insertAdjacentHTML('afterbegin', '<div class="deck-blank" aria-hidden="true"><div class="deck-blank-card"></div></div>');
    at = k; pos = k; target = k; vel = 0; lift = 0; liftVel = 0; liftTarget = 0;
    cardEl(k, card);
    dialog!.showModal();
    footRoom();
    render();
    setActive();
    focusCard();
  };
  // Mark the viewer at rest once the opening motion ends.
  const ready = () => dialog?.toggleAttribute('data-settled', true);
  if (mode !== 'direct' && motion() && document.startViewTransition && named && named !== 'none') {
    const vt = document.startViewTransition(() => {
      link.style.viewTransitionName = 'none';
      show();
      // Hold the neighboring cards back while the picked card grows from its tab, then fade them in.
      dialog!.classList.add('opening');
      active()!.style.viewTransitionName = named;
    });
    vt.updateCallbackDone.catch(() => {});
    vt.ready.catch(() => {});
    vt.finished.catch(() => {}).finally(() => {
      active()?.style.removeProperty('view-transition-name');
      link.style.viewTransitionName = named;
      dialog?.classList.remove('opening');
      for (const el of deck.values()) if (el !== active()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
      ready();
    });
  } else {
    show();
    if (motion() && mode !== 'direct') dialog.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' }).finished.then(ready, ready);
    else ready();
  }
  prefetch();
}

/** Close through history when the viewer added an entry, so the address goes back too. */
function close() {
  const s = history.state?.miaCard as ViewState | undefined;
  if (s?.direct) {
    // Replace a directly loaded card's address with the page behind it.
    history.replaceState({ ...history.state, miaCard: undefined }, '', s.base);
    shut();
  } else if (s) history.back();
  else shut();
}

/** Hide the viewer and return focus to the current card's link, or follow a link from the card. */
function shut(animate = true) {
  if (!dialog?.open) return;
  if (frame) { cancelAnimationFrame(frame); frame = 0; }
  dragging = false;
  const link = items[at]?.el;
  const card = active();
  const named = link?.isConnected ? link.style.viewTransitionName : '';
  document.title = baseTitle;
  const done = () => {
    dialog!.close();
    // Clear the at-rest flag; it returns when a card opens.
    dialog!.removeAttribute('data-settled');
    slot().replaceChildren();
    deck.clear();
    if (link?.isConnected) link.focus({ preventScroll: false });
  };
  if (animate && !pending && motion() && document.startViewTransition && card && link && named && named !== 'none') {
    for (const [i, el] of deck) if (i !== at) el.style.viewTransitionName = 'none';
    link.style.viewTransitionName = 'none';
    card.style.viewTransitionName = named;
    const vt = document.startViewTransition(() => {
      card.style.removeProperty('view-transition-name');
      link.style.viewTransitionName = named;
      done();
    });
    vt.updateCallbackDone.catch(() => {});
    vt.ready.catch(() => {});
    vt.finished.catch(() => {});
  } else done();
  if (pending) {
    const href = pending;
    pending = '';
    navigate(href);
  }
}

/** Open the viewer for a link, from page scripts such as the cabinet's Enter key. */
export function openCard(link: HTMLAnchorElement) {
  open(link, 'push');
}

/** Take the pending direct load, if any. The cabinet calls this once its drawers are drawn. */
export function takeBoot(): Boot | null {
  try {
    const raw = sessionStorage.getItem(BOOT_KEY);
    sessionStorage.removeItem(BOOT_KEY);
    return raw ? (JSON.parse(raw) as Boot) : null;
  } catch {
    return null;
  }
}

/** Open a directly loaded card over the page behind it, keeping the card's address. */
export function openBoot(link: HTMLAnchorElement, boot: Boot) {
  open(link, 'direct', boot.q);
}

/** On a card page with JavaScript on, remember the card and replace the page with the cabinet or shelf list. */
function bootCard() {
  const stage = document.querySelector<HTMLElement>('.card-stage[data-slug]');
  if (!stage || !document.documentElement.classList.contains('card-boot')) return;
  const params = new URLSearchParams(location.search);
  const from = params.get('from') === 'shelf-list' ? 'shelf-list' : '';
  const q = from ? '' : (params.get('q') ?? '').trim();
  const boot: Boot = { slug: stage.dataset.slug!, ch: Number(stage.dataset.ch), q };
  try {
    sessionStorage.setItem(BOOT_KEY, JSON.stringify(boot));
    if (!from) sessionStorage.setItem('mia-q', q);
  } catch {
    document.documentElement.classList.remove('card-boot');
    return;
  }
  navigate(from ? `${BASE}shelf-list/` : BASE, { history: 'replace' });
}

if (typeof window !== 'undefined' && !(window as unknown as { miaViewer?: boolean }).miaViewer) {
  (window as unknown as { miaViewer?: boolean }).miaViewer = true;

  document.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button.reveal');
    if (!b) return;
    e.stopPropagation();
    setRevealed(b, b.getAttribute('aria-pressed') !== 'true');
  }, true);

  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>(OPENERS);
    if (!a || a.closest('dialog') || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    open(a, 'push');
  }, true);

  document.addEventListener('astro:page-load', () => {
    bootCard();
    // Open a direct load on the shelf list as soon as the page loads.
    if (document.getElementById('ledger')) {
      const boot = takeBoot();
      const link = boot && [...document.querySelectorAll<HTMLAnchorElement>('.ledger td.w a')].find((a) => slugOf(a.href) === boot.slug);
      if (boot && link) openBoot(link, boot);
    }
  });

  // Handle Back and Forward between viewer entries before the router can swap the page; Base.astro calls this from a popstate listener added ahead of the router's.
  (window as unknown as { miaPopState: (e: PopStateEvent) => void }).miaPopState = (e) => {
    const s = (e.state?.miaCard ?? null) as ViewState | null;
    if (dialog?.open) {
      if (location.href === baseHref) {
        e.stopImmediatePropagation();
        shut(!(e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition);
        return;
      }
      shut(false);
      return;
    }
    if (s && s.base === baseHref && dialog?.isConnected) {
      const link = [...document.querySelectorAll<HTMLAnchorElement>(OPENERS)].find((a) => slugOf(a.href) === s.slug);
      if (link) {
        e.stopImmediatePropagation();
        open(link, 'replay');
      }
    }
  };

  // Drop the viewer's state, and any open still waiting on its card, when the page changes.
  document.addEventListener('astro:before-swap', () => {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    opens++;
    dragging = false;
    dialog = null;
    items = [];
    at = -1;
    deck.clear();
  });
}
