import { normalizeIsbn, prettyIsbn } from './isbn.js';
import { lookupIsbn, findCovers } from './lookup.js';
import { startScanner, stopScanner, scanImageFile } from './scanner.js';
import { syncConfigured, startSync } from './sync.js';
import { retailPrice, searchBooks } from './lookup.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- storage ----------
const KEY = 'bookshelf.books.v1';
const PREFS = 'bookshelf.prefs.v1';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let books = load(KEY, []);
// Every entry has its own id. The first copy of a book uses its ISBN; further copies of the same ISBN get "<isbn>~2", "~3"…
const needIds = books.some(b => !b.id);
books.forEach(b => { b.id ??= b.isbn; });
if (needIds) { try { localStorage.setItem(KEY, JSON.stringify(books)); } catch {} }
const copiesOf = isbn => books.filter(b => b.isbn === isbn).sort((a, b) => a.added - b.added);
const newId = isbn => { let n = 1, id = isbn; while (books.some(b => b.id === id)) id = `${isbn}~${++n}`; return id; };
const prefs = Object.assign({ sort: 'author', view: 'spines' }, load(PREFS, {}));
// For sync: every book carries `updated`, the time it last changed on any device, and the device remembers which books
// it removed and when. save() works both out by comparing each book with how it looked at the last save.
const DELETED = 'bookshelf.deleted.v1';
let deleted = load(DELETED, {});
const sigOf = b => { const { updated, ...rest } = b; return JSON.stringify(rest); };
const shadow = new Map(books.map(b => [b.id, sigOf(b)]));
let sync = null; // set once Firebase is connected
/** Saves the library. `fromSync` is true when the change came from another device, so it isn't stamped or sent back. */
function save(fromSync = false) {
  const now = Date.now(), seen = new Set();
  for (const b of books) {
    seen.add(b.id);
    const s = sigOf(b);
    if (shadow.get(b.id) === s) continue;
    if (!fromSync) { b.updated = now; delete deleted[b.id]; }
    shadow.set(b.id, s);
  }
  for (const id of [...shadow.keys()]) {
    if (seen.has(id)) continue;
    shadow.delete(id);
    if (!fromSync && !id.startsWith('test-')) deleted[id] = now;
  }
  try { localStorage.setItem(KEY, JSON.stringify(books)); localStorage.setItem(DELETED, JSON.stringify(deleted)); }
  catch { toast('Could not save — storage is full or blocked.'); }
  if (!fromSync) sync?.localChanged();
}
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch {} };
// Shelves are arranged by author, then series, unless another order is chosen. (One-time switch for libraries saved before this.)
if (!prefs.byAuthor) { prefs.sort = 'author'; prefs.byAuthor = 1; savePrefs(); }

// ---------- spine look ----------
const CLOTH = ['#7a1f2b', '#1f3a5f', '#2f5d50', '#c08a2e', '#4b2e5a', '#8c3b1e', '#25343f', '#5a6b2f',
  '#a23e48', '#2b4c7e', '#3d3a36', '#b5651d', '#0f5257', '#6b2d5c', '#d9c9a3', '#9a2617'];
const hash = s => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return h >>> 0;
};
const lum = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
function spineStyle(b) {
  const h = hash(b.id || b.isbn);
  const bg = /^#[0-9a-f]{6}$/.test(b.color || '') ? b.color : CLOTH[h % CLOTH.length]; // the cover's main colour when known
  const ink = lum(bg) > 0.5 ? '#1d1712' : '#f6efe2';
  const height = 150 + (h % 7) * 9;                         // 150–204px
  const width = Math.max(26, Math.min(58, 18 + (b.pages || 250) / 14));
  const band = (h >> 4) % 3;                                  // decorative band style
  return { bg, ink, height, width, band };
}

// ---------- spine colour from the front cover ----------
/** Main colour of an image as #rrggbb, or null when the image can't be loaded or read (no cross-origin permission). */
function coverColor(url) {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const w = 30, h = 45;
        const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const px = ctx.getImageData(0, 0, w, h).data;
        // Group pixels into coarse colour buckets and average the fullest one.
        const buckets = new Map();
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 128) continue;
          const key = (px[i] >> 5) << 6 | (px[i + 1] >> 5) << 3 | (px[i + 2] >> 5);
          const k = buckets.get(key) || buckets.set(key, [0, 0, 0, 0]).get(key);
          k[0]++; k[1] += px[i]; k[2] += px[i + 1]; k[3] += px[i + 2];
        }
        const top = [...buckets.values()].sort((a, b) => b[0] - a[0])[0];
        if (!top) return resolve(null);
        resolve('#' + [1, 2, 3].map(i => Math.round(top[i] / top[0]).toString(16).padStart(2, '0')).join(''));
      } catch { resolve(null); }
    };
    img.src = url;
  });
}

const colorTried = new Set(); // per visit, so a book that failed offline is tried again next time
async function ensureColors() {
  for (const b of books) {
    if (b.color || colorTried.has(b.id)) continue;
    colorTried.add(b.id);
    if (b.cover) Object.assign(new Image(), { referrerPolicy: 'no-referrer', src: b.cover }); // warm the cover for the fly-out
    // The book's own cover first, then Open Library's cover for the ISBN, which allows cross-origin reads.
    const urls = [b.cover, /^97[89]\d{10}$/.test(b.isbn) && navigator.onLine !== false
      ? `https://covers.openlibrary.org/b/isbn/${b.isbn}-M.jpg?default=false` : ''].filter(Boolean);
    for (const url of urls) {
      const color = await coverColor(url);
      if (!color) continue;
      b.color = color;
      save();
      const s = spineStyle(b);
      document.querySelectorAll(`.book[data-isbn="${b.id}"], .book[data-isbn="${b.id}"] .fake`).forEach(el => {
        el.style.setProperty('--bg', s.bg);
        el.style.setProperty('--ink', s.ink);
      });
      break;
    }
  }
}

const lastName = b => (b.authors?.[0] || '').trim().split(/\s+/).pop()?.toLowerCase() || '\uffff';

// ---------- rendering ----------
const shelf = $('#shelf');
function visibleBooks() {
  const q = $('#search').value.trim().toLowerCase();
  let list = books.filter(b => !q || [b.title, b.subtitle, b.isbn, ...(b.authors || [])].join(' ').toLowerCase().includes(q));
  const by = {
    added: (a, b) => b.added - a.added,
    title: (a, b) => a.title.localeCompare(b.title),
    // one author's books together; within an author, each series together in reading order, then the standalone books
    author: (a, b) => lastName(a).localeCompare(lastName(b)) || (a.authors?.[0] || '').localeCompare(b.authors?.[0] || '')
      || !a.series - !b.series || (a.series || '').localeCompare(b.series || '', undefined, { sensitivity: 'base' })
      || (a.seriesNo || 1e9) - (b.seriesNo || 1e9) || (a.year || '9999').localeCompare(b.year || '9999')
      || a.title.localeCompare(b.title) || a.added - b.added,
    year: (a, b) => (a.year || '9999').localeCompare(b.year || '9999'),
    rating: (a, b) => (b.rating || 0) - (a.rating || 0) || a.title.localeCompare(b.title),
  }[prefs.sort];
  return list.sort(by);
}

function spineHtml(b) {
  const s = spineStyle(b);
  const author = b.authors?.[0] || '';
  return `<button class="book spine band${s.band}${isMarked(b) ? ' first' : ''}" data-isbn="${esc(b.id)}"
      style="--bg:${s.bg};--ink:${s.ink};--h:${s.height}px;--w:${shelfWidth.get(b.id) ?? s.width}px"
      aria-label="${esc(b.title)}${author ? ' by ' + esc(author) : ''}">
      <span class="t">${esc(b.title)}</span>
      ${author ? `<span class="a">${esc(lastName(b) === '\uffff' ? author : author.split(/\s+/).pop())}</span>` : ''}
    </button>`;
}

function coverHtml(b) {
  const s = spineStyle(b);
  const author = b.authors?.[0] || '';
  const fallback = `<span class="fake" style="--bg:${s.bg};--ink:${s.ink}"><b>${esc(b.title)}</b><i>${esc(author)}</i></span>`;
  return `<button class="book cover" data-isbn="${esc(b.id)}" aria-label="${esc(b.title)}${author ? ' by ' + esc(author) : ''}">
      ${b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}${fallback}
    </button>`;
}

// ---------- bookcases ----------
// The first nine bookcases are the ones in Madison's loft: three tall Billys (six shelves) and a short one (three shelves)
// on the north wall, then five short ones on the east wall. Books fill them in that order, shelf by shelf; any overflow
// goes into further tall cases to the right.
const ROWS = 6;
const LOFT_CASES = [6, 6, 6, 3, 3, 3, 3, 3, 3];
const LOFT_NAMES = ['North wall · tall 1', 'North wall · tall 2', 'North wall · tall 3', 'North wall · short',
  'East wall · 1', 'East wall · 2', 'East wall · 3', 'East wall · 4', 'East wall · 5'];
const rowsIn = c => LOFT_CASES[c] ?? ROWS;
/** Deals shelf rows out to bookcases; `min` is how many cases to show even when some are empty. */
function splitCases(rows, min = 1) {
  const out = [];
  for (let i = 0; i < rows.length || out.length < min; i += rowsIn(out.length - 1)) out.push(rows.slice(i, i + rowsIn(out.length)));
  return out;
}
let atHome = true; // the app opens on the picture of the loft; tapping a bookcase there opens its shelves
// Shelf ornaments: [name, width in px]. They turn up singly or in little groups of two or three.
const DECOR = [['crystal', 52], ['candle', 42], ['potion', 40], ['skull', 44], ['hourglass', 38], ['rose', 36], ['crown', 50],
  ['orb', 46], ['dagger', 22], ['chalice', 34], ['raven', 50], ['scrolls', 56], ['tomes', 62]];
