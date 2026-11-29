/**
 * Habit Tracker → Google Sheets daily backup
 * ==========================================
 *
 * This script runs inside a Google Sheet (Extensions → Apps Script), pulls the
 * signed-in users' data from Supabase with the REST API, and APPENDS one row per
 * goal per day. Re-running a day is safe: rows are de-duplicated by date + user +
 * goal.
 *
 * Setup and security notes: backup/apps-script/README.md
 */

const SHEETS = {
  goals: {
    name: "Daily_Goals",
    headers: ["date", "user", "email", "goal_id", "goal", "category", "priority", "type",
      "target", "done", "unit", "percent", "status", "streak", "archived", "completed_at", "start", "end"],
  },
  summary: {
    name: "Daily_Summary",
    headers: ["date", "user", "email", "active_goals", "completed_goals", "archived_goals",
      "logged_today", "total_logs", "goals_total"],
  },
  logs: {
    name: "Logs",
    headers: ["log_id", "date", "user", "email", "goal_id", "goal", "category", "type", "amount", "unit"],
  },
  tasks: {
    name: "Tasks",
    headers: ["task_id", "user", "email", "board", "title", "status", "priority", "due",
      "minutes", "focus", "created_at", "done_at", "last_seen"],
  },
  meta: {
    name: "Meta",
    headers: ["date", "last_run", "users", "goal_rows", "log_rows", "task_rows", "status"],
  },
};

const AUTO_ARCHIVE_DAYS = 30;
const PAGE_SIZE = 1000;

/* ------------------------------------------------------------------ menu */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Habit backup")
    .addItem("Set up sheets", "setupSheets")
    .addItem("Schedule daily backup", "createDailyTrigger")
    .addSeparator()
    .addItem("Back up yesterday", "backupYesterday")
    .addItem("Back up today", "backupToday")
    .addItem("Back up a date…", "promptBackupDate")
    .addSeparator()
    .addItem("Test Supabase connection", "testConnection")
    .addToUi();
}

function setupSheets() {
  for (const key of Object.keys(SHEETS)) ensureSheet_(SHEETS[key].name, SHEETS[key].headers);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const def = ss.getSheetByName("Sheet1");
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  ss.toast("Sheets are ready. Next: Schedule daily backup.", "Habit backup", 6);
}

function createDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach((t) => {
    if (t.getHandlerFunction() === "backupYesterday") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("backupYesterday")
    .timeBased()
    .everyDays(1)
    .atHour(0)
    .nearMinute(10)
    .create();
  SpreadsheetApp.getActiveSpreadsheet().toast(
    "Daily backup scheduled for about 00:10 in the script time zone (" + Session.getScriptTimeZone() + ").",
    "Habit backup", 8);
}

function testConnection() {
  const cfg = config_();
  const profiles = fetchAll_(cfg, "profiles");
  SpreadsheetApp.getUi().alert(
    "Connected to Supabase.\n\n" +
    "Profiles visible to the backup key: " + profiles.length + "\n" +
    "Script time zone: " + Session.getScriptTimeZone() + "\n" +
    "Today: " + today_());
}

/* ------------------------------------------------------------------ runs */

function backupYesterday() {
  return backupDay_(addDays_(today_(), -1));
}

function backupToday() {
  return backupDay_(today_());
}

function promptBackupDate() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt("Back up a date", "Enter YYYY-MM-DD (leave blank for yesterday).", ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const value = res.getResponseText().trim();
  backupDay_(value || addDays_(today_(), -1));
}

/**
 * The main job. Pulls everything from Supabase, computes each goal's progress as
 * of `day`, and appends/updates the sheet tabs.
 */
function backupDay_(day) {
  const started = new Date();
  const cfg = config_();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("day must be YYYY-MM-DD, got: " + day);

  const profiles = fetchAll_(cfg, "profiles");
  const categories = fetchAll_(cfg, "categories");
  const goals = fetchAll_(cfg, "goals");
  const logs = fetchAll_(cfg, "logs");
  const boards = fetchAll_(cfg, "boards");
  const tasks = fetchAll_(cfg, "tasks");

  const profileBy = {};
  for (const p of profiles) profileBy[p.id] = p;

  const catBy = {};
  for (const c of categories) catBy[c.user_id + "|" + c.id] = c;

  const boardBy = {};
  for (const b of boards) boardBy[b.user_id + "|" + b.id] = b;

  const goalById = {};
  for (const g of goals) goalById[g.user_id + "|" + g.id] = g;

  const logsByGoal = {};
  for (const l of logs) {
    if (l.date > day) continue;                       // snapshot as of the end of `day`
    const k = l.user_id + "|" + l.goal_id;
    (logsByGoal[k] = logsByGoal[k] || []).push(l);
  }

  const goalsByUser = groupBy_(goals, "user_id");

  const goalRows = [];
  const summaryRows = [];

  for (const uid of Object.keys(goalsByUser)) {
    const p = profileBy[uid] || {};
    const userLabel = p.display_name || p.email || uid;
    const email = p.email || "";
    let active = 0, completed = 0, archived = 0, loggedToday = 0;

    for (const g of goalsByUser[uid]) {
      const s = statsFor_(g, logsByGoal[uid + "|" + g.id] || [], day);
      if (s.lifecycle === "active") active++;
      if (s.completed) completed++;
      if (s.lifecycle === "archived") archived++;
      if (s.todayAmount > 0) loggedToday++;

      const cat = catBy[uid + "|" + g.category] || {};
      goalRows.push({
        date: day,
        user: userLabel,
        email: email,
        goal_id: g.id,
        goal: g.name,
        category: cat.label || g.category || "",
        priority: g.priority || "",
        type: g.type,
        target: s.target,
        done: s.done,
        unit: unitOf_(g),
        percent: s.percent,
        status: s.lifecycle,
        streak: s.streak,
        archived: s.lifecycle === "archived" ? "Yes" : "No",
        completed_at: s.completedAt,
        start: g.start,
        end: s.end,
      });
    }

    summaryRows.push({
      date: day,
      user: userLabel,
      email: email,
      active_goals: active,
      completed_goals: completed,
      archived_goals: archived,
      logged_today: loggedToday,
      total_logs: logsByUserCount_(logs, uid, day),
      goals_total: goalsByUser[uid].length,
    });
  }

  const logRows = [];
  for (const l of logs) {
    const g = goalById[l.user_id + "|" + l.goal_id] || {};
    const p = profileBy[l.user_id] || {};
    const cat = catBy[l.user_id + "|" + (g.category || "")] || {};
    logRows.push({
      log_id: l.id,
      date: l.date,
      user: p.display_name || p.email || l.user_id,
      email: p.email || "",
      goal_id: l.goal_id,
      goal: g.name || "",
      category: cat.label || g.category || "",
      type: g.type || "",
      amount: Number(l.amount),
      unit: unitOf_(g),
    });
  }

  const taskRows = [];
  for (const t of tasks) {
    const p = profileBy[t.user_id] || {};
    const b = boardBy[t.user_id + "|" + t.board_id] || {};
    taskRows.push({
      task_id: t.id,
      user: p.display_name || p.email || t.user_id,
      email: p.email || "",
      board: b.name || (t.board_id === "inbox" ? "Inbox" : t.board_id),
      title: t.title,
      status: t.status,
      priority: t.priority,
      due: t.due || "",
      minutes: t.minutes || 0,
      focus: t.focus || "",
      created_at: t.created_at || "",
      done_at: t.done_at || "",
      last_seen: day,
    });
  }

  const nGoals = appendUnique_(SHEETS.goals, goalRows, (r) => asDay_(r.date) + "|" + (r.email || r.user) + "|" + r.goal_id);
  const nSummary = appendUnique_(SHEETS.summary, summaryRows, (r) => asDay_(r.date) + "|" + (r.email || r.user));
  const nLogs = appendUnique_(SHEETS.logs, logRows, (r) => String(r.log_id));
  const nTasks = upsertRows_(SHEETS.tasks, taskRows, (r) => String(r.task_id));

  const metaRow = {
    date: day,
    last_run: Utilities.formatDate(started, Session.getScriptTimeZone(), "yyyy-MM-dd HH:mm:ss"),
    users: Object.keys(goalsByUser).length,
    goal_rows: nGoals,
    log_rows: nLogs,
    task_rows: nTasks,
    status: "ok",
  };
  upsertRows_(SHEETS.meta, [metaRow], (r) => asDay_(r.date));

  SpreadsheetApp.getActiveSpreadsheet().toast(
    day + ": +" + nGoals + " goal rows, +" + nSummary + " summary rows, +" + nLogs + " logs, " + nTasks + " tasks.",
    "Habit backup", 8);

  console.log(JSON.stringify(metaRow));
  return metaRow;
}

/* ------------------------------------------------------------------ progress maths (mirrors app.js) */

function statsFor_(g, goalLogs, day) {
  const byDate = {};
  let sum = 0;
  for (const l of goalLogs) {
    const amount = Number(l.amount);
    byDate[l.date] = (byDate[l.date] || 0) + amount;
    sum += amount;
  }

  const target = g.type === "daily" ? Number(g.days) : Number(g.target);
  const done = g.type === "daily"
    ? Object.keys(byDate).filter((d) => byDate[d] > 0).length
    : sum;
  const completed = target > 0 && done >= target;

  let completedAt = "";
  if (completed) {
    let cum = 0;
    for (const d of Object.keys(byDate).sort()) {
      cum += g.type === "daily" ? (byDate[d] > 0 ? 1 : 0) : byDate[d];
      if (cum >= target) { completedAt = d; break; }
    }
  }

  const start = g.start;
  const end = addDays_(start, Number(g.days) - 1);
  const started = day >= start;
  const ended = day > end;
  const percent = target > 0 ? Math.round(Math.min(1, done / target) * 1000) / 10 : 0;

  let lifecycle;
  const autoArchived = completed && !g.keep_completed && completedAt &&
    diffDays_(completedAt, day) >= AUTO_ARCHIVE_DAYS;
  if (g.archived_at || autoArchived) lifecycle = "archived";
  else if (completed) lifecycle = "completed";
  else if (!started) lifecycle = "upcoming";
  else if (ended) lifecycle = "expired";
  else lifecycle = "active";

  let streak = 0;
  let d = day;
  if (!(byDate[d] > 0)) d = addDays_(d, -1);
  while (byDate[d] > 0) { streak++; d = addDays_(d, -1); }

  return {
    target: target,
    done: Math.round(done * 100) / 100,
    percent: percent,
    completed: completed,
    completedAt: completedAt,
    lifecycle: lifecycle,
    streak: streak,
    end: end,
    todayAmount: byDate[day] || 0,
  };
}

function unitOf_(g) {
  if (!g || !g.type) return "";
  if (g.type === "daily") return "days";
  if (g.type === "times") return "times";
  return g.unit || "";
}

/* ------------------------------------------------------------------ Supabase REST */

function config_() {
  const p = PropertiesService.getScriptProperties();
  const url = String(p.getProperty("SUPABASE_URL") || "").trim().replace(/\/$/, "");
  const key = String(p.getProperty("SUPABASE_SERVICE_KEY") || "").trim();
  if (!url || !key) {
    throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_KEY in Project Settings → Script Properties.");
  }
  return { url: url, key: key };
}

function fetchAll_(cfg, table) {
  const out = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const url = cfg.url + "/rest/v1/" + table +
      "?select=*&limit=" + PAGE_SIZE + "&offset=" + offset;
    const res = UrlFetchApp.fetch(url, {
      method: "get",
      headers: { apikey: cfg.key, Authorization: "Bearer " + cfg.key },
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code >= 300) {
      throw new Error(table + " failed (" + code + "): " + text.slice(0, 400));
    }
    const rows = JSON.parse(text);
    if (!Array.isArray(rows)) throw new Error(table + " did not return an array: " + text.slice(0, 200));
    out.push.apply(out, rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return out;
}

/* ------------------------------------------------------------------ sheet helpers */

function ensureSheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

function appendUnique_(spec, rows, keyFn) {
  const sh = ensureSheet_(spec.name, spec.headers);
  const seen = new Set();
  const last = sh.getLastRow();
  if (last > 1) {
    const values = sh.getRange(2, 1, last - 1, spec.headers.length).getValues();
    for (const v of values) {
      const o = {};
      spec.headers.forEach((h, i) => { o[h] = v[i]; });
      seen.add(keyFn(o));
    }
  }
  const fresh = rows.filter((r) => !seen.has(keyFn(r)));
  if (fresh.length) {
    const values = fresh.map((r) => spec.headers.map((h) => (r[h] === undefined || r[h] === null ? "" : r[h])));
    sh.getRange(sh.getLastRow() + 1, 1, values.length, spec.headers.length).setValues(values);
  }
  return fresh.length;
}

function upsertRows_(spec, rows, keyFn) {
  const sh = ensureSheet_(spec.name, spec.headers);
  const last = sh.getLastRow();
  const index = new Map();
  if (last > 1) {
    const values = sh.getRange(2, 1, last - 1, spec.headers.length).getValues();
    values.forEach((v, i) => {
      const o = {};
      spec.headers.forEach((h, j) => { o[h] = v[j]; });
      index.set(keyFn(o), i + 2);
    });
  }
  const appends = [];
  for (const r of rows) {
    const k = keyFn(r);
    const values = spec.headers.map((h) => (r[h] === undefined || r[h] === null ? "" : r[h]));
    if (index.has(k)) sh.getRange(index.get(k), 1, 1, spec.headers.length).setValues([values]);
    else appends.push(values);
  }
  if (appends.length) {
    sh.getRange(sh.getLastRow() + 1, 1, appends.length, spec.headers.length).setValues(appends);
  }
  return rows.length;
}

/* ------------------------------------------------------------------ small helpers */

function groupBy_(rows, key) {
  const out = {};
  for (const r of rows) {
    const k = r[key];
    (out[k] = out[k] || []).push(r);
  }
  return out;
}

function logsByUserCount_(logs, uid, day) {
  let n = 0;
  for (const l of logs) if (l.user_id === uid && l.date <= day) n++;
  return n;
}

function asDay_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  return String(v || "").slice(0, 10);
}

function today_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
}

function dayMs_(iso) {
  const p = String(iso).split("-").map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]);
}

function addDays_(iso, n) {
  const d = new Date(dayMs_(iso));
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function diffDays_(a, b) {
  return Math.round((dayMs_(b) - dayMs_(a)) / 86400000);
}
