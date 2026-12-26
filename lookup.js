// Look a book up by ISBN-13 in Open Library and Google Books, and merge the answers.

import { normalizeIsbn } from './isbn.js';

const TIMEOUT = 9000;

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

const year = s => (String(s ?? '').match(/\d{4}/) || [])[0] || '';

async function openLibrary(isbn) {
  const data = await getJson(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`
  );
  const d = data[`ISBN:${isbn}`];
  if (!d) return null;
  return {
    title: d.title || '',
    subtitle: d.subtitle || '',
    authors: (d.authors || []).map(a => a.name).filter(Boolean),
    publisher: d.publishers?.[0]?.name || '',
    year: year(d.publish_date),
    pages: d.number_of_pages || 0,
    cover: d.cover?.large || d.cover?.medium || '',
    subjects: (d.subjects || []).slice(0, 6).map(s => s.name),
    link: (d.url || '').replace(/^http:/, 'https:'),
  };
}

async function googleBooks(isbn) {
  const data = await getJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&country=US`);
  const v = data.items?.[0]?.volumeInfo;
  if (!v) return null;
  // The retail list price, when Google sells the book. It is the price of a new standard copy, in US dollars.
  const sale = data.items[0].saleInfo || {};
  const usd = p => (p?.currencyCode === 'USD' && p.amount > 0 ? p.amount : 0);
  const img = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '';
  return {
    title: v.title || '',
    subtitle: v.subtitle || '',
    authors: v.authors || [],
    publisher: v.publisher || '',
    year: year(v.publishedDate),
    pages: v.pageCount || 0,
    cover: img.replace(/^http:/, 'https:').replace('&edge=curl', ''),
    description: v.description || '',
    subjects: v.categories || [],
    link: v.infoLink || '',
    price: usd(sale.listPrice) || usd(sale.retailPrice),
  };
}

/** The retail list price in US dollars for an ISBN, or 0 when Google Books has none. */
export async function retailPrice(isbn) {
  try { return (await googleBooks(isbn))?.price || 0; } catch { return 0; }
}

/** Resolves to a book record, or null when neither source knows the ISBN. Throws only if both sources failed to answer. */
export async function lookupIsbn(isbn) {
  const [ol, gb] = await Promise.allSettled([openLibrary(isbn), googleBooks(isbn)]);
  const a = ol.value, b = gb.value;
  if (!a && !b) {
    if (ol.status === 'rejected' && gb.status === 'rejected') throw new Error('offline');
    return null;
  }
  const pick = k => (a?.[k]?.length ? a[k] : b?.[k]) || (a?.[k] ?? '');
  return {
    isbn,
    title: a?.title || b?.title || 'Untitled',
    subtitle: a?.subtitle || b?.subtitle || '',
    authors: pick('authors') || [],
    publisher: a?.publisher || b?.publisher || '',
    year: a?.year || b?.year || '',
    pages: a?.pages || b?.pages || 0,
    // Open Library covers are larger; fall back to Google's thumbnail.
    cover: a?.cover || b?.cover || '',
    description: b?.description || '',
    subjects: pick('subjects') || [],
    link: a?.link || b?.link || '',
    price: b?.price || 0,        // retail list price, US dollars; the owner can change it in the book's details
    priceAuto: !!b?.price,
    // every cover the two sources gave for this exact ISBN; findCovers adds other editions
    covers: [...new Set([a?.cover, b?.cover].filter(Boolean))].map(url => ({ url, thumb: url, label: 'This edition' })),
  };
}

/**
 * Covers of the other editions of the same work, from Open Library, and the year the work was first published.
 * Editions in the scanned book's language come first. Resolves to { covers: [{ url, thumb, label }], firstYear }.
 */