const FLOOR_PROPS = ['tomes', 'lantern', 'chest'];
/** A repeatable stream of random numbers (0–1) for a seed, so "random" things stay put between visits. */
function rng(seed) {
  let a = hash(seed);
  return () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function metrics() {
  const small = matchMedia('(max-width: 600px)').matches;
  const avail = ($('main').clientWidth || innerWidth) - 32; // main's width: the shelf itself may be zoomed out
  const caseW = Math.max(240, avail < 560 ? avail : 380);   // a phone shows one case at a time
  const inner = caseW - (small ? 22 + 16 : 32 + 28);        // minus the side panels and the shelf's own padding
  return { caseW, inner };
}

// How a shelf is filled (spines view). Every shelf holds BOOKS_MIN–BOOKS_MAX books, whatever else stands on it:
//   books × thickness + ornaments + gaps = shelf width
// so the thickness is what gives: thickness = (width − ornaments − GAP × (things − 1)) ÷ books, kept within SPINE_MIN–SPINE_MAX.
// A book's page count still decides how thick it is next to its neighbours; the whole shelf is then scaled to fit.
const BOOKS_MIN = 6, BOOKS_MAX = 8;   // books on a full shelf
const SPINE_MIN = 28, SPINE_MAX = 58; // px: thinner than 28 and the title no longer reads
const SPINE_COMFY = 32;               // px: the average thickness a shelf aims to stay above
const GAP = 3;                        // px between neighbours
const DECOR_SHELVES = 0.4;            // share of shelves that carry ornaments
const DECOR_MAX = 110;                // px of ornaments on one shelf, at most
const shelfWidth = new Map();         // book id -> spine thickness on its shelf, set by layout()

/** Places books (and the odd ornament) on shelves of the current width. Rows hold books or { decor }. */
function layout(list, view = prefs.view, withDecor = true) {
  const { caseW, inner } = metrics();
  const rows = [];
  if (view === 'covers') { // covers are all one size: simply as many as fit
    let used = 0;
    for (const b of list) {
      if (!rows.length || used + 96 > inner - 1) { rows.push([]); used = 0; }
      rows.at(-1).push(b);
      used += 96 + 10;
    }
    return { rows: rows.length ? rows : [[]], inner, caseW };
  }
  shelfWidth.clear();
  let lastDecor = '';
  for (let i = 0; i < list.length;) {
    const r = rng('shelf~' + list[i].id); // tied to the shelf's first book, so a shelf looks the same on every visit
    // 1. ornaments: one or two, never more than leaves room for BOOKS_MIN books at SPINE_MIN
    const decor = [];
    if (withDecor && r() < DECOR_SHELVES) {
      const want = r() < .6 ? 1 : 2;
      const budget = Math.min(DECOR_MAX, inner - BOOKS_MIN * SPINE_MIN - GAP * (BOOKS_MIN + want - 1));
      let sum = 0;
      for (let tries = 0; decor.length < want && tries < 12; tries++) {
        const [name, w] = DECOR[Math.floor(r() * DECOR.length)];
        const width = Math.round(w * (.85 + r() * .3));
        if (name === lastDecor || decor.some(d => d.decor === name) || sum + width > budget) continue;
        decor.push({ decor: name, width, flip: r() < .5 });
        sum += width;
        lastDecor = name;
      }
    }
    const dSum = decor.reduce((t, d) => t + d.width, 0);
    const slack = 1 - r() * .04; // a shelf is 96–100% full
    const room = n => (inner - dSum - GAP * (n + decor.length - 1)) * slack;
    // 2. how many books: any count in range that leaves each book a comfortable thickness; ornaments take room, so they mean fewer books
    const left = list.length - i;
    const fits = lo => Array.from({ length: BOOKS_MAX - BOOKS_MIN + 1 }, (_, k) => BOOKS_MIN + k)
      .filter(k => k <= left && room(k) / k >= lo && room(k) / k <= SPINE_MAX);
    const choices = fits(SPINE_COMFY).length ? fits(SPINE_COMFY) : fits(SPINE_MIN);
    const n = choices.length ? choices[Math.floor(r() * choices.length)] : Math.min(left, BOOKS_MIN);
    // 3. thickness: natural proportions, scaled to fill the room; any that hit a limit stay there and the rest take up the difference
    const take = list.slice(i, i + n), natural = take.map(b => spineStyle(b).width), widths = [...natural];
    const space = room(n);
    if (n >= BOOKS_MIN) { // the last, part-filled shelf keeps natural thicknesses
      const pinned = natural.map(() => false);
      for (let pass = 0; pass < 5; pass++) {
        const held = widths.reduce((t, w, j) => t + (pinned[j] ? w : 0), 0), loose = natural.reduce((t, w, j) => t + (pinned[j] ? 0 : w), 0);
        if (!loose) break;
        const k = (space - held) / loose;
        let changed = false;
        natural.forEach((w, j) => {
          if (pinned[j]) return;
          const v = w * k;
          widths[j] = Math.max(SPINE_MIN, Math.min(SPINE_MAX, v));
          if (widths[j] !== v) { pinned[j] = true; changed = true; }
        });
        if (!changed) break;
      }
    }
    const over = Math.max(1, widths.reduce((t, w) => t + w, 0) / space); // never wider than the shelf
    take.forEach((b, j) => shelfWidth.set(b.id, Math.floor(widths[j] / over * 10) / 10));
    // 4. stand the ornaments among the books
    const row = [...take];
    for (const d of decor) row.splice(1 + Math.floor(r() * row.length), 0, d);
    rows.push(row);
    i += n;
  }
  return { rows: rows.length ? rows : [[]], inner, caseW };
}

function caseHtml(rows, i) {
  const item = prefs.view === 'covers' ? coverHtml : spineHtml;
  const row = r => `<div class="shelf-row">${(r || []).map(x => x.decor
    ? `<span class="decor ${x.decor}${x.flip ? ' flip' : ''}" style="width:${x.width}px" aria-hidden="true"><img src="art/decor-${x.decor}.svg" alt=""></span>`
    : item(x)).join('')}</div>`;
  const pr = rng('floor~' + i), prop = FLOOR_PROPS[(i + Math.floor(pr() * 2)) % FLOOR_PROPS.length];
  return `<div class="case${i % 2 ? ' alt' : ''}${rowsIn(i) < ROWS ? ' short' : ''}">
      <img class="plant pothos" src="art/pothos.svg" alt="" aria-hidden="true">
      <div class="glow" aria-hidden="true"></div>
      <img class="plant candles" src="art/candles.svg" alt="" aria-hidden="true">
      <div class="shelf" style="--rows:${rowsIn(i)}">${Array.from({ length: rowsIn(i) }, (_, r) => row(rows[r])).join('')}</div>
      <img class="prop prop-${prop} ${pr() < .5 ? 'l' : 'r'}" src="art/floor-${prop}.svg" alt="" aria-hidden="true">
    </div>`;
}

const cases = () => [...shelf.querySelectorAll('.case')];
function currentCase() {
  const mid = shelf.scrollLeft + shelf.clientWidth / 2;
  let best = 0, dist = Infinity;
  cases().forEach((c, i) => { const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (d < dist) { dist = d; best = i; } });
  return best;
}
function goToCase(i, smooth = true) {
  const c = cases()[i];
  if (c) shelf.scrollTo({ left: c.offsetLeft - (shelf.clientWidth - c.offsetWidth) / 2, behavior: smooth ? 'smooth' : 'instant' });
}
/** The runner rug lies in front of all the cases, from the first to the last. */
function placeRug() {
  const cs = cases(), rug = shelf.querySelector('.rug');
  if (!rug || !cs.length) return;
  const left = cs[0].offsetLeft + 26, right = cs.at(-1).offsetLeft + cs.at(-1).offsetWidth - 26;
  rug.style.left = `${left}px`;
  rug.style.width = `${right - left}px`;
}
let overview = false; // zoomed out to see every bookcase at once
function updatePager() {
  const n = cases().length, i = currentCase();
  if (overview && n < 2) setOverview(false);
  $('#pager').hidden = !overview && (n < 2 || shelf.scrollWidth <= shelf.clientWidth + 2); // hidden when every case is in view
  $('#pagerText').innerHTML = overview ? 'Tap a bookcase to open it' : `Bookcase ${i + 1} of ${n}${LOFT_NAMES[i] ? `<small>${LOFT_NAMES[i]}</small>` : ''}`;
  $('#prevCase').hidden = $('#nextCase').hidden = overview;
  $('#prevCase').disabled = i === 0;
  $('#nextCase').disabled = i === n - 1;
  $('#zoomBtn').textContent = overview ? 'Zoom in' : 'Zoom out';
  $('#zoomBtn').setAttribute('aria-pressed', overview);
}
function setOverview(on, openCase = 0) {
  overview = on;
  render();
  if (!on) goToCase(openCase, false);
}

// ---------- the register: a ledger of every book, filtered by author or type ----------
const T_GENRES = ['Dark fantasy', 'Romantasy', 'Epic fantasy', 'Gothic', 'Fae', 'Mythic retelling'];
/** A book's genre: what was typed in, else the first subject the lookup gave, else (test books) an invented one. */
const genreOf = b => b.genre ?? (b.subjects?.[0] || (b.test ? T_GENRES[hash('g' + b.isbn) % T_GENRES.length] : ''));
const REG_FLAGS = { firstEdition: 'First edition', firstPrint: 'First printing', sprayedEdges: 'Sprayed edges', specialEdition: 'Special edition', signed: 'Signed', read: 'Read' };
const reg = { author: '', type: '' }; // current filters; type is "g:<genre>" or "f:<flag>"
// Selecting several books in the list, to remove them together. `picked` holds book ids; `shown` is what the list shows now.
let picking = false, shown = [];
const picked = new Set();
function paintPick() {
  for (const id of [...picked]) if (!books.some(b => b.id === id)) picked.delete(id);
  document.body.classList.toggle('picking', picking);
  $('#pickBar').hidden = !picking;
  $('#regSelect').textContent = picking ? 'Done' : 'Select';
  $('#regSelect').setAttribute('aria-pressed', picking);
  const n = picked.size, btn = $('#pickRemove');
  $('#pickCount').textContent = `${n} selected`;
  $('#pickAll').textContent = shown.length && shown.every(b => picked.has(b.id)) ? 'Select none' : 'Select all';
  delete btn.dataset.armed;
  btn.disabled = !n;
  btn.textContent = n ? `Remove ${n} book${n === 1 ? '' : 's'}` : 'Remove';
  for (const row of document.querySelectorAll('.reg-row')) row.setAttribute('aria-pressed', picked.has(row.dataset.isbn));
}
function setPicking(on) { picking = on; if (!on) picked.clear(); render(); }
function renderRegister(list) {
  const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const authors = [...new Set(books.flatMap(b => b.authors || []))].sort((a, b) => a.localeCompare(b));
  const genres = [...new Set(books.map(genreOf).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (reg.author && !authors.includes(reg.author)) reg.author = '';
  if (reg.type.startsWith('g:') && !genres.includes(reg.type.slice(2))) reg.type = '';
  $('#regAuthor').innerHTML = opt('', 'All authors', reg.author) + authors.map(a => opt(a, a, reg.author)).join('');
  $('#regType').innerHTML = opt('', 'All types', reg.type)
    + `<optgroup label="Genre">${genres.map(g => opt('g:' + g, g, reg.type)).join('')}</optgroup>`
    + `<optgroup label="Edition">${Object.entries(REG_FLAGS).map(([k, l]) => opt('f:' + k, l, reg.type)).join('')}</optgroup>`;
  const rows = list.filter(b => (!reg.author || b.authors?.includes(reg.author))
    && (!reg.type || (reg.type[0] === 'g' ? genreOf(b) === reg.type.slice(2) : b[reg.type.slice(2)])));
  $('#regCount').textContent = rows.length === books.length ? `${rows.length} book${rows.length === 1 ? '' : 's'}` : `${rows.length} of ${books.length} books`;
  shown = rows;
  $('#regList').innerHTML = rows.length ? rows.map((b, i) => {
    const mine = copiesOf(b.isbn);
    const flags = [b.series ? `${b.series}${b.seriesNo ? ` #${b.seriesNo}` : ''}` : '', mine.length > 1 ? `Copy ${mine.indexOf(b) + 1} of ${mine.length}` : '', ...Object.entries(REG_FLAGS).filter(([k]) => b[k]).map(([, l]) => l)]
      .filter(Boolean).join(' · ');
    return `<li><button class="reg-row" type="button" data-isbn="${esc(b.id)}">
      <span class="no">${picking ? '<span class="tick" aria-hidden="true"></span>' : i + 1}</span>
      <span class="ti"><span class="sw" style="background:${spineStyle(b).bg}"></span><span><b>${esc(b.title)}</b>${flags ? `<span class="fl">${esc(flags)}</span>` : ''}</span></span>
      <span class="meta"><span>${esc(b.authors?.join(', ') || '')}</span><span>${esc(b.year || '')}</span><span>${esc(genreOf(b))}</span></span>
      <span class="ra${b.rating ? '' : ' none'}">${b.rating ? '★ ' + b.rating : '—'}</span>
    </button></li>`;
  }).join('') : '<li class="reg-empty">No books match these filters.</li>';
  paintPick();
}

let laidOutFor = '';
function render() {
  if (picking && (atHome || prefs.view !== 'register' || !books.length)) { picking = false; picked.clear(); paintPick(); } // selecting belongs to the list
  const list = visibleBooks();
  const home = atHome && books.length > 0;
  $('#loft').hidden = !home;
  document.body.classList.toggle('home', home);
  if (home) { // the loft: the picture of the room, each bookcase a button
    overview = false;
    $('#register').hidden = shelf.hidden = $('#pager').hidden = $('#empty').hidden = true;
    shelf.innerHTML = '';
    const perCase = splitCases(layout(list, 'spines').rows, LOFT_CASES.length).map(rows => rows.flat().filter(x => !x.decor).length);
    $('#loft').querySelectorAll('[data-case]').forEach(a => {
      const c = +a.dataset.case, k = perCase[c] || 0, label = `${LOFT_NAMES[c].replace(' · ', ', ')}: ${k} book${k === 1 ? '' : 's'}`;
      a.setAttribute('aria-label', label);
      a.querySelector('title').textContent = label;
    });
    const n = books.length;
    $('#count').innerHTML = `<b>${n}</b> book${n === 1 ? '' : 's'}<span class="more"> in the loft</span>`;
    $('#sort').value = prefs.sort;
    for (const id of ['#viewSpines', '#viewCovers', '#viewRegister']) $(id).setAttribute('aria-pressed', false);
    $('#unfillBtn').hidden = !books.some(b => b.test);
    return;
  }
  const isReg = prefs.view === 'register';
  $('#register').hidden = !isReg || !books.length;
  shelf.hidden = isReg;
  $('#viewRegister').setAttribute('aria-pressed', isReg);
  if (isReg) {
    overview = false;
    renderRegister(list);
    shelf.innerHTML = '';
    $('#pager').hidden = true;
    const n = books.length;
    $('#count').innerHTML = `<b>${n}</b> book${n === 1 ? '' : 's'}<span class="more"> in the list</span>`;
    $('#empty').hidden = n > 0;
    $('#sort').value = prefs.sort;
    $('#viewSpines').setAttribute('aria-pressed', false);
    $('#viewCovers').setAttribute('aria-pressed', false);
    $('#unfillBtn').hidden = !books.some(b => b.test);
    return;
  }
  const { rows, caseW, inner } = layout(list, prefs.view, !$('#search').value.trim());
  const caseRows = splitCases(rows, $('#search').value.trim() ? 1 : LOFT_CASES.length);
  const nCases = caseRows.length;
  laidOutFor = `${caseW}/${inner}`;
  shelf.style.setProperty('--case-w', `${caseW}px`);
  shelf.className = `cases ${prefs.view}${overview ? ' overview' : ''}`;
  if (overview) { // shrink the cases so up to three (phone) or six fit across
    const per = Math.min(nCases, matchMedia('(max-width: 600px)').matches ? 3 : 6);
    const avail = $('main').clientWidth - 32;
    shelf.style.setProperty('--z', Math.min(1, (avail - 14 * (per - 1) - 8) / (per * caseW)).toFixed(4));
  }
  shelf.innerHTML = '<i class="rug" aria-hidden="true"></i>'
    + caseRows.map(caseHtml).join('');
  placeRug();
  shelf.querySelectorAll('.cover img').forEach(img => {
    const ok = () => img.naturalWidth > 2 ? img.parentElement.classList.add('has-img') : img.remove();
    img.complete ? ok() : (img.onload = ok, img.onerror = () => img.remove());
  });
  const n = books.length;
  $('#count').innerHTML = n === list.length
    ? `<b>${n}</b> book${n === 1 ? '' : 's'}${nCases > 1 ? `<span class="more"> · ${nCases} bookcases</span>` : '<span class="more"> on the shelf</span>'}`
    : `<b>${list.length}</b> of ${n} books`;
  $('#empty').hidden = n > 0;
  if (n > 0 && list.length === 0) shelf.innerHTML = `<p class="nomatch">No books match “${esc($('#search').value)}”.</p>`;
  $('#sort').value = prefs.sort;
  $('#viewSpines').setAttribute('aria-pressed', prefs.view === 'spines');
  $('#viewCovers').setAttribute('aria-pressed', prefs.view === 'covers');
  $('#unfillBtn').hidden = !books.some(b => b.test);
  updatePager();
  ensureColors();
}

// ---------- test books: invented titles for trying out the layout ----------
const T_A = ['Court', 'Crown', 'Blade', 'Song', 'Curse', 'House', 'Daughter', 'Heir', 'Oath', 'Throne', 'Keeper', 'Veil', 'Tower', 'Queen'];
const T_B = ['Ash', 'Thorns', 'Embers', 'Frost', 'Shadow', 'Bone', 'Ruin', 'Nightfall', 'Salt', 'Iron', 'Ravens', 'Smoke', 'Wolves', 'Starfire', 'the Drowned Moon', 'the Hollow King'];
const T_FIRST = ['Elowen', 'Maren', 'Isolde', 'Cassia', 'Rhiannon', 'Thea', 'Sable', 'Wren', 'Odette', 'Lyra', 'Brannoch', 'Corin'];
const T_LAST = ['Vale', 'Ashdown', 'Marrow', 'Thornwood', 'Blackmere', 'Hollis', 'Devereaux', 'Storme', 'Wyndham', 'Crane', 'Larkspur', 'Nightingale'];
const T_COLORS = ['#5b1220', '#1f3b4d', '#2e1f47', '#16382f', '#3a2a1c', '#14181c', '#7a5c1e', '#4a1638', '#243a5e', '#6b2414',
  '#2a2d33', '#0f3d3e', '#8d7f63', '#3d0f14', '#1b2b24', '#4d3a5c'];
function makeTestBook(i) {
  const h = hash('test' + i), pick = (a, shift) => a[(h >>> shift) % a.length];
  return {
    isbn: `test-${String(i).padStart(4, '0')}`, id: `test-${String(i).padStart(4, '0')}`, test: true,
    title: `${(h >>> 3) % 3 ? (/^[AEIOU]/.test(pick(T_A, 4)) ? 'An ' : 'A ') : 'The '}${pick(T_A, 4)} of ${pick(T_B, 9)}`, subtitle: '',
    authors: [`${T_FIRST[(h >>> 13) % 9]} ${T_LAST[(h >>> 13) % 9]}`], publisher: '', year: String(1998 + (h >>> 7) % 28),
    series: (h >>> 20) % 4 ? `The ${T_B[((h >>> 13) % 9 * 2 + (h >>> 24) % 2) % T_B.length].replace(/^the /, '')} ${(h >>> 24) % 2 ? 'Cycle' : 'Chronicles'}` : '',
    pages: 180 + (h >>> 11) % 600, cover: '', color: pick(T_COLORS, 22), description: '', subjects: [], link: '',
    synopsis: 'A test book: a placeholder for trying out the shelves.', rating: (h >>> 2) % 4 ? 0 : 2.5 + ((h >>> 15) % 6) / 2,
    genre: pick(T_GENRES, 26), coversChecked: true, added: Date.now() - 100000 - i,
  };
}
/** Adds test books until the shelves on this screen are `fill` bookcases full. */
function fillTestBooks(fill = 2.5) {
  const need = Math.ceil(fill * ROWS); // shelves to fill
  let i = books.reduce((m, b) => b.test ? Math.max(m, +b.isbn.slice(5) || 0) : m, 0), added = 0;
  const done = () => {
    const { rows } = layout(visibleBooks(), 'spines');
    return rows.length > need || (rows.length === need && rows.at(-1).filter(x => !x.decor).length >= BOOKS_MIN);
  };
  while (!done() && added < 800) {
    const t = makeTestBook(++i);
    if (t.series) t.seriesNo = books.filter(b => b.series === t.series).length + 1; // numbered in the order they are made
    books.push(t);
    added++;
  }
  save();
  render();
  goToCase(0, false);
  if (added) toast(`Added ${added} test books`);
}
function removeTestBooks() {
  books = books.filter(b => !b.test);
  save();
  render();
  toast('Test books removed');
}

// ---------- toast ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- add flow ----------
const scanDlg = $('#scanDlg');
const result = $('#result');
const camWrap = $('#camWrap');
const camStatus = $('#camStatus');
let pending = null; // book awaiting "Add"
let lastAdded = null; // ISBN the scanner should ignore for a moment after adding it
let camMode = true;  // keep using whichever mode (camera or typing) the person chose

let slowScan = 0;
async function openScanner(useCamera = true) {
  clearTimeout(slowScan);
  camMode = useCamera === true;
  pending = null;
  result.hidden = true;
  camWrap.hidden = false;
  $('#isbnErr').textContent = '';
  $('#isbnInput').value = '';
  if (!scanDlg.open) scanDlg.showModal();
  camWrap.classList.remove('live');
  $('#isbnLabel').textContent = useCamera === true ? 'Or type the ISBN' : 'Type the ISBN (10 or 13 digits)';
  if (useCamera !== true) {
    stopScanner();
    camStatus.textContent = 'Camera off';
    camWrap.hidden = true;
    return;
  }
  camStatus.textContent = 'Starting camera…';
  try {
    await startScanner($('#video'), found, { ignore: lastAdded });
    if (!scanDlg.open || camWrap.hidden) { stopScanner(); return; } // closed while the camera was starting
    camWrap.classList.add('live');
    camStatus.textContent = 'Point at the barcode on the back cover';
    clearTimeout(slowScan);
    slowScan = setTimeout(() => { if (scanDlg.open && camWrap.classList.contains('live') && !camWrap.hidden) camStatus.textContent = 'Not picking it up? Hold the barcode inside the frame, in good light, or use “Find by title and author” below.'; }, 12000);
  } catch (e) {
    camStatus.textContent = e.name === 'NotAllowedError'
      ? 'Camera permission was denied. Allow it in your browser settings, or type the ISBN below.'
      : e.name === 'NotFoundError'
        ? 'No camera found. Type the ISBN below or use a photo.'
        : e.name === 'NotSupportedError'
          ? 'Camera scanning needs HTTPS. Type the ISBN below or use a photo.'
          : 'Could not start the camera. Type the ISBN below or use a photo.';
  }
}

function openTyped() {
  openScanner(false);
  $('#isbnInput').focus();
}

function closeScanner() {
  stopScanner();
  if (scanDlg.open) scanDlg.close();
}

/** A series name and number, when the title or subtitle spells them out, e.g. "Crown of Midnight (Throne of Glass, #2)"
    or a subtitle like "Book Two of the Stormlight Archive". Otherwise nothing; the series can be typed in the book's details. */
function guessSeries({ title = '', subtitle = '' }) {
  const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const num = s => WORDS[s.toLowerCase()] || parseFloat(s) || 0;
  let m = /\(([^()]+?),?\s*(?:#|book\s+|vol(?:ume)?\.?\s+)(\d+(?:\.\d+)?)\)/i.exec(`${title} ${subtitle}`);
  if (m) return { series: m[1].trim(), seriesNo: num(m[2]) };
  m = /\b(?:book|volume|vol\.?)\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:of|in)\s+(?:the\s+)?(.+)$/i.exec(subtitle);
  if (m) return { series: m[2].replace(/\s+(series|trilogy|saga)$/i, '').trim(), seriesNo: num(m[1]) };
  m = /^(.+?)[,:]?\s+(?:book|volume|vol\.?)\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)$/i.exec(subtitle);
  if (m) return { series: m[1].replace(/^(a|an|the)\s+/i, '').replace(/\s+(novel|series)$/i, '').trim(), seriesNo: num(m[2]) };
  return {};
}

async function found(isbn, another = false) {
  navigator.vibrate?.(60);
  stopScanner();
  camWrap.hidden = true;
  result.hidden = false;

  const mine = copiesOf(isbn), existing = mine[0];
  if (existing && !another) {
    result.innerHTML = `
      ${previewHtml(existing)}
      <p class="note">${mine.length > 1 ? `You already have ${mine.length} copies of this book.` : 'This book is already on your shelf.'}</p>
      <div class="actions"><button class="ghost" data-act="again">Scan another</button>
      <button class="ghost" data-act="view" data-isbn="${esc(existing.id)}">View it</button>
      <button class="primary" data-act="another" data-isbn="${esc(isbn)}">Add another copy</button></div>`;
    return;
  }
  if (existing) { // another copy: same book details, its own cover, edition ticks, rating and place on the shelf
    const book = { ...existing, id: undefined, rating: 0, color: undefined, ...Object.fromEntries(FLAGS.map(f => [f.key ?? f[0] ?? f, false])) };
    delete book.id; delete book.color;
    pending = book;
    result.innerHTML = `${previewHtml(book)}
      <p class="note">Copy ${mine.length + 1} of this book. Pick the cover this copy has.</p>
      <div id="pick" class="pick"></div>
      <section id="copy" class="pick"><h4>About your copy</h4>${flagsHtml(book)}</section>
      <div class="actions"><button class="ghost" data-act="again">Scan another</button>
      <button class="primary" data-act="add">Add to shelf</button></div>`;
    wireFlags($('#copy'), book);
    coverPicker($('#pick'), book, () => {
      const tmp = document.createElement('div');
      tmp.innerHTML = previewHtml(book);
      result.querySelector('.preview')?.replaceWith(tmp.firstElementChild);
    });
    return;
  }

  result.innerHTML = `<div class="loading"><span class="spin" aria-hidden="true"></span>Looking up ISBN ${esc(prettyIsbn(isbn))}…</div>`;
  try {
    const book = await lookupIsbn(isbn);
    if (!scanDlg.open) return;
    if (book) {
      Object.assign(book, guessSeries(book));
      pending = book;
      result.innerHTML = `${previewHtml(book)}
        <div id="pick" class="pick"></div>
        <section id="copy" class="pick"><h4>About your copy</h4>${flagsHtml(book)}</section>
        <div class="actions"><button class="ghost" data-act="again">Scan another</button>
        <button class="primary" data-act="add">Add to shelf</button></div>`;
      wireFlags($('#copy'), book);
      result.querySelector('[data-act=add]').focus();
      // choose which cover this copy has; the preview above follows the choice
      coverPicker($('#pick'), book, () => {
        const tmp = document.createElement('div');
        tmp.innerHTML = previewHtml(book);
        result.querySelector('.preview')?.replaceWith(tmp.firstElementChild);
      });
    } else {
      manualForm(isbn, 'We couldn’t find this ISBN in Open Library or Google Books. Enter the details yourself:');
    }
  } catch {
    manualForm(isbn, 'You seem to be offline. Enter the details now, or try again later:');
  }
}

function manualForm(isbn, msg) {
  pending = { isbn, title: '', subtitle: '', authors: [], publisher: '', year: '', pages: 0, cover: '', description: '', subjects: [], link: '' };
  result.innerHTML = `
    <p class="note">${esc(msg)}</p>
    <form id="manual" class="manual">
      <label>ISBN<input value="${esc(prettyIsbn(isbn))}" disabled></label>
      <label>Title<input id="mTitle" required></label>
      <label>Author<input id="mAuthor"></label>
      <section id="copy" class="pick"><h4>About your copy</h4>${flagsHtml(pending)}</section>
      <div class="actions"><button type="button" class="ghost" data-act="again">Scan another</button>
      <button type="button" class="ghost" data-act="retry" data-isbn="${esc(isbn)}">Retry lookup</button>
      <button type="button" class="ghost" data-act="search">Search by title</button>
      <button type="submit" class="primary">Add to shelf</button></div>
    </form>`;
  wireFlags($('#copy'), pending);
  $('#mTitle').focus();
}

// ---------- when the barcode won't scan: find the book by its title and author ----------
function searchForm(title = '', author = '') {
  stopScanner();
  camWrap.hidden = true;
  result.hidden = false;
  pending = null;
  result.innerHTML = `
    <form id="findForm" class="manual">
      <p class="note">Find the book by its title and author, then pick the edition you have.</p>
      <label>Title<input id="fTitle" value="${esc(title)}" autocomplete="off" required></label>
      <label>Author<input id="fAuthor" value="${esc(author)}" autocomplete="off" placeholder="Optional, but it narrows the search"></label>
      <div class="actions"><button type="button" class="ghost" data-act="again">Back to scanning</button>
      <button type="submit" class="primary">Search</button></div>
    </form>
    <div id="findList" class="find-list" role="status"></div>`;
  $('#fTitle').focus();
}
async function runSearch() {
  const title = $('#fTitle').value.trim(), author = $('#fAuthor').value.trim(), host = $('#findList');
  if (!title) return;
  host.innerHTML = '<div class="loading"><span class="spin" aria-hidden="true"></span>Searching…</div>';
  let list;
  try { list = await searchBooks(title, author); }
  catch { if (host.isConnected) host.innerHTML = '<p class="note">Couldn’t reach the book catalogues. Check your connection and try again.</p>'; return; }
  if (!host.isConnected) return;
  host.innerHTML = list.length ? `<p class="hint">${list.length} edition${list.length === 1 ? '' : 's'} found. Tap yours; you can pick the exact cover next.</p>` + list.map(r => `
    <button type="button" class="find-row" data-act="pick" data-isbn="${esc(r.isbn)}">
      <span class="find-cover">${r.cover ? `<img src="${esc(r.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
      <span class="find-text"><b>${esc(r.title)}</b><span>${esc(r.authors.join(', ') || 'Unknown author')}</span>
      <small>${esc([r.publisher, r.year, 'ISBN ' + prettyIsbn(r.isbn)].filter(Boolean).join(' · '))}</small></span>
    </button>`).join('')
    : '<p class="note">Nothing found. Check the spelling, try fewer words, or leave the author out.</p>';
}

// ---------- what is special about this copy ----------
const FLAGS = [['firstEdition', 'First edition'], ['firstPrint', 'First printing'],
  ['sprayedEdges', 'Sprayed edges'], ['specialEdition', 'Special edition'], ['signed', 'Signed'], ['read', 'Read']];
const isMarked = b => FLAGS.some(([key]) => key !== 'read' && b[key]); // a special copy: gets the gilt mark on its spine
const flagsHtml = b => `<div class="chk-row">${FLAGS.map(([key, label]) =>
  `<label class="chk"><input type="checkbox" data-flag="${key}"${b[key] ? ' checked' : ''}> ${label}</label>`).join('')}</div>
  <p class="hint">“Read” is for you: tick it once you’ve read the book. A barcode can’t show the others. For a first edition or printing, check the copyright page: look for “First edition”, and for a row of numbers that ends in 1.</p>`;
/** Keeps the book in step with the tick boxes inside `host`; calls onChange() after each change. */
function wireFlags(host, b, onChange) {
  host.addEventListener('change', e => {
    const key = e.target.dataset?.flag;
    if (!key) return;
    b[key] = e.target.checked;
    onChange?.();
  });
}

// ---------- choosing a cover ----------
const editionJobs = new Map(); // one Open Library editions request per ISBN per visit
/** Adds the covers of other editions, and the first publication year, to the book. Resolves to true if it reached Open Library. */
function loadEditions(b) {
  if (b.coversChecked) return Promise.resolve(true);
  if (!editionJobs.has(b.isbn)) {
    editionJobs.set(b.isbn, findCovers(b.isbn).then(r => {
      const have = new Set((b.covers || []).map(c => c.url));
      b.covers = [...(b.covers || (b.cover ? [{ url: b.cover, thumb: b.cover, label: 'This edition' }] : [])),
        ...r.covers.filter(c => !have.has(c.url))];
      if (r.firstYear) b.firstYear = r.firstYear;
      b.coversChecked = true;
      if (books.includes(b)) save();
      return true;
    }).catch(() => { editionJobs.delete(b.isbn); return false; }));
  }
  return editionJobs.get(b.isbn);
}

/** Draws a row of cover choices into `host`; calls onPick() after the person picks one (b.cover is already set). */
function coverPicker(host, b, onPick) {
  host.innerHTML = `<h4>Which cover do you have?</h4><div class="cv-row" role="listbox" aria-label="Cover choices"></div><p class="cv-note" role="status"></p>`;
  const row = host.querySelector('.cv-row'), note = host.querySelector('.cv-note');
  const draw = () => {
    const list = b.covers || [];
    row.innerHTML = list.map((c, i) => `<button type="button" class="cv" role="option" data-i="${i}" aria-selected="${c.url === b.cover}" title="${esc(c.label || '')}">
        <img src="${esc(c.thumb || c.url)}" alt="${esc(c.label || `Cover ${i + 1}`)}" loading="lazy" referrerpolicy="no-referrer"></button>`).join('');
    row.querySelectorAll('img').forEach(img => {
      const drop = () => img.closest('.cv')?.remove(); // missing or blank image
      img.onerror = drop;
      img.onload = () => { if (img.naturalWidth <= 2) drop(); };
    });
    return list.length;
  };
  row.addEventListener('click', e => {
    const c = (b.covers || [])[e.target.closest('.cv')?.dataset.i];
    if (!c || c.url === b.cover) return;
    b.cover = c.url;
    delete b.color; // the spine colour follows the new cover
    row.querySelectorAll('.cv').forEach(el => el.setAttribute('aria-selected', b.covers[el.dataset.i].url === b.cover));
    onPick();
  });
  const n = draw();
  if (b.coversChecked) {
    note.textContent = n > 1 ? 'Swipe to see them all.' : n ? 'This is the only cover found for this book.' : 'No covers found for this book.';
    return;
  }
  note.textContent = 'Looking for other covers…';
  loadEditions(b).then(ok => {
    if (!host.isConnected) return;
    const m = draw();
    note.textContent = !ok ? 'Couldn’t reach Open Library to look for other covers.'
      : m > 1 ? `${m} covers found. Swipe to see them all.` : m ? 'This is the only cover found for this book.' : 'No covers found for this book.';
  });
}

function previewHtml(b) {
  const s = spineStyle(b);
  return `<div class="preview">
    <div class="pv-cover" style="--bg:${s.bg};--ink:${s.ink}">
      ${b.cover ? `<img src="${esc(b.cover)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <span>${esc(b.title)}</span>
    </div>
    <div>
      <h3>${esc(b.title)}</h3>
      ${b.subtitle ? `<p class="sub">${esc(b.subtitle)}</p>` : ''}
      <p class="by">${esc(b.authors?.join(', ') || 'Unknown author')}</p>
      <p class="meta">${[b.publisher, b.year, b.pages ? `${b.pages} pages` : ''].filter(Boolean).map(esc).join(' · ')}</p>
      <p class="meta">ISBN ${esc(prettyIsbn(b.isbn))}</p>
    </div>
  </div>`;
}

function addBook(book) {
  book = { ...book, id: newId(book.isbn), added: Date.now() };
  books.push(book);
  lastAdded = book.id;
  save();
  render();
  toast(`Added “${book.title}”`);
  // Briefly highlight the new book on the shelf.
  requestAnimationFrame(() => {
    const el = shelf.querySelector(`[data-isbn="${book.id}"]`);
    el?.classList.add('fresh');
    if (el) goToCase(cases().indexOf(el.closest('.case'))); // bring its bookcase into view
  });
}

result.addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'pick') return found(btn.dataset.isbn);
  if (act === 'search') return searchForm();
  if (act === 'again') openScanner(camMode);
  if (act === 'add' && pending) { addBook(pending); pending = null; openScanner(camMode); }
  if (act === 'view') { closeScanner(); showDetails(btn.dataset.isbn); }
  if (act === 'retry') found(btn.dataset.isbn);
  if (act === 'another') found(btn.dataset.isbn, true);
});

result.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'findForm') return void runSearch();
  if (e.target.id !== 'manual' || !pending) return;
  const title = $('#mTitle').value.trim();
  if (!title) return;
  const author = $('#mAuthor').value.trim();
  addBook({ ...pending, title, authors: author ? [author] : [] });
  pending = null;
  openScanner(camMode);
});

