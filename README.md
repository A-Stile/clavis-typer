# clavis

> *festina lente* — make haste slowly.

A quiet typing desk for programmers, inspired by [Monkeytype](https://monkeytype.com). Practise real
code across 8 languages, then read your speed, accuracy, consistency and history without the noise.

## Features

- **480 real snippets** — 60 per language across 8 languages, with mixed / easy / medium / hard difficulty
- **Editor-like typing** — per-character feedback, backspace, auto-indent and VS Code-style auto-pairs
- **No-repeat shuffle** — the next snippet stays fresh until every snippet in the current pool has been used
- **Two modes** — timed sprint (15 / 30 / 60 / 120s) or full snippet
- **Command line** — open it with `esc` or `cmd/ctrl + shift + p` to change language, theme and settings
- **Results** — WPM chart, raw speed, accuracy, consistency, errors and character breakdown
- **Profile** — personal bests, averages, streaks, activity heatmap, recent tests and language mix
- **Cycle snippets** — the **next** button switches to another test without touching your settings
- **Themes** — ink, parchment, fjord, nocturne, moss and ash
- **Local-first** — everything is stored in `localStorage`; export your data as JSON at any time

## Run it

The app is a dependency-free static site, but it uses ES modules, so it must be served over HTTP
(opening `index.html` directly with `file://` will not work).

```sh
cd progtype
python3 -m http.server 4173
```

Open <http://localhost:4173>.

Any static file server works, for example:

```sh
npx serve .
# or
php -S localhost:4173
```

## Using the app

- Start typing anywhere on the test screen — the timer starts on your first keypress.
- `Tab` then `Enter` restarts the test. The hint fades on its own if you change your mind.
- `⌘ / Ctrl + Enter` cycles to a different snippet while typing or from the results view.
- The **restart** button repeats the current snippet; **next** cycles to a different one. A shuffled queue keeps the same snippet from coming back until its pool is exhausted. **mixed** difficulty draws from all three levels.
- `Backspace` clears the previous character.
- `Enter` moves to the next line; with auto-indent enabled, leading whitespace is skipped automatically.
- Typing an opening bracket or quote fills its partner, the way an editor does.
- `Esc` (or `cmd/ctrl + shift + p`) opens the command line. Start typing to filter: `theme`, `python`,
  `toggle auto pairs`, `export`, and so on.
- The gear icon holds themes, toggles, your profile name, JSON export and stat reset.
- Your progress is saved automatically in the browser. Use **export json** in settings to back it up.

## Project layout

```
progtype/
├── index.html        # app shell and all views
├── css/styles.css    # structure, responsive layout and base themes
├── css/skin.css      # clavis identity: type, palette, command line, refinements
├── js/snippets.js    # language definitions and code snippets
├── js/app.js         # typing engine, storage, charts and UI logic
└── README.md
```

## Data & privacy

No accounts, tracking or analytics. All tests, settings and your profile name live in your browser's
`localStorage` under the key `clavis.v1`; clearing site data removes everything. Settings saved by the
original `progtype.v1` key migrate automatically on first load. The page loads Fraunces and DM Mono
from Google Fonts, but falls back to system serif and monospace faces when offline.

The dashboard starts empty: every number you see comes from tests you actually typed in this browser.
There is no server and no leaderboard, so nothing is invented or borrowed from other people.
