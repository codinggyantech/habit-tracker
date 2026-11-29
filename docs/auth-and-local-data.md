# Where users are authenticated, what is stored locally, and how one sheet serves everyone

## 1. Where authentication comes from

There is **no password system in this app** and no Supabase required.

| Item | Source | File |
|---|---|---|
| Sign-in UI / identity | Google Identity Services (`https://accounts.google.com/gsi/client`) | `google-auth.js` |
| What Google returns | `access_token` + `id_token`, then email/name/picture from `userinfo` | `google-auth.js` |
| Scopes requested | `openid email profile https://www.googleapis.com/auth/spreadsheets` | `google-auth.js` |
| Client ID | `config.js` → `GOOGLE_CLIENT_ID` (injected from GitHub Secrets at deploy) | `config.js`, `.github/workflows/deploy.yml` |
| Sheet ID | `config.js` → `GOOGLE_SHEET_ID`, or device override in Backup | `config.js`, `sheets-sync.js` |
| User ID | Generated on first sign-in and registered in the `Users` tab | `users.js` |

Flow: **Google account (email) → `Users` tab row → stable `user_id` → personal + shared tabs.**

## 2. What is stored locally (per device, in `localStorage`)

| Key | Contents | Cleared / changed |
|---|---|---|
| `habitTracker.google.token` | Google access token, expiry, email, name, picture, scope | Written on sign-in, deleted on sign-out |
| `habitTracker.userId` | The stable user ID, e.g. `u1a2b3c4d5` | Set once from the `Users` tab; kept across visits |
| `habitTracker.v1` | **All personal app data**: goals, logs, categories, settings, boards, tasks | Written on every `save()` |
| `habitTracker.v1.unreadable` | Raw copy kept if the main data fails to parse | Written only on parse error |
| `habitTracker.sheets.sheetId` | Device-level sheet ID override (optional) | Backup → Save ID |
| `habitTracker.sheets.dirty` | `1` = unsynced changes exist | Set on save, removed after a successful push |
| `habitTracker.sheets.lastSync` | ISO timestamp of last successful push | Updated after push |
| `habitTracker.sheets.lastError` | Last sync error message | Updated on failure |
| `habitTracker.insights.month` | Currently selected month in Insights | Changed by the month picker |
| `habitTracker.reminders.enabled` | Reminder on/off | Reminders settings |
| `habitTracker.reminders.time` | Daily reminder time (default `09:00`) | Reminders settings |
| `habitTracker.reminders.lastCheck` | Last day the reminder was checked | Daily |
| `habitTracker.reminders.permission` | Browser notification permission result | On permission request |
| `habitTracker.cloud.dirty`, `habitTracker.cloud.syncedAt` | Supabase only (optional, unused in Sheets mode) | Supabase sync |

**Not stored locally:** the `Users` registry, friends, shared goals, members and contributions. Those live in the sheet and are re-read when the Friends tab opens or the tab becomes visible.

## 3. One sheet for every user

The owner creates one Google Sheet and shares it with friends as **Editors**. Everyone signs in with their own Google account and uses the same Sheet ID.

### Important: one spreadsheet, not one spreadsheet per user

- **One spreadsheet file** = one Sheet ID. This is the "one sheet" in the config.
- **Many tabs (worksheets) inside that file** = `Users`, one personal set of tabs per user ID, and the shared tabs.

There is **not** a separate spreadsheet per user by default. All users' goals live in the same spreadsheet, in tabs named with their user ID (e.g. `Goals_uA…`, `Goals_uB…`). A device *can* override the Sheet ID in Backup → Google Sheet sync; if it does, that device points at a different spreadsheet. Keep the same Sheet ID everywhere to stay in one spreadsheet.

### Tabs in that sheet

| Tab | Scope | Key |
|---|---|---|
| `Users` | All users | `user_id`, `email`, `name`, `created_at` |
| `Goals_u…` / `Logs_u…` / `Tasks_u…` / `Summary_u…` | One set per user ID | Every row also has a `User ID` column |
| `Friends` | Shared | `requester_id`, `addressee_id`, status |
| `SharedGoals` | Shared | `group_id` + owner ID |
| `Members` | Shared | `group_id` + `user_id` + role |
| `Contributions` | Shared | `group_id` + `user_id` + amount + date |

Because personal tabs are suffixed with the user ID, two people using the same spreadsheet never overwrite each other's goals. Shared goals use `group_id`; combined progress is the sum of contributions for that group.