$('#isbnForm').addEventListener('submit', e => {
  e.preventDefault();
  const isbn = normalizeIsbn($('#isbnInput').value);
  if (!isbn) {
    $('#isbnErr').textContent = 'That doesn’t look like a valid ISBN. Check the 10 or 13 digits.';
    return;
  }
  $('#isbnErr').textContent = '';
  found(isbn);
});

$('#photoInput').addEventListener('change', async e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  $('#isbnErr').textContent = 'Reading barcode…';
  try {
    const isbn = await scanImageFile(file);
    if (isbn) { $('#isbnErr').textContent = ''; found(isbn); }
    else $('#isbnErr').textContent = 'No ISBN barcode found in that photo. Try a closer, sharper shot.';
  } catch {
    $('#isbnErr').textContent = 'Couldn’t read that image.';
  }
});

// ---------- details ----------
const detailDlg = $('#detailDlg');
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z"/></svg>';

/** A short teaser: the opening sentences of a longer description, with any markup removed. */
function brief(text, max = 340) {
  const t = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const parts = t.match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g) || [t];
  let out = '';
  for (const p of parts) {
    if (out && (out + p).length > max) break;
    out += p;
    if (out.length > 200) break;
  }
  out = out.trim();
  return out.length > max ? out.slice(0, max).replace(/\s+\S*$/, '') + '…' : out;
}

