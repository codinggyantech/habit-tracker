# Backup and recovery

Habit Tracker is local-first, but it is not local-only. The goal is that losing a
phone, clearing browser data, or forgetting a password never loses your history.

## The three copies

| Copy | Where | Updated | Purpose |
|---|---|---|---|
| **Cloud database** | Supabase | every change (when signed in) | source of truth, restore on a new device |
| **Google Sheet** | your Google account | **daily, server-side** | append-only history, readable anywhere |
| **Local browser** | `localStorage` | every change | fast, works offline |

Plus manual **JSON** and **Excel `.xlsx`** exports for a portable snapshot.

The daily sheet is the copy that does not depend on your phone being on.

---

## Daily Google Sheets append

Implemented in [`backup/apps-script/`](../backup/apps-script/README.md).

A Google Apps Script runs on Google's servers at about **00:10** in your time zone
and backs up **yesterday**. It pulls from Supabase with the REST API and appends:

- `Daily_Goals` — one row per goal per day, with done/target/percent/status/streak
- `Daily_Summary` — active, completed, archived, logged today, total logs
- `Logs` — every log entry
- `Tasks` — current task snapshot
- `Meta` — last run, row counts, status

### Why Apps Script

- Free, no server to maintain.
- Runs even when the phone is off or lost.
- The sheet is easy to open on any device and share with yourself.
- Re-running a day is safe: rows are de-duplicated by `date + user + goal`.

### Why not the browser

A browser tab or PWA cannot be trusted to be open at midnight, especially on iOS.
Background Sync is not reliable for a guaranteed daily job. The scheduler must run
on a server.

### Other schedulers

| Tool | When to use |
|---|---|
| **Supabase Cron + Edge Function** | several users, centralized retries |
| **GitHub Actions** | code already on GitHub |
| **Vercel / Cloudflare Cron** | app hosted there |
| **Make / Zapier / n8n** | no-code, paid at scale |

The Apps Script is the simplest starting point and can be replaced later without
changing the sheet layout.

---

## Excel `.xlsx` export

In the app: **Backup → Export Excel (.xlsx)**.

It builds a real workbook with:

- **Summary** — totals and generated date
- **Goals** — name, type, category, priority, visibility, lifecycle, dates, target,
  done, unit, percent, streak, archived, completed date
- **Logs** — every log
- **Tasks** — boards and tasks
- **Categories** — your categories

The writer is `xlsx.js`, with no dependencies. It uses stored ZIP entries, so the
file is a little larger than a compressed workbook but opens normally in Excel,
Numbers, LibreOffice, and Google Sheets.

You can also download the Google Sheet as Excel: **File → Download → Microsoft
Excel (.xlsx)**.

---

## What gets backed up

- Goals, including `archivedAt` and `keepCompleted`.
- Every log, including backdated logs.
- Boards and tasks.
- Categories and settings.

Deleted goals disappear from the app and from the cloud, but **past daily rows in
the sheet stay** — the sheet is a history, not a mirror.

---

## Recovery playbook

| Situation | Recovery |
|---|---|
| New phone | Open the app, sign in, cloud data pulls automatically |
| Browser data cleared | Sign in again, or **Backup → Import** a JSON file |
| Forgot password / lost email | Open the Google Sheet; the full history is there |
| Supabase project deleted | The sheet has the daily rows; recreate Supabase and import a JSON/Excel backup |
| Accidental delete | Import the last JSON/Excel export; the sheet shows the old values |
| Wrong device data | Sign in; choose **Use my cloud data** in the conflict prompt |

---

## Setup checklist

- [ ] Supabase project created
- [ ] `supabase/schema.sql` run
- [ ] `config.js` has the URL and anon key
- [ ] Signed in on the phone and uploaded local data
- [ ] Google Sheet created and kept private
- [ ] `backup/apps-script/Code.gs` pasted into the sheet's script editor
- [ ] `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` added to Script Properties
- [ ] Script time zone set to yours
- [ ] `setupSheets`, `testConnection`, `backupYesterday` run successfully
- [ ] Daily trigger created
- [ ] A test `.xlsx` downloaded from the app

Once all boxes are ticked, losing the phone no longer risks the data.
