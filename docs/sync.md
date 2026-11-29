# One sheet, one account, everyone in the same place

The app is local-first, but when you sign in with Google it uses **one Google
Sheet for everything**:

| Tab | What it holds |
|---|---|
| `Users` | Registry: `user_id`, `email`, `name`, `created_at` — one row per Google account |
| `Goals_u…` / `Logs_u…` / `Tasks_u…` / `Summary_u…` | **Your personal sheet**: one set of tabs per user ID, so people never overwrite each other |
| `Friends` | Friend requests with both user IDs and accepted/removed markers |
| `SharedGoals` | Shared goal definitions keyed by `group_id` (owner + owner user ID) |
| `Members` | `group_id` → `user_id` + email + role |
| `Contributions` | `group_id` → `user_id` + amount + date (who did what) |

There is no Supabase and no server. Google Identity Services gives us your
email; the Sheets API reads/writes the sheet. The account is registered in the
`Users` tab on first sign-in and gets a stable ID like `u1a2b3c4d5`. Every
personal tab is suffixed with that ID. A shared goal gets a `group_id` like
`g-abc123…`, and each member's contributions carry both the group ID and their
user ID, so combined progress is just the sum of rows for that group.

The sheet is shared the normal Google way, so **anyone you give Editor access
can see and edit all tabs** — including everyone's personal tabs. That is the
trade-off for one sheet. For private personal data, give each person their own
Sheet ID in **Backup → Google Sheet sync** and keep only the social tabs shared.

## 1. Create the sheet (one time, with the account you want)

1. Sign in to Google with the account that should own the data.
2. Create a Google Sheet, e.g. **Habit Tracker**.
3. Copy its ID from the URL:
   `https://docs.google.com/spreadsheets/d/`**`THIS_PART`**`/edit`
4. Rename it anything you like — the app creates the tabs automatically.

## 2. Get a Google OAuth Client ID

1. Go to <https://console.cloud.google.com/apis/credentials>.
2. Create or select a project.
3. Enable **Google Sheets API**.
4. Configure the OAuth consent screen (External or Internal; add your own
   email as a test user if the app is in Testing).
5. Create credentials → **OAuth client ID** → Application type: **Web application**.
6. Under **Authorised JavaScript origins**, add:
   - `http://localhost:8000` (local testing)
   - `https://YOUR_USER.github.io` (deployed app)
7. Under **Authorised redirect URIs**, add:
   - `https://YOUR_USER.github.io/habit-tracker/`
8. Copy the **Client ID** (there is no client secret for this flow).

### Where to find them from your Google account

- **Sheet ID** — open the spreadsheet while signed in with your Google/Gmail
  account. Look at the address bar:
  `https://docs.google.com/spreadsheets/d/` → the long string between `/d/`
  and `/edit` is the ID. It is not in your inbox; it is in the sheet URL.
- **Client ID** — it is created in Google Cloud Console, not in Gmail. Open
  <https://console.cloud.google.com/apis/credentials> while signed in with the
  same Google account, choose the project, and click the OAuth client name.
  The value under **Client ID** ends in `.apps.googleusercontent.com`. If you
  never created one, follow steps 1–8 above — there is nothing to "find" yet.
- Make sure the Google account shown in the top-right of Cloud Console is the
  one that owns the sheet, and add it as a **Test user** on the OAuth consent
  screen while the app is in Testing mode.

## 3. Put the values in the deployment

Repo → **Settings → Secrets and variables → Actions**:

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | The Client ID from step 2 |
| `GOOGLE_SHEET_ID` | The ID from step 1 |

They can be Secrets or Variables — the workflow reads either. Then push to
`main` or `deployment`, or run **Actions → Deploy Habit Tracker to GitHub Pages
→ Run workflow**. The workflow writes both values into `config.js` at build
time, so no real values are committed to git.

For local testing, copy `config.local.example.js` to `config.local.js`, fill in
the same two values, and add `<script src="config.local.js"></script>` after
`config.js` in `index.html`. `config.local.js` is gitignored. You can also just
paste the Sheet ID into **Backup → Google Sheet sync** on the device.

## 4. Share the sheet with friends

1. Open the sheet → **Share**.
2. Add each friend's Google account as **Editor**.
3. Copy the link and send it to them (`Friends → Invite link` does this).
4. On their device they sign in with **their** Google account, set the same
   Sheet ID (pre-filled from the deploy config), and open the Friends tab.

When a friend opens the app, the Friends tab reads the same sheet, so requests,
shared goals, members and contributions show up for everyone.

## 5. How data gets pushed

Every change calls `save()` in `app.js`, which writes local `localStorage` first
and then calls `SheetsSync.changed()`. That sets a dirty flag and starts a
1.5-second debounce, so a burst of logging results in one push. `syncNow()`:

1. gets a Google access token (silent refresh if it expired),
2. registers/reads your user ID in the `Users` tab,
3. ensures your four personal tabs exist (`Goals_u…`, `Logs_u…`, `Tasks_u…`,
   `Summary_u…`),
4. `clear`s each personal tab and `PUT`s the fresh values with the Sheets API,
5. clears the dirty flag and records the last-sync time.

- **Pull on open**: if nothing is unsynced locally, the app reads your own
  `Goals_u…`, `Logs_u…` and `Tasks_u…`, rebuilds local state, and renders it.
- **Manual**: **Backup → Google Sheet sync → Sync now** force-pushes everything.
- **Friends tab**: refreshes on open, on tab visibility, and when you tap Refresh.
- Personal tabs are rewritten per user, so one device cannot erase another
  user's goals. Social tabs are append-only, so contributions are never
  overwritten. Within one user's personal tabs, last write wins across devices.

## 6. Import and export (local files)

These work in guest mode too — no Google account or sheet required.

- **Backup → Export backup (JSON)** — `exportPayload()` writes the whole v3
  file: categories, settings, goals (with calculated lifecycle/summary), logs,
  boards and tasks. It is the full restore file.
- **Backup → Export Excel (.xlsx)** — `xlsx.js` builds Summary, Goals, Logs,
  Tasks and Categories sheets. This is a readable report, not a restore file.
- **Backup → Export logs (CSV)** — date, goal, category, type, amount, unit,
  priority.
- **Boards → Export tasks (CSV)** — the task table as a spreadsheet.
- **Backup → Import backup** — pick a JSON file; `parseImport()` validates it
  (supports old v1/v2 files too), skips bad rows with warnings, and after you
  confirm, **replaces** current local data. It does not merge.
- **Boards → Import plan** — JSON or CSV plan into Boards (see
  `docs/plan-format.md`). This adds boards/tasks and starter habits.

Import/export only touch this browser. After an import, the next sync pushes
the restored data to your personal tabs. See `docs/data-format.md` for the
exact schema.

## What is public?

- The OAuth Client ID and Sheet ID are in the deployed JavaScript. Both are
  public identifiers, not passwords.
- Access is controlled by Google's Share dialog. Only people you add as
  Editors can read or write the sheet.
- The browser stores your Google access token in `localStorage` on that device.
  Sign out clears it. Do not use a shared computer for private data.
- Supabase keys are only used if you explicitly enable Supabase; the Sheets
  flow does not need them.
