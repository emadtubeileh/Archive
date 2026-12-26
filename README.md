# Archive of Lore

Scan the barcode on a book, and the app adds it to a virtual bookshelf.

- **Scan:** the phone camera reads the EAN-13 barcode on the back cover. It uses the browser's built-in `BarcodeDetector` where it exists and falls back to [ZXing](https://github.com/zxing-js/library) (bundled in `lib/`).
- **Look up:** the ISBN is checked in [Open Library](https://openlibrary.org/dev/docs/api/books) and [Google Books](https://developers.google.com/books) at the same time, and the two answers are merged (title, authors, publisher, year, pages, cover, description).
- **Shelf:** books stand on wooden shelves as spines (colour from the ISBN, width from the page count) or as covers. You can search, sort by date added, title, author or year, and tap a book to see its details or remove it.
- **Fallbacks:** type an ISBN-10 or ISBN-13, upload a photo of the barcode, or enter the title and author yourself when no database knows the book.
- **Storage:** everything is saved on the device (`localStorage`). Use ••• → Export/Import to back it up or move it to another device.
- **Installable:** it's a PWA, so you can add it to the home screen, and it opens offline.

## Run it

It's a static site with no build step and no dependencies.

```sh
python3 -m http.server 8000      # then open http://localhost:8000
```

Browsers only allow the camera on **HTTPS** pages (or `localhost`). To use it on your phone, host the folder on any static host, such as GitHub Pages, Netlify or Cloudflare Pages. Then open the URL and choose "Add to Home Screen".

## Files

| File | What it does |
|---|---|
| `index.html` | Page markup and dialogs |
| `styles.css` | Bookshelf look, light and dark |
| `app.js` | State, rendering, add/remove flow, import/export |
| `scanner.js` | Camera and photo barcode decoding |
| `lookup.js` | Open Library and Google Books lookups |
| `isbn.js` | ISBN-10/13 validation and conversion |
| `art/` | Wall texture, oak grain and plant artwork (SVG) |
| `sw.js`, `manifest.webmanifest`, `icons/` | PWA: offline cache, install metadata |
