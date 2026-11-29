# Habit Tracker — Complete Features Guide

This document is a full feature inventory and development guide for the **Habit Tracker** project.
It was written after scanning the complete repository: the web app, boards/tasks module, styles,
service worker, data format, plan generator, MCP server, tests, and git history.

---

## 1. What this project is

Habit Tracker is a **static, mobile-first habit, goal, and task tracker**.

- No backend, no database, no login, and no build step.
- Data is stored in the browser using **localStorage**.
- It can be installed on a phone as a **PWA** and works offline after the first load.
- It supports **habits/goals**, **boards/tasks**, **focus for today**, **plans**, **insights**, and **backup/restore**.
- A separate **MCP server** lets an AI assistant read and update the same JSON data file.

### Main tabs

| Tab | Purpose |
|---|---|
| **Today** | Active goals, today's progress, and today's focused tasks |
| **Goals** | All goals, grouped by category or priority, with reordering |
| **Boards** | Boards, kanban tasks, Inbox, focus picking, plan import |
| **Insights** | Streaks, 14-day activity, category/priority averages, board progress |
| **Backup** | Export/import JSON, Excel `.xlsx`, CSV, daily Google Sheets append, sample data, delete everything |

There is also a global **+ New goal** button in the header.

---

## 2. Feature summary at a glance

| Area | Features available |
|---|---|
| **Goal types** | Daily habit, custom count (`times`), custom amount (`total`) |
| **Goal management** | Create, edit, delete, templates, icons, categories, priorities, visibility, duration, start date |
| **Goal lifecycle** | Active, Completed, Archived, Upcoming, Expired; auto-archive after 30 days; start again |
| **Logging** | Quick-add button, custom amount, daily done toggle, backdated logs, log history, delete a log |
| **Progress** | Progress ring, percent, remaining, needed per day, pace status, streak |
| **Visualisations** | Pace chart, calendar heatmap, 14-day activity bars, category/priority bars |
| **Organisation** | Priorities, custom categories, group by category/priority, order by priority/manual, reorder mode |
| **Today dashboard** | Date banner, logged count, active goals, focus tasks, quick anonymous task |
| **Boards** | Multiple boards, Inbox, kanban columns, filters, due dates, minutes, priorities, focus star, related habits |
| **Plans** | Built-in 60-day master plan, JSON plan import, CSV plan import, starter habits, duplicate skipping |
| **Backup** | JSON export/import, Excel `.xlsx`, logs/tasks CSV, daily Google Sheets append, validation warnings, legacy import, wipe |
| **PWA / UX** | Installable, offline cache, dark mode, responsive layout, bottom sheets, toasts, undo |
| **AI integration** | MCP server with 11 tools, atomic file writes, `.bak` backup, parity with app maths |
| **Developer tools** | Plan generator, Node tests, Python tests, end-to-end MCP test |

---

## 3. Habit and goal features

### 3.1 Three goal types

The app supports exactly three goal types, defined in `app.js` as `TYPES`.

| Type | What it means | Example | Target |
|---|---|---|---|
| `daily` | A habit done once per day | Meditate, read, no sugar | Every day of the duration |
| `times` | Do something N times | 24 workouts | The number N |
| `total` | Reach a total amount | 500 push-ups, 100 km | The total amount |

**How it is developed**

- `makeGoal()` in `app.js` validates and normalises every goal.
- `goalStats()` calculates progress differently for each type:
  - `daily`: counts the number of distinct days with a log.
  - `times` / `total`: sums the `amount` of every log.
- The goal form changes its fields based on the selected type:
  - Daily hides the target and unit fields.
  - Count/amount show target.
  - Only amount goals show the quick-add step and unit.
- The MCP server mirrors the same rules in `mcp-server/habit_core.py` with `make_goal()` and `goal_stats()`.

### 3.2 Create, edit, and delete goals

- **Create:** header **+ New goal**, empty-state button, or Goals tab.
- **Edit:** open a goal, then **Edit goal**.
- **Delete:** open a goal, then **Delete**. This also deletes all logs for that goal.
- A goal has:
  - name (max 60 characters)
  - type
  - target and unit (for count/amount)
  - quick-add step (for amount goals)
  - duration in days (1–730)
  - start date
  - priority
  - category
  - icon
  - visibility (private/public)

**How it is developed**

- The form is built by `goalForm()` in `app.js`.
- Validation is centralised in `makeGoal()`.
- Saving calls `save()` which writes the full state to `localStorage`.
- Editing replaces the goal by id; deleting filters goals and logs.

### 3.3 Quick-start templates

When creating a goal, three templates are offered:

| Template | Result |
|---|---|
| 🔁 Daily habit | A 30-day daily habit in the Mind category |
| 💪 500 in 60 days | A 60-day amount goal: 500 push-ups, +20 per tap |
| 🔢 Do it 11 times | A 60-day count goal with target 11 |

**How it is developed**

- Templates are the `TEMPLATES` object in `app.js`.
- Clicking a template fills the form fields, selects the type, and updates the visible fields.

### 3.4 Fast logging

Different goal types get different controls on the Today tab:

| Goal type | Control |
|---|---|
| Daily | **Mark done** / **✓ Done** toggle |
| Count | **+1** button and **custom** |
| Amount | **+step** button and **custom** |

- The amount quick-add uses the goal's `step` value, for example **+20** for push-ups.
- The custom sheet provides a large number input and quick fill buttons: **1, 5, 10, 25, 50**.
- Daily goals can be unmarked by tapping the done button again; this removes that day's logs.
- After logging, a toast shows progress and, where supported, an **Undo** button.

**How it is developed**

- `goalCard()` renders the correct button per type.
- Click delegation handles `data-act="add"`, `"custom"`, and `"toggle"`.
- `addLog()` creates a log with id, goal id, date, amount, and timestamp.
- `logAndToast()` adds the log, re-renders, and shows the toast.
- Undo removes the just-created log.

### 3.5 Backdated logging and log history

Inside a goal's detail sheet:

