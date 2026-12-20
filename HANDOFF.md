# Handoff: Bookshelf app

Context for whoever continues this project, human or Claude.

## Goal
A library app. The user scans the barcode on a book, the app registers it by ISBN, and the book appears on a virtual bookshelf.

## Current state (working, tested)
- A static PWA: plain HTML, CSS and JS modules, with no build step and no dependencies. ZXing is vendored in `lib/`.
- Add a book by camera scan, typed ISBN-10/13, a photo of the barcode, or manual title/author when no lookup finds it.
- Lookup asks Open Library and Google Books in parallel and merges the answers (`lookup.js`).
- Shelf has a spines view (colour hashed from the ISBN, width from the page count) and a covers view, plus search, sort (added, title, author, year) and a details dialog with remove.
- Storage is `localStorage` (key `bookshelf.books.v1`), with JSON export/import in the ••• menu.
- PWA pieces: manifest, icons, and a service worker that caches the app shell (only registers on HTTPS).
- Tested end-to-end in headless Chromium with Playwright: typed add, simulated-camera scan, photo scan, duplicate, invalid ISBN, manual entry, remove, search, sort, persistence, phone layout in dark mode.

## Not yet verified
- **Live API responses.** The sandbox couldn't reach Open Library, and Google Books returned a quota error, so tests used stand-in responses shaped like each API's documented format.
- **A real phone camera.**

## Next step the user wanted
Get a public HTTPS link to open on their phone, ideally GitHub Pages: push this folder to a public repo named `bookshelf`, enable Pages from the main branch root, and send the URL. The camera needs HTTPS. Claude artifact pages won't work here, because they block the camera and outside network requests.

## Ideas offered, not started
Read/unread status, ratings, multiple shelves, and cross-device sync (would need accounts and a backend). A native app (React Native or Flutter) would be an option if the user wants app-store distribution.

## Run locally
`python3 -m http.server 8000`, then open http://localhost:8000. Camera works on localhost or HTTPS.
