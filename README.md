# clavis

> *festina lente* — make haste slowly.

A quiet typing desk for programmers, inspired by [Monkeytype](https://monkeytype.com). Practise real
code across 8 languages, paste your own source, then read your speed, accuracy, consistency and
history without the noise. A shared daily challenge and fixed time boards add leaderboards for
registered accounts.

## Features

- **480 built-in snippets** — 60 per language across 8 languages, with mixed / easy / medium / hard difficulty
- **Paste your own code** — type any snippet or file you like, with no length limit; custom runs are practice-only
- **Daily leaderboard** — everyone registered types the same snippet each day; only signed-in accounts can post
- **Time boards** — separate WPM ladders for every language, difficulty and 15 / 30 / 60 / 120s limit
- **Integrity engine** — server-side speed ceilings, composite risk signals and browser telemetry catch automated or impossible runs
- **Bot quarantine** — flagged accounts are permanently removed from human ladders and ranked on their own evidence board
- **Never runs dry** — timed tests stitch enough snippets together that the clock always stops first
- **Editor-like typing** — per-character feedback, backspace, auto-indent and VS Code-style auto-pairs
- **No-repeat shuffle** — the next snippet stays fresh until every snippet in the current pool has been used
- **Two modes** — timed sprint (15 / 30 / 60 / 120s) or full snippet
- **Command line** — open it with `esc` or `cmd/ctrl + shift + p` to change language, theme and settings
- **Results** — WPM chart, raw speed, accuracy, consistency, errors and character breakdown
- **Profile** — personal bests, averages, streaks, activity heatmap, recent tests and language mix
- **Cycle snippets** — the **next** button switches to another test without touching your settings
- **Themes** — ink, parchment, fjord, nocturne, moss and ash
- **Local stats** — practice history stays in `localStorage`; export it as JSON at any time

## Run it

The local server is dependency-free, but the app uses ES modules and includes a small Node server for
accounts and the leaderboard. Node 18 or newer is required.

```sh
cd progtype
npm start
```

Open <http://localhost:4173>.

The server does three jobs at once: serves the static app, serves the JSON API, and keeps accounts and
scores in `server/data/clavis.json` (created on first registration). That file is gitignored.

For development with automatic restarts:

```sh
npm run dev
```

### Netlify

The repository is ready to deploy as-is. Netlify runs a small build that publishes only the app
files, then runs the API as a Netlify Function:

- **Publish directory:** `dist`
- **Functions directory:** `netlify/functions`
- **Build command:** `npm run build`

`netlify.toml` already contains those settings. The build copies `index.html`, `css/`, `js/` and
`_headers` into `dist/`, so `server.js`, the database directory and this README are never published
as static files. `netlify/functions/api.js` handles every `/api/*` request, and
`server/blob-storage.js` stores accounts, scores, permanent bot flags and 30-day login sessions in
Netlify Blobs. Sessions survive function cold starts and redeploys, so signing in on the site keeps
working on later visits.

### Other static hosts

You can still host the app as a static site (GitHub Pages, S3, and so on). The typing app, custom
pasted code and local stats work without a backend. The leaderboard needs an API:

1. Deploy `server.js` somewhere that runs Node (Render, Railway, Fly.io, a VPS).
2. Point the static app at it by adding this **before** `js/app.js` loads in `index.html`:

   ```html
   <script>window.CLAVIS_API_URL = "https://your-clavis-api.example.com";</script>
   ```

   Alternatively edit `js/config.js` directly.
3. Give the API the static site's origin so cookies work across sites:

   ```sh
   CLAVIS_CORS_ORIGIN=https://clavis.example.com npm start
   ```

   Use a comma-separated list for multiple origins. Cross-site cookies require HTTPS on both sides.

Optional environment variables: `PORT` (default `4173`), `HOST` (default `0.0.0.0`) and
`CLAVIS_DB_FILE` (default `server/data/clavis.json`).

## Using the app

- Start typing anywhere on the test screen — the timer starts on your first keypress.
- `Tab` then `Enter` restarts the test. The hint fades on its own if you change your mind.
- `⌘ / Ctrl + Enter` cycles to a different snippet while typing or from the results view.
- The **restart** button repeats the current snippet; **next** cycles to a different one. A shuffled queue keeps the same snippet from coming back until its pool is exhausted. **mixed** difficulty draws from all three levels.
- **paste** opens the custom-code panel. Choose a language, paste anything from one line to a whole file, and press **type this**. Custom runs never enter the leaderboard.
- `Backspace` clears the previous character.
- `Enter` moves to the next line; with auto-indent enabled, leading whitespace is skipped automatically.
- Typing an opening bracket or quote fills its partner, the way an editor does.
- `Esc` (or `cmd/ctrl + shift + p`) opens the command line. Start typing to filter: `theme`, `python`,
  `paste`, `leaderboard`, `bot`, `export`, and so on.
- The gear icon holds themes, toggles, your profile name, JSON export and stat reset.
- Your practice progress is saved automatically in the browser. Use **export json** in settings to back it up.

## Leaderboards

There are two ranked modes, and both compare identical text rather than unrelated runs.

**Daily challenge**

- One built-in snippet is selected for everyone each day, in full-snippet mode.
- Finish it and the score is submitted automatically. Your best WPM for the day is kept.

**Time boards**

- Pick a language, difficulty (easy / medium / hard) and limit (15 / 30 / 60 / 120s).
- Every board has one fixed, server-generated challenge. It repeats the language's snippets until
  there is enough text that the timer is guaranteed to stop the run first.
- The same score rules apply: at least 85% accuracy, best WPM per account per board.

Create an account or sign in on the **leaderboard** page. Usernames are 3–18 letters, numbers or
underscores; passwords are hashed with scrypt and never stored in plain text. Guests can type and see
the ladders, but only registered accounts appear on them. Custom pasted code, ordinary library runs
and guest runs are never posted.

### Integrity and bot quarantine

Every ranked submission goes through an integrity engine before it can enter a human ladder. A risk
score is built from independent signals rather than a single WPM check:

- **Speed ceilings** — above 300 WPM is treated as impossible, and 280–300 WPM is treated as extreme.
  Either one is enough to quarantine the account.
- **Composite anomalies** — impossible raw speed, superhuman precision, burst runs, cloned or replayed
  test IDs, shared test IDs, impossible or metronomic keystroke cadence, clipboard input, bulk input
  events, synthetic events and `navigator.webdriver` (automation) add additional weight.
- **Server authority** — the server decides the flag. Telemetry can add evidence, but omitting it never
  clears a server-side speed violation, and malformed submissions are still rejected with `400`.

Once an account crosses the risk threshold, the bot flag is permanent. Its scores disappear from the
daily ladder and every time board immediately, including scores posted before the flag. The account
can keep typing, but future ranked runs only update its evidence record on the **bot leaderboard**.
That board shows the best retained run, the challenge, the first detection reason and when the account
was caught. There is no self-service unflag or reset.

This is deliberately strict. Do not submit automated browser tests, pasted runs or scripted input as
ranked scores. The host can inspect the `clavis` store in Netlify Blobs, or `server/data/clavis.json`
when running locally, if an account needs manual review.

Sessions live in memory when you run `server.js` directly, so restarting the local server signs everyone
out; scores, accounts and permanent bot flags survive in the JSON file. On Netlify, sessions are stored
in Netlify Blobs alongside the database and survive cold starts and redeploys.

## Project layout

```text
progtype/
├── index.html        # app shell and all views
├── server.js         # local static server + shared accounts and leaderboard API
├── server/
│   ├── blob-storage.js # Netlify Blobs storage adapter
│   └── data/         # local JSON database (gitignored)
├── netlify/
│   └── functions/
│       └── api.js    # Netlify Function entry point for /api/*
├── netlify.toml      # build, publish, functions and bundling configuration
├── scripts/build.js  # copies the public app files into dist/ for Netlify
├── _headers          # no-cache and security headers on Netlify
├── package.json      # start / dev / build scripts and Netlify Blobs dependency
├── css/styles.css    # structure, responsive layout and base themes
├── css/skin.css      # clavis identity: type, palette, command line, refinements
├── js/snippets.js    # language definitions and code snippets
├── js/app.js         # typing engine, storage, custom code, views and charts
├── js/api.js         # small fetch wrapper for the leaderboard API
├── js/config.js      # optional API base URL for split deployments
├── js/ranked.js      # shared time-board limits, ids and challenge sizing
└── README.md
```

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/me` | Current session user |
| `GET` | `/api/daily` | Today's challenge, including the code to type |
| `GET` | `/api/leaderboard` | Today's top 20, total and your best |
| `GET` | `/api/board?language=python&difficulty=medium&limit=30` | Fixed board challenge, top 20 and your best |
| `GET` | `/api/bots` | Quarantined accounts, retained best evidence and detection reasons |
| `POST` | `/api/register` | Create an account and session |
| `POST` | `/api/login` | Sign in |
| `POST` | `/api/logout` | End the session |
| `POST` | `/api/scores` | Submit or improve a daily or board score; may return `flagged` and `botRank` |

`POST /api/scores` accepts an optional `telemetry` object from the typing client:
`{ keystrokes, backspaces, pasteAttempts, bulkInputs, bulkInputChars, untrustedEvents,
focusLosses, automation, intervals }`. The server uses it to calculate risk, but stores only the
resulting risk score and signal codes, never the raw keystroke intervals.

## Data & privacy

Practice tests, settings and your local profile name live in your browser's `localStorage` under the
key `clavis.v1`; clearing site data removes them. Settings saved under the original `progtype.v1` key
migrate automatically on first load. The page loads Fraunces and DM Mono from Google Fonts, but falls
back to system serif and monospace faces when offline.

The local dashboard starts empty: every practice number comes from tests you actually typed in this
browser. Pasted code never leaves the browser. For the leaderboard, the server stores the account
name, a scrypt password hash, and the score fields needed for ranking (WPM, raw speed, accuracy,
consistency, duration, language and timestamp). On Netlify those records are kept in the site's
Netlify Blob store; locally they are written to `server/data/clavis.json`. For flagged accounts it
also retains the permanent flag, derived risk score and short detection reasons. Raw telemetry
intervals are evaluated in memory and discarded. No email address or tracking is collected.

Bot flags and the bot leaderboard are public. Do not use a username that you would not want shown on
the quarantine board.

Because `localStorage` is tied to an origin, practice stats do not move automatically from a
`*.netlify.app` address to a custom domain. Export your data first if you want to keep a copy.