- **Log for a day** form lets you choose a date and amount.
- Daily goals only need a date; count/amount goals also need an amount.
- Recent logs are listed with date and amount.
- Any log can be deleted with the ✕ button.

**How it is developed**

- The detail sheet is built by `refreshDetail()`.
- The log form validates against the goal start date and prevents duplicate daily logs.
- `removeLog()` filters the log out of state and saves.

### 3.6 Progress, pace, and status

Every goal gets:

- A circular progress ring.
- Text like `120 / 500 push-ups`.
- Remaining amount.
- Needed per day.
- Days left.
- A status chip.

Status values:

| Status | Meaning |
|---|---|
| `done` | Target reached |
| `idle` | Goal has not started yet |
| `ahead` | At least 1 unit above the expected pace |
| `on` | On track |
| `behind` | At least 1 unit below expected pace |
| `behind` + ended | Goal ended short |

**How it is developed**

`goalStats()` in `app.js` calculates:

- `done`
- `target`
- `end = start + days - 1`
- `elapsed`
- `daysLeft`
- `pct = done / target`, capped at 1
- `expected = target × elapsed / days`
- `delta = done − expected`
- `remaining`
- `needPerDay = remaining / daysLeft`
- `todayAmt`
- `maxDay`
- `streak`

The same formulas are implemented in Python in `goal_stats()` so the app and MCP server produce matching numbers. A Python test runs the real `app.js` in Node and compares the results.

### 3.7 Streaks

- Each goal has a streak of consecutive days with a log.
- The streak ends today, or yesterday if nothing is logged today yet.
- The Insights tab also shows an **overall streak** across any goal.

**How it is developed**

- `streakOf()` walks backwards day by day through logged dates.
- Daily and non-daily goals both count any day with `amount > 0`.

### 3.8 Pace chart

The goal detail sheet includes a **Progress vs pace** chart:

- The solid line is the user's cumulative progress.
- The dashed line is the ideal pace needed to finish on time.
- The chart uses the goal's start date, duration, target, and logs.

**How it is developed**

- `paceChart()` builds an inline SVG.
- It creates cumulative points up to today, an area path, grid lines, labels, and an ideal straight line.
- Colours come from the goal's category.

### 3.9 Calendar heatmap

The goal detail sheet includes a calendar heatmap:

- Monday-first week layout.
- One cell per day of the goal.
- Intensity levels for amount goals.
- Daily goals are either logged or not.
- Future days are faded.
- Today is outlined.

**How it is developed**

- `heatmap()` builds a CSS grid of day cells.
- Intensity is calculated relative to the highest day (`maxDay`).
- Each cell has a tooltip with date and amount.

### 3.10 Goal detail sheet

Opening a goal shows:

- Icon, name, category, type, priority, visibility.
- Large progress ring.
- Progress and status.
- Remaining, needed per day, days left, streak.
- Pace chart.
- Calendar heatmap.
- Log-for-a-day form.
- Recent logs with delete buttons.
- Edit and delete actions.

**How it is developed**

- `showDetail()` / `refreshDetail()` render into the shared bottom sheet.
- The sheet keeps its scroll position during live refreshes.

### 3.11 Sample data

The Backup tab has **Load sample data**:

- Adds 4 example goals.
- Adds about 3 weeks of logs.
- Does not replace existing data.

**How it is developed**

- `loadSample()` creates goals and logs relative to today, then saves and renders.

### 3.12 Visibility setting

Each goal can be marked:

- 🔒 Private — only me
- 🌐 Public — friends can see

**Important:** this is currently a stored preference only. Actual sharing is not implemented yet.

**How it is developed**

- `vis` is validated as `private` or `public`.
- It is exported as `visibility` in the JSON backup.
- The UI shows a lock or globe icon.

---

## 4. Organisation features

### 4.1 Priorities

Every goal has a priority:

- 🔴 High
- 🟡 Medium
- 🔵 Low

You can tap the priority chip on a goal card to cycle it.

**How it is developed**

- `PRIORITIES` defines label, rank, colour, and icon.
- `prioChip()` renders the chip.
- Click handling cycles through `high → medium → low`.
- Priority is saved in state and included in exports.

### 4.2 Custom categories

Default categories:

| Category | Icon |
|---|---|
| Health | 💪 |
| Productivity | ⚡ |
| Work | 💼 |
| Learning | 📚 |
| Mind | 🧘 |
| Wealth | 💰 |
| Other | ✨ |

You can:

- Rename categories.
- Change category icon and colour.
- Add new categories.
- Delete categories (their goals move to **Other**).
- Create a new category directly from the goal form.

**How it is developed**

- Categories live in `state.categories`.
- `addCategory()` creates a slug id from the label and avoids duplicates.
- `categoryManager()` renders the editor sheet.
- `rebuildCats()` rebuilds the lookup map after changes.
- **Other** is protected from deletion.
- Unknown category ids fall back to **Other** during import.

### 4.3 Grouping and ordering

On Today and Goals:

- **Group by:** Category or Priority.
- **Order:** Priority first or My order.

**How it is developed**

- Settings are stored in `state.settings`.
- `viewControls()` renders the selects.
- `sorted()` sorts by priority rank with manual order as a tie-breaker, or purely by manual order.
- Changes save immediately.

### 4.4 Manual reordering

The Goals tab has a **Reorder** mode:

- Shows ▲ ▼ buttons.
- Moving a goal changes its position in `state.goals`.
- Reorder mode automatically switches the order setting to **My order**.

**How it is developed**

- `reorderMode` is a UI flag.
- `moveGoal()` swaps the goal with its neighbour in the current visible list.
- The order is persisted because the goals array itself is reordered.

### 4.5 Goal lifecycle: Active, Completed, Archived, Upcoming, Expired

The Goals tab groups goals into five lifecycle states:

- **Active** — started, not ended, target not reached, not archived.
- **Completed** — the target has been reached.
- **Archived** — manually archived, or completed more than 30 days ago.
- **Upcoming** — start date is in the future.
- **Expired** — end date passed before the target was reached.

