# Habit Tracker — Feature Development Plan

**Status:** Phase 0 (goal lifecycle) is implemented. Phase 1 (auth + cloud sync) is scaffolded in `cloud.js` + `supabase/schema.sql` and needs your Supabase project keys in `config.js`. Phases 2–5 are still to be built.

## Confirmed decisions

- **Backend:** Supabase
- **Login:** Google sign-in + email magic link
- **Sharing:** friends + invite links
- **Daily backup:** one Google Sheet that keeps **appending** daily rows
- **Completed goals:** auto-archive after **30 days**, but archived goals still appear in Insights
- **Completed goals:** can be restarted as a new goal with the same settings and fresh logs

This plan covers the next major features you asked for:

1. Completed goals and archive
2. Authentication / accounts
3. Daily Excel or Google Sheets backup
4. Friends, public/private goals, and side-by-side comparison
5. Collaborative goals and shared boards

It also explains what the current app can support, what needs a backend, and the recommended build order.

---

## 1. Current situation

The current app is a **static, local-only web app**:

- Data lives in browser `localStorage`.
- There is no login, server, database, or cloud sync.
- "Public/private" is only a saved label; it does not actually share anything.
- The MCP server works on a separate JSON file that you manually export/import.
- There is no scheduled job, so the browser cannot reliably back up data while the phone is off or the app is closed.

### Important limitation

A purely browser-based app **cannot guarantee a daily backup when the phone is off, the browser is closed, or the app is not opened**.

True daily sync needs one of these:

- A cloud database with a scheduled server job
- A Google Apps Script time-driven trigger
- A small always-on server with cron
- A service such as Zapier or Make

**Recommended solution:** add a cloud backend, then schedule the daily backup there.

---

## 2. Recommended architecture

### Recommendation: Supabase + Google Sheets

```text
Habit Tracker web app / PWA
        |
        |  login + realtime sync
        v
Supabase
  - Authentication
  - Postgres database
  - Row Level Security
  - Realtime updates
  - Storage
  - Scheduled Edge Functions
        |
        |  daily snapshot
        v
Google Sheets  +  downloadable .xlsx backup
```

### Why Supabase

- Works with a static HTML/JS app; no build step required.
- Built-in email and Google login.
- Postgres database for goals, logs, boards, tasks, friends, and shared goals.
- Row Level Security (RLS) lets the database enforce who can see or edit what.
- Realtime updates make shared goals and boards feel live.
- Scheduled Edge Functions can create daily backups.
- Free tier is enough to start.
- Easier to secure than putting Google Sheets directly in charge of private data.

### Alternatives

| Option | Good for | Weaknesses |
|---|---|---|
| **Supabase** | Auth, sync, sharing, realtime, security | Requires setting up a project and SQL schema |
| **Firebase** | Auth and realtime | Firestore security rules are more complex for relational sharing |
| **Google Sheets + Apps Script only** | Simple backup and spreadsheet access | Weak auth model, poor realtime collaboration, hard to protect private goals |
| **Custom Node/Python server** | Full control | Most work to build, host, secure, and maintain |
| **Airtable / Notion** | Friendly database UI | Not designed as an app backend; limited auth and realtime control |

**Recommendation:** Supabase for app data and auth, Google Sheets for the human-friendly daily backup.

---

## 3. Feature list by priority

### Phase 0 — Goal lifecycle: Active, Completed, Archived

**Status: implemented in the current app. No backend needed.**

This fixes the problem where a completed goal still appears in the active list.

#### Features

- Add a real goal lifecycle:
  - **Active** — currently running and not completed.
  - **Completed** — target reached.
  - **Archived** — hidden from normal views.
  - **Upcoming** — start date in the future.
  - **Expired** — end date passed without reaching the target.
- When `done >= target`, mark the goal completed automatically.
- Remove completed goals from:
  - Today tab active list
  - Active goals group
  - "goals logged today" count