// ---------- the book leaves the shelf and turns to its front cover ----------
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let hiddenBook = null; // the shelf book that is "out" while its details are open

async function flyOut(el, b) {
  const target = detailDlg.querySelector('.pv-cover.big');
  const isSpine = el.classList.contains('spine');
  const src = isSpine ? el.querySelector('.t') : el.querySelector(el.classList.contains('has-img') ? 'img' : '.fake');
  if (!target || !src || !el.animate) return;
  const r0 = src.getBoundingClientRect(), r1 = target.getBoundingClientRect();
  if (!r0.height || !r1.height) return;

  // A box the size of the cover in the dialog: front face plus spine face on its left side.
  const W = r1.width, H = r1.height, k = H / r0.height;
  const T = isSpine ? r0.width * k : 26;
  const s = spineStyle(b);
  const stage = document.createElement('div');
  stage.className = 'fly';
  stage.innerHTML = `<div class="fly-book" style="width:${W}px;height:${H}px;--t:${T}px;--bg:${s.bg};--ink:${s.ink}">
      <div class="fly-spine"><span style="font-size:${13 * k}px">${esc(b.title)}</span></div>
      <div class="fly-front"></div>
    </div>`;
  const front = target.cloneNode(true);
  front.removeAttribute('id');
  stage.querySelector('.fly-front').append(front);
  detailDlg.append(stage);
  const book = stage.firstElementChild;

  const P = 1600; // must match the perspective in styles.css
  const at = (r, scale, turn, dy = 0) =>
    `translate(${r.left + r.width / 2 - W / 2}px, ${r.top + r.height / 2 - H / 2 + dy}px) scale(${scale}) rotateY(${turn}deg)`;
  // Seen spine-on, the spine sits W/2 nearer the viewer, so shrink a touch to match the shelf.
  const s0 = isSpine ? (1 / k) * (1 - (W / 2 / k) / P) : r0.height / H;
  const turn = isSpine ? 90 : 0;
  el.style.visibility = 'hidden';
  hiddenBook = el;
  try {
    await book.animate([
      { transform: at(r0, s0, turn), easing: 'cubic-bezier(.3, 0, .3, 1)' },
      { transform: at(r0, s0 * 1.2, turn, -8), offset: .26, easing: 'cubic-bezier(.45, 0, .2, 1)' },
      { transform: at(r1, 1, 0) },
    ], { duration: isSpine ? 1200 : 750, fill: 'forwards' }).finished;
  } catch { /* dialog closed mid-flight */ }
  detailDlg.classList.remove('flying');
  setTimeout(() => stage.remove(), 260);
}