The Today tab shows only **Active** goals. A completed goal leaves Today and the Active list immediately.

The Goals tab has filter chips:

- **Active** (also shows Upcoming)
- **Completed**
- **Archived**
- **All**

Completed goals show:

- a ✅ Completed chip with the completion date
- final progress
- **Archive** and **↻ Start again** actions

Archived goals show:

- a 📦 Archived chip
- **↩ Unarchive** and **↻ Start again** actions

Auto-archive rules:

- A completed goal moves to Archived **30 days after completion**.
- The completion date is calculated from the logs: the first date the target was reached.
- Setting `keepCompleted` (by unarchiving) keeps the goal in Completed.
- Archived goals keep all logs and still appear in Insights.

**How it is developed**

- `completionDateOf()` finds the first date the cumulative progress reached the target.
- `goalStats()` exposes `completed` and `completedAt`.
- `isArchived()` applies manual archive plus the 30-day auto-archive rule.
- `lifecycleOf()` returns `archived`, `completed`, `upcoming`, `expired`, or `active`.
- `isActive()` now means lifecycle `active`, so completed/archived goals are excluded from Today.
- `renderGoals()` builds filter chips and lifecycle groups.
- `lifecycleChip()` and `lifecycleActions()` render the completed/archived UI.
- `startAgain()` creates a new goal with the same settings, today's start date, and no logs.
- `archiveCompleted()` archives all completed goals at once.
- `archivedAt` and `keepCompleted` are stored in the goal and included in export/import.
- The MCP server mirrors the same lifecycle logic in `mcp-server/habit_core.py`.

---

## 5. Today dashboard

The Today tab includes:

- Today's date in a banner.
- A count such as `2 of 4 goals logged today`.
- A progress bar.
- The **Focus today** task card.
- Group and order controls.
- Active goal cards grouped by category or priority.
- No completed or archived goals — they move to the Goals tab lifecycle views.
- A hint if some goals are not active today.

**How it is developed**

- `renderToday()` combines the banner, `Boards.focusBlock(true)`, controls, and grouped goal cards.
- It recalculates stats on every render.
- It refreshes automatically when the date changes while the app stays open.

---

## 6. Boards and task features

Boards and tasks live in `boards.js` and are merged into the app state.

### 6.1 Multiple boards

- The app starts with an **Inbox** board.
- You can create more boards, for example Health, Wealth, Work, Home, Travel.
- Each board has:
  - name (max 30 characters)
  - icon
  - colour
  - optional related habit category
- Boards show:
  - progress ring
  - done/total count
  - doing count
  - overdue count or tasks due this week

**How it is developed**

- `makeBoard()` validates and normalises boards.
- `normalizeBoards()` always ensures the Inbox exists and is first.
- `overview()` renders the board grid.
- Board colours drive progress rings and task borders.

### 6.2 The Inbox

- The Inbox always exists.
- It cannot be deleted.
- Quick anonymous tasks go to the Inbox.
- Deleting a board moves its tasks to the Inbox instead of deleting them.

**How it is developed**

- `INBOX` is a constant board definition.
- `deleteBoard()` reassigns tasks to `inbox`.
- `normalizeBoards()` re-inserts the Inbox if missing.

### 6.3 Kanban task board

Each board has three status columns:

- **To do**
- **Doing**
- **Done**

On mobile, columns are shown as tabs. On desktop (900px and wider), all three columns appear side by side.

**How it is developed**

- `STATUS` and `STATUS_ORDER` define the columns.
- `detail()` renders the columns.
- CSS hides non-selected columns on mobile and shows all in a grid on desktop.

### 6.4 Task filters

Board detail can filter tasks by:

- **This week**
- **Today**
- **Overdue**
- **All**

**How it is developed**

- `ui.filter` stores the active filter.
- `passes()` implements each filter.
- The filter chips call `data-bd="filter"`.

### 6.5 Task fields

Each task supports:

- title (max 120 characters)
- notes (max 500 characters)
- board
- status
- priority
- due date
- estimated minutes (0–1440)
- focus date

**How it is developed**

- `makeTask()` validates and defaults every field.
- Invalid priority becomes medium.
- Invalid date becomes empty.
- Unknown board becomes Inbox.
- Minutes are clamped to 0–1440.

### 6.6 Task actions

From a task card you can:

- Mark done / not done.
- Move backwards or forwards between statuses.
- Star it for **Focus today**.
- Open it to edit.
- Delete it.

**How it is developed**

- Event delegation handles `task-toggle`, `task-move`, `task-focus`, `task-open`, and `task-del`.
- `setStatus()` updates `doneAt`.
- Done tasks are capped at 10 visible per board column, with a "+N more done" hint.

### 6.7 Quick-add tasks

- Inside a board, the quick-add form adds a task directly to that board.
- On the Today/Boards focus card, the quick-add form creates an **anonymous** task:
  - board = Inbox
  - focus = today
  - status = todo

**How it is developed**

- `addTask()` uses `makeTask()`.
- Forms use `data-add="boardId"` or `data-quick`.
- Quick tasks are automatically focused today.

### 6.8 Focus today

The Focus today card:

- Shows tasks with `focus === today`.
- Also includes tasks whose due date is today.
- Sorts open tasks before done tasks, then by priority.
- Shows `done / total` and a progress bar.
- Has **Pick from my boards** and **Open boards** actions.

**How it is developed**

- `focusList()` filters and sorts tasks.
- `focusBlock()` renders the card.
- `isFocus()` compares the task focus date with today.

### 6.9 Pick today's tasks

The picker sheet:

- Lists open tasks.
- Supports search by task title or board name.
- Shows board, due date, and minutes.
- Lets you tick tasks into today's focus.
- Limits the list to 60 tasks.

**How it is developed**

- `pickSheet()` opens the sheet.
- `drawPick()` filters and renders checkboxes.
- Checking a box sets or clears `task.focus`.

### 6.10 Related habits on a board

If a board is linked to a category, it shows a **Related habits** strip:

