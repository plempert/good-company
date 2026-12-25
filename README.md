# Good Company

Make companionship a daily habit. A small, local-first web app that reminds you to invite people to spend time together.

**Open it: https://plempert.github.io/good-company/**

Plain HTML, CSS and JavaScript: no dependencies, no build step, no server-side code.

## Run

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

Then open http://localhost:4173. Tests are at http://localhost:4173/tests.html.

On a phone, open the link above and add it to the home screen. Data belongs to the address and browser it was entered in; move it with CSV export and import.

## Where things are

- `js/core.js`: dates, scheduling, contact links, CSV and vCard files
- `js/db.js`: on-device storage (IndexedDB)
- `js/app.js`: screens and interaction
- `sw.js`: offline cache

## Platform limits

- **Phone contacts:** the contact picker exists in Chrome on Android. Elsewhere, import a vCard (`.vcf`).
- **CSV** includes photos, as text in the last column. A spreadsheet may cut them short when it saves; damaged photos are skipped on import. Importing over an existing person keeps their photo unless the file has one.