async function showDetails(id, fromEl) {
  const b = books.find(x => x.id === id);
  if (!b) return;
  const mine = copiesOf(b.isbn);
  const s = spineStyle(b);
  $('#detailBody').innerHTML = `
    <div class="detail">
      <div class="pv-cover big" style="--bg:${s.bg};--ink:${s.ink}">
        ${b.cover ? `<img src="${esc(b.cover)}" alt="Cover of ${esc(b.title)}" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
        <span>${esc(b.title)}</span>
      </div>
      <div class="d-text">
        <h2 id="dTitle">${esc(b.title)}</h2>
        ${b.subtitle ? `<p class="sub">${esc(b.subtitle)}</p>` : ''}
        <p class="by">${esc(b.authors?.join(', ') || 'Unknown author')}</p>
        <p class="badges" id="badges"></p>
        <dl>
          ${b.publisher ? `<dt>Publisher</dt><dd>${esc(b.publisher)}</dd>` : ''}
          ${b.year ? `<dt>Published</dt><dd>${esc(b.year)}</dd>` : ''}
          ${b.pages ? `<dt>Pages</dt><dd>${esc(b.pages)}</dd>` : ''}
          <dt>ISBN</dt><dd>${esc(prettyIsbn(b.isbn))}</dd>
          ${mine.length > 1 ? `<dt>Copy</dt><dd>${mine.indexOf(b) + 1} of ${mine.length}</dd>` : ''}
          <dt>Added</dt><dd>${esc(new Date(b.added).toLocaleDateString())}</dd>
        </dl>
        <div class="genre series">
          <label>Series <input id="seriesIn" list="seriesList" value="${esc(b.series || '')}" placeholder="None" autocomplete="off"></label>
          <label>No. <input id="seriesNoIn" type="number" inputmode="decimal" min="0" step="0.5" value="${esc(b.seriesNo || '')}" placeholder="–"></label>
        </div>
        <datalist id="seriesList">${[...new Set(books.map(x => x.series).filter(Boolean))].sort().map(g => `<option value="${esc(g)}">`).join('')}</datalist>
        <label class="genre">Price <input id="priceIn" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(b.price || '')}" placeholder="$"></label>
        <p class="hint" id="priceHint">${b.price && b.priceAuto ? 'Retail list price, found automatically. Change it to what this copy is worth.' : ''}</p>
        <label class="genre">Genre <input id="genreIn" list="genreList" value="${esc(genreOf(b))}" placeholder="e.g. Dark fantasy" autocomplete="off"></label>
        <datalist id="genreList">${[...new Set(books.map(genreOf).filter(Boolean))].sort().map(g => `<option value="${esc(g)}">`).join('')}</datalist>
        ${b.subjects?.length ? `<p class="tags">${b.subjects.map(t => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
      </div>
    </div>
    <section class="rate">
      <h3 id="rateLabel">Your rating</h3>
      <div class="rate-row">
        <div class="stars" id="stars" role="slider" tabindex="0" aria-labelledby="rateLabel" aria-valuemin="0" aria-valuemax="5">
          <div class="st">${STAR.repeat(5)}</div>
          <div class="st fill">${STAR.repeat(5)}</div>
        </div>
        <span id="rateText" class="rate-text"></span>
        <button class="link" id="rateClear" type="button">Clear</button>
      </div>
    </section>
    <section class="edn">
      <h3>Edition</h3>
      <p class="meta" id="ednYears"></p>
      <ul class="marks" id="ednMarks"></ul>
    </section>
    <section class="editbook">
      <button class="link" id="editBook" type="button" aria-expanded="false">Edit book</button>
      <div id="editPanel" hidden>
        <div id="coverPick" class="pick"></div>
        <section class="pick"><h4>About your copy</h4><div id="ednFlags">${flagsHtml(b)}</div></section>
        <div class="actions"><button class="ghost" id="editDone" type="button">Done</button></div>
      </div>
    </section>
    <section class="syn">
      <div class="syn-head"><h3>Synopsis</h3><button class="link" id="synEdit" type="button">Edit</button></div>
      <div id="synBody"></div>
    </section>
    <div class="actions">
      ${b.link ? `<a class="ghost btn" href="${esc(b.link)}" target="_blank" rel="noopener">More info</a>` : ''}
      <button class="danger" id="removeBtn" type="button">Remove from shelf</button>
    </div>`;
  const setSeries = () => {
    b.series = $('#seriesIn').value.trim();
    b.seriesNo = b.series ? parseFloat($('#seriesNoIn').value) || 0 : 0;
    save();
    render(); // it may move on the shelf
  };
  $('#seriesIn').addEventListener('change', setSeries);
  $('#seriesNoIn').addEventListener('change', setSeries);
  $('#priceIn').addEventListener('change', e => {
    b.price = Math.max(0, parseFloat(e.target.value) || 0);
    b.priceAuto = false;
    $('#priceHint').textContent = '';
    save();
  });
  $('#genreIn').addEventListener('change', e => {
    b.genre = e.target.value.trim();
    save();
    if (prefs.view === 'register') render();
  });
  $('#removeBtn').addEventListener('click', e => {
    const btn = e.currentTarget;
    if (btn.dataset.armed) {
      books = books.filter(x => x.id !== id);
      save();
      render();
      detailDlg.close();
      toast(`Removed “${b.title}”`);
    } else {
      btn.dataset.armed = '1';
      btn.textContent = 'Tap again to remove';
      setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = 'Remove from shelf'; } }, 3000);
    }
  });

  // "Edit book": the cover this copy has, and what is special about it. Closed, the page only shows what was chosen.
  const setEditing = on => {
    $('#editPanel').hidden = !on;
    $('#editBook').setAttribute('aria-expanded', on);
    $('#editBook').textContent = on ? 'Editing this book' : 'Edit book';
    if (!on || $('#coverPick').childElementCount) return;
    coverPicker($('#coverPick'), b, () => {
      save();
      const cover = detailDlg.querySelector('.pv-cover.big');
      cover.querySelector('img')?.remove();
      cover.insertAdjacentHTML('afterbegin', `<img src="${esc(b.cover)}" alt="Cover of ${esc(b.title)}" referrerpolicy="no-referrer" onerror="this.remove()">`);
      colorTried.delete(b.id);
      hiddenBook = null;
      render();
    });
  };
  $('#editBook').addEventListener('click', () => setEditing($('#editPanel').hidden));
  $('#editDone').addEventListener('click', () => { setEditing(false); $('#editBook').scrollIntoView({ block: 'nearest' }); });

  // edition: what the person has checked on the copyright page, plus the years we know
  const paintEdition = () => {
    $('#badges').innerHTML = FLAGS.filter(([key]) => b[key]).map(([, label]) => `<span>${label}</span>`).join('');
    $('#ednMarks').innerHTML = FLAGS.filter(([key]) => b[key]).map(([, label]) => `<li>${label}</li>`).join('')
      || '<li class="none">Nothing marked for this copy. Use “Edit book” to add it.</li>';
    $('#ednYears').textContent = [b.firstYear && `First published ${b.firstYear}`, b.year && `this edition ${b.year}`]
      .filter(Boolean).join(' · ');
  };
  wireFlags($('#ednFlags'), b, () => {
    save();
    paintEdition();
    shelf.querySelector(`.spine[data-isbn="${b.id}"]`)?.classList.toggle('first', isMarked(b));
  });
  paintEdition();
  if (!b.coversChecked) loadEditions(b).then(ok => { if (ok && $('#ednYears')?.isConnected) paintEdition(); });

  // rating: tap or drag across the stars; each half star is a step
  const stars = $('#stars');
  const paintRating = () => {
    const v = b.rating || 0;
    stars.querySelector('.fill').style.width = `${v * 20}%`;
    stars.setAttribute('aria-valuenow', v);
    stars.setAttribute('aria-valuetext', v ? `${v} out of 5 stars` : 'Not rated');
    $('#rateText').textContent = v ? `${v} of 5` : 'Tap a star to rate';
    $('#rateClear').hidden = !v;
  };
  const setRating = v => {
    v = Math.min(5, Math.max(0, v));
    if (v === (b.rating || 0)) return;
    b.rating = v;
    save();
    paintRating();
  };
  const fromPoint = e => {
    const r = stars.getBoundingClientRect();
    return Math.max(.5, Math.ceil((e.clientX - r.left) / r.width * 10) / 2);
  };
  stars.addEventListener('pointerdown', e => { stars.setPointerCapture?.(e.pointerId); setRating(fromPoint(e)); });
  stars.addEventListener('pointermove', e => { if (e.buttons || e.pointerType === 'touch') setRating(fromPoint(e)); });
  stars.addEventListener('keydown', e => {
    const v = b.rating || 0;
    const to = { ArrowRight: v + .5, ArrowUp: v + .5, ArrowLeft: v - .5, ArrowDown: v - .5, Home: 0, End: 5 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setRating(to);
  });
  $('#rateClear').addEventListener('click', () => setRating(0));
  paintRating();

  // synopsis: the person's own text, else the opening of the publisher's description
  const synBody = $('#synBody');
  const paintSyn = () => {
    const text = b.synopsis || brief(b.description);
    synBody.innerHTML = text
      ? `<p>${esc(text)}</p>`
      : '<p class="none">No synopsis for this book yet. Tap Edit to add a short one.</p>';
    $('#synEdit').hidden = false;
  };
  $('#synEdit').addEventListener('click', () => {
    $('#synEdit').hidden = true;
    synBody.innerHTML = `<textarea id="synInput" rows="4" maxlength="600" aria-label="Synopsis">${esc(b.synopsis || brief(b.description))}</textarea>
      <div class="actions"><button class="ghost" type="button" id="synCancel">Cancel</button>
      <button class="primary" type="button" id="synSave">Save</button></div>`;
    $('#synInput').focus();
    $('#synCancel').addEventListener('click', paintSyn);
    $('#synSave').addEventListener('click', () => {
      b.synopsis = $('#synInput').value.trim();
      save();
      paintSyn();
    });
  });
  paintSyn();

  const fly = fromEl && !reduceMotion.matches;
  detailDlg.classList.toggle('flying', !!fly);
  detailDlg.showModal();
  if (fly) await flyOut(fromEl, b);
  detailDlg.classList.remove('flying');
}