- Add a **Completed** section or filter in the Goals tab.
- Add an **Archived** section or filter.
- Show completed date and final result.
- Allow **Reopen** if the user completed it by mistake.
- Allow manual **Archive** and **Unarchive**.
- Optional auto-archive after a configurable number of days.
- Add filter chips in Goals:
  - Active
  - Completed
  - Archived
  - All
- Add counts such as `Active 4 · Completed 2 · Archived 8`.
- Keep completed goals out of Today unless the user opens the Completed view.
- Preserve all logs and history after completion.
- Export/import must keep completion and archive state.

#### Data changes

Add to each goal:

```json
{
  "completedAt": "2026-11-26",
  "archivedAt": "",
  "lifecycle": "active"
}
```

Possible lifecycle values:

```text
upcoming | active | completed | archived | expired
```

Some values can be derived from dates and progress, but storing `completedAt` and `archivedAt` makes the UI and sync simpler.

#### Implementation notes

- Extend `goalStats()` to expose `completed` and `expired`.
- Add helpers:
  - `isCompleted(g)`
  - `isArchived(g)`
  - `isActiveGoal(g)`
- Update `isActive()` so completed goals are excluded.
- Update `renderToday()` to show only active, non-completed, non-archived goals.
- Update `renderGoals()` to render lifecycle groups.
- Add actions:
  - `complete`
  - `reopen`
  - `archive`
  - `unarchive`
- Migrate old data: missing fields default to active.
- Update the JSON schema and data-format docs.

#### Size

**Small to medium.** This is the best first step because it solves the immediate annoyance without waiting for a backend.

---

### Phase 1 — Authentication and cloud sync

**Status: scaffolded. The app already has the Account sheet, Google + magic-link sign-in calls, a sync queue, and `supabase/schema.sql`. It switches on when `config.js` has a Supabase URL and anon key.**

**Needs a backend. Recommended: Supabase Auth.**

#### Features

- Sign up and sign in.
- Sign-in options:
  - Google sign-in
  - Email magic link
  - Optional email + password
- Sign out.
- Profile:
  - display name
  - username
  - avatar or emoji
  - timezone
- Guest / local mode:
  - The app keeps working without an account.
  - "Create account" offers to upload existing local data.
- First sign-in migration:
  - Import local goals, logs, categories, boards, and tasks into the account.
  - Ask before replacing or merging.
- Multi-device sync:
  - Same account on phone and laptop.
  - Changes appear on other devices.
- Offline support:
  - Continue using the app offline.
  - Queue changes and sync when back online.
- Sync status indicator:
  - Synced
  - Syncing
  - Offline
  - Needs attention
- Account settings:
  - Export all data
  - Delete account
  - Sign out of all devices
- Security:
  - Row Level Security so users can only read their own private data.
  - No service keys in the frontend.
  - Server-side validation for shared data.

#### Data model

Core tables:

```text
profiles
  id, username, display_name, avatar, timezone, created_at

goals
  id, owner_id, name, type, target, unit, step, days, start,
  category_id, priority, visibility, icon,
  completed_at, archived_at, created_at, updated_at, deleted_at

logs
  id, goal_id, owner_id, date, amount, created_at, updated_at, deleted_at

categories
  id, owner_id, label, icon, color, created_at, updated_at

boards
  id, owner_id, name, icon, color, category_id, created_at, updated_at

tasks
  id, board_id, owner_id, title, notes, status, priority, due,
  minutes, focus, created_at, done_at, updated_at, deleted_at
```

#### Sync strategy

- Client-generated IDs so offline records keep the same identity.
- `updated_at` on every record.
- `deleted_at` tombstones instead of hard deletes during sync.
- Logs are append-only; this avoids most conflicts.
- For goals, boards, and tasks: last-write-wins per record.
- Real-time subscription for shared data.
- Local cache for offline use.

#### Size

**Large.** This is the foundation for everything else.

---

### Phase 2 — Daily Excel / Google Sheets backup and recovery

**Status: implemented. `backup/apps-script/` appends daily rows to Google Sheets; the app exports a real `.xlsx` from Backup. Needs Phase 1 keys and the script setup in `docs/backup.md`.**

**Needs Phase 1, or a separate server-side scheduler.**

#### What you asked for