- Goals from that category.
- Progress ring and progress text.
- A quick log button appropriate to the goal type.
- Upcoming goals show a start-date chip instead of a log button.

**How it is developed**

- `relatedHabits()` filters goals by `board.cat`.
- It reuses `goalStats()`, `ring()`, and the same logging actions as the Today tab.

### 6.11 Board statistics

Each board tracks:

- Total tasks
- Done tasks
- Doing tasks
- Completion percentage
- Overdue tasks
- Tasks due this week

**How it is developed**

- `stats()` computes these values from `state.tasks`.
- The same stats appear on the board card, detail header, and Insights.

### 6.12 Board editing and deletion

- Create a board from the Boards overview.
- Edit name, icon, colour, and related category.
- Delete a board with confirmation.
- Deletion moves tasks to Inbox.
- Inbox cannot be deleted.

**How it is developed**

- `boardForm()` renders the create/edit sheet.
- `makeBoard()` validates.
- `deleteBoard()` reassigns tasks and removes the board.

---

## 7. Plans and plan import

### 7.1 Built-in 60-day master plan

One click loads:

- 4 boards: Health, Work & Skills, Wealth, Self & Mind.
- 240 dated tasks (60 per board).
- 10 starter habits.

The plan is designed for a Monday–Friday 9–7 job and starts on a Sunday.

**How it is developed**

- Content lives in `tools/plan_content.py`.
- `tools/make_plan_files.py` generates:
  - `plans/60-day-master-plan.json`
  - `plans/60-day-master-plan.csv`
  - `plans/builtin-plan.js` for the one-click in-app plan
- `plans/builtin-plan.js` is loaded before `boards.js` and `app.js`.

### 7.2 Import a custom JSON plan

A plan JSON can define:

- plan name
- start date
- boards
- tasks
- starter habits

A task can use:

- `day` number relative to the chosen start date
- or an explicit `due` date
- title
- minutes
- priority
- notes
- status

**How it is developed**

- `parsePlan()` detects JSON or CSV.
- `applyPlan()` creates missing boards and tasks.
- Due dates are calculated as `start + day - 1`.
- Existing board names are reused.
- Duplicate tasks are skipped by board + title + due date.
- Duplicate habits are skipped by case-insensitive name.

### 7.3 Import a CSV plan

CSV columns:

```text
board,day,due,title,minutes,priority,notes
```

- `title` is required.
- A blank `board` goes to Inbox.
- `day` or `due` sets the due date.
- `status` is also understood.
- Quoted commas and escaped quotes are handled.
- A UTF-8 BOM is stripped.

**How it is developed**

- `parseCsv()` is a small custom CSV parser.
- `planFromCsv()` converts rows into the same plan shape used by JSON import.
- The same `applyPlan()` handles both formats.

### 7.4 Import confirmation and safety

Before importing, the app shows:

- plan name
- number of boards, tasks, and habits
- per-board task counts
- a start-date picker
- a checkbox to include starter habits

Importing **adds** to existing data and skips duplicates, so importing twice is safe.

**How it is developed**

- `importSheet()` renders the confirmation UI.
- `pending` stores the parsed plan until confirmation.
- The plan form calls `applyPlan()` with the chosen start date.

---

## 8. Insights

The Insights tab shows:

- 🔥 Overall day streak across any goal.
- Completed goals / total goals.
- Total number of logs.
- Number of goals behind pace.
- Goals logged per day for the last 14 days.
- Average progress by category.
- Average progress by priority.
- Task progress by board.

**How it is developed**

- `renderInsights()` builds the cards.
- The 14-day chart counts distinct goals logged per day.
- Category and priority averages use `goalStats(g).pct`.
- `Boards.insightsCard()` adds board progress bars.
- Empty states are handled when there are no goals.

---

## 9. Backup, export, import, and data safety

### 9.1 Local-first storage

- Everything is stored in `localStorage` under the key `habitTracker.v1`.
- The app works fully without an account; in guest mode nothing is uploaded.
- When signed in, changes are also mirrored to Supabase (see `cloud.js` and `docs/cloud.md`).
- Data is per browser and per device until cloud sync is enabled.

**How it is developed**

- `loadState()` reads and validates the saved JSON.
- `normalize()` fills in missing fields and migrates older data.
- `save()` serialises the entire state after every change and tells `Cloud.changed()` to queue a push.
- If saved data cannot be parsed, the raw text is preserved under `habitTracker.v1.unreadable` instead of being silently lost.

### 9.2 Export JSON backup

**Backup → Export backup (JSON)** downloads a version 3 file containing:

- app name
- schema version
- export timestamp
- today's date
- categories
- settings
- goals with calculated summaries
- logs
- boards
- tasks

**How it is developed**

- `exportPayload()` builds the standard object.
- Goal summaries include done, target, percent, status, remaining, needPerDay, daysLeft, streak, and today's amount.
- Summaries are read-only and ignored on import.

### 9.3 Export Excel (.xlsx)

**Backup → Export Excel (.xlsx)** downloads a real Excel workbook with:

- **Summary** — generated date, totals, active/completed/archived counts
- **Goals** — name, type, category, priority, visibility, lifecycle, dates, target, done, unit, percent, streak, archived, completed date
- **Logs** — every log with goal, category, type, amount, unit, priority
- **Tasks** — board, title, notes, status, priority, due, minutes, focus, created, done
- **Categories** — label, icon, color

**How it is developed**

- `workbookSheets()` builds the rows.
- `xlsx.js` writes a dependency-free OOXML workbook using stored ZIP entries.
- `download()` accepts a `Blob` as well as text.

### 9.4 Export logs CSV

**Backup → Export logs (CSV)** downloads one row per log with:

```text
date,goal,category,type,amount,unit,priority
```

**How it is developed**

- `logsCsv()` joins logs with their goals and categories.
- Values are quoted safely.

### 9.5 Export tasks CSV

**Backup → Export tasks (CSV)** downloads:

```text
board,title,status,due,minutes,priority,notes
```

