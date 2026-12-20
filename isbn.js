// ISBN helpers: validate and normalise everything to ISBN-13.

const digits = s => [...s].map(c => (c === 'X' ? 10 : +c));

export function ean13ok(s) {
  return digits(s).reduce((sum, d, i) => sum + d * (i % 2 ? 3 : 1), 0) % 10 === 0;
}

export function isbn10ok(s) {
  return digits(s).reduce((sum, d, i) => sum + d * (10 - i), 0) % 11 === 0;
}

export function isbn10to13(s) {
  const body = '978' + s.slice(0, 9);
  const sum = digits(body).reduce((a, d, i) => a + d * (i % 2 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

/** Returns a valid ISBN-13 string, or null if `raw` isn't a book ISBN. */
export function normalizeIsbn(raw) {
  const s = String(raw ?? '').toUpperCase().replace(/[^0-9X]/g, '');
  if (/^97[89]\d{10}$/.test(s) && ean13ok(s)) return s;
  if (/^\d{9}[\dX]$/.test(s) && isbn10ok(s)) return isbn10to13(s);
  return null;
}

/** 9780141036144 -> 978-0-14-103614-4 is hard without range tables; keep it readable instead. */
export function prettyIsbn(s) {
  return s.length === 13 ? `${s.slice(0, 3)}-${s.slice(3, 12)}-${s.slice(12)}` : s;
}
