import { normalizeIsbn, prettyIsbn } from './isbn.js';
import { lookupIsbn } from './lookup.js';
import { startScanner, stopScanner, scanImageFile } from './scanner.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- storage ----------
const KEY = 'bookshelf.books.v1';
const PREFS = 'bookshelf.prefs.v1';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let books = load(KEY, []);
const prefs = Object.assign({ sort: 'added', view: 'spines' }, load(PREFS, {}));
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(books)); }
  catch { toast('Could not save — storage is full or blocked.'); }
};
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch {} };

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
  const h = hash(b.isbn);
  const bg = CLOTH[h % CLOTH.length];
  const ink = lum(bg) > 0.5 ? '#1d1712' : '#f6efe2';
  const height = 150 + (h % 7) * 9;                         // 150–204px
  const width = Math.max(26, Math.min(58, 18 + (b.pages || 250) / 14));
  const band = (h >> 4) % 3;                                  // decorative band style
  return { bg, ink, height, width, band };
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
    author: (a, b) => lastName(a).localeCompare(lastName(b)) || a.title.localeCompare(b.title),
    year: (a, b) => (a.year || '9999').localeCompare(b.year || '9999'),
  }[prefs.sort];
  return list.sort(by);
}

function spineHtml(b) {
  const s = spineStyle(b);
  const author = b.authors?.[0] || '';
  return `<button class="book spine band${s.band}" data-isbn="${esc(b.isbn)}"
      style="--bg:${s.bg};--ink:${s.ink};--h:${s.height}px;--w:${s.width}px"
      aria-label="${esc(b.title)}${author ? ' by ' + esc(author) : ''}">
      <span class="t">${esc(b.title)}</span>
      ${author ? `<span class="a">${esc(lastName(b) === '\uffff' ? author : author.split(/\s+/).pop())}</span>` : ''}
    </button>`;
}

function coverHtml(b) {
  const s = spineStyle(b);
  const author = b.authors?.[0] || '';
  const fallback = `<span class="fake" style="--bg:${s.bg};--ink:${s.ink}"><b>${esc(b.title)}</b><i>${esc(author)}</i></span>`;
  return `<button class="book cover" data-isbn="${esc(b.isbn)}" aria-label="${esc(b.title)}${author ? ' by ' + esc(author) : ''}">
      ${b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}${fallback}
    </button>`;
}