- Save data outside the phone.
- Sync daily when the day ends.
- Recover if you forget or lose your phone.
- Avoid keeping everything only in local storage.
- Use Excel, Google Sheets, or another online service.

#### Recommended features

- **Manual export to Excel**
  - Download a real `.xlsx` workbook.
  - Sheets: Goals, Logs, Tasks, Summary, Archive.
- **Google Sheets connection**
  - Connect a Google account.
  - Choose or create a spreadsheet.
  - Sync now button.
- **Daily automatic append**
  - Runs after local midnight.
  - **Appends** new rows to the same Google Sheet instead of replacing it.
  - One row per goal per day in `Daily_Goals`, plus one summary row per day in `Daily_Summary`.
  - New logs are appended to `Logs`.
  - A `date + goal_id` key prevents duplicate rows if a retry happens.
- **Suggested sheet tabs**
  - `Daily_Goals` — date, goal id, name, category, priority, type, target, done, percent, status, streak, archived, completed date
  - `Daily_Summary` — date, active goals, completed goals, archived goals, logged today, total logs, overall streak
  - `Logs` — date, goal id, goal name, amount, unit
  - `Tasks` — board, title, status, due, minutes, priority
  - `Meta` — last sync, timezone, row count
- **Backup history**
  - Every day is preserved as rows, so you can see progress over time.
  - Restore from the cloud database first; the sheet is the human-readable backup.
- **Email backup**
  - Optional daily or weekly CSV/XLSX email.
- **Recovery flow**
  - Sign in on a new phone.
  - Restore from cloud database.
  - Or import a Google Sheet/Excel backup.
- **Retention**
  - Keep daily snapshots for 30/90/365 days.
  - Keep weekly and monthly snapshots longer.

#### How daily sync should work

Do **not** rely on the browser being open.

Use a server-side scheduler:

1. User's timezone is stored in their profile.
2. A scheduled job runs every hour.
3. It checks which users have passed local midnight.
4. It creates that user's daily snapshot.
5. It writes to Google Sheets and/or stores an `.xlsx` file.
6. It records success/failure and retries if needed.

#### Google Sheets options

| Option | How it works | Recommendation |
|---|---|---|
| **Supabase Cron + Edge Function + Google Sheets API** | A database cron job calls an Edge Function; the function appends that day's rows with a service account | Recommended once there are several users |
| **Google Apps Script time trigger** | A script bound to the sheet runs daily, reads Supabase through its REST API, and appends rows | Simplest for one person; free |
| **GitHub Actions scheduled workflow** | A cron workflow runs a Node script that reads Supabase and appends to Sheets | Good if the code already lives on GitHub |
| **Zapier / Make / n8n** | No-code schedule → Google Sheets rows | Easy but paid at scale |
| **Browser-only export** | User clicks export | Useful, but not automatic |
| **PWA Background Sync** | Browser syncs later | Not reliable on iOS; not a daily guarantee |

**Rule:** the daily append must run on a server. A phone/browser cannot be
trusted to be open at midnight. The cloud database is the source of truth; the
sheet is the human-readable, append-only backup.

#### Important note about Excel vs Google Sheets

- **Google Sheets** is better for live viewing, sharing, and automatic appends.
- **Excel `.xlsx`** is better for a portable snapshot and offline backup.
- You can support both: Google Sheets for daily sync, `.xlsx` for download/email.

#### Size

**Medium.** Mostly integration and scheduling work after Phase 1.

---

### Phase 3 — Friends, public/private goals, and side-by-side progress

**Needs Phase 1.**

#### Features

- Friend system:
  - Send friend request by username or email.
  - Accept, decline, cancel.
  - Remove friend.
  - Block user.
- Invite link:
  - Share a link that opens the app and sends a friend request.
- Friends list:
  - See friends and their public goals.
- Goal visibility:
  - **Private** — only the owner.
  - **Friends** — accepted friends can see it (this is what "public" means in this build).
  - **Shared** — specific people can collaborate.
  - A true public link (anyone with the URL) is a later optional feature.