**How it is developed**

- `Boards.tasksCsv()` builds the rows.
- The download is triggered by `data-act="exporttasks"`.

### 9.6 Daily Google Sheets backup

The Google Apps Script in `backup/apps-script/` runs daily on Google's servers and
appends rows to a Google Sheet. It does not depend on the phone or browser being
open.

Tabs:

- `Daily_Goals` — one row per goal per day, including done, target, percent, status, streak, archived, and completion date
- `Daily_Summary` — active, completed, archived, logged today, total logs
- `Logs` — every log entry
- `Tasks` — current task snapshot
- `Meta` — last run, row counts, status

How it is developed:

- `Code.gs` pulls Supabase tables through the REST API.
- `statsFor_()` mirrors the app's progress and lifecycle maths.
- `appendUnique_()` de-duplicates by `date + user + goal`; `upsertRows_()` updates the task snapshot.
- `createDailyTrigger()` schedules a 00:10 run that backs up yesterday.
- Setup and security notes are in `backup/apps-script/README.md` and `docs/backup.md`.

### 9.7 Import backup

**Backup → Import backup**:

- Accepts Phase 1, version 2, and version 3 files.
- Validates every goal, log, board, and task.
- Skips invalid records and reports warnings before confirmation.
- Refuses files from a newer schema version.
- Replaces the current app data after confirmation.

**How it is developed**

- `parseImport()` parses and validates.
- `makeGoal()` and `makeLog()` perform validation.
- `normalize()` restores defaults and boards.
- Warnings are shown in the confirmation dialog.
- On success, the state is replaced and saved.

### 9.6 Delete everything

The Danger zone has **Delete everything**:

- Deletes goals, logs, boards, and tasks.
- Restores default categories and an empty Inbox.
- Asks for confirmation first.

**How it is developed**

- The wipe action calls `normalize({})`, rebuilds categories, saves, and re-renders.

---

## 10. PWA, offline, and user experience

### 10.1 Installable app

- `manifest.webmanifest` defines name, short name, standalone display, theme colour, and SVG icon.
- On mobile, the site can be added to the home screen.
- `index.html` includes the manifest, icon, theme colour, and Apple mobile web app meta tags.

### 10.2 Offline support

- `sw.js` is a **network-first** service worker.
- It always tries the network for fresh files.
- If offline, it falls back to the cache.
- It caches the app shell: HTML, CSS, JS, plan script, manifest, and icon.
- It skips non-GET requests.
- It is only registered on HTTP/HTTPS, not when opened as a local `file://` page.

### 10.3 Responsive mobile-first design

- Main views are capped at 600px.
- Bottom tab bar for navigation.
- Bottom-sheet modals for forms and detail views.
- Safe-area padding for notched phones.
- Board detail becomes a three-column desktop kanban at 900px and wider.
- Large tap targets and mobile-friendly number inputs.

### 10.4 Dark mode

- Automatically follows the operating system's `prefers-color-scheme`.
- Dark colours are defined through CSS variables.

**Note:** there is no manual light/dark toggle; it is automatic only.

### 10.5 Bottom sheets

- Used for goal detail, goal form, categories, custom amount, task form, board form, picker, import, and plan confirmation.
- Has a backdrop, close button, handle, and scrollable panel.
- Closes on backdrop click, ✕, or Escape.
- Prevents background scrolling while open.

### 10.6 Toasts and undo

- Toasts confirm actions such as goal created, task added, priority changed, backup downloaded, or import warnings.
- Logging progress shows an **Undo** button for a few seconds.
- The toast is an ARIA status region.

### 10.7 Accessibility details

- `main` has `aria-live="polite"`.
- The sheet uses `role="dialog"` and `aria-modal="true"`.
- Buttons have labels where needed.
- Forms use labels and required fields.
- Escape closes the sheet.
- Focus is not formally trapped, so this is basic accessibility rather than a full audit.

### 10.8 Date rollover

- The app detects when the calendar day changes while it stays open.
- On visibility change, it re-renders if the date is different.
- This keeps Today, streaks, and focus accurate.

---

## 11. MCP server and AI integration

### 11.1 Purpose

The MCP server lets an AI chat:

- Read today's summary.
- List and inspect goals.
- Create goals.
- Log progress.
- Undo the last log.
- Update goals.
- List and add categories.
- Run a weekly review.
- Inspect the data file.

The shared data is the **same JSON file** the web app exports and imports.

### 11.2 Architecture

```text
AI chat / Ollama / Claude
        ↓
MCP client
        ↓
mcp-server/server.py
        ↓
mcp-server/habit_core.py
        ↓
habit-data.json
        ↓
Web app Backup → Import / Export
```

- `server.py` defines the MCP tools.
- `habit_core.py` contains all logic and file handling.
- The server is stdio-based.
- Default data path: `mcp-server/data/habit-data.json`.
- Override with the `HABIT_DATA` environment variable.
- `mcp-server/data/` is git-ignored.

### 11.3 MCP tools

| Tool | What it does |
|---|---|
| `data_file_info` | Path, existence, goal/log counts, categories, setup tip |
| `list_categories` | List categories |
| `list_goals` | List goals with progress; filter by category, priority, status, active_only |
| `get_goal` | One goal in detail plus recent logs |
| `today_summary` | Done today, still to do, behind pace |
| `weekly_review` | Activity over the last N days and goals needing attention |
| `create_goal` | Create a daily, times, or total goal |
| `log_progress` | Log progress by goal name or id |
| `undo_last_log` | Remove the most recent log of a goal |
| `update_goal` | Change priority, category, visibility, target, days, step, unit, icon, name |
| `add_category` | Add a new category |

### 11.4 Safety and validation

The MCP server refuses:

- Unknown goal names.
- Ambiguous goal names, listing candidates.
- Logging in the future.
- Logging before a goal's start date.
- A second daily "done" on the same day.
- Invalid goals.
- Duplicate goal names.
- Unknown categories.
- Invalid category colours.

### 11.5 File safety