detailDlg.addEventListener('close', () => {
  detailDlg.classList.remove('flying');
  detailDlg.querySelector('.fly')?.remove();
  if (hiddenBook) { hiddenBook.style.visibility = ''; hiddenBook = null; }
  if (prefs.sort === 'rating') render();
});

shelf.addEventListener('click', e => {
  if (overview) { // zoomed out: a tap opens that bookcase
    const c = e.target.closest('.case');
    if (c) setOverview(false, cases().indexOf(c));
    return;
  }
  const b = e.target.closest('.book');
  if (b) showDetails(b.dataset.isbn, b);
});

// ---------- removing several books at once, from the list ----------
$('#regSelect').addEventListener('click', () => setPicking(!picking));
$('#pickAll').addEventListener('click', () => {
  const all = shown.length && shown.every(b => picked.has(b.id));
  for (const b of shown) all ? picked.delete(b.id) : picked.add(b.id);
  paintPick();
});
$('#pickRemove').addEventListener('click', e => {
  const btn = e.currentTarget, n = picked.size;
  if (!n) return;
  if (!btn.dataset.armed) { // first tap arms it, second tap removes
    btn.dataset.armed = '1';
    btn.textContent = `Tap again to remove ${n} book${n === 1 ? '' : 's'}`;
    setTimeout(() => { if (btn.dataset.armed) paintPick(); }, 4000);
    return;
  }
  books = books.filter(b => !picked.has(b.id));
  save();
  picking = false; picked.clear();
  render();
  toast(`Removed ${n} book${n === 1 ? '' : 's'}`);
});

