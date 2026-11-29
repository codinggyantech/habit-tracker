# Daily Google Sheets backup (Apps Script)

This folder contains a Google Apps Script that appends your Habit Tracker data to
a Google Sheet every day, **on Google's servers**. Your phone can be off, lost, or
closed — the backup still runs.

It reads from the Supabase database created in Phase 1. The cloud database is the
source of truth; the sheet is the append-only, human-readable backup.

---

## What it creates

| Tab | One row per | Contents |
|---|---|---|
| `Daily_Goals` | goal per day | date, user, email, goal, category, priority, type, target, done, unit, percent, status, streak, archived, completed date, start, end |
| `Daily_Summary` | user per day | active, completed, archived, logged today, total logs, total goals |
| `Logs` | log entry | date, user, goal, category, type, amount, unit |
| `Tasks` | task | board, title, status, priority, due, minutes, focus, created, done, last seen |
| `Meta` | run per day | last run, users, rows added, status |

Re-running the same day is safe. Rows are de-duplicated by `date + user + goal`
(and by log/task id), so a retry never duplicates data.

By default the daily trigger runs at about **00:10** and backs up **yesterday** —
the day that just finished.

---

## Setup (about 10 minutes)

### 1. Create the sheet

1. Go to [sheets.new](https://sheets.new) and name it, for example **Habit Tracker Backup**.
2. Keep this sheet private. It contains your full history.

### 2. Open the script editor

In the sheet: **Extensions → Apps Script**. Delete the default `myFunction` code
and paste the whole of [`Code.gs`](Code.gs).

### 3. Add your Supabase details

In the Apps Script editor: **Project Settings (⚙) → Script Properties → Add script property**.

| Property | Value |
|---|---|
| `SUPABASE_URL` | `https://YOUR-PROJECT-REF.supabase.co` |
| `SUPABASE_SERVICE_KEY` | your project's **service_role** key |

> **Security:** the `service_role` key bypasses Row Level Security, so it can read
> every user's rows. It is stored only in this script's properties and is never
> shipped to the app. Do not paste it into `config.js`, a public repo, or a chat.
> If you only want one user's data, use that user's own login flow instead, or
> ask for the restricted-reader variant.

Find both values in Supabase: **Project Settings → API**.

### 4. Set the time zone

**Project Settings → Time zone** → choose your local time zone. The daily trigger
and the “yesterday” date use this time zone.

### 5. Create the tabs and test

1. In the editor, choose the function **`setupSheets`** and click **Run**.
2. Approve the permissions Google asks for (Sheets + external requests).
3. Choose **`testConnection`** and run it. You should see how many profiles the
   key can read.
4. Choose **`backupYesterday`** and run it. The sheet should fill with rows.

If you see an error, jump to **Troubleshooting** below.

### 6. Schedule it

1. Choose the function **`createDailyTrigger`** and run it once.
2. Or do it by hand: **Triggers (clock icon) → Add trigger**
   - Function: `backupYesterday`
   - Event source: Time-driven
   - Type: Day timer
   - Time: midnight to 1am

The menu **Habit backup** in the sheet also lets you run any of these later.

---

## Using the menu

After the script is installed, open the sheet and use **Habit backup**:

- **Set up sheets** — creates any missing tabs.
- **Schedule daily backup** — installs the 00:10 trigger.
- **Back up yesterday** — manual run for the day that just ended.
- **Back up today** — snapshot the current day so far.
- **Back up a date…** — backfill any `YYYY-MM-DD`.
- **Test Supabase connection** — checks the URL and key.

Backfilling is useful when you first set this up: run a few dates to build history.

---

## How it works

1. Apps Script calls Supabase's REST API with the service key.
2. It reads `profiles`, `categories`, `goals`, `logs`, `boards`, `tasks`.
3. For each goal it calculates the same numbers as the app:
   - `done`, `target`, `percent`
   - completion date (first date the target was reached)
   - 30-day auto-archive rule
   - streak
   - lifecycle: `active`, `completed`, `archived`, `upcoming`, `expired`
4. It appends new rows and updates the `Tasks` snapshot.
5. It records the run in `Meta`.

The progress logic mirrors `app.js` and `mcp-server/habit_core.py`. If you change
the rules in the app, update `statsFor_` here too.

---

## Excel vs Google Sheets

- **Google Sheets** is the automatic daily backup: live, append-only, viewable on
  any device, and safe if your phone is lost.
- **Excel `.xlsx`** is a portable snapshot. In the app open **Backup → Export
  Excel (.xlsx)** to download Summary, Goals, Logs, Tasks, and Categories.
- To get an `.xlsx` from the sheet: **File → Download → Microsoft Excel (.xlsx)**.

For a weekly email copy, add a second time-driven trigger that calls a small
function which emails the spreadsheet link or an exported file. Ask if you want
that added.

---

## Recovery

| Situation | What to do |
|---|---|
| New phone | Install/open the app, sign in, pull the cloud copy |
| Forgot password / lost email access | Open this Google Sheet; the history is there |
| App data cleared | Sign in again, or import a JSON/Excel backup |
| Supabase project lost | The sheet still has every daily row; use it as the record |
| Sheet deleted | Supabase still has the data; recreate the sheet and run a backfill |

---

## Troubleshooting

**“Set SUPABASE_URL and SUPABASE_SERVICE_KEY…”**
Add both script properties, then run again.

**`401` / `403` from Supabase**
The key is wrong or was rotated. Copy the current `service_role` key.

**`relation "public.profiles" does not exist`**
Run [`supabase/schema.sql`](../../supabase/schema.sql) in the Supabase SQL editor.

**Rows are duplicated**
The script de-duplicates by `date + user + goal`. If you edited the `date` column
into a different format, or renamed a user between runs, the key changes. Keep the
date as `YYYY-MM-DD`.

**The trigger did not run**
Open **Triggers** and check the last run status. Apps Script needs the sheet to
exist; deleting the sheet or revoking permissions stops the trigger.

**“Service invoked too many times”**
You are backfilling a lot at once. Run one date at a time, or wait a minute.

**I want only my own data**
Use a dedicated Supabase project for yourself, or ask for a variant that calls a
`security definer` function restricted to one user id instead of the service key.