- Every tool call re-reads the file, so external edits are not overwritten.
- Writes are atomic: write a temporary file, then replace the original.
- The previous file is kept as `habit-data.json.bak`.
- Boards and tasks are written back unchanged, so an AI logging a habit never deletes the user's boards.
- The server writes schema version 3 with calculated summaries, so the app can import it.
- The server does not currently edit boards or tasks.

### 11.6 Keeping app and server in sync

The browser and the file are separate copies:

1. In the app: **Backup → Export backup (JSON)**.
2. Copy/rename the file to the server's data path.
3. Let the AI read/update it.
4. In the app: **Backup → Import backup** and pick the updated file.

Importing replaces the app's data.

### 11.7 Supported clients

The README documents:

- **ollmcp** for Ollama.
- **Open WebUI + mcpo**.
- **Claude Desktop** for quick testing.
- Any MCP-capable client using the same command/args JSON.

The Ollama model must support tool calling, for example `qwen2.5`, `llama3.1`, or `mistral-nemo`.

---

## 12. How the project is built

### 12.1 Technology

- Plain HTML, CSS, and JavaScript.
- No framework.
- No bundler.
- No package.json.
- No backend.
- Python only for the optional MCP server and plan generator.
- Node only for tests.

### 12.2 Script load order

`index.html` loads:

1. `plans/builtin-plan.js` — defines `window.BUILTIN_PLAN`.
2. `boards.js` — defines `window.Boards`.
3. `app.js` — main app.

`boards.js` is loaded before `app.js` because `app.js` calls `window.Boards.normalize()` while loading state.

### 12.3 State model

The app keeps one `state` object:

```js
{
  goals: [],
  logs: [],
  categories: [],
  settings: { sort, group },
  boards: [],
  tasks: []
}
```

Every mutation follows the same pattern:

1. Change the state.
2. Call `save()`.
3. Call `render()`.
4. Optionally show a toast.

### 12.4 Rendering

- The app uses string-template rendering.
- Each tab has a render function:
  - `renderToday()`
  - `renderGoals()`
  - `Boards.renderView()`
  - `renderInsights()`
  - `renderBackup()`
- `render()` swaps the HTML inside `#view`.
- There is no virtual DOM; the app re-renders the current tab after changes.
- Open goal details are refreshed separately to preserve scroll position.

### 12.5 Event handling

- One delegated `click` listener handles most actions through `data-act`.
- `boards.js` has its own delegated listener through `data-bd`.
- Delegated `submit`, `change`, and `input` listeners handle forms and settings.
- This keeps event wiring simple despite re-rendering HTML.

### 12.6 Validation

Validation is centralised so the form, import, plans, and MCP server agree:

- `makeGoal()` for goals.
- `makeLog()` for logs.
- `makeBoard()` for boards.
- `makeTask()` for tasks.
- Python equivalents in `habit_core.py`.

### 12.7 Dates and IDs

- Dates are local calendar dates in `YYYY-MM-DD`.
- Helpers: `iso()`, `parse()`, `todayStr()`, `addDays()`, `diffDays()`, `shortDate()`.
- IDs are short random base-36 strings plus a timestamp suffix.
- The Python server uses random hex ids.

### 12.8 Data migration

- `normalize()` fills missing fields.
- Phase 1 fields `cat` and `vis` are accepted.
- Missing priorities become medium.
- Missing categories fall back to the default set.
- Unknown categories become **Other**.
- Old files without boards get an Inbox.
- Newer schema versions are refused.

### 12.9 Styling

- CSS variables define colours, radii, shadows, and heatmap colours.
- Light and dark themes use the same variables.
- Components: top bar, tab bar, cards, rings, chips, bars, bottom sheets, forms, kanban, heatmap, toast.
- `color-mix()` is used for soft category tints.
- Responsive breakpoints at 900px.

### 12.10 Data flow

```text
User action
   ↓
Event listener
   ↓
Validation helper
   ↓
state mutation
   ↓
save() → localStorage
   ↓
render() → HTML
   ↓
toast feedback
```

For imports:

```text
File
  ↓
parseImport() / parsePlan()
  ↓
makeGoal / makeLog / makeBoard / makeTask
  ↓
normalize()
  ↓
confirm dialog
  ↓
replace or add to state
  ↓
save + render
```

---

## 13. File map

| File | Role |
|---|---|
| `index.html` | Page shell, tabs, sheet, script order |
| `style.css` | All styles, light/dark themes, responsive layout |
| `app.js` | Main app: goals, logs, stats, charts, insights, backup, forms |
| `boards.js` | Boards, tasks, Inbox, focus, plan import/export |
| `cloud.js` | Supabase auth + sync queue (optional, guest mode works without it) |
| `config.js` | Supabase URL and anon key (empty = local-only) |
| `xlsx.js` | Dependency-free `.xlsx` writer |
| `supabase/schema.sql` | Tables, Row Level Security, `sync_push` / `sync_pull` |
| `backup/apps-script/` | Daily Google Sheets append script and setup guide |
| `docs/cloud.md` | Supabase + Google sign-in + magic link setup |
| `docs/backup.md` | Backup architecture, recovery, Excel export |
| `plans/builtin-plan.js` | Generated built-in 60-day plan |
| `plans/60-day-master-plan.json` | Importable JSON plan |
| `plans/60-day-master-plan.csv` | Editable CSV plan |
| `sw.js` | Network-first offline service worker |
| `manifest.webmanifest` | PWA metadata |
| `icon.svg` | App icon |
| `docs/data-format.md` | Standard JSON data format |
| `docs/habit-data.schema.json` | Machine-readable JSON schema |
| `docs/plan-format.md` | Plan JSON/CSV format |
| `mcp-server/server.py` | MCP tool definitions |
| `mcp-server/habit_core.py` | MCP logic, validation, file storage |
| `mcp-server/README.md` | MCP setup and usage |
| `mcp-server/tests/test_core.py` | Python unit and parity tests |
| `mcp-server/tests/e2e_stdio.py` | End-to-end MCP test |
| `mcp-server/tests/run_app_export.js` | Runs real app.js for parity checks |
| `tests/boards.test.js` | Node tests for boards, plans, import/export |
| `tools/plan_content.py` | 60-day plan content |
| `tools/make_plan_files.py` | Generates plan JSON, CSV, and built-in JS |
| `README.md` | Original project overview |

