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

## Look and name (added later)
- The app is now called "Archive of Lore" (was "Madison's Library") (page title, heading, manifest). Storage keys and the export file name still say `bookshelf`.
- Fonts: Fraunces (a plain serif) for the gold title, headings and spines; Inter for controls. Fantasy fonts were tried and rejected.
- Spine colour: the main colour of the front cover (`coverColor` in `app.js`, stored as `color`). It needs a cover host that allows cross-origin reads; when none does, the spine keeps its colour hashed from the ISBN.
- The header is a darker shade of the wall green. The wall is a lime-washed forest green, the bookcase is oak with rendered shadows, and there are three plants. All of that artwork is SVG in `art/`.
- Tapping a book plays a 3D fly-out (`flyOut` in `app.js`): the book leaves the shelf, turns to its front cover and lands in the details dialog. It is skipped when the device asks for reduced motion.
- Details now have a rating (0 to 5 in half steps, stored as `rating`) and a short synopsis (the person's own `synopsis`, else the opening sentences of the lookup `description`). There is a "My rating" sort.
- Cover choice: `findCovers` in `lookup.js` asks Open Library for the covers of every edition of the same work (same language first). The person picks one when adding a book, or later with "Change cover" in the details. Choices are stored on the book as `covers`.
- Sprayed edges and special edition are tick boxes too (`sprayedEdges`, `specialEdition`). All four are set on the add-a-book page and can be changed in the details.
- First edition / first printing are manual tick boxes (`firstEdition`, `firstPrint`), because an ISBN barcode identifies the edition only, never the printing. The details also show the work's first publication year (`firstYear`) beside this edition's year.
- Current look ("dark court", a dark-fantasy pass): black stone wall with cold smoke, black-glass header, ebony bookcase with gilded shelf edges, crimson buttons, dark ivy in an iron urn, three candles with a flickering glow, and a glowing crystal on the shelf. The app is always dark now. The earlier green-wall, oak-bookcase version is kept whole in `../backup-green-oak/`.
- `../preview/` is a copy for a private Claude artifact preview, with sample books; it is not part of the app.

## Not yet verified
- **Live API responses.** The sandbox couldn't reach Open Library, and Google Books returned a quota error, so tests used stand-in responses shaped like each API's documented format.
- **A real phone camera.**

## Next step the user wanted
Get a public HTTPS link to open on their phone, ideally GitHub Pages: push this folder to a public repo named `bookshelf`, enable Pages from the main branch root, and send the URL. The camera needs HTTPS. Claude artifact pages won't work here, because they block the camera and outside network requests.

## Ideas offered, not started
Read/unread status, ratings, multiple shelves, and cross-device sync (would need accounts and a backend). A native app (React Native or Flutter) would be an option if the user wants app-store distribution.

## Run locally
`python3 -m http.server 8000`, then open http://localhost:8000. Camera works on localhost or HTTPS.

## Bookcases side by side (option being tried)

- A bookcase is 5 shelves tall (`ROWS` in `app.js`). Books fill it shelf by shelf; when it is full a new case starts to its right.
  On a phone one case fills the screen and you swipe sideways (or use the "Bookcase 1 of 3" arrows); on a wide screen up to three sit side by side.
- `layout()` in `app.js` packs books into shelf rows for the current screen width, so the same library can take a different number of cases on different screens. `render()` builds the cases; a `ResizeObserver` re-lays them out on rotate/resize.
- Shelf ornaments (`art/decor-*.svg`: crystal, candle, potion, skull, hourglass, rose) follow roughly one book in `DECOR_EVERY` (8), chosen from a hash of the book's ISBN, so they look random but stay put. Hidden while searching.
- Test books: the ••• menu has "Fill 2½ bookcases with test books" and "Remove test books". Test books have `test: true`, ids `test-0001…`, invented titles/authors. They are stored with the real books until removed.
- Covers view now uses 96×144 covers at every screen size so three fit on a shelf.
- To go back to one case that grows downward: the pre-change app is not backed up separately; `backup-green-oak/` is the older green/oak design.

## Zoom out, title and count

- "Zoom out" (next to the bookcase arrows) shrinks every bookcase onto one screen (`overview` in `app.js`, `.cases.overview` in CSS, using CSS `zoom`); tapping a case opens it at full size. Up to 3 across on a phone, 6 on a wide screen, then they wrap.
- Title is now flat matte gold (no gradient). The book count is a large number with a small caps label.

- Scrolling down past ~140px adds `.compact` to the header: only the title, the count and the search bar stay; it expands again near the top.

## Floor, rug and more varied decor

- The bookcases stand on a hardwood floor (background of `.cases` in CSS, depth `--floor`) with a skirting board, and a runner rug (`.rug`, pattern `art/rug.svg`) that `placeRug()` stretches from the first case to the last. `main` is now full width so the floor reaches both edges.
- Each case gets something on the floor in front of them (`art/floor-*.svg`: stack of tomes, lantern, chest), chosen per case by `rng('floor~' + index)`.
- Shelf ornaments: 13 kinds (`DECOR` in `app.js`), appearing singly or in groups of 2–3, each a little larger or smaller and sometimes mirrored. `DECOR_CHANCE` (0.2) is the chance per book. Placement uses `rng()` seeded by the book's ISBN, so it looks random but does not move between visits.
- The rug is tilted onto the floor with a CSS 3D transform (`perspective` + `rotateX` on `.rug`), so its far edge is shorter and the pattern foreshortens.

## Register view and header transition

- Third view, "Register": a ledger of every book (No., title, author, year, type, rating, edition flags) with two filters: author, and type (genres, plus the four edition flags). It follows the header's search and sort. Tapping a row opens the book's details. `renderRegister()` in `app.js`, `#register` in `index.html`.
- Genre: `genreOf(b)` = the `genre` typed in the details dialog (new "Genre" field), else the first subject from the lookup. Test books get an invented genre.
- Header: now `position: fixed`, with `body` padded by the full header height (`padForHeader()`), so shrinking it no longer moves the page. `setCompact()` animates the height and glides the title, count and search to their new places (FLIP with the Web Animations API). Thresholds: shrink past 56px, expand under 16px.

## Multiple copies of one book

- Every entry has its own `id`. The first copy's id is its ISBN (so existing libraries and exports still work); further copies get `<isbn>~2`, `~3`… (`newId()`), and keep the plain ISBN in `isbn`. The DOM attribute is still called `data-isbn` but holds the id.
- Scanning or typing an ISBN that is already on the shelf offers "Add another copy": same book details, but its own cover (chosen from the cover picker), edition ticks, rating and place on the shelf. Details and the register show "Copy 2 of 3" when there is more than one.
- Import skips entries whose id is already present, so copies survive an export/import round trip.

## Sync between devices (Firebase)

How it works
- `sync.js` keeps the library in step across devices through a Firebase project the owner creates. Books live at `users/{user id}/books/{book id}` in Firestore. Each book carries `updated` (time of its last change); a removed book leaves a small `deleted: true` marker. For each book the most recent change wins (`merge()` in `sync.js`, which has no Firebase in it).
- `save()` in `app.js` stamps `updated` on any book that changed and records removals in `localStorage['bookshelf.deleted.v1']`, whether or not sync is on, so a device that signs in later merges correctly.
- The app still works offline; Firestore queues changes and sends them when back online. Test books (`test: true`) never leave the device.
- Sign-in is email + password (works inside an installed home-screen app on iPhone, where emailed links and Google pop-ups are unreliable). The ••• menu has "Sync between devices…".
- `lib/firebase.js` is the Firebase SDK (v13.5.1: app, auth, firestore) bundled into one file with esbuild so the app still needs no build step. It is only loaded when `firebase-config.js` is filled in.

One-time setup (the owner does this in the Firebase console, console.firebase.google.com)
1. Create a project (Analytics not needed).
2. Build > Authentication > Get started > Sign-in method > enable "Email/Password".
3. Build > Firestore Database > Create database (production mode, any nearby location). Then the Rules tab: paste the contents of `firestore.rules` and Publish.
4. Project settings (gear) > Your apps > add a Web app (</>), no hosting. Copy the `firebaseConfig` object into `firebase-config.js` in place of `null`.
5. After the app is hosted: Authentication > Settings > Authorized domains > add the site's domain (e.g. `yourname.github.io`).
6. Optional but sensible: once the two accounts exist, turn off new sign-ups (Authentication > Settings > User actions > untick "Enable create (sign-up)") so strangers with the link can't create accounts in the project.

Tested
- `merge()`: 12 cases (new device, newer-wins both ways, removals both ways, re-adds, copies, test books).
- Two browsers against the local Firebase emulator with these rules: create account, sign in on a second device, books arrive, a rating made on one shows on the other in about 0.2 s, removal propagates, an offline edit syncs after reconnecting, reload stays signed in, sign-out keeps the local copy, wrong password shows a message, an unauthenticated read is refused.
- Not tested: a real Firebase project, real phones.

## Author and series order

- The default shelf order is now "Author" (first in the sort menu): by author's last name; within an author, each series together in number order, then standalone books by year. (`author` comparator in `visibleBooks()`.) Existing libraries are switched to it once (`prefs.byAuthor`); the other sort options still work.
- Each book has `series` (name) and `seriesNo` (number, halves allowed), editable in the book's details. `guessSeries()` fills them at lookup only when the title or subtitle spells the series out; the book databases mostly don't, so expect to type them.
- Test books now come from nine invented authors with invented series so the grouping can be seen.

## The loft (home screen)

The app opens on `art/loft.webp`, an isometric drawing of Madison's loft, inside `#loft`. An SVG laid over it holds one polygon
per bookcase (`data-case="0"`–`"8"`); tapping one calls `openCase(i)`, which leaves the loft and scrolls the shelf view to that
case. `atHome` (not saved) is true at every launch; the title, the ⌂ button in the pager and "Back to the loft" in the menu call
`goHome()`. Searching or choosing Spines / Covers / Register leaves the loft. With no books, the empty message shows instead.

The first nine bookcases are the loft's: `LOFT_CASES = [6, 6, 6, 3, 3, 3, 3, 3, 3]` shelves (three tall and one short on the
north wall, five short on the east wall). Books fill them in the current sort order; overflow goes into extra six-shelf cases.
All nine are always shown, even when empty, except while searching.