- Side-by-side view:
  - My goal vs friend's goal.
  - Progress percentage.
  - Streak.
  - Today's status.
  - Days left.
  - Completed status.
- Public profile:
  - Display name, avatar, public goals, streaks.
  - Privacy settings for each section.
- Social actions:
  - Cheer / clap.
  - Comment.
  - Encourage.
- Activity feed:
  - Friend completed a goal.
  - Friend reached a streak.
  - Friend logged progress.
- Notifications:
  - Friend request.
  - Cheer or comment.
  - Shared goal invite.
- Privacy controls:
  - Hide a goal.
  - Hide logs.
  - Hide from a specific friend.
  - Block user.

#### Sharing rules

| Visibility | Who can see | Who can edit |
|---|---|---|
| Private | Owner only | Owner |
| Friends | Owner + accepted friends | Owner |
| Public link (later) | Not built yet | Owner |
| Shared goal | Explicit members | Owner + editors |
| Shared board | Board members | Editors (confirmed) |

#### Data model additions

```text
friendships
  id, requester_id, addressee_id, status, created_at, accepted_at

goal_members
  goal_id, user_id, role, created_at

board_members
  board_id, user_id, role, created_at

invitations
  id, token, type, target_id, created_by, expires_at

comments
  id, target_type, target_id, author_id, body, created_at

reactions
  id, target_type, target_id, user_id, emoji, created_at

activity
  id, user_id, type, target_type, target_id, metadata, created_at
```

#### Size

**Large.** Friend requests, privacy, RLS, notifications, and UI all add up.

---

### Phase 4 — Collaborative goals and shared boards

**Needs Phase 3.**

#### Features

- Shared goals:
  - Invite friends to a goal.
  - Roles: owner, editor, viewer.
  - Everyone can log progress, or only editors.
  - See who logged what.
- Shared boards:
  - Friends can join a board.
  - Assign tasks to members.
  - Comments on tasks.
  - Activity history.
  - Real-time updates.
- Invite links:
  - Join a board with a link.
  - Optional approval by the owner.
- Roles and permissions:
  - Owner: full control.
  - Editor: create/edit tasks and log progress.
  - Viewer: read-only.
- Member management:
  - Remove member.
  - Leave board.
  - Transfer ownership.
- Shared goal progress:
  - Combined progress.
  - Per-member contribution.
  - Team streak.
- Accountability view:
  - My tasks and friend's tasks side by side.
  - Who is ahead or behind.
  - Weekly check-in.

#### Data model additions

- `goal_members`
- `board_members`
- `task_assignees`
- `comments`
- `activity`
- `invitations`

#### Security rules

- Only members can read shared goals/boards.
- Viewers cannot write.
- Editors cannot delete the owner's goal or remove the owner.
- Invite tokens expire.
- Blocked users cannot rejoin.
- All writes validated by RLS and server-side rules.

#### Size

**Large.** This is the most complex phase.

---

### Phase 5 — Engagement and automation

**Nice-to-have after the core is stable.**

- Reminders:
  - Browser push where supported.
  - Email reminders.
  - Per-goal reminder time.
- Weekly summary:
  - Email or in-app card.
  - Goals completed, streaks, missed days.
- Streak freeze / grace day.
- Badges and achievements.
- Challenges:
  - Create a challenge.
  - Invite friends.
  - Leaderboard.
- Calendar integration:
  - Google Calendar events for tasks.
- Templates:
  - Save a goal or board as a template.
- Import from Google Sheets.
- Export to Notion or other tools.
- Advanced analytics:
  - Best day of week.
  - Completion trends.
  - Category balance.

---

## 4. Recommended build order

| Order | Phase | Why |
|---|---|---|
| 1 | **Phase 0 — Goal lifecycle** | Immediate fix; no backend; improves the app today |
| 2 | **Phase 1 — Auth + cloud sync** | Foundation for backup, friends, and collaboration |
| 3 | **Phase 2 — Daily Sheets/Excel backup** | Protects data before adding social features |
| 4 | **Phase 3 — Friends + public/private goals** | Delivers the social comparison you asked for |
| 5 | **Phase 4 — Shared goals and boards** | Builds on friends and permissions |
| 6 | **Phase 5 — Engagement** | Reminders, badges, challenges, summaries |