---

## 14. Data model

### 14.1 Goal

```json
{
  "id": "g1",
  "name": "Push-ups",
  "type": "total",
  "target": 500,
  "unit": "push-ups",
  "step": 20,
  "days": 60,
  "start": "2026-11-01",
  "category": "health",
  "priority": "high",
  "visibility": "private",
  "icon": "💪",
  "archivedAt": "",
  "keepCompleted": false
}
```

Rules:

- `name` required, max 60.
- `type` is `daily`, `times`, or `total`.
- `target` > 0 for `times` and `total`; ignored for `daily`.
- `step` > 0 for `total`; otherwise 1.
- `days` 1–730.
- `start` valid `YYYY-MM-DD`.
- `category` must exist, otherwise `other`.
- `priority` high/medium/low.
- `visibility` private/public.
- `icon` up to 4 characters.
- `archivedAt` is a valid date or empty.
- `keepCompleted` keeps a completed goal out of auto-archive.

### 14.2 Log

```json
{
  "id": "l1",
  "goalId": "g1",
  "date": "2026-11-05",
  "amount": 20,
  "ts": 1793460000000
}
```

Rules:

- Goal must exist.
- Date must be valid.
- Amount must be greater than 0.
- For daily goals, any amount > 0 means done that day.

### 14.3 Board

```json
{
  "id": "b1",
  "name": "Health",
  "icon": "💪",
  "color": "#16a34a",
  "category": "health"
}
```

Rules:

- Name required, max 30.
- Colour must be `#rrggbb`.
- Category optional.
- Inbox always exists.

### 14.4 Task

```json
{
  "id": "t1",
  "boardId": "b1",
  "title": "Baseline test",
  "notes": "",
  "status": "todo",
  "priority": "high",
  "due": "2026-11-01",
  "minutes": 45,
  "focus": "",
  "createdAt": 1793460000000,
  "doneAt": ""
}
```

Rules:

- Title required, max 120.
- Board must exist, otherwise Inbox.
- Status todo/doing/done.
- Priority high/medium/low.
- Due date optional.
- Minutes 0–1440.
- Focus is a date.
- Notes max 500.

### 14.5 Categories and settings

```json
{
  "categories": [
    { "id": "health", "label": "Health", "icon": "💪", "color": "#16a34a" }
  ],
  "settings": {
    "sort": "priority",
    "group": "category"
  }
}
```

- `sort`: `priority` or `manual`.
- `group`: `category` or `priority`.

---

## 15. Key algorithms explained

### 15.1 Goal progress

```text
target = days for daily goals, otherwise the goal target
done   = number of logged days for daily, otherwise sum of log amounts
pct    = min(1, done / target)
end    = start + days - 1
elapsed = days elapsed since start, capped at days
expected = target × elapsed / days
delta = done − expected
remaining = max(0, target − done)
needPerDay = remaining / daysLeft
```

Status:

```text
done if done >= target
idle if not started
behind if ended and short
ahead if delta >= 1
on track if delta > -1
behind otherwise
```

### 15.2 Streak

```text
Start at today.
If today has no log, start at yesterday.
Count backwards while each day has a log with amount > 0.
```

### 15.3 Overall streak

The Insights tab treats any goal's log as activity, then applies the same streak logic.

### 15.4 Heatmap intensity

For non-daily goals:

```text
level = max(1, ceil(4 × dayAmount / maxDay))
```

For daily goals, any log fills the highest level.

### 15.5 Task focus list

A task appears in Focus today when:

```text
task.focus === today OR task.due === today
```

Sorting:

```text
open tasks before done tasks
then by priority rank
```

### 15.6 Task due labels

- Past due: `Overdue Nd`
- Today: `Today`
- Tomorrow: `Tomorrow`
- Within 6 days: short date
- Otherwise: short date

---

## 16. Development history

The git history shows the project was built in layers:

| Commit | What was added |
|---|---|
| `90805d4` | Phase 1: static solo habit tracker with localStorage |
| `d950590` | Goal priorities, custom categories, reordering, settings |
| `f2585a5` | Standardised goal format, precise export/import, CSV, summaries |
| `92bee2a` | MCP server for AI integration |
| `408986f` | Boards, tasks, quick tasks, focus today, importable plans |
| `8787028` | Current HEAD in this checkout (labelled "first commit") |

The evolution is visible in the code:

- **Phase 1:** one `app.js`, localStorage, three goal types, logging, charts, backup.
- **Phase 2:** priorities, categories, grouping, ordering, reordering.
- **Standardisation:** `makeGoal()`, `makeLog()`, schema version, summaries, CSV.
- **AI layer:** `habit_core.py` mirrors the app's maths and file format.
- **Boards layer:** `boards.js` adds tasks, Inbox, focus, plans, and schema version 3.

The README roadmap mentions friends/accountability, reminders, weekly summary cards, and badges. Some organisation features listed as Phase 2 have already been delivered; sharing, reminders, and badges are still future work.

---

## 17. How to run, install, and test

### 17.1 Run locally

Opening `index.html` directly works for most features.

For the full experience, including the service worker:

