# One sheet, one account, everyone in the same place

The app is local-first, but when you sign in with Google it uses **one Google
Sheet for everything**:

| Tab | What it holds |
|---|---|
| `Goals` | Your personal goals (snapshot, pushed from this device) |
| `Logs` | Your personal logs |
| `Tasks` | Your boards/tasks |
| `Summary` | Counters and last-sync info |
| `Friends` | Friend requests and accepted/removed markers |
| `SharedGoals` | Shared goal definitions (name, target, days, owner) |
| `Members` | Who joined each shared goal |
| `Contributions` | Each member's contributions and who did what |

There is no Supabase and no server. Google Identity Services gives us your
email; the Sheets API reads/writes the sheet. The sheet is shared the normal
Google way, so **anyone you give Editor access can see and edit all tabs** —
including your personal tabs. That is the trade-off for putting everything in
one sheet. If you want private personal data later, use a second sheet for
friends.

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

## 5. How syncing works

- **Automatic push**: any local change saves, then pushes the personal tabs
  about 1.5 seconds later (when you are signed in and a sheet ID is set).
- **Pull on open**: when the app opens with no unsynced local changes, it reads
  `Goals`, `Logs` and `Tasks` from the sheet and updates this device.
- **Manual**: **Backup → Google Sheet sync → Sync now** force-pushes everything.
- **Friends tab**: refreshes on open, on tab visibility, and when you tap Refresh.

If two devices edit at the same time, last write wins for the personal tabs;
the social tabs are append-only, so contributions are never overwritten.

## What is public?

- The OAuth Client ID and Sheet ID are in the deployed JavaScript. Both are
  public identifiers, not passwords.
- Access is controlled by Google's Share dialog. Only people you add as
  Editors can read or write the sheet.
- The browser stores your Google access token in `localStorage` on that device.
  Sign out clears it. Do not use a shared computer for private data.
- Supabase keys are only used if you explicitly enable Supabase; the Sheets
  flow does not need them.