The picture and the polygon coordinates come from one generator script (not in this folder); if the drawing is regenerated,
the polygons and the `width`/`height`/`viewBox` in `index.html` must be regenerated with it. The books drawn in the picture
are decoration and do not reflect the real library.

## How shelves are filled (spines view)

Every full shelf holds 6–8 books (`BOOKS_MIN`, `BOOKS_MAX`). Spine thickness is what flexes:
`thickness = (shelf width − ornaments − 3px × (things on the shelf − 1)) ÷ books`, held between 28 and 58px (`SPINE_MIN`,
`SPINE_MAX`). Page count sets a book's thickness relative to its neighbours; the shelf is then scaled to fit. About 40% of
shelves carry one or two ornaments (`DECOR_SHELVES`), 110px at most (`DECOR_MAX`) and never so much that six 28px books no
longer fit. The count is picked at random from those in 6–8 that leave an average of at least 32px a book (`SPINE_COMFY`), so shelves with
ornaments hold fewer. A shelf's ornaments and count are seeded by its first book, so they stay put between visits. The last shelf may
hold fewer than six and keeps natural thicknesses. Covers view is unchanged: as many 96px covers as fit.
Nine loft cases = 36 shelves = 216–288 books; more than that overflows into extra tall cases.

## Accounts: sign-in page, avatar menu, profile, settings

- With `firebase-config.js` filled in, the app opens on the sign-in page (`#gate`) and nothing else is reachable until someone
  signs in. Firebase keeps the person signed in on that device until "Sign out". With no config (the preview), there is no
  sign-in and the library stays on the device.
- Signing out removes the books from the device (they stay in the account), so the next person to sign in starts clean.
- The round button in the header shows the person's photo or initials. Its menu has Profile, Settings and Back to the loft.
- Profile: name, photo and the library in numbers (books, value, authors, series, ratings, pages, edition counts).
  The name and photo are one document, `users/{id}`, so they follow the account. `firestore.rules` must allow that
  document; until the rules in the Firebase console match that file, the name and photo stay on the device they were set on.
- Settings: sync status, export and import, the test-book buttons, sign out.
- Price: each book has an optional `price` (US dollars). A lookup fills it with Google Books' retail list price when there is
  one (`priceAuto: true`); the owner can change it in the book's details. Profile can look up prices for books that have none.
- `tools/account.js` checks all of this in a phone-sized browser (it expects the preview copy on port 8001 and the app on 8002).