function render() {
  const list = visibleBooks();
  shelf.className = `shelf ${prefs.view}`;
  shelf.innerHTML = list.map(prefs.view === 'covers' ? coverHtml : spineHtml).join('');
  shelf.querySelectorAll('.cover img').forEach(img => {
    const ok = () => img.naturalWidth > 2 ? img.parentElement.classList.add('has-img') : img.remove();
    img.complete ? ok() : (img.onload = ok, img.onerror = () => img.remove());
  });
  const n = books.length;
  $('#count').textContent = n === list.length
    ? `${n} book${n === 1 ? '' : 's'}`
    : `${list.length} of ${n} books`;
  $('#empty').hidden = n > 0;
  if (n > 0 && list.length === 0) shelf.innerHTML = `<p class="nomatch">No books match “${esc($('#search').value)}”.</p>`;
  $('#sort').value = prefs.sort;
  $('#viewSpines').setAttribute('aria-pressed', prefs.view === 'spines');
  $('#viewCovers').setAttribute('aria-pressed', prefs.view === 'covers');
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

async function openScanner(useCamera = true) {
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

async function found(isbn) {
  navigator.vibrate?.(60);
  stopScanner();
  camWrap.hidden = true;
  result.hidden = false;

  const existing = books.find(b => b.isbn === isbn);
  if (existing) {
    result.innerHTML = `
      ${previewHtml(existing)}
      <p class="note">This book is already on your shelf.</p>
      <div class="actions"><button class="ghost" data-act="again">Scan another</button>
      <button class="primary" data-act="view" data-isbn="${esc(isbn)}">View it</button></div>`;
    return;
  }

  result.innerHTML = `<div class="loading"><span class="spin" aria-hidden="true"></span>Looking up ISBN ${esc(prettyIsbn(isbn))}…</div>`;
  try {
    const book = await lookupIsbn(isbn);
    if (!scanDlg.open) return;
    if (book) {
      pending = book;
      result.innerHTML = `${previewHtml(book)}
        <div class="actions"><button class="ghost" data-act="again">Scan another</button>
        <button class="primary" data-act="add">Add to shelf</button></div>`;
      result.querySelector('[data-act=add]').focus();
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
      <div class="actions"><button type="button" class="ghost" data-act="again">Scan another</button>
      <button type="button" class="ghost" data-act="retry" data-isbn="${esc(isbn)}">Retry lookup</button>
      <button type="submit" class="primary">Add to shelf</button></div>
    </form>`;
  $('#mTitle').focus();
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
  if (books.some(b => b.isbn === book.isbn)) return;
  books.push({ ...book, added: Date.now() });
  lastAdded = book.isbn;
  save();
  render();
  toast(`Added “${book.title}”`);
  // Briefly highlight the new book on the shelf.
  requestAnimationFrame(() => shelf.querySelector(`[data-isbn="${book.isbn}"]`)?.classList.add('fresh'));
}

result.addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'again') openScanner(camMode);
  if (act === 'add' && pending) { addBook(pending); pending = null; openScanner(camMode); }
  if (act === 'view') { closeScanner(); showDetails(btn.dataset.isbn); }
  if (act === 'retry') found(btn.dataset.isbn);
});

result.addEventListener('submit', e => {
  e.preventDefault();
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
function showDetails(isbn) {
  const b = books.find(x => x.isbn === isbn);
  if (!b) return;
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
        <dl>
          ${b.publisher ? `<dt>Publisher</dt><dd>${esc(b.publisher)}</dd>` : ''}
          ${b.year ? `<dt>Published</dt><dd>${esc(b.year)}</dd>` : ''}
          ${b.pages ? `<dt>Pages</dt><dd>${esc(b.pages)}</dd>` : ''}
          <dt>ISBN</dt><dd>${esc(prettyIsbn(b.isbn))}</dd>
          <dt>Added</dt><dd>${esc(new Date(b.added).toLocaleDateString())}</dd>
        </dl>
        ${b.subjects?.length ? `<p class="tags">${b.subjects.map(t => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
      </div>
    </div>
    ${b.description ? `<p class="desc">${esc(b.description)}</p>` : ''}
    <div class="actions">
      ${b.link ? `<a class="ghost btn" href="${esc(b.link)}" target="_blank" rel="noopener">More info</a>` : ''}
      <button class="danger" id="removeBtn" type="button">Remove from shelf</button>
    </div>`;
  $('#removeBtn').addEventListener('click', e => {
    const btn = e.currentTarget;
    if (btn.dataset.armed) {
      books = books.filter(x => x.isbn !== isbn);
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
  detailDlg.showModal();
}

shelf.addEventListener('click', e => {
  const b = e.target.closest('.book');
  if (b) showDetails(b.dataset.isbn);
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
  $('.menu').open = false;
});

$('#importFile').addEventListener('change', async e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  $('.menu').open = false;
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const incoming = (Array.isArray(data) ? data : data.books || [])
      .map(b => ({ ...b, isbn: normalizeIsbn(b.isbn) }))
      .filter(b => b.isbn && b.title);
    let added = 0;
    for (const b of incoming) {
      if (!books.some(x => x.isbn === b.isbn)) {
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
$('#search').addEventListener('input', render);
$('#sort').addEventListener('change', e => { prefs.sort = e.target.value; savePrefs(); render(); });
$('#viewSpines').addEventListener('click', () => { prefs.view = 'spines'; savePrefs(); render(); });
$('#viewCovers').addEventListener('click', () => { prefs.view = 'covers'; savePrefs(); render(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopScanner();
  else if (scanDlg.open && !camWrap.hidden) openScanner(); // resume the camera on return
});

render();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
