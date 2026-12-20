// Look a book up by ISBN-13 in Open Library and Google Books, and merge the answers.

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
    link: d.url || '',
  };
}

async function googleBooks(isbn) {
  const data = await getJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`);
  const v = data.items?.[0]?.volumeInfo;
  if (!v) return null;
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
  };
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
  };
}