// ---------- export / import ----------
$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app: 'bookshelf', version: 1, books }, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(blob),
    download: `bookshelf-${new Date().toLocaleDateString('sv')}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('#importFile').addEventListener('change', async e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  settingsDlg.close();
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const incoming = (Array.isArray(data) ? data : data.books || [])
      .map(b => ({ ...b, isbn: normalizeIsbn(b.isbn) }))
      .filter(b => b.isbn && b.title);
    let added = 0;
    for (const b of incoming) {
      b.id ??= b.isbn;
      if (!books.some(x => x.id === b.id)) {
        books.push({ authors: [], subjects: [], ...b, added: b.added || Date.now() });
        added++;
      }
    }
    save();
    render();
    toast(`Imported ${added} new book${added === 1 ? '' : 's'}`);
  } catch {
    toast('That file isn’t a bookshelf export.');
  }
});

// ---------- wiring ----------
$('#scanBtn').addEventListener('click', () => openScanner());
$('#typeBtn').addEventListener('click', openTyped);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
scanDlg.addEventListener('close', stopScanner);
for (const d of [scanDlg, detailDlg]) {
  d.addEventListener('click', e => { if (e.target === d) d.close(); }); // backdrop click
}
$('#search').addEventListener('input', e => { if (e.target.value.trim()) atHome = false; render(); });
function openCase(i) { // from the loft into one bookcase's shelves
  atHome = false;
  if (prefs.view === 'register') { prefs.view = 'spines'; savePrefs(); }
  render();
  goToCase(i, false);
  scrollTo(0, 0);
}
function goHome() {
  atHome = true;
  $('#search').value = '';
  $('.menu').open = false;
  render();
  scrollTo(0, 0);
}
$('#loft').addEventListener('click', e => { const a = e.target.closest('[data-case]'); if (a) openCase(+a.dataset.case); });
$('#loft').addEventListener('keydown', e => { const a = e.target.closest('[data-case]'); if (a && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openCase(+a.dataset.case); } });
for (const id of ['#homeBtn', '#loftBtn', '#homeTitle']) $(id).addEventListener('click', goHome);
$('#homeTitle').addEventListener('keydown', e => { if (e.key === 'Enter') goHome(); });
$('#sort').addEventListener('change', e => { prefs.sort = e.target.value; savePrefs(); render(); });
$('#viewSpines').addEventListener('click', () => { atHome = false; prefs.view = 'spines'; savePrefs(); render(); });
$('#viewCovers').addEventListener('click', () => { atHome = false; prefs.view = 'covers'; savePrefs(); render(); });
$('#viewRegister').addEventListener('click', () => { atHome = false; prefs.view = 'register'; savePrefs(); render(); scrollTo(0, 0); });
$('#regAuthor').addEventListener('change', e => { reg.author = e.target.value; render(); });
$('#regType').addEventListener('change', e => { reg.type = e.target.value; render(); });
$('#regList').addEventListener('click', e => {
  const row = e.target.closest('.reg-row');
  if (row && picking) { picked.has(row.dataset.isbn) ? picked.delete(row.dataset.isbn) : picked.add(row.dataset.isbn); return paintPick(); }
  if (row) showDetails(row.dataset.isbn);
});
// Scrolled down, the header shrinks to the title, the count and the search bar. The header is fixed and the page is padded
// by its full height, so nothing below moves; the title, count and search glide to their new places.
const topBar = $('.top');
let topAnim = null;
function setCompact(on) {
  if (topBar.classList.contains('compact') === on) return;
  const parts = [topBar.querySelector('h1'), $('#count'), $('#search')];
  const from = parts.map(el => el.getBoundingClientRect()), h0 = topBar.offsetHeight;
  topBar.classList.toggle('compact', on);
  if (on) $('.menu').open = false;
  if (reduceMotion.matches || !topBar.animate) return;
  const timing = { duration: 280, easing: 'cubic-bezier(.3, .7, .2, 1)' };
  topBar.classList.add('anim');
  topAnim = topBar.animate([{ height: `${h0}px` }, { height: `${topBar.offsetHeight}px` }], timing);
  const mine = topAnim;
  mine.finished.catch(() => {}).then(() => { if (topAnim === mine) topBar.classList.remove('anim'); });
  parts.forEach((el, i) => {
    const a = from[i], b = el.getBoundingClientRect();
    const sy = a.height / b.height, sx = el.id === 'search' ? a.width / b.width : sy; // text keeps its proportions
    el.animate([{ transformOrigin: '0 0', transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${sx}, ${sy})` },
      { transformOrigin: '0 0', transform: 'none' }], timing);
  });
}
addEventListener('scroll', () => setCompact(topBar.classList.contains('compact') ? scrollY > 16 : scrollY > 56), { passive: true });
const padForHeader = () => { if (!topBar.classList.contains('compact')) { document.body.style.paddingTop = `${topBar.offsetHeight}px`; document.body.style.setProperty('--top-h', `${topBar.offsetHeight}px`); } };
new ResizeObserver(padForHeader).observe(topBar);
padForHeader();
$('#zoomBtn').addEventListener('click', () => setOverview(!overview, currentCase()));
$('#prevCase').addEventListener('click', () => goToCase(currentCase() - 1));
$('#nextCase').addEventListener('click', () => goToCase(currentCase() + 1));
shelf.addEventListener('scroll', updatePager, { passive: true });
document.addEventListener('keydown', e => {
  if (overview || atHome || !/^Arrow(Left|Right)$/.test(e.key) || document.querySelector('dialog[open]') || e.target.closest('input, select, textarea')) return;
  goToCase(currentCase() + (e.key === 'ArrowRight' ? 1 : -1));
});
// Shelves are laid out for the screen width, so lay them out again when it changes (rotation, window resize).
new ResizeObserver(() => { const m = metrics(); if (`${m.caseW}/${m.inner}` !== laidOutFor) render(); else { placeRug(); updatePager(); } }).observe($('main'));
$('#fillBtn').addEventListener('click', () => { settingsDlg.close(); fillTestBooks(2.5); });
$('#unfillBtn').addEventListener('click', () => { settingsDlg.close(); removeTestBooks(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopScanner();
  else if (scanDlg.open && !camWrap.hidden) openScanner(); // resume the camera on return
});

// ---------- account: sign-in page, avatar menu, profile, settings, sync ----------
// With Firebase set up, the app opens on the sign-in page and stays signed in on this device until "Sign out".
// Without it (the preview), there is no sign-in and the library lives on this device only.
const settingsDlg = $('#settingsDlg'), profileDlg = $('#profileDlg'), gate = $('#gate');
const PROFILE = 'bookshelf.profile.v1', SIGNED = 'bookshelf.signedin.v1';
let profile = load(PROFILE, {});          // { name, photo }: kept here too, so the avatar shows at once and offline
let syncState = { user: null, status: syncConfigured ? 'connecting' : 'off', message: '' };
const SYNC_TEXT = { connecting: 'Connecting…', synced: 'Everything is saved to your account.', syncing: 'Saving changes…',
  offline: 'Offline. Changes will be saved when you’re back online.' };

const initials = () => {
  const from = (profile.name || syncState.user || '').trim();
  const parts = from.includes('@') ? [from] : from.split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts.at(-1)[0] : (parts[0] || '').slice(0, 2)).toUpperCase();
};
const avatarHtml = () => profile.photo ? `<img src="${esc(profile.photo)}" alt="">`
  : initials() ? esc(initials())
  : '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="8.5" r="4" fill="currentColor"/><path d="M4 21c.6-4.6 3.8-7 8-7s7.400 2.400 8 7z" fill="currentColor"/></svg>';
function setLocked(on) {
  document.body.classList.toggle('locked', on);
  gate.hidden = !on;
  if (on) { for (const d of document.querySelectorAll('dialog[open]')) d.close(); $('.menu').open = false; }
}
function paintAccount() {
  const { user, status, message } = syncState;
  $('#avatar').innerHTML = avatarHtml();
  $('#whoName').textContent = profile.name || (user ? user.split('@')[0] : 'This device');
  $('#whoEmail').textContent = user || 'Not signed in';
  $('#setAccount').hidden = $('#setOut').hidden = !user;
  $('#setUser').textContent = user || '';
  $('#syncStatus').textContent = status === 'error' ? `Sync problem: ${message}` : SYNC_TEXT[status] || '';
  if (profileDlg.open) for (const el of profileDlg.querySelectorAll('.avatar')) el.innerHTML = avatarHtml();
}
function saveProfile(change) {
  profile = { ...profile, ...change };
  try { localStorage.setItem(PROFILE, JSON.stringify(profile)); } catch {}
  sync?.saveProfile({ name: profile.name || '', photo: profile.photo || '' });
  paintAccount();
}

// the avatar menu
$('#profileBtn').addEventListener('click', () => { $('.menu').open = false; paintProfile(); profileDlg.showModal(); });
$('#settingsBtn').addEventListener('click', () => { $('.menu').open = false; paintAccount(); settingsDlg.showModal(); });
document.addEventListener('click', e => { if (!e.target.closest('.menu')) $('.menu').open = false; });
$('#signOutBtn').addEventListener('click', async () => { settingsDlg.close(); await sync?.signOut(); });

