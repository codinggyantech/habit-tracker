# Cloud sync setup (Supabase)

The app still works with no account: everything is stored in this browser. Cloud
sync adds a second copy, sign-in across devices, and the foundation for friends
and sharing.

This guide connects the app to your own free Supabase project. It takes about
10 minutes.

---

## 1. Create the project

1. Go to [supabase.com](https://supabase.com) and sign in.
2. **New project** → choose a name, a strong database password, and a region near you.
3. Wait for the project to finish provisioning.

## 2. Create the tables

1. In the Supabase dashboard open **SQL Editor**.
2. Paste the whole of [`supabase/schema.sql`](../supabase/schema.sql) and click **Run**.
3. You should see “Success. No rows returned”.

The script creates:

- `profiles`, `user_settings`, `categories`, `goals`, `logs`, `boards`, `tasks`
- Row Level Security on every table (each user can only touch their own rows)
- `sync_pull()` and `sync_push(payload)` functions used by `cloud.js`
- A trigger that creates a profile when someone signs up

## 3. Turn on Google sign-in

1. In Supabase open **Authentication → Providers → Google** and enable it.
2. Create OAuth credentials in the [Google Cloud Console](https://console.cloud.google.com/apis/credentials):
   - **Create credentials → OAuth client ID → Web application**
   - Authorised JavaScript origin: the URL you serve the app from, for example `http://localhost:8000`
   - Authorised redirect URI: `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`
3. Paste the Google **Client ID** and **Client secret** into the Supabase Google provider and save.

Magic links need no extra provider setup; Supabase email is enabled by default.

## 4. Allow the app's URLs

In **Authentication → URL Configuration**:

- **Site URL:** where you normally open the app, for example `http://localhost:8000`
- **Redirect URLs:** add every place you open the app, for example:
  - `http://localhost:8000`
  - `https://your-site.example.com`

Sign-in redirects back to the exact page that requested it. If the URL is not in
this list Supabase refuses the redirect.

## 5. Add the keys to config.js

In **Project Settings → API** copy:

- **Project URL** → `SUPABASE_URL`
- **anon public** key → `SUPABASE_ANON_KEY`

```js
window.HABIT_CONFIG = {
  SUPABASE_URL: "https://abcdefgh.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOi...",
};
```

The anon key is designed to be public. Row Level Security is what keeps data
private. **Never** put the `service_role` key in `config.js` or any client file.

## 6. Serve the app over http(s)

OAuth and magic links cannot redirect back to a `file://` page. From the project
folder run one of:

```bash
python -m http.server 8000
```

or

```bash
npx serve .
```

Then open <http://localhost:8000>.

## 7. Sign in and upload

1. Tap the **👤** button in the top bar (or **Backup → Sign in to sync**).
2. Continue with Google, or enter your email and tap the magic link.
3. If this device already has goals, the app asks whether to upload them. Choose
   **Upload to my account** the first time.

The account sheet then shows **Up to date** and the time of the last sync.

---

## How syncing behaves

- Every change is saved locally first, then pushed to Supabase after a short delay.
- If the network is down, the change stays marked **Changes waiting to sync** and
  is retried when the connection returns.
- Opening the app on another device pulls the cloud copy when this device has no
  unsynced changes.
- If both this device and the cloud have data and this device has unsynced
  changes, the app asks which copy to keep. It never deletes silently.
- Signing out leaves the local copy untouched; guest mode continues to work.

### What is stored in the cloud

| Table | Contents |
|---|---|
| `profiles` | email, display name, avatar, timezone |
| `user_settings` | sort/group settings and other app settings |
| `categories` | your categories |
| `goals` | goals, including `archived_at` and `keep_completed` |
| `logs` | every logged amount |
| `boards` | boards, including Inbox |
| `tasks` | tasks and focus dates |

### Security

- Every table has RLS enabled. A signed-in user can only select/insert/update/delete
  rows where `user_id = auth.uid()`.
- `sync_pull()` and `sync_push()` run as `security definer` but check `auth.uid()`
  themselves, so they cannot be used to read another account.
- The anon key can be public because RLS, not the key, enforces access.

### What is not built yet

- Friends, friend requests, and invite links (Phase 3).
- Public/private goal sharing (Phase 3).
- Shared boards and collaborative goals (Phase 4).
- The daily Google Sheets backup job (Phase 2).

The schema is ready for those: goals already carry `visibility`, and every row is
tied to a `user_id` so friend-scoped policies can be added later.

---

## Troubleshooting

**“Cloud sync is off” even after editing config.js**
Reload the page. If it persists, open the browser console and check for a CDN or
CORS error loading `@supabase/supabase-js`.

**Magic link opens the app but I am still signed out**
Add the exact URL (including `http://localhost:8000` vs `http://127.0.0.1:8000`)
to **Authentication → URL Configuration → Redirect URLs**.

**Google sign-in says “redirect_uri_mismatch”**
The Google redirect URI must be `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`,
not the app URL.

**“new row violates row-level security policy”**
The schema was not run, or you are not signed in. Re-run `supabase/schema.sql`.

**Changes stay “waiting to sync”**
Check the browser console. A failed push leaves the previous cloud copy intact.
Use **Sync now** to retry, and export a local backup if the problem continues.
