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

- `js/core.js`: dates, scheduling, contact links, CSV, vCard and calendar files
- `js/db.js`: on-device storage (IndexedDB)
- `js/reminder.js`: daily reminder rules, shared by the page and service worker
- `js/app.js`: screens and interaction
- `sw.js`: offline cache and background reminder

## Platform limits

- **Daily notification:** without a server, only installed Chromium apps can check in the background, at a time the browser chooses. Elsewhere it appears only while the app is open. Settings offers a daily calendar reminder that works everywhere.
- **Phone contacts:** the contact picker exists in Chrome on Android. Elsewhere, import a vCard (`.vcf`).
- **CSV** leaves out photos. Importing over an existing person keeps their photo.
