# Habit Tracker

A mobile-friendly habit, goal, and task tracker. It works fully offline in the
browser, and can optionally sync to **one Google Sheet** when you sign in.

- **Guest mode** — no account needed; data stays in `localStorage`.
- **Connected mode** — Google sign-in + one sheet for your goals, logs, tasks,
  friends and shared goals. Automatic, pull-on-open and manual sync.
- **Backups** — JSON, Excel `.xlsx`, CSV, plus the same Google Sheet as a live copy.
- **No server and no Supabase required.**

## Files

| File | Role |
|---|---|
| `index.html` | Page shell, tabs, sheets, script order |
| `style.css` | Styles, light/dark themes, responsive layout |
| `app.js` | Goals, logging, stats, charts, insights, backup, forms |
| `boards.js` | Boards, tasks, Inbox, focus, plan import/export |
| `google-auth.js` | Google sign-in (Identity Services), no secret needed |
| `users.js` | `Users` tab registry (email → user ID) and per-person tab names |
| `sheets-sync.js` | One-sheet sync: auto push, pull on open, manual button |
| `friends.js` | Friends, shared goals and contributions in the same sheet |
| `reminders.js` | In-app reminders and browser notifications |
| `config.js` | Client ID + Sheet ID injected at deploy time (empty = local-only) |
| `cloud.js` | Optional Supabase sync (not needed for Sheets mode) |
| `xlsx.js` | Dependency-free `.xlsx` writer |
| `backup/apps-script/` | Optional legacy daily append (Supabase-based) |
| `.github/workflows/deploy.yml` | GitHub Pages deploy + secrets injection |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Installable PWA |

## Goal types

- **Total amount** — e.g. 500 push-ups in 60 days. Tap the quick-add button (+20) or "custom".
- **Number of times** — e.g. 11 workouts. Each tap logs one.
- **Daily habit** — once a day, tracks streaks.

## Goal lifecycle

- **Active** — started, not ended, target not reached.
- **Completed** — target reached. Leaves Today and Active immediately.
- **Archived** — manually archived, or completed more than 30 days ago.
- **Upcoming** — start date in the future.
- **Expired** — the period ended before the target was reached.

The Goals tab has **Active / Completed / Archived / All** filters. Completed and
archived goals keep their full history and still appear in Insights. Use
**↻ Start again** to create a fresh run with the same settings, or **↩ Unarchive**
to move a goal back to Completed.

## Priorities, categories, and order

- **Priority** per goal (High / Medium / Low). Tap the chip to cycle it.
- **Group by** Category or Priority, and **Order** by Priority first or My order.
- **Reorder** (Goals tab): move goals up/down; this sets "My order".
- **Your own categories**: Goals → Categories (rename, icon, color, add, delete).

## Boards, tasks, and plans

- **Boards tab**: several boards, each with To do / Doing / Done, due dates,
  minutes, priorities, and ★ focus.
- **Focus today**: pick tasks to finish today. Quick tasks go to the **Inbox**,
  already focused. Focus also shows on Today.
- **Import plan**: Boards → Import plan → load the 60-day master plan (4 boards,
  240 dated tasks, 10 starter habits), or import your own `.json` / `.csv`
  (see `docs/plan-format.md`).
- Each board can show its **related habits** from a category.

## One account, one sheet, everyone together

1. Create a Google Sheet with the account that should own everything.
2. Create a Google OAuth Client ID (Sheets API enabled) and allow your deployed
   URL as a JavaScript origin. The Client ID is public — there is no secret.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_SHEET_ID` as GitHub Secrets/Variables, or
   paste the Sheet ID into **Backup → Google Sheet sync** on each device.
4. Sign in with 👤 → **Sign in with Google**.
5. Share the sheet with your friends as **Editors**. They sign in with their own
   Google account, use the same Sheet ID, and see the same data.

The sheet has a `Users` tab (one row per Google account with a stable user ID),
personal tabs per user (`Goals_u…`, `Logs_u…`, `Tasks_u…`, `Summary_u…`), and
shared tabs (`Friends`, `SharedGoals`, `Members`, `Contributions`). Shared goals
have a `group_id`; each contribution records the group ID and the member's user
ID, so everyone sees who did what and the combined total. In the Friends tab you
can add friends by email, create shared goals and see side-by-side progress.

- **Automatic**: every change pushes to the sheet after ~1.5 seconds.
- **On open**: the app pulls the latest sheet data if nothing is unsynced locally.
- **Manual**: Backup → Google Sheet sync → **Sync now**.
- Guest mode still works with no config; signing out keeps the local copy.

Full setup, sharing and privacy notes: `docs/sync.md`. Supabase is optional and
not used by this flow (`docs/cloud.md`).

## Backup and recovery

- **Backup → Export backup (JSON)** — full v3 restore file (goals, logs,
  categories, settings, boards, tasks).
- **Backup → Export Excel (.xlsx)** — Summary, Goals, Logs, Tasks, Categories
  (a readable report, not a restore file).
- **Backup → Export logs / tasks (CSV)** — flat tables.
- **Backup → Import backup** — validates a JSON file, skips bad rows with
  warnings, then **replaces** local data after confirmation (no merge). The
  next sync pushes the restored data to your personal tabs.
- **Boards → Import plan** — adds boards/tasks from JSON or CSV
  (`docs/plan-format.md`).
- **Live sheet copy** — with Google sign-in + Sheet ID, the same sheet above is
  kept up to date automatically. This is the recommended backup.
- **Daily Google Sheets append (optional, legacy)** — `backup/apps-script/`
  still uses Supabase; it runs at about 00:10 and appends daily snapshots. Not
  needed for the one-sheet flow.

Details and recovery playbook: `docs/backup.md`.

## MCP server (connect an AI / Ollama)

See `mcp-server/README.md`. It reads and writes the same JSON file the app
exports/imports, and mirrors the goal lifecycle maths.

## Run it on your computer

Opening `index.html` directly works for most things. For cloud sign-in and the
service worker, serve it:

```bash
cd habit-tracker
python -m http.server 8000
```

Then open <http://localhost:8000>.

## Put it on GitHub Pages (free)

1. Push this folder to the repo root (`main` or `deployment`).
2. Repo → Settings → Pages → Source: **GitHub Actions**.
3. Add `GOOGLE_CLIENT_ID` and `GOOGLE_SHEET_ID` under Settings → Secrets and
   variables → Actions (Supabase secrets are optional).
4. Push again or run **Actions → Deploy Habit Tracker to GitHub Pages → Run workflow**.
5. Site: `https://YOUR_USER.github.io/habit-tracker/`. On your phone, use
   **Add to Home Screen** to install it.

The workflow injects the config at build time. No keys are committed to git.

## Good to know

- Guest data is per browser/device. Export before moving devices.
- Clearing browser data deletes the local copy; the sheet sync or a backup prevents loss.
- Sharing the sheet with friends gives them Editor access to **all** tabs,
  including your personal ones. See `docs/sync.md` for the privacy trade-off.
- Reminders work while the app is open; true background push needs a server.

## Roadmap

- Friends/comments, an activity feed and member roles on shared goals.
- Import preview/merge, browser end-to-end tests, MCP tools for boards/friends.

See `FEATURES.md` for what is built and `FEATURE-ROADMAP.md` for the plan.