```bash
cd habit-tracker
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

### 17.2 Install on a phone

1. Host the folder on GitHub Pages or any static host.
2. Open the URL on the phone.
3. Use **Add to Home Screen**.

### 17.3 Run the web app tests

```bash
node --test tests/
```

These tests boot the real app code in a Node VM with a stubbed browser and fixed date.

Coverage includes:

- data survives reload
- unreadable data is preserved
- old Phase 1/v2 data loads
- task validation defaults
- 60-day plan import and duplicate skipping
- start-date shifting
- CSV import with quoted commas
- export/import round trip
- focus list sorting
- board deletion moving tasks to Inbox
- quick anonymous task behaviour

### 17.4 Run the MCP server tests

```bash
cd mcp-server
python -m unittest discover -s tests -v
python tests/e2e_stdio.py
```

Coverage includes:

- goal validation rules
- missing file behaviour
- default start date
- boards/tasks surviving server writes
- Phase 1 file loading
- bad and newer files
- backup creation
- create/log/undo flow
- daily once-per-day rule
- date checks
- helpful lookup errors
- goal updates and categories
- summaries
- parity with the real web app
- server-written file importing into the app

### 17.5 Connect the MCP server

Example client configuration:

```json
{
  "mcpServers": {
    "habit-tracker": {
      "command": "/path/to/mcp-server/.venv/bin/python",
      "args": ["/path/to/mcp-server/server.py"],
      "env": {
        "HABIT_DATA": "/path/to/mcp-server/data/habit-data.json"
      }
    }
  }
}
```

Install Python dependencies:

```bash
cd mcp-server
python -m venv .venv
./.venv/bin/pip install -r requirements.txt
```

`requirements.txt` uses `mcp>=2.3,<3`.

---

## 18. Current limitations

These are important to know before relying on the app:

1. **No cloud sync or accounts.**
   Data is per browser/device. Moving devices requires export/import.

2. **No automatic app ↔ MCP sync.**
   The app and MCP server use separate copies of the JSON file. You must export/import manually.

3. **Sharing is not implemented.**
   The private/public setting is stored and displayed but does not publish anything.

4. **No reminders or notifications.**
   There are no push notifications, alarms, or scheduled reminders.

5. **No recurring tasks.**
   Tasks have a single due date; there is no repeat rule.

6. **No MCP tools for boards or tasks.**
   The AI can read and preserve boards/tasks but cannot create or edit them.

7. **No goal search.**
   Goals are grouped and filterable by lifecycle, but there is no text search across goals. Archiving now exists, including automatic archive after 30 days.

8. **No manual theme toggle.**
   Dark mode follows the operating system.

9. **No formal accessibility audit.**
   Basic ARIA and keyboard support exist, but focus trapping and screen-reader testing are not complete.

10. **localStorage limits apply.**
    Very large histories could hit browser storage limits.

11. **No encryption.**
    Data is stored in plain browser storage.

12. **Single-user design.**
    There is no multi-user, team, or permission model.

13. **No backend API.**
    All logic runs in the browser; the MCP server is a separate local tool.

14. **The README roadmap is partly outdated.**
    Some "Phase 2" organisation features already exist, while sharing, reminders, weekly summary cards, and badges do not.

---

## 19. Possible next features

Based on the existing architecture, the natural next steps are:

- Implement real sharing of public goals with friends.
- Friend requests and invite links.
- Shared boards and collaborative goals.
- Add reminders and notifications.
- Add weekly summary cards.
- Add badges and achievements.
- Add MCP tools for boards and tasks.
- Add a manual light/dark toggle.
- Add goal search across active, completed, and archived goals.
- Add recurring tasks.
- Add import preview and merge mode instead of replace-only import.
- Add browser end-to-end tests.

---

## 20. Quick feature checklist

- [x] Three goal types: daily, count, amount
- [x] Goal create, edit, delete
- [x] Completed goals leave Today/Active automatically
- [x] Active / Completed / Archived / All filters
- [x] Completed date and final result
- [x] Auto-archive completed goals after 30 days
- [x] Manual archive and unarchive
- [x] Start again from a completed or archived goal
- [x] Archive all completed goals at once
- [x] Insights include completed and archived goals
- [x] Goal templates
- [x] Quick-add and custom amount logging
- [x] Daily done toggle
- [x] Backdated logs
- [x] Delete individual logs
- [x] Progress rings and percentages
- [x] Pace status
- [x] Streaks
- [x] Pace chart
- [x] Calendar heatmap
- [x] Goal detail sheet
- [x] Priorities
- [x] Custom categories
- [x] Group by category/priority
- [x] Order by priority/manual
- [x] Manual reordering
- [x] Today dashboard
- [x] Multiple boards
- [x] Inbox
- [x] Kanban columns
- [x] Task filters
- [x] Task due dates, minutes, priorities, notes
- [x] Focus today
- [x] Quick anonymous tasks
- [x] Task picker with search
- [x] Related habits on boards
- [x] Board statistics
- [x] Built-in 60-day plan
- [x] JSON plan import
- [x] CSV plan import
- [x] Starter habits from plans
- [x] Duplicate skipping
- [x] Insights: 14-day activity
- [x] Insights: overall streak
- [x] Insights: category/priority averages
- [x] Insights: board progress
- [x] JSON backup export
- [x] JSON backup import
- [x] Excel `.xlsx` export (Summary, Goals, Logs, Tasks, Categories)
- [x] Logs CSV export
- [x] Tasks CSV export
- [x] Daily Google Sheets backup script (`backup/apps-script/`)
- [x] Supabase auth + cloud sync (`cloud.js`, `supabase/schema.sql`)
- [x] Google sign-in and email magic link (needs Supabase keys)
- [x] Local-first sync queue, offline retry, conflict prompt
- [x] Account sheet with sync status and sign-out
- [x] Friends tab placeholder
- [ ] Friends, invites, and side-by-side goals
- [ ] Shared boards and collaborative goals
- [ ] Reminders, weekly summaries, badges
- [x] Legacy data import
- [x] Import validation warnings
- [x] Unreadable-data preservation
- [x] Delete everything
- [x] Sample data
- [x] Installable PWA
- [x] Offline cache
- [x] Dark mode
- [x] Responsive mobile/desktop layout
- [x] Bottom sheets
- [x] Toasts and undo
- [x] MCP server with 11 tools
- [x] Atomic MCP writes and `.bak`
- [x] App/server progress parity tests
- [x] Node tests
- [x] Python tests
- [x] End-to-end MCP test

---

*End of document.*