### Setup (owner, once)

1. Create the Google Sheet; copy its ID from the URL (`/d/THIS_PART/edit`).
2. Enable Google Sheets API and create an OAuth Client ID in Google Cloud Console; add `https://YOUR_USER.github.io` as an authorised JavaScript origin.
3. Add `GOOGLE_CLIENT_ID` and `GOOGLE_SHEET_ID` to GitHub Secrets/Variables, or paste the Sheet ID into Backup → Google Sheet sync on each device.
4. Share the sheet with friends as **Editors**.

### If the deployed config.js is empty

You can enter both IDs directly in the app: **Backup → One Google Sheet for everything → Google Client ID + Sheet ID → Save connection**. They are saved in this browser (`habitTracker.google.clientId` and `habitTracker.sheets.sheetId`) and work even when GitHub secrets were not deployed. You still need to sign in with Google after saving.

The deploy workflow only deploys from **`main`** — the `github-pages` environment rejects the `deployment` branch. If you pushed both branches, the `main` run may also have been cancelled by the old concurrency rule. Re-run the workflow on `main`, and check **Settings → Pages → Source = GitHub Actions** so the built-in Pages workflow does not overwrite the injected config.

### Setup (each friend, once)

1. Open the app, tap 👤 → **Sign in with Google** with their own account.
2. Make sure the same Sheet ID is set (pre-filled from deploy config, or paste it in Backup).
3. Open the Friends tab — their account is registered in `Users` and their personal tabs are created on the first sync.

### What triggers sync

- **Auto push:** every `save()` sets the dirty flag; after ~1.5 seconds `syncNow()` registers the user, ensures their tabs exist, then clears and rewrites their four personal tabs.
- **Pull on open:** if no local changes are pending, the app reads that user's `Goals_u…`, `Logs_u…`, `Tasks_u…` and rebuilds local state.
- **Manual:** Backup → Google Sheet sync → **Sync now**.
- **Friends:** refreshed on open, on tab visibility, and via the Refresh button.

### Check it works

1. Create a goal on device A; after a moment open the sheet → `Goals_uA…` has the row.
2. On device B (different Google account), sign in; `Users` has two rows and `Goals_uB…` is separate.
3. Friends → create a shared goal; note the `group_id` in `SharedGoals`.
4. Both people log a contribution; `Contributions` has both user IDs under the same group ID and the Friends tab shows combined progress.

Privacy note: anyone with Editor access to the sheet can see every tab, including other people's personal tabs. For private personal data, give each person their own Sheet ID and share only the social tabs.

## 4. How data is put on the sheet and how sorting works

### Writing

- **Personal tabs** (`Goals_u…`, `Logs_u…`, `Tasks_u…`, `Summary_u…`) are **rewritten** on each push: the app calls `clear`, then `PUT` values starting at `A1` — header row first, then one row per item, with a `User ID` column on every row.
- **Social tabs** (`Friends`, `SharedGoals`, `Members`, `Contributions`) are **append-only**: new rows are `POST`ed to the `:append` endpoint, so history is never overwritten.
- Missing tabs are created automatically before a push.

### Reading

- Values are read back and parsed **by header name**, so the visual row order in Google Sheets does not affect the app.
- Friend status is decided by the app sorting rows on `created_at` and taking the latest — not by their position in the sheet.
- Combined progress sums `Contributions` rows by `group_id` and `user_id`.

### Sorting (explicit, before every push)

- **Goals** → Priority rank (High → Medium → Low), then Category, then Name.
- **Logs** → Date, then timestamp.
- **Tasks** → Due date (no date last), then Priority rank, then Title.
- **Summary** → Metric name (A → Z).
- **Friends view** → friends by email, shared goals by name, members by email, contributions by date + timestamp.

Social tabs stay append-only in the sheet, but the app sorts them for display and uses `created_at` to decide the latest friend status. You can still sort/filter manually in Google Sheets without breaking reads, because rows are matched by header name.

### Pushing from the UI

- **🔄 Sync** in the top bar pushes immediately. A `•` dot appears when changes are waiting; it clears after a successful push.
- **Backup → Google Sheet sync → Sync now** does the same thing and also shows the sheet ID, last sync time and errors.
- Changes still auto-push after ~1.5 seconds; the button is for control and for confirming a push manually.