// profile: who you are, and the library in numbers
const money = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
function statsHtml() {
  const n = books.length, count = f => books.filter(f).length;
  const authors = new Set(books.flatMap(b => b.authors || [])).size, series = new Set(books.map(b => b.series).filter(Boolean)).size;
  const rated = books.filter(b => b.rating > 0), priced = books.filter(b => b.price > 0);
  const value = priced.reduce((t, b) => t + b.price, 0), pages = books.reduce((t, b) => t + (+b.pages || 0), 0);
  const tile = (big, label, small = '') => `<div class="stat"><b>${big}</b><span>${label}</span>${small ? `<small>${small}</small>` : ''}</div>`;
  return `<div class="stats">
    ${tile(n.toLocaleString(), n === 1 ? 'Book' : 'Books')}
    ${tile(priced.length ? money(value) : '—', 'Library value', n ? `${priced.length} of ${n} books priced` : '')}
    ${tile(authors.toLocaleString(), authors === 1 ? 'Author' : 'Authors')}
    ${tile(series.toLocaleString(), 'Series')}
    ${tile(rated.length ? (rated.reduce((t, b) => t + b.rating, 0) / rated.length).toFixed(1) + ' ★' : '—', 'Average rating', `${rated.length} rated`)}
    ${tile(count(b => b.read).toLocaleString(), 'Read', n ? `of ${n} book${n === 1 ? '' : 's'}` : '')}
    ${tile(pages.toLocaleString(), 'Pages')}
    ${tile(count(b => b.firstEdition), 'First editions')}
    ${tile(count(b => b.firstPrint), 'First printings')}
    ${tile(count(b => b.sprayedEdges), 'Sprayed edges')}
    ${tile(count(b => b.specialEdition), 'Special editions')}
    ${tile(count(b => b.signed), 'Signed')}
  </div>`;
}
function paintProfile() {
  const unpriced = books.filter(b => !b.price && !b.test).length;
  $('#profileBody').innerHTML = `
    <div class="prof-head">
      <span class="avatar big">${avatarHtml()}</span>
      <div>
        <label class="prof-name">Name<input id="profName" type="text" autocomplete="name" value="${esc(profile.name || '')}" placeholder="Your name"></label>
        <p class="hint">${esc(syncState.user || 'Not signed in: kept on this device only')}</p>
        <label class="link as-link">${profile.photo ? 'Change photo' : 'Add a photo'}<input id="photoPick" type="file" accept="image/*" hidden></label>
        ${profile.photo ? '<button class="link" id="photoClear" type="button">Remove photo</button>' : ''}
      </div>
    </div>
    <h3>Your library</h3>
    ${statsHtml()}
    <p class="hint">Library value adds up the price on each book. A price found automatically is the retail price of a new standard copy; open a book to set what your copy is worth.</p>
    ${unpriced ? `<div class="actions"><button class="ghost" id="priceFill" type="button">Look up ${unpriced} missing price${unpriced === 1 ? '' : 's'}</button></div>` : ''}`;
}
// Fitting a chosen picture into the circle: drag to move it, slide (or pinch, or scroll) to zoom, then save.
// Only the small finished square is kept, so it is quick to load and small enough to store with the account.
const CROP_VIEW = 240, CROP_OUT = 256;
let crop = null; // { img, zoom, x, y }: x and y are how far the picture's centre sits from the circle's centre, in screen px
const cropScale = () => CROP_VIEW / Math.min(crop.img.width, crop.img.height) * crop.zoom;
function drawCrop(canvas, size) {
  const k = size / CROP_VIEW, s = cropScale() * k, ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(crop.img, size / 2 + crop.x * k - crop.img.width * s / 2, size / 2 + crop.y * k - crop.img.height * s / 2, crop.img.width * s, crop.img.height * s);
}
function moveCrop(dx, dy, zoom = crop.zoom) {
  const z = Math.min(5, Math.max(1, zoom)), f = z / crop.zoom;
  crop.zoom = z;
  const lim = a => Math.max(0, (a * cropScale() - CROP_VIEW) / 2); // never let an edge of the picture inside the circle
  const lx = lim(crop.img.width), ly = lim(crop.img.height);
  crop.x = Math.min(lx, Math.max(-lx, crop.x * f + dx));
  crop.y = Math.min(ly, Math.max(-ly, crop.y * f + dy));
  const c = $('#cropView');
  if (c) { drawCrop(c, c.width); $('#cropZoom').value = crop.zoom; }
}
async function startCrop(file) {
  crop = { img: await createImageBitmap(file), zoom: 1, x: 0, y: 0 };
  const px = Math.round(CROP_VIEW * Math.min(3, devicePixelRatio || 1));
  $('#profileBody').innerHTML = `
    <div class="crop">
      <p class="hint">Drag the picture to move it. Use the slider, or pinch, to zoom.</p>
      <canvas id="cropView" class="crop-view" width="${px}" height="${px}" style="width:${CROP_VIEW}px;height:${CROP_VIEW}px" tabindex="0" aria-label="Your photo. Drag to move it inside the circle."></canvas>
      <label class="crop-zoom">Zoom <input id="cropZoom" type="range" min="1" max="5" step="0.01" value="1"></label>
      <div class="actions"><button class="ghost" id="cropCancel" type="button">Cancel</button><button class="primary" id="cropSave" type="button">Use this photo</button></div>
    </div>`;
  const view = $('#cropView'), touches = new Map();
  let pinch = 0;
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  view.addEventListener('pointerdown', e => { view.setPointerCapture(e.pointerId); touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (touches.size === 2) pinch = spread(); });
  view.addEventListener('pointermove', e => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    t.x = e.clientX; t.y = e.clientY;
    if (touches.size === 1) moveCrop(dx, dy);
    else if (touches.size === 2 && pinch) { const d = spread(); moveCrop(0, 0, crop.zoom * d / pinch); pinch = d; }
  });
  for (const type of ['pointerup', 'pointercancel']) view.addEventListener(type, e => { touches.delete(e.pointerId); pinch = 0; });
  view.addEventListener('wheel', e => { e.preventDefault(); moveCrop(0, 0, crop.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
  view.addEventListener('keydown', e => {
    const step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
    if (step) { e.preventDefault(); moveCrop(...step); }
    if (e.key === '+' || e.key === '=') moveCrop(0, 0, crop.zoom * 1.1);
    if (e.key === '-') moveCrop(0, 0, crop.zoom / 1.1);
  });
  $('#cropZoom').addEventListener('input', e => moveCrop(0, 0, +e.target.value));
  moveCrop(0, 0);
}
profileDlg.addEventListener('close', () => { crop = null; });
profileDlg.addEventListener('change', async e => {
  if (e.target.id === 'profName') saveProfile({ name: e.target.value.trim() });
  if (e.target.id === 'photoPick' && e.target.files?.[0]) {
    try { await startCrop(e.target.files[0]); }
    catch { crop = null; toast('That picture couldn’t be read. Try another.'); }
  }
});
profileDlg.addEventListener('click', async e => {
  if (e.target.id === 'photoClear') { saveProfile({ photo: '' }); paintProfile(); }
  if (e.target.id === 'cropCancel') { crop = null; paintProfile(); }
  if (e.target.id === 'cropSave' && crop) {
    const out = Object.assign(document.createElement('canvas'), { width: CROP_OUT, height: CROP_OUT });
    drawCrop(out, CROP_OUT);
    crop = null;
    saveProfile({ photo: out.toDataURL('image/jpeg', .85) });
    paintProfile();
  }
  if (e.target.id === 'priceFill') {
    const btn = e.target, todo = books.filter(b => !b.price && !b.test);
    let done = 0, found = 0;
    btn.disabled = true;
    for (const b of todo) {
      if (!profileDlg.open) break;
      btn.textContent = `Looking up prices… ${++done} of ${todo.length}`;
      const p = await retailPrice(b.isbn);
      if (p) { b.price = p; b.priceAuto = true; found++; }
      await new Promise(r => setTimeout(r, 250)); // be gentle with the lookup service
    }
    save();
    toast(found ? `Found ${found} price${found === 1 ? '' : 's'}` : 'No retail prices found for those books');
    if (profileDlg.open) paintProfile();
  }
});

// the sign-in page
let gateUp = false;
function paintGate() {
  $('#gateNameRow').hidden = !gateUp;
  $('#gateLead').textContent = gateUp ? 'Create an account to start your library.' : 'Sign in to open your library.';
  $('#gateGo').textContent = gateUp ? 'Create account' : 'Sign in';
  $('#gateSwap').textContent = gateUp ? 'Have an account? Sign in' : 'New here? Create an account';
  $('#gatePass').autocomplete = gateUp ? 'new-password' : 'current-password';
  $('#gateReset').hidden = gateUp;
}
$('#gateSwap').addEventListener('click', () => { gateUp = !gateUp; $('#gateErr').textContent = ''; paintGate(); });
let pendingName = '';
$('#gateForm').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#gateErr'), email = $('#gateEmail').value.trim(), pass = $('#gatePass').value;
  if (!email || !pass) return void (err.textContent = 'Enter your email and password.');
  err.textContent = gateUp ? 'Creating account…' : 'Signing in…';
  const s = await syncReady;
  if (!s) return void (err.textContent = `Couldn’t reach the sign-in service. ${syncState.message || 'Check your connection and try again.'}`);
  pendingName = gateUp ? $('#gateName').value.trim() : '';
  err.textContent = await (gateUp ? s.signUp : s.signIn)(email, pass);
  if (!err.textContent) $('#gatePass').value = '';
});
$('#gateReset').addEventListener('click', async () => {
  const email = $('#gateEmail').value.trim(), s = await syncReady;
  $('#gateErr').textContent = !email ? 'Type your email first.' : !s ? 'Couldn’t reach the sign-in service.'
    : (await s.resetPassword(email)) || `Password reset email sent to ${email}.`;
});

function onStatus(s) {
  const was = syncState.user;
  syncState = s;
  if (s.status === 'signed-out') {
    if (localStorage.getItem(SIGNED)) {   // signed out on this device: the books stay in the account, not on the device
      books = books.filter(b => b.test); deleted = {}; profile = {};
      save(true);
      try { localStorage.removeItem(SIGNED); localStorage.removeItem(PROFILE); } catch {}
      atHome = true;
      render();
    }
    setLocked(true);
  } else if (s.user) {
    try { localStorage.setItem(SIGNED, '1'); } catch {}
    if (pendingName) { saveProfile({ name: pendingName }); pendingName = ''; }
    if (document.body.classList.contains('locked') || !was) { setLocked(false); atHome = true; render(); }
  }
  paintAccount();
}
const syncReady = !syncConfigured ? Promise.resolve(null) : startSync({
  getBooks: () => books,
  getDeleted: () => deleted,
  applyBooks: list => { books = list; save(true); render(); if (profileDlg.open) paintProfile(); },
  settle: ids => { if (ids.some(id => id in deleted)) { ids.forEach(id => delete deleted[id]); save(true); } },
  onStatus,
  onProfile: p => {                       // the name and photo as saved from any device
    profile = { name: p.name || '', photo: p.photo || '' };
    try { localStorage.setItem(PROFILE, JSON.stringify(profile)); } catch {}
    paintAccount();
    if (profileDlg.open && document.activeElement?.id !== 'profName') paintProfile();
  },
}).then(s => (sync = s)).catch(e => { syncState = { user: null, status: 'error', message: e.message }; paintAccount(); return null; });
if (syncConfigured && !localStorage.getItem(SIGNED)) setLocked(true); // first visit on this device: straight to the sign-in page
paintGate();
paintAccount();

render();
if (window.BOOKSHELF_TESTFILL) fillTestBooks(window.BOOKSHELF_TESTFILL); // set by the preview only

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

$('#findBtn').addEventListener('click', () => searchForm());