export async function findCovers(isbn) {
  const found = await getJson(`https://openlibrary.org/search.json?isbn=${isbn}&fields=key,first_publish_year&limit=1`);
  const work = found.docs?.[0];
  if (!work?.key) return { covers: [], firstYear: '' };
  const data = await getJson(`https://openlibrary.org${work.key}/editions.json?limit=200`);
  const entries = data.entries || [];
  const isMine = e => [...(e.isbn_13 || []), ...(e.isbn_10 || [])].some(x => normalizeIsbn(x) === isbn);
  const langs = e => (e.languages || []).map(l => l.key);
  const myLangs = langs(entries.find(isMine) || {});
  const wanted = myLangs.length ? myLangs : ['/languages/eng'];
  const groups = [[], [], []]; // this edition, same language, everything else
  const seen = new Set();
  for (const e of entries) {
    const l = langs(e);
    const group = isMine(e) ? 0 : (!l.length || l.some(k => wanted.includes(k))) ? 1 : 2;
    for (const id of (e.covers || []).filter(c => c > 0)) {
      if (seen.has(id)) continue;
      seen.add(id);
      groups[group].push({
        url: `https://covers.openlibrary.org/b/id/${id}-L.jpg`,
        thumb: `https://covers.openlibrary.org/b/id/${id}-M.jpg`,
        label: [e.publishers?.[0], year(e.publish_date)].filter(Boolean).join(', ') || 'Another edition',
      });
    }
  }
  return { covers: groups.flat().slice(0, 40), firstYear: String(work.first_publish_year || '') };
}

/**
 * Editions that match a title (and author), for when a barcode won't scan. Each result has an ISBN-13, so picking one
 * continues exactly as a scan would. Google Books lists single editions; Open Library fills in what it has besides.
 * Throws only if neither catalogue answered.
 */
export async function searchBooks(title, author = '') {
  const isbn13 = list => (list || []).map(x => String(x).replace(/[^0-9]/g, '')).find(x => x.length === 13 && /^97[89]/.test(x)) || '';
  const q = [`intitle:${title}`, author && `inauthor:${author}`].filter(Boolean).join(' ');
  const google = getJson(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=20&printType=books&country=US`)
    .then(d => (d.items || []).map(it => {
      const v = it.volumeInfo || {};
      return {
        isbn: isbn13((v.industryIdentifiers || []).filter(i => i.type === 'ISBN_13').map(i => i.identifier)),
        title: [v.title, v.subtitle].filter(Boolean).join(': '), authors: v.authors || [], publisher: v.publisher || '', year: year(v.publishedDate),
        cover: (v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '').replace(/^http:/, 'https:').replace('&edge=curl', ''),
      };
    }));
  // Open Library: the best-matching works, then every edition of each. English (or unlabelled) editions with an ISBN-13,
  // newest first, so the list reads as "which printing do you have?".
  const twice = url => getJson(url).catch(() => getJson(url)); // Open Library now and then drops a request: ask once more
  const ol = twice(`https://openlibrary.org/search.json?title=${encodeURIComponent(title)}${author ? `&author=${encodeURIComponent(author)}` : ''}`
    + '&fields=key,title,author_name&limit=3')
    .then(d => Promise.all((d.docs || []).filter(w => w.key).map(w => twice(`https://openlibrary.org${w.key}/editions.json?limit=100`)
      .then(e => (e.entries || [])
        .filter(x => !(x.languages || []).length || x.languages.some(l => l.key === '/languages/eng'))
        .map(x => ({
          isbn: isbn13(x.isbn_13), title: [x.title || w.title, x.subtitle].filter(Boolean).join(': '), authors: w.author_name || [],
          publisher: [x.publishers?.[0], x.physical_format].filter(Boolean).join(', '), year: year(x.publish_date),
          cover: x.covers?.[0] > 0 ? `https://covers.openlibrary.org/b/id/${x.covers[0]}-M.jpg` : '',
        }))
        .sort((a, b) => (b.year || 0) - (a.year || 0)), () => []))))
    .then(lists => lists.flat());
  const [g, o] = await Promise.allSettled([google, ol]);
  if (g.status === 'rejected' && o.status === 'rejected') throw new Error('offline');
  const seen = new Set();
  return [...(g.value || []), ...(o.value || [])].filter(r => r.isbn && r.title && !seen.has(r.isbn) && seen.add(r.isbn)).slice(0, 30);
}