### Recommended MVP

If you want the smallest useful release:

1. Phase 0: completed and archived goals.
2. Phase 1: Google login + cloud sync + local migration.
3. Phase 2 basic: manual `.xlsx` export + daily Google Sheets snapshot.
4. Phase 3 basic: friends list + view friends' public goals side by side.

Then add shared goals, shared boards, comments, and realtime collaboration.

---

## 5. UX and navigation changes

Current tabs:

```text
Today | Goals | Boards | Insights | Backup
```

With the new features, the navigation may need to change.

### Recommended navigation

```text
Today | Goals | Boards | Friends | Insights
```

Move **Backup** and **Account** into a profile/settings menu.

### Goals tab

Add filter chips:

```text
Active | Completed | Archived | All
```

### Goal card

Add:

- completed badge
- completed date
- archive action
- reopen action

### New screens

- Sign in / sign up
- Profile
- Friends
- Friend profile
- Shared goal
- Shared board members
- Invite link
- Backup / Google Sheets settings
- Sync status

---

## 6. Security and privacy checklist

- Use Supabase Row Level Security for every table.
- Never expose a service role key in the frontend.
- Keep secrets in Edge Function environment variables.
- Validate all writes server-side.
- Private goals must never be readable by other users.
- Friends-only goals must require an accepted friendship.
- Public-link goals must use an unguessable token.
- Shared goals must check membership and role.
- Rate-limit invites and friend requests.
- Allow users to block others.
- Allow users to export and delete their data.
- Log sensitive actions for abuse review.
- Use HTTPS only.
- Consider 2FA later.

---

## 7. Data migration and backward compatibility

- Keep the current local-only mode working.
- On first sign-in, offer:
  - Upload local data
  - Merge local data
  - Start fresh
- Keep schema versioning.
- Keep import support for old JSON files.
- Add new fields with defaults:
  - `completed_at = ""`
  - `archived_at = ""`
  - `lifecycle = "active"`
- Do not break the existing MCP server.
- Update:
  - `docs/data-format.md`
  - `docs/habit-data.schema.json`
  - `app.js` normalization
  - `mcp-server/habit_core.py` normalization
  - tests

---

## 8. What can be done without a backend

These features can be built now:

- Completed / archived goal lifecycle
- Active vs completed filtering
- Reopen and archive actions
- Completed date and final stats
- Manual Excel export
- Better goal search and sorting
- Archive old goals
- Local notifications while the app is open
- Improved local backup reminders

These features **cannot** be done reliably without a backend:

- Real authentication
- Multi-device sync
- Automatic daily backup while the phone is off
- Friends and sharing
- Shared goals and boards
- Real-time collaboration
- Secure private/public permissions

---

## 9. Decisions

### Confirmed

| Question | Decision |
|---|---|
| Backend | **Supabase** |
| Login | **Google sign-in + email magic link** |
| Sharing | **Friends + invite links** |
| Daily backup | **Google Sheets, appending daily rows** |
| Auto-archive | **30 days after completion** |
| Completed goals | **Can be archived, unarchived, and started again** |
| Guest mode | **Kept** — the app still works local-only without an account |
| Navigation | **Friends gets its own tab** |
| Public goals | **Visible to accepted friends only** |
| Shared boards | **Collaborators can edit tasks** |

---

## 10. Final recommendation

Build in this order:

1. **Fix goal lifecycle first** — completed goals leave the active list immediately.
2. **Add Supabase authentication and cloud sync** — this is the foundation.
3. **Add daily Google Sheets and Excel backup** — protect the data.
4. **Add friends and public/private goal viewing** — side-by-side accountability.
5. **Add shared goals and boards** — collaboration.
6. **Add reminders, summaries, badges, and challenges** — engagement.

The most important architectural decision is the backend. Without one, authentication, automatic daily sync, friends, and collaboration cannot be secure or reliable.

**Recommended stack:** existing static app + Supabase + Google Sheets.
