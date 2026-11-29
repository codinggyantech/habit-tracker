/* Habit Tracker — local-first app. Data lives in this browser (localStorage) and
   can optionally sync to Supabase when signed in. JSON export/import always works. */
"use strict";

// ---------------------------------------------------------------- constants
const STORE_KEY = "habitTracker.v1";
const DEFAULT_CATEGORIES = [
  { id: "health",       label: "Health",       icon: "💪", color: "#16a34a" },
  { id: "productivity", label: "Productivity", icon: "⚡", color: "#4f46e5" },
  { id: "work",         label: "Work",         icon: "💼", color: "#0284c7" },
  { id: "learning",     label: "Learning",     icon: "📚", color: "#d97706" },
  { id: "mind",         label: "Mind",         icon: "🧘", color: "#9333ea" },
  { id: "wealth",       label: "Wealth",       icon: "💰", color: "#ca8a04" },
  { id: "other",        label: "Other",        icon: "✨", color: "#db2777" },
];
const PRIORITIES = {
  high:   { label: "High",   rank: 0, color: "#dc2626", icon: "🔴" },
  medium: { label: "Medium", rank: 1, color: "#d97706", icon: "🟡" },
  low:    { label: "Low",    rank: 2, color: "#2563eb", icon: "🔵" },
};
let CATEGORIES = {};   // id -> category, rebuilt from state.categories
let reorderMode = false;
const ICONS = ["💪","🏃","🧘","📚","💧","😴","🥗","💼","⚡","🎯","🧠","💰","✍️","🎨","🎵","🚴","🏊","🌱","📵","🙏"];
const TYPES = {
  daily: "🔁 Daily habit",
  times: "🔢 Custom: count",
  total: "📏 Custom: amount",
};
const SCHEMA_VERSION = 3;   // version of the export/import file format (see docs/data-format.md)
const AUTO_ARCHIVE_DAYS = 30;   // completed goals move to Archive after this many days

// ---------------------------------------------------------------- state
let tab = "today";
let openDetailId = null;
let goalFilter = "active";      // Goals tab: active | completed | archived | all
let goalSearch = "";            // Goals tab: case-insensitive search across name/category/icon

// Fills in anything missing (older Phase 1 data has no priorities, categories or settings).
function normalize(s) {
  const out = {
    goals: Array.isArray(s.goals) ? s.goals : [],
    logs: Array.isArray(s.logs) ? s.logs : [],
    categories: Array.isArray(s.categories) && s.categories.length ? s.categories : DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    settings: { sort: "priority", group: "category", theme: "auto", ...(s.settings || {}) },
  };
  if (!out.categories.some((c) => c.id === "other")) out.categories.push({ ...DEFAULT_CATEGORIES[DEFAULT_CATEGORIES.length - 1] });
  for (const g of out.goals) {
    if (!PRIORITIES[g.priority]) g.priority = "medium";
    if (!out.categories.some((c) => c.id === g.cat)) g.cat = "other";
    // Lifecycle fields (added after Phase 1): old goals are simply active.
    if (typeof g.archivedAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(g.archivedAt)) g.archivedAt = "";
    g.keepCompleted = !!g.keepCompleted;
  }
  const catMap = Object.fromEntries(out.categories.map((c) => [c.id, c]));
  const bt = window.Boards ? window.Boards.normalize(s.boards, s.tasks, catMap) : { boards: [], tasks: [] };
  out.boards = bt.boards; out.tasks = bt.tasks;
  return out;
}
function rebuildCats() { CATEGORIES = {}; state.categories.forEach((c) => { CATEGORIES[c.id] = c; }); }
function applyTheme() {
  const html = (typeof document !== "undefined") ? document.documentElement : null;
  if (!html) return;
  const t = (state.settings && state.settings.theme) || "auto";
  html.classList.remove("light", "dark");
  if (t === "light") html.classList.add("light");
  else if (t === "dark") html.classList.add("dark");
}
function loadState() {
  const text = localStorage.getItem(STORE_KEY);
  try {
    const s = JSON.parse(text);
    if (s && Array.isArray(s.goals) && Array.isArray(s.logs)) return normalize(s);
  } catch (e) { console.error("Could not read saved data", e); }
  if (text) { try { localStorage.setItem(STORE_KEY + ".unreadable", text); } catch (e) { /* storage full */ } }   // keep a copy; never lose data silently
  return normalize({});
}
function save(opts = {}) {
  state.settings.savedAt = Date.now();
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
  if (!opts.localOnly && window.Cloud) window.Cloud.changed();
  if (!opts.localOnly && window.SheetsSync) SheetsSync.changed();
}
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ---------------------------------------------------------------- dates (all local, "YYYY-MM-DD")
const DAY = 86400000;
const iso = (d) => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); };
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const todayStr = () => iso(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / DAY);
const shortDate = (s) => parse(s).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

// Load saved data last among the helpers: loading validates boards/tasks/goals and needs the date + id helpers above.
let state = loadState();
rebuildCats();

// ---------------------------------------------------------------- goal maths
// The date a goal first reached its target, worked out from its logs.
function completionDateOf(g, byDate, target) {
  if (!(target > 0)) return "";
  let cum = 0;
  for (const d of Object.keys(byDate).sort()) {
    cum += g.type === "daily" ? (byDate[d] > 0 ? 1 : 0) : byDate[d];
    if (cum >= target) return d;
  }
  return "";
}

function goalStats(g) {
  const byDate = {};
  let sum = 0;
  for (const l of state.logs) {
    if (l.goalId !== g.id) continue;
    byDate[l.date] = (byDate[l.date] || 0) + l.amount;
    sum += l.amount;
  }
  const target = g.type === "daily" ? g.days : g.target;
  const done = g.type === "daily" ? Object.values(byDate).filter((v) => v > 0).length : sum;
  const completed = done >= target;
  const completedAt = completed ? completionDateOf(g, byDate, target) : "";
  const t = todayStr();
  const end = addDays(g.start, g.days - 1);
  const started = t >= g.start;
  const ended = t > end;
  const elapsed = !started ? 0 : Math.min(g.days, diffDays(g.start, t) + 1);
  const daysLeft = ended ? 0 : !started ? g.days : diffDays(t, end) + 1;
  const pct = target > 0 ? Math.min(1, done / target) : 0;
  const expected = (target * elapsed) / g.days;
  const delta = done - expected;
  const remaining = Math.max(0, target - done);
  const needPerDay = daysLeft > 0 ? remaining / daysLeft : remaining;
  const todayAmt = byDate[t] || 0;
  const maxDay = Math.max(1, ...Object.values(byDate));

  let status;
  if (completed) status = { cls: "done", text: "Completed 🎉" };
  else if (!started) status = { cls: "idle", text: `Starts in ${diffDays(t, g.start)}d` };
  else if (ended) status = { cls: "behind", text: `Ended · ${fmt(remaining)} short` };
  else if (delta >= 1) status = { cls: "ahead", text: `Ahead by ${fmt(Math.floor(delta))}` };
  else if (delta > -1) status = { cls: "on", text: "On track" };
  else status = { cls: "behind", text: `Behind by ${fmt(Math.ceil(-delta))}` };

  return { byDate, target, done, completed, completedAt, end, started, ended, elapsed, daysLeft, pct, expected, delta,
           remaining, needPerDay, todayAmt, maxDay, status, streak: streakOf(byDate) };
}

function streakOf(byDate) {
  const active = (d) => (byDate[d] || 0) > 0;
  let d = todayStr();
  if (!active(d)) d = addDays(d, -1);
  let n = 0;
  while (active(d)) { n++; d = addDays(d, -1); }
  return n;
}
function unitOf(g) { return g.type === "daily" ? "days" : (g.unit || (g.type === "times" ? "times" : "")); }
function progressText(g, s) { return `${fmt(s.done)} / ${fmt(s.target)} ${unitOf(g)}`.trim(); }
function colorOf(g) { return CATEGORIES[g.cat]?.color || "#4f46e5"; }

// Lifecycle: archived > completed > upcoming > expired > active.
// A completed goal auto-archives 30 days after it was completed unless the user
// chose to keep it in Completed (keepCompleted).
function isArchived(g, s = goalStats(g)) {
  if (g.archivedAt) return true;
  if (!s.completed || g.keepCompleted || !s.completedAt) return false;
  return diffDays(s.completedAt, todayStr()) >= AUTO_ARCHIVE_DAYS;
}
function lifecycleOf(g, s = goalStats(g)) {
  if (isArchived(g, s)) return "archived";
  if (s.completed) return "completed";
  if (!s.started) return "upcoming";
  if (s.ended) return "expired";
  return "active";
}
const LIFECYCLE_LABELS = { active: "Active", completed: "Completed", archived: "Archived", upcoming: "Upcoming", expired: "Expired" };
const isActive = (g, s = goalStats(g)) => lifecycleOf(g, s) === "active";

function addLog(goalId, amount, date = todayStr()) {
  const log = { id: uid(), goalId, date, amount, ts: Date.now() };
  state.logs.push(log);
  save();
  return log;
}
function removeLog(id) { state.logs = state.logs.filter((l) => l.id !== id); save(); }

// ---------------------------------------------------------------- the standard goal (one place that defines a valid goal)
// Used by the form, by backup import and mirrored by the MCP server, so every goal looks the same.
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(parse(s)) === s;
const r2 = (n) => Math.round(n * 100) / 100;

function makeGoal(raw, cats = CATEGORIES) {
  const errors = [];
  const name = String(raw.name ?? "").trim().slice(0, 60);
  if (!name) errors.push("name is required");
  const type = raw.type;
  if (!TYPES[type]) errors.push(`type must be one of: ${Object.keys(TYPES).join(", ")}`);
  const days = Math.round(Number(raw.days));
  if (!(days >= 1 && days <= 730)) errors.push("days must be between 1 and 730");
  if (!isDate(raw.start)) errors.push("start must be a valid date (YYYY-MM-DD)");
  const target = type === "daily" ? 0 : Number(raw.target);
  if (type !== "daily" && !(target > 0)) errors.push("target must be greater than 0");
  const step = type === "total" ? Number(raw.step ?? 1) : 1;
  if (!(step > 0)) errors.push("step must be greater than 0");
  const priority = raw.priority ?? "medium";
  if (!PRIORITIES[priority]) errors.push("priority must be high, medium or low");
  const visibility = raw.visibility ?? raw.vis ?? "private";
  if (!["private", "public"].includes(visibility)) errors.push("visibility must be private or public");
  const archivedAt = raw.archivedAt ?? raw.archived_at ?? "";
  if (archivedAt && !isDate(archivedAt)) errors.push("archivedAt must be a valid date (YYYY-MM-DD)");
  if (errors.length) return { errors };
  const catId = raw.category ?? raw.cat ?? "other";
  return { goal: {
    id: raw.id || uid(), name, type, target,
    unit: type === "total" ? String(raw.unit ?? "").trim().slice(0, 20) : type === "times" ? "times" : "",
    step, days, start: raw.start, cat: cats[catId] ? catId : "other",
    icon: String(raw.icon || "🎯").slice(0, 4), vis: visibility, priority,
    archivedAt: archivedAt || "", keepCompleted: !!raw.keepCompleted,
  } };
}

function makeLog(raw, goalIds) {
  const amount = Number(raw.amount);
  if (!goalIds.has(raw.goalId)) return { error: "unknown goal" };
  if (!isDate(raw.date)) return { error: "bad date" };
  if (!(amount > 0) || !isFinite(amount)) return { error: "amount must be greater than 0" };
  return { log: { id: raw.id || uid(), goalId: raw.goalId, date: raw.date, amount, ts: Number(raw.ts) || Date.now() } };
}

// Everything the app knows, in the standard v3 file format (goals, logs, boards and tasks). "summary" is calculated and ignored on import.
function exportPayload() {
  return {
    app: "habit-tracker", schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), today: todayStr(),
    categories: state.categories.map((c) => ({ id: c.id, label: c.label, icon: c.icon, color: c.color })),
    settings: { ...state.settings },
    goals: state.goals.map((g) => {
      const s = goalStats(g);
      return {
        id: g.id, name: g.name, type: g.type, target: g.target, unit: g.unit, step: g.step, days: g.days,
        start: g.start, end: s.end, category: g.cat, priority: g.priority, visibility: g.vis, icon: g.icon,
        archivedAt: g.archivedAt || "", keepCompleted: !!g.keepCompleted, lifecycle: lifecycleOf(g, s),
        summary: { done: r2(s.done), target: s.target, percent: Math.round(s.pct * 1000) / 10, status: s.status.cls,
                   completed: s.completed, completedAt: s.completedAt, archived: isArchived(g, s),
                   remaining: r2(s.remaining), needPerDay: r2(s.needPerDay), daysLeft: s.daysLeft, streak: s.streak, todayAmount: r2(s.todayAmt) },
      };
    }),
    logs: state.logs.map((l) => ({ id: l.id, goalId: l.goalId, date: l.date, amount: l.amount, ts: l.ts }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts),
    boards: state.boards.map((b) => ({ id: b.id, name: b.name, icon: b.icon, color: b.color, category: b.cat })),
    tasks: state.tasks.map((t) => ({ id: t.id, boardId: t.boardId, title: t.title, notes: t.notes, status: t.status, priority: t.priority,
      due: t.due, minutes: t.minutes, focus: t.focus, createdAt: t.createdAt, doneAt: t.doneAt })),
  };
}

// Reads a backup file (v1 from Phase 1, v2 or v3 with boards and tasks), validates every goal and log, and reports what was skipped.
function parseImport(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw new Error("the file is not valid JSON"); }
  if (!raw || !Array.isArray(raw.goals) || !Array.isArray(raw.logs)) throw new Error('the file needs "goals" and "logs" lists');
  const ver = raw.schemaVersion ?? raw.version ?? 1;
  if (ver > SCHEMA_VERSION) throw new Error(`the file is from a newer version (${ver}); update the app first`);
  const warnings = [];
  const cats = (Array.isArray(raw.categories) ? raw.categories : [])
    .filter((c) => c && typeof c.id === "string" && c.id && c.label)
    .map((c) => ({ id: c.id, label: String(c.label).slice(0, 24), icon: String(c.icon || "🏷").slice(0, 4), color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#0ea5e9" }));
  const base = normalize({ categories: cats, settings: raw.settings });
  const catMap = Object.fromEntries(base.categories.map((c) => [c.id, c]));
  const goals = [];
  for (const g of raw.goals) {
    const res = makeGoal(g || {}, catMap);
    if (res.errors) warnings.push(`Goal "${g && g.name ? g.name : "?"}" skipped: ${res.errors.join("; ")}`);
    else goals.push(res.goal);
  }
  const ids = new Set(goals.map((g) => g.id));
  const logs = [];
  let badLogs = 0;
  for (const l of raw.logs) { const res = makeLog(l || {}, ids); if (res.log) logs.push(res.log); else badLogs++; }
  if (badLogs) warnings.push(`${badLogs} log entries skipped (unknown goal, bad date or amount)`);
  const rawTasks = Array.isArray(raw.tasks) ? raw.tasks.length : 0;
  const next = normalize({ goals, logs, categories: base.categories, settings: base.settings, boards: raw.boards, tasks: raw.tasks });
  if (rawTasks > next.tasks.length) warnings.push(`${rawTasks - next.tasks.length} tasks skipped (missing title)`);
  return { state: next, warnings };
}

const csvCell = (v) => (typeof v === "number" ? String(v) : `"${String(v).replace(/"/g, '""')}"`);
function logsCsv() {
  const byId = Object.fromEntries(state.goals.map((g) => [g.id, g]));
  const rows = [["date", "goal", "category", "type", "amount", "unit", "priority"]];
  for (const l of [...state.logs].sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts)) {
    const g = byId[l.goalId]; if (!g) continue;
    rows.push([l.date, g.name, (CATEGORIES[g.cat] || {}).label || g.cat, g.type, l.amount, unitOf(g), g.priority]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}
function download(name, text, mime) {
  const blob = text instanceof Blob ? text : new Blob([text], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------- Excel backup (.xlsx)
function workbookSheets() {
  const goalRows = [["Name", "Type", "Category", "Priority", "Visibility", "Lifecycle", "Start", "End",
    "Target", "Done", "Unit", "Percent", "Streak", "Archived", "Completed on", "Icon"]];
  for (const g of state.goals) {
    const s = goalStats(g), c = CATEGORIES[g.cat] || {}, p = PRIORITIES[g.priority] || PRIORITIES.medium;
    goalRows.push([
      g.name, TYPES[g.type] ? TYPES[g.type].replace(/^\S+\s/, "") : g.type, c.label || g.cat, p.label,
      g.vis === "public" ? "Friends" : "Private", LIFECYCLE_LABELS[lifecycleOf(g, s)],
      g.start, s.end, s.target, r2(s.done), unitOf(g), Math.round(s.pct * 1000) / 10,
      s.streak, isArchived(g, s) ? "Yes" : "No", s.completedAt || "", g.icon,
    ]);
  }

  const logRows = [["Date", "Goal", "Category", "Type", "Amount", "Unit", "Priority"]];
  const byId = Object.fromEntries(state.goals.map((g) => [g.id, g]));
  for (const l of [...state.logs].sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts)) {
    const g = byId[l.goalId]; if (!g) continue;
    const c = CATEGORIES[g.cat] || {}, p = PRIORITIES[g.priority] || PRIORITIES.medium;
    logRows.push([l.date, g.name, c.label || g.cat, TYPES[g.type] ? TYPES[g.type].replace(/^\S+\s/, "") : g.type, l.amount, unitOf(g), p.label]);
  }

  const taskRows = [["Board", "Title", "Notes", "Status", "Priority", "Due", "Minutes", "Focus", "Created", "Done"]];
  for (const t of state.tasks) {
    const b = state.boards.find((x) => x.id === t.boardId) || { name: "Inbox" };
    taskRows.push([b.name, t.title, t.notes, t.status, (PRIORITIES[t.priority] || PRIORITIES.medium).label,
      t.due || "", t.minutes || 0, t.focus || "", t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : "", t.doneAt || ""]);
  }

  const catRows = [["Category", "Icon", "Color"]];
  for (const c of state.categories) catRows.push([c.label, c.icon, c.color]);

  const active = state.goals.filter((g) => isActive(g)).length;
  const completed = state.goals.filter((g) => goalStats(g).completed).length;
  const archived = state.goals.filter((g) => isArchived(g)).length;
  const summary = [
    ["Habit Tracker backup"],
    ["Generated", new Date().toLocaleString()],
    ["Today", todayStr()],
    [],
    ["Metric", "Value"],
    ["Goals", state.goals.length],
    ["Active goals", active],
    ["Completed goals", completed],
    ["Archived goals", archived],
    ["Logs", state.logs.length],
    ["Boards", state.boards.length],
    ["Tasks", state.tasks.length],
  ];

  return [
    { name: "Summary", rows: summary },
    { name: "Goals", rows: goalRows },
    { name: "Logs", rows: logRows },
    { name: "Tasks", rows: taskRows },
    { name: "Categories", rows: catRows },
  ];
}

function exportXlsx() {
  if (!window.XLSXExport) { toast("Excel export is not available"); return; }
  const blob = window.XLSXExport.build(workbookSheets());
  download(`habit-tracker-${todayStr()}.xlsx`, blob, blob.type);
  toast("Excel backup downloaded 📊");
}

// ---------------------------------------------------------------- tiny SVG helpers
function ring(pct, size, stroke, color, label, sub, big = false) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return `<div class="ring ${big ? "big" : ""}" style="--c:${color};width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle class="rbg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/>
      <circle class="rfg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"
        stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}"/>
    </svg><span class="rlabel">${label}</span>${sub ? `<span class="rsub">${sub}</span>` : ""}</div>`;
}

function paceChart(g, s) {
  const W = 320, H = 150, p = { l: 30, r: 10, t: 10, b: 22 };
  const iw = W - p.l - p.r, ih = H - p.t - p.b, n = g.days, T = s.target || 1;
  const x = (i) => p.l + iw * (i / n);
  const y = (v) => p.t + ih * (1 - Math.min(v, T) / T);
  const pts = [[0, 0]];
  let cum = 0;
  for (let i = 1; i <= s.elapsed; i++) {
    const v = s.byDate[addDays(g.start, i - 1)] || 0;
    cum += g.type === "daily" ? (v > 0 ? 1 : 0) : v;
    pts.push([i, cum]);
  }
  const line = pts.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const area = `${line} L${x(last[0]).toFixed(1)} ${y(0)} L${x(0)} ${y(0)} Z`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="--c:${colorOf(g)}" role="img" aria-label="Progress vs pace">
    <line class="grid" x1="${p.l}" x2="${W - p.r}" y1="${y(0)}" y2="${y(0)}"/>
    <line class="grid" x1="${p.l}" x2="${W - p.r}" y1="${y(T / 2)}" y2="${y(T / 2)}"/>
    <line class="grid" x1="${p.l}" x2="${W - p.r}" y1="${y(T)}" y2="${y(T)}"/>
    <text x="${p.l - 5}" y="${y(0) + 3}" text-anchor="end">0</text>
    <text x="${p.l - 5}" y="${y(T / 2) + 3}" text-anchor="end">${fmt(T / 2)}</text>
    <text x="${p.l - 5}" y="${y(T) + 3}" text-anchor="end">${fmt(T)}</text>
    <text x="${p.l}" y="${H - 5}">${shortDate(g.start)}</text>
    <text x="${W - p.r}" y="${H - 5}" text-anchor="end">${shortDate(s.end)}</text>
    <line class="ideal" x1="${x(0)}" y1="${y(0)}" x2="${x(n)}" y2="${y(T)}"/>
    <path class="area" d="${area}"/>
    <path class="actual" d="${line}"/>
    <circle cx="${x(last[0])}" cy="${y(last[1])}" r="4.5" fill="${colorOf(g)}"/>
  </svg>
  <div class="legend" style="--c:${colorOf(g)}"><span><i></i>You</span><span><i class="dash"></i>Pace needed to finish on time</span></div>`;
}

function heatmap(g, s) {
  const t = todayStr();
  const lead = (parse(g.start).getDay() + 6) % 7; // Monday first
  let html = ["M", "T", "W", "T", "F", "S", "S"].map((d) => `<div class="dow">${d}</div>`).join("");
  html += '<div class="cell empty"></div>'.repeat(lead);
  for (let i = 0; i < g.days; i++) {
    const d = addDays(g.start, i), v = s.byDate[d] || 0;
    const lvl = v <= 0 ? 0 : g.type === "daily" ? 4 : Math.max(1, Math.ceil((4 * v) / s.maxDay));
    html += `<div class="cell ${lvl ? "l" + lvl : ""} ${d > t ? "future" : ""} ${d === t ? "today" : ""}" title="${d}: ${fmt(v)}">${parse(d).getDate()}</div>`;
  }
  return `<div class="heat" style="--c:${colorOf(g)}">${html}</div>`;
}

// ---------------------------------------------------------------- rendering: tabs
const view = $("#view"), titleEl = $("#title");

function render() {
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  titleEl.textContent = { today: "Today", goals: "My goals", boards: "Boards", friends: "Friends", insights: "Insights", backup: "Backup" }[tab];
  view.innerHTML = { today: renderToday, goals: renderGoals, boards: () => window.Boards.renderView(), friends: renderFriends, insights: renderInsights, backup: renderBackup }[tab]();
  view.classList.toggle("wide", tab === "boards" && window.Boards.isDetail());
  if (openDetailId) refreshDetail();
}

function emptyState() {
  return `<div class="card empty"><div class="big">🌱</div><h2>Start your first goal</h2>
    <p>Example: "500 push-ups in 60 days" - then tap <b>+20</b> each time you do some.</p>
    <div class="btn-row"><button class="btn-primary" data-act="new">Create a goal</button>
    <button class="btn-ghost" data-act="sample">Try with sample data</button></div></div>`;
}

function goalCard(g) {
  const s = goalStats(g), c = colorOf(g);
  const cat = CATEGORIES[g.cat] || CATEGORIES.other;
  let action;
  if (g.type === "daily") {
    const done = s.todayAmt > 0;
    action = `<button class="quick ${done ? "done" : ""}" data-act="toggle" data-id="${g.id}" aria-label="Toggle today">${done ? "✓ Done" : "Mark done"}</button>`;
  } else if (g.type === "times") {
    action = `<button class="quick" style="--c:${c}" data-act="add" data-id="${g.id}" data-amt="1">+1</button>
              <button class="more" data-act="custom" data-id="${g.id}">custom</button>`;
  } else {
    action = `<button class="quick" style="--c:${c}" data-act="add" data-id="${g.id}" data-amt="${g.step || 1}">+${fmt(g.step || 1)}</button>
              <button class="more" data-act="custom" data-id="${g.id}">custom</button>`;
  }
  const todayLine = g.type === "daily"
    ? `🔥 ${s.streak} day streak`
    : `Today: <b>${fmt(s.todayAmt)}</b> · need ~${fmt(Math.ceil(s.needPerDay * 10) / 10)}/day`;
  return `<div class="card goal" data-gid="${g.id}">
    ${ring(s.pct, 62, 8, c, Math.floor(s.pct * 100) + "%")}
    <div class="main" data-act="open" data-id="${g.id}">
      <div class="name">${esc(g.icon)} ${esc(g.name)} <span class="vis" title="${g.vis}">${g.vis === "public" ? "🌐" : "🔒"}</span></div>
      <div class="sub">${esc(progressText(g, s))}</div>
      <div class="sub">${todayLine}</div>
      <span class="chip ${s.status.cls}">${s.status.text}</span>${prioChip(g)}
    </div>
    <div class="actions">${action}</div></div>`;
}

function prioChip(g) {
  const p = PRIORITIES[g.priority] || PRIORITIES.medium;
  return `<span class="chip pri" style="--p:${p.color}" data-act="cyclepri" data-id="${g.id}" title="Tap to change priority">${p.icon} ${p.label}</span>`;
}
// Order goals by priority (ties keep your manual order) or purely by your manual order.
function sorted(list) {
  const idx = new Map(state.goals.map((g, i) => [g.id, i]));
  const manual = (a, b) => idx.get(a.id) - idx.get(b.id);
  return [...list].sort(state.settings.sort === "priority"
    ? (a, b) => PRIORITIES[a.priority].rank - PRIORITIES[b.priority].rank || manual(a, b)
    : manual);
}
function viewControls() {
  const s = state.settings;
  const opt = (v, cur, t) => `<option value="${v}" ${v === cur ? "selected" : ""}>${t}</option>`;
  return `<div class="controls">
    <label>Group by <select data-setting="group">${opt("category", s.group, "Category")}${opt("priority", s.group, "Priority")}</select></label>
    <label>Order <select data-setting="sort">${opt("priority", s.sort, "Priority first")}${opt("manual", s.sort, "My order")}</select></label></div>`;
}

function renderToday() {
  if (!state.goals.length && !state.tasks.length) return emptyState();
  const act = state.goals.filter((g) => isActive(g));
  const touched = act.filter((g) => goalStats(g).todayAmt > 0).length;
  const d = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  let html = `<div class="card banner"><h2>${d}</h2>
    <p>${act.length ? `${touched} of ${act.length} goals logged today` : "No active goals today"}</p>
    <div class="bar"><i style="width:${act.length ? (touched / act.length) * 100 : 0}%"></i></div></div>`;
  html += window.Boards.focusBlock(true);
  if (state.goals.length && !act.length) html += `<p class="hint" style="text-align:center">All goals are completed, archived, or upcoming — open Goals to see them.</p>`;
  if (state.goals.length) html += viewControls();
  const groups = state.settings.group === "priority"
    ? Object.entries(PRIORITIES).map(([k, p]) => [`${p.icon} ${p.label} priority`, act.filter((g) => g.priority === k)])
    : Object.values(CATEGORIES).map((c) => [`${c.icon} ${esc(c.label)}`, act.filter((g) => g.cat === c.id)]);
  for (const [label, list] of groups) {
    if (!list.length) continue;
    html += `<div class="section-title">${label}</div>` + sorted(list).map(goalCard).join("");
  }
  const upcoming = state.goals.filter((g) => ["upcoming", "expired"].includes(lifecycleOf(g)));
  if (upcoming.length) html += `<p class="hint" style="text-align:center">${upcoming.length} goal(s) not active today - see the Goals tab.</p>`;
  return html;
}

function lifecycleChip(g, s, l) {
  if (l === "completed") return `<span class="chip done">✅ Completed${s.completedAt ? " " + shortDate(s.completedAt) : ""}</span>`;
  if (l === "archived") return `<span class="chip idle">📦 Archived${s.completedAt ? " · " + shortDate(s.completedAt) : ""}</span>`;
  if (l === "expired") return `<span class="chip behind">⌛ Ended ${shortDate(s.end)}</span>`;
  return "";
}
function lifecycleActions(g, l) {
  if (reorderMode) return "";
  const b = (act, label) => `<button data-act="${act}" data-id="${g.id}" type="button">${label}</button>`;
  if (l === "completed") return `<div class="life-actions">${b("archive", "📦 Archive")}${b("startagain", "↻ Start again")}</div>`;
  if (l === "archived") return `<div class="life-actions">${b("unarchive", "↩ Unarchive")}${b("startagain", "↻ Start again")}</div>`;
  if (l === "expired") return `<div class="life-actions">${b("archive", "📦 Archive")}${b("startagain", "↻ Start again")}</div>`;
  return "";
}
function goalListCard(g) {
  const s = goalStats(g), c = colorOf(g), cat = CATEGORIES[g.cat] || {}, l = lifecycleOf(g, s);
  const arrows = reorderMode
    ? `<div class="arrows"><button data-act="up" data-id="${g.id}" aria-label="Move up">▲</button><button data-act="down" data-id="${g.id}" aria-label="Move down">▼</button></div>` : "";
  const open = reorderMode ? "" : `data-act="open" data-id="${g.id}" style="cursor:pointer"`;
  return `<div class="card goal" data-gid="${g.id}">
    ${ring(s.pct, 54, 7, c, Math.floor(s.pct * 100) + "%")}
    <div class="main" ${open}><div class="name">${esc(g.icon)} ${esc(g.name)} <span class="vis">${g.vis === "public" ? "🌐" : "🔒"}</span></div>
    <div class="sub">${esc(progressText(g, s))} · ${esc(cat.icon || "")} ${esc(cat.label || "")}</div>
    <div class="bar dark" style="--c:${c};margin:8px 0 2px"><i style="width:${s.pct * 100}%"></i></div>
    ${lifecycleChip(g, s, l)}${prioChip(g)}${lifecycleActions(g, l)}</div>${arrows}</div>`;
}

function renderGoals() {
  if (!state.goals.length) return emptyState();
  const all = state.goals;
  const q = goalSearch.trim().toLowerCase();
  const matches = (g) => !q || g.name.toLowerCase().includes(q) || (CATEGORIES[g.cat] && CATEGORIES[g.cat].label.toLowerCase().includes(q)) || (g.icon || "").includes(q);
  const byLife = { active: [], upcoming: [], completed: [], expired: [], archived: [] };
  for (const g of all) if (matches(g)) byLife[lifecycleOf(g)].push(g);
  const completedCount = byLife.completed.length;
  const FILTERS = [["active", "Active"], ["completed", "Completed"], ["archived", "Archived"], ["all", "All"]];
  let html = `<div class="toolbar">
      <button class="${reorderMode ? "btn-primary" : "btn-ghost"} small" data-act="reorder">${reorderMode ? "✓ Done reordering" : "↕ Reorder"}</button>
      <button class="btn-ghost small" data-act="cats">🏷 Categories</button>
      ${completedCount ? `<button class="btn-ghost small" data-act="archivecompleted">📦 Archive completed (${completedCount})</button>` : ""}</div>`;
  html += `<div class="search-row"><input id="goalSearch" type="search" placeholder="Search goals…" value="${esc(goalSearch)}" autocomplete="off"></div>`;
  html += `<div class="chips fchips">${FILTERS.map(([k, label]) => `<button class="chip ${goalFilter === k ? "on" : ""}" data-act="goalfilter" data-k="${k}" type="button">${label}${k === "all" ? ` (${all.length})` : ""}</button>`).join("")}</div>`;
  html += viewControls();
  if (reorderMode) html += `<p class="hint">Use ▲ ▼ to move a goal up or down. Your order is used when "Order" is set to "My order".</p>`;
  const groups = goalFilter === "all"
    ? [["Active", byLife.active], ["Upcoming", byLife.upcoming], ["Completed", byLife.completed], ["Expired", byLife.expired], ["Archived", byLife.archived]]
    : goalFilter === "active"
      ? [["Active", byLife.active], ["Upcoming", byLife.upcoming]]
      : [[LIFECYCLE_LABELS[goalFilter], byLife[goalFilter]]];
  for (const [label, list] of groups) {
    if (!list.length) continue;
    html += `<div class="section-title">${label} (${list.length})</div><div class="glist">`;
    html += sorted(list).map(goalListCard).join("") + "</div>";
  }
  if (!groups.some(([, list]) => list.length)) {
    html += `<p class="hint" style="text-align:center;margin-top:20px">No ${goalFilter === "all" ? "" : LIFECYCLE_LABELS[goalFilter].toLowerCase() + " "}goals here yet.</p>`;
  }
  return html;
}

function moveGoal(id, dir, ids) {
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  const a = state.goals.findIndex((g) => g.id === id), b = state.goals.findIndex((g) => g.id === ids[j]);
  [state.goals[a], state.goals[b]] = [state.goals[b], state.goals[a]];
  save(); render();
}

// Create a fresh goal from a completed/archived one. Logs stay with the old goal.
function startAgain(id) {
  const old = state.goals.find((g) => g.id === id);
  if (!old) return;
  const res = makeGoal({ ...old, id: undefined, start: todayStr(), archivedAt: "", keepCompleted: false });
  if (res.errors) { toast("⚠ " + res.errors[0]); return; }
  state.goals.push(res.goal);
  save(); render();
  toast(`Started "${old.name}" again — fresh logs, same target`);
}
function archiveCompleted() {
  const t = todayStr();
  let n = 0;
  for (const g of state.goals) {
    if (lifecycleOf(g) === "completed") { g.archivedAt = t; n++; }
  }
  if (!n) { toast("No completed goals to archive"); return; }
  save(); render();
  toast(`Archived ${n} completed goal${n === 1 ? "" : "s"}`);
}

function renderInsights() {
  if (!state.goals.length) return emptyState();
  // last 14 days: how many goals were logged
  const t = todayStr(), days = [];
  for (let i = 13; i >= 0; i--) {
    const d = addDays(t, -i);
    const n = new Set(state.logs.filter((l) => l.date === d && l.amount > 0).map((l) => l.goalId)).size;
    days.push({ d, n });
  }
  const max = Math.max(1, ...days.map((x) => x.n));
  const bars = days.map((x) => `<div class="b ${x.n ? "" : "zero"}" title="${x.d}"><span>${x.n || ""}</span>
    <i style="height:${(x.n / max) * 80}%"></i><span>${parse(x.d).getDate()}</span></div>`).join("");

  // overall streak (any goal logged)
  const any = {}; state.logs.forEach((l) => { if (l.amount > 0) any[l.date] = 1; });
  const overall = streakOf(any);

  const prios = Object.entries(PRIORITIES).map(([k, p]) => {
    const list = state.goals.filter((g) => g.priority === k);
    if (!list.length) return "";
    const avg = list.reduce((a, g) => a + goalStats(g).pct, 0) / list.length;
    return `<div class="catrow"><div class="lab">${p.icon} ${p.label}</div>
      <div class="bar dark" style="--c:${p.color}"><i style="width:${avg * 100}%"></i></div><div class="pc">${Math.round(avg * 100)}%</div></div>`;
  }).join("");

  const cats = Object.values(CATEGORIES).map((c) => {
    const list = state.goals.filter((g) => g.cat === c.id);
    if (!list.length) return "";
    const avg = list.reduce((a, g) => a + goalStats(g).pct, 0) / list.length;
    return `<div class="catrow"><div class="lab">${esc(c.icon)} ${esc(c.label)}</div>
      <div class="bar dark" style="--c:${c.color}"><i style="width:${avg * 100}%"></i></div><div class="pc">${Math.round(avg * 100)}%</div></div>`;
  }).join("");

  const total = state.goals.length;
  const completed = state.goals.filter((g) => goalStats(g).status.cls === "done").length;
  const behind = state.goals.filter((g) => goalStats(g).status.cls === "behind").length;
  const active = state.goals.filter((g) => isActive(g)).length;
  const archived = state.goals.filter((g) => isArchived(g)).length;
  return `<div class="card"><div class="stats">
      <div class="stat"><b>🔥 ${overall}</b><span>day streak (any goal)</span></div>
      <div class="stat"><b>${completed}/${total}</b><span>goals completed</span></div>
      <div class="stat"><b>${state.logs.length}</b><span>total logs</span></div>
      <div class="stat"><b>${behind}</b><span>goals behind pace</span></div>
      <div class="stat"><b>${active}</b><span>active goals</span></div>
      <div class="stat"><b>${archived}</b><span>archived goals</span></div></div>
      <p class="hint">Insights include every goal, even completed and archived ones. Archived goals keep their full history.</p></div>
    <div class="card"><h3 class="h">Goals logged per day (last 14 days)</h3><div class="bars">${bars}</div></div>
    <div class="card"><h3 class="h">Average progress by category</h3>${cats}</div>
    <div class="card"><h3 class="h">Average progress by priority</h3>${prios}</div>
    ${window.Boards.insightsCard()}`;
}

function renderBackup() {
  const cl = window.Cloud ? Cloud.state() : { configured: false, signedIn: false };
  const cloudLine = cl.signedIn
    ? `☁️ Signed in as ${esc(cl.email)}${cl.dirty ? " · changes waiting to sync" : " · synced"}`
    : cl.configured ? "☁️ Cloud is configured but you are signed out." : "☁️ Cloud sync is not configured yet (see config.js).";
  return `<div class="card"><h3 class="h">Your data lives on this device</h3>
    <p class="hint">Everything is saved in this browser. Export a backup file now and then (or before clearing your browser data). Use Import to restore it, or to move to another phone.</p>
    <p class="hint">${cloudLine}</p>
    <div class="btn-row"><button class="btn-primary" data-act="export">⬇ Export backup (JSON)</button>
    <button class="btn-ghost" data-act="exportxlsx">📊 Export Excel (.xlsx)</button>
    <button class="btn-ghost" data-act="exportcsv">📄 Export logs (CSV)</button>
    <label class="btn-ghost" style="text-align:center;cursor:pointer">⬆ Import backup<input id="importFile" type="file" accept="application/json" hidden></label></div>
    <div class="btn-row"><button class="btn-ghost" data-act="account">👤 ${cl.signedIn ? "Account and sync" : "Sign in to sync"}</button></div></div>
    <div class="card"><h3 class="h">Plans and tasks</h3>
    <p class="hint">Import a plan (JSON or a CSV spreadsheet) into your Boards, or export your tasks to a spreadsheet. Plan files are in the <code>plans</code> folder.</p>
    <div class="btn-row">${window.Boards.backupButtons()}</div></div>
    <div class="card"><h3 class="h">Try it out</h3>
    <p class="hint">Loads 4 sample goals with some history so you can see the charts. It adds to your data; it does not replace it.</p>
    <div class="btn-row"><button class="btn-ghost" data-act="sample">Load sample data</button></div></div>
    <div class="card"><h3 class="h">Appearance</h3>
    <p class="hint">Choose how the app looks. Auto follows your device.</p>
    <div class="btn-row">${["auto", "light", "dark"].map((k) => `<button class="${state.settings.theme === k ? "btn-primary" : "btn-ghost"} small" data-act="theme" data-k="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join("")}</div></div>
    ${window.SheetsSync ? SheetsSync.renderCard() : `<div class="card"><p class="hint">Sheets sync is not available.</p></div>`}
    ${window.Reminders ? Reminders.renderCard() : `<div class="card"><p class="hint">Reminders are not available.</p></div>`}
    <div class="card"><h3 class="h">Danger zone</h3>
    <p class="hint">Deletes all goals, logs, boards and tasks from this device. Export first if unsure.</p>
    <div class="btn-row"><button class="btn-danger" data-act="wipe">Delete everything</button></div></div>
    <p class="hint" style="text-align:center">Local mode · ${state.goals.length} goals (${state.goals.filter((g) => isActive(g)).length} active, ${state.goals.filter((g) => lifecycleOf(g) === "completed").length} completed, ${state.goals.filter((g) => isArchived(g)).length} archived) · ${state.logs.length} logs · ${state.tasks.length} tasks</p>`;
}

// ---------------------------------------------------------------- account and friends
function cloudWhen(iso) {
  if (!iso) return "not yet";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "not yet" : d.toLocaleString();
}

function renderFriends() {
  const cl = window.Cloud ? Cloud.state() : { configured: false, signedIn: false };
  if (!cl.configured) {
    return `<div class="card empty"><div class="big">👥</div><h2>Friends need cloud sync</h2>
      <p>Friends, invite links, and shared goals arrive in the next phase. First, connect a Supabase project so accounts can exist.</p>
      <p class="hint">See <code>docs/cloud.md</code> and <code>config.js</code>.</p>
      <div class="btn-row"><button class="btn-primary" data-act="account">Set up account</button></div></div>`;
  }
  if (!cl.signedIn) {
    return `<div class="card empty"><div class="big">👥</div><h2>Sign in to add friends</h2>
      <p>See each other's goals side by side, cheer each other on, and join shared boards.</p>
      <div class="btn-row"><button class="btn-primary" data-act="account">Sign in</button></div></div>`;
  }
  return `<div class="card empty"><div class="big">👥</div><h2>Hi ${esc(cl.name || "there")}</h2>
    <p>Your account is ready. Friend requests, invite links, and side-by-side goal views are the next feature to build.</p>
    <p class="hint">Signed in as ${esc(cl.email)}.</p>
    <div class="btn-row"><button class="btn-ghost" data-act="account">Account and sync</button></div></div>`;
}

function accountSheet() {
  const cl = window.Cloud ? Cloud.state() : { configured: false, signedIn: false };
  let body;
  if (!cl.configured) {
    const gState = (window.GoogleAuth && GoogleAuth.state) ? GoogleAuth.state() : { signedIn: false };
    body = `<div class="card soft"><h3 class="h">Cloud sync (Supabase) is off</h3>
      <p class="hint">Supabase is not configured. You can still sign in with Google to sync to a Google Sheet.</p></div>
      ${gState.signedIn
        ? `<div class="cloud-account"><div class="avatar">${esc((gState.name || "?").charAt(0).toUpperCase())}</div><div><b>${esc(gState.name || "Signed in")}</b><div class="hint">${esc(gState.email)}</div></div></div>
           <div class="btn-row"><button class="btn-ghost" data-act="g-signout">Sign out of Google</button></div>`
        : `<div class="auth-actions"><button class="btn-primary" data-act="g-signin">Sign in with Google</button></div>
           <p class="hint">Google sign-in lets you sync goals to a shared Google Sheet with friends.</p>`}
      <div class="card soft"><h3 class="h">Set up Supabase (optional)</h3>
      <p class="hint">For full cloud sync and automatic daily backup, connect a Supabase project:</p>
      <ol class="steps"><li>Create a free project at supabase.com.</li><li>Run <code>supabase/schema.sql</code> in the SQL editor.</li><li>Copy the project URL and anon key into <code>config.js</code>.</li><li>Reload the app.</li></ol>
      <p class="hint">Full instructions: <code>docs/cloud.md</code>.</p></div>
      <p class="hint">You can keep using the app without an account. Your data stays in this browser.</p>`;
  } else if (!cl.signedIn) {
    body = `<p class="hint">Sign in to sync across devices, keep a cloud copy, and share goals with friends. Without an account, everything stays in this browser.</p>
      <div class="auth-actions"><button class="btn-primary" data-act="cloud-google">Continue with Google</button></div>
      <div class="or"><span>or</span></div>
      <form id="magicForm" class="auth-actions">
        <label class="f" style="margin:0">Email<input name="email" type="email" autocomplete="email" placeholder="you@example.com" required></label>
        <button class="btn-ghost" type="submit">✉️ Email me a sign-in link</button>
      </form>
      <p class="hint">No password needed. We only use your email to sign you in.</p>`;
  } else {
    const status = cl.syncing ? "Syncing…" : cl.dirty ? "Changes waiting to sync" : "Up to date";
    body = `<div class="cloud-account">
        <div class="avatar">${esc((cl.name || "?").charAt(0).toUpperCase())}</div>
        <div><b>${esc(cl.name || "Signed in")}</b><div class="hint">${esc(cl.email)}</div></div></div>
      <div class="cloud-status ${cl.dirty ? "dirty" : "ok"}"><span class="dot"></span>${status}${cl.lastError ? ` · <span class="err">${esc(cl.lastError)}</span>` : ""}</div>
      <p class="hint">Last sync: ${esc(cloudWhen(cl.lastSyncedAt))}</p>
      <div class="btn-row"><button class="btn-primary" data-act="cloud-sync">Sync now</button>
      <button class="btn-ghost" data-act="cloud-signout">Sign out</button></div>
      <p class="hint">Signing out keeps this browser's copy. Use Backup to export a file at any time.</p>`;
  }
  openSheet(`<div data-cloud-sheet><h2 style="margin:6px 0 0">👤 Account</h2>${body}</div>`);
  const mf = $("#magicForm");
  if (mf) mf.addEventListener("submit", (e) => {
    e.preventDefault();
    if (window.Cloud) Cloud.sendMagicLink(mf.email.value.trim());
  });
}

function cloudConflict(remote) {
  const localCount = state.goals.length;
  const remoteCount = (remote.goals || []).length;
  openSheet(`<div data-cloud-sheet><h2>☁️ Two copies of your data</h2>
    <p>This device has <b>${localCount}</b> goal${localCount === 1 ? "" : "s"} that haven't been uploaded. Your account already has <b>${remoteCount}</b> goal${remoteCount === 1 ? "" : "s"}.</p>
    <p class="hint">Choose which copy to keep. Nothing is deleted from this browser until you choose, and you can export a backup first from the Backup tab.</p>
    <div class="btn-row"><button class="btn-primary" data-act="cloud-keepdevice">Keep this device's data</button>
    <button class="btn-ghost" data-act="cloud-usecloud">Use my cloud data</button></div></div>`);
}

function cloudUploadPrompt() {
  openSheet(`<div data-cloud-sheet><h2>☁️ Upload this device?</h2>
    <p>Your account is empty. Upload the <b>${state.goals.length}</b> goal${state.goals.length === 1 ? "" : "s"} and <b>${state.logs.length}</b> logs on this device?</p>
    <p class="hint">This links the data in this browser to your account. You can still export a backup at any time.</p>
    <div class="btn-row"><button class="btn-primary" data-act="cloud-upload">Upload to my account</button>
    <button class="btn-ghost" data-act="close">Not now</button></div></div>`);
}

window.CloudUI = {
  conflict: cloudConflict,
  uploadPrompt: cloudUploadPrompt,
  refresh() {
    const el = sheetBody.querySelector("[data-cloud-sheet]");
    if (!el) return;
    const a = document.activeElement;
    if (a && a.tagName === "INPUT" && el.contains(a)) return;   // don't wipe what someone is typing
    accountSheet();
  },
};

// Called by cloud.js after it pulls the account's data.
function applyCloudState(remote) {
  state = normalize({
    goals: remote.goals || [],
    logs: remote.logs || [],
    categories: remote.categories || [],
    settings: remote.settings || {},
    boards: remote.boards || [],
    tasks: remote.tasks || [],
  });
  rebuildCats();
  save({ localOnly: true });   // do not push the freshly pulled data straight back
  render();
}
window.applyCloudState = applyCloudState;

// ---------------------------------------------------------------- sheet (modal)
const sheet = $("#sheet"), sheetBody = $("#sheetBody");
function openSheet(html) {
  sheetBody.innerHTML = html;
  sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false");
  document.body.classList.add("noscroll");
  sheet.querySelector(".sheet-panel").scrollTop = 0;
}
function closeSheet() {
  sheet.classList.remove("open"); sheet.setAttribute("aria-hidden", "true");
  document.body.classList.remove("noscroll");
  openDetailId = null;
}

// ---------------------------------------------------------------- goal detail
function showDetail(id) { openDetailId = id; refreshDetail(true); }
function refreshDetail(first) {
  const g = state.goals.find((x) => x.id === openDetailId);
  if (!g) { closeSheet(); return; }
  const s = goalStats(g), c = colorOf(g), cat = CATEGORIES[g.cat] || CATEGORIES.other, l = lifecycleOf(g, s);
  const logs = state.logs.filter((x) => x.goalId === g.id).sort((a, b) => b.date.localeCompare(a.date) || b.ts - a.ts).slice(0, 12);
  const html = `
    <div class="detail-head"><div class="emoji">${esc(g.icon)}</div>
      <div><h2>${esc(g.name)}</h2><p>${esc(cat.icon)} ${esc(cat.label)} · ${TYPES[g.type]} · ${(PRIORITIES[g.priority] || PRIORITIES.medium).icon} ${(PRIORITIES[g.priority] || PRIORITIES.medium).label} priority · ${g.vis === "public" ? "🌐 public" : "🔒 private"} · ${LIFECYCLE_LABELS[l]}${s.completedAt ? " · completed " + shortDate(s.completedAt) : ""}</p></div></div>
    <div class="card hero">
      ${ring(s.pct, 128, 14, c, Math.floor(s.pct * 100) + "%", "complete", true)}
      <div><div class="stat" style="margin-bottom:8px"><b>${esc(progressText(g, s))}</b><span>progress</span></div>
      <span class="chip ${s.status.cls}" style="margin:0">${s.status.text}</span></div></div>
    <div class="card"><div class="stats">
      <div class="stat"><b>${fmt(s.remaining)}</b><span>remaining</span></div>
      <div class="stat"><b>${fmt(Math.ceil(s.needPerDay * 10) / 10)}</b><span>needed per day</span></div>
      <div class="stat"><b>${s.daysLeft}</b><span>days left (ends ${shortDate(s.end)})</span></div>
      <div class="stat"><b>🔥 ${s.streak}</b><span>day streak</span></div></div></div>
    <div class="card"><h3 class="h">Progress vs pace</h3>${paceChart(g, s)}</div>
    <div class="card"><h3 class="h">Calendar</h3>${heatmap(g, s)}</div>
    ${l === "completed" || l === "archived" || l === "expired"
      ? `<div class="card"><h3 class="h">${l === "completed" ? "Completed" : l === "archived" ? "Archived" : "Ended"}</h3>
          <p class="hint">${l === "completed" ? "This goal reached its target. It no longer appears in Today or Active." : l === "archived" ? "This goal is archived. Its full history is kept and still appears in Insights." : "The goal period ended before the target was reached."}</p></div>`
      : `<div class="card"><h3 class="h">Log for a day</h3>
      <form id="logForm" class="row">
        <label class="f" style="margin:0">Date<input type="date" name="date" value="${todayStr()}" min="${g.start}" required></label>
        ${g.type === "daily" ? "" : `<label class="f" style="margin:0">Amount<input type="number" name="amount" step="any" min="0.01" value="${g.step || 1}" required></label>`}
        <button class="btn-primary" type="submit">${g.type === "daily" ? "Mark done" : "Add"}</button></form></div>`}
    <div class="card"><h3 class="h">Recent logs</h3>
      ${logs.length ? `<ul class="loglist">${logs.map((l) => `<li><span>${shortDate(l.date)} · <b>${g.type === "daily" ? "done" : "+" + fmt(l.amount)}</b></span>
        <button class="x" data-act="dellog" data-id="${l.id}" aria-label="Delete log">✕</button></li>`).join("")}</ul>` : `<p class="hint">Nothing logged yet.</p>`}</div>
    <div class="btn-row">
      ${l === "completed" ? `<button class="btn-ghost" data-act="archive" data-id="${g.id}">📦 Archive</button><button class="btn-ghost" data-act="startagain" data-id="${g.id}">↻ Start again</button>` : ""}
      ${l === "archived" ? `<button class="btn-ghost" data-act="unarchive" data-id="${g.id}">↩ Unarchive</button><button class="btn-ghost" data-act="startagain" data-id="${g.id}">↻ Start again</button>` : ""}
      ${l === "expired" ? `<button class="btn-ghost" data-act="archive" data-id="${g.id}">📦 Archive</button><button class="btn-ghost" data-act="startagain" data-id="${g.id}">↻ Start again</button>` : ""}
      <button class="btn-ghost" data-act="edit" data-id="${g.id}">✏️ Edit goal</button>
      <button class="btn-danger" data-act="delete" data-id="${g.id}">🗑 Delete</button></div>`;
  if (first) openSheet(html);
  else { const st = sheet.querySelector(".sheet-panel").scrollTop; sheetBody.innerHTML = html; sheet.querySelector(".sheet-panel").scrollTop = st; }
}

// ---------------------------------------------------------------- forms
const TEMPLATES = {
  daily:   { label: "🔁 Daily habit",       type: "daily", name: "", days: 30, icon: "🧘", cat: "mind" },
  pushups: { label: "💪 500 in 60 days",    type: "total", name: "Push-ups", target: 500, unit: "push-ups", step: 20, days: 60, icon: "💪", cat: "health" },
  times:   { label: "🔢 Do it 11 times",    type: "times", name: "", target: 11, days: 60, icon: "🎯", cat: "other" },
};
function goalForm(g) {
  const edit = !!g;
  const v = g || { name: "", cat: "health", icon: "💪", type: "total", target: 500, unit: "push-ups", step: 20, days: 60, start: todayStr(), vis: "private", priority: "medium", archivedAt: "", keepCompleted: false };
  const html = `<h2 style="margin:6px 0 0">${edit ? "Edit goal" : "New goal"}</h2>
  <form id="goalForm">
    ${edit ? "" : `<p class="hint" style="margin-bottom:6px">Quick start:</p>
    <div class="tpls">${Object.entries(TEMPLATES).map(([k, t]) => `<button type="button" data-tpl="${k}">${t.label}</button>`).join("")}</div>`}
    <label class="f">Goal name<input name="name" required maxlength="60" value="${esc(v.name)}" placeholder="e.g. Push-ups"></label>
    <label class="f">What kind of goal?</label>
    <div class="seg">
      ${Object.entries(TYPES).map(([k, t]) => `<label><input type="radio" name="type" value="${k}" ${v.type === k ? "checked" : ""}><span>${t}</span></label>`).join("")}
    </div>
    <p class="hint" id="typeHint"></p>
    <div id="targetRow" class="two">
      <label class="f">Target<input name="target" type="number" step="any" min="1" value="${v.target || ""}"></label>
      <label class="f" id="unitWrap">Unit<input name="unit" maxlength="20" value="${esc(v.unit || "")}" placeholder="push-ups"></label>
    </div>
    <label class="f" id="stepWrap">Quick-add amount (the button on Today)<input name="step" type="number" step="any" min="0.01" value="${v.step || 1}"></label>
    <div class="two">
      <label class="f">Duration (days)<input name="days" type="number" min="1" max="730" value="${v.days}" required></label>
      <label class="f">Start date<input name="start" type="date" value="${v.start}" required></label>
    </div>
    <label class="f">Priority</label>
    <div class="seg">
      ${Object.entries(PRIORITIES).map(([k, p]) => `<label><input type="radio" name="priority" value="${k}" ${v.priority === k ? "checked" : ""}><span>${p.icon} ${p.label}</span></label>`).join("")}
    </div>
    <label class="f">Category
      <select name="cat">${Object.values(CATEGORIES).map((c) => `<option value="${c.id}" ${v.cat === c.id ? "selected" : ""}>${esc(c.icon)} ${esc(c.label)}</option>`).join("")}
      <option value="__new">＋ New category...</option></select></label>
    <div id="newCat" class="catedit" style="display:none;margin-top:8px">
      <input name="ci" maxlength="4" value="🏷" aria-label="Category icon"><input name="cn" maxlength="24" placeholder="Category name" aria-label="Category name"><input name="cc" type="color" value="#0ea5e9" aria-label="Category color">
    </div>
    <label class="f">Icon</label>
    <div class="icons">${ICONS.map((i) => `<label><input type="radio" name="icon" value="${i}" ${v.icon === i ? "checked" : ""}>${i}</label>`).join("")}</div>
    <label class="f">Who can see this goal? (sharing comes in Phase 2)
      <select name="vis"><option value="private" ${v.vis === "private" ? "selected" : ""}>🔒 Private - only me</option>
      <option value="public" ${v.vis === "public" ? "selected" : ""}>🌐 Public - friends can see</option></select></label>
    <div class="btn-row"><button class="btn-primary" type="submit">${edit ? "Save changes" : "Create goal"}</button></div>
  </form>`;
  openSheet(html);
  const form = $("#goalForm");
  const syncType = () => {
    const t = form.type.value;
    $("#targetRow").style.display = t === "daily" ? "none" : "grid";
    $("#stepWrap").style.display = t === "total" ? "block" : "none";
    $("#unitWrap").style.display = t === "total" ? "block" : "none";
    $("#typeHint").textContent = {
      daily: "A habit you do once every day (read, meditate, no sugar). Check it off each day; the target is every day of the duration.",
      times: "Custom target: do something N times, like 11 workouts. Each tap counts one.",
      total: "Custom target: add up an amount, like 500 push-ups or 100 km. You choose how much each tap adds.",
    }[t];
    $("#newCat").style.display = form.cat.value === "__new" ? "flex" : "none";
  };
  form.addEventListener("change", syncType); syncType();
  form.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tpl]"); if (!b) return;
    const t = TEMPLATES[b.dataset.tpl];
    if (t.name !== undefined && (t.name || !form.name.value)) form.name.value = t.name;
    form.querySelector(`input[name=type][value=${t.type}]`).checked = true;
    form.target.value = t.target || ""; form.unit.value = t.unit || ""; form.step.value = t.step || 1;
    form.days.value = t.days; if (CATEGORIES[t.cat]) form.cat.value = t.cat;
    const ic = form.querySelector(`input[name=icon][value="${t.icon}"]`); if (ic) ic.checked = true;
    syncType();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const raw = {
      id: g ? g.id : undefined, name: f.get("name"), type: f.get("type"), target: f.get("target"),
      unit: f.get("unit"), step: Number(f.get("step")) || 1, days: f.get("days"), start: f.get("start"),
      category: f.get("cat"), icon: f.get("icon"), visibility: f.get("vis"), priority: f.get("priority"),
      archivedAt: g ? g.archivedAt : "", keepCompleted: g ? g.keepCompleted : false,
    };
    const isNewCat = raw.category === "__new";
    if (isNewCat) {
      if (!f.get("cn").trim()) { toast("Give the new category a name"); return; }
      raw.category = "other"; // placeholder so validation passes; replaced below
    }
    const res = makeGoal(raw);
    if (res.errors) { toast("⚠ " + res.errors[0]); return; }
    const goal = res.goal;
    if (isNewCat) goal.cat = addCategory(f.get("cn").trim(), f.get("ci").trim() || "🏷", f.get("cc"));
    if (edit) state.goals = state.goals.map((x) => (x.id === goal.id ? goal : x)); else state.goals.push(goal);
    save(); closeSheet(); render();
    toast(edit ? "Goal updated" : "Goal created 🎯");
  });
}

// ---------------------------------------------------------------- categories
function addCategory(label, icon, color) {
  let id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cat";
  if (CATEGORIES[id]) id += "-" + uid().slice(0, 3);
  state.categories.push({ id, label, icon, color: color || "#0ea5e9" });
  rebuildCats(); save();
  return id;
}

function categoryManager() {
  const row = (c) => `<div class="catedit" data-cid="${c.id}">
      <input class="ci" value="${esc(c.icon)}" maxlength="4" aria-label="Icon">
      <input class="cn" value="${esc(c.label)}" maxlength="24" aria-label="Name">
      <input class="cc" type="color" value="${esc(c.color)}" aria-label="Color">
      ${c.id === "other" ? `<span class="lock" title="Default category, cannot be deleted">🔒</span>` : `<button type="button" class="x" data-act="catdel" data-id="${c.id}" aria-label="Delete category">🗑</button>`}</div>`;
  openSheet(`<h2 style="margin:6px 0 0">🏷 Categories</h2>
    <p class="hint">Rename them, change icon or color, or add your own. Deleting a category moves its goals to "Other".</p>
    <form id="catForm">${state.categories.map(row).join("")}
      <h3 class="h" style="margin:16px 0 6px">Add a new category</h3>
      <div class="catedit" data-cid="__new"><input class="ci" value="🏷" maxlength="4" aria-label="Icon"><input class="cn" maxlength="24" placeholder="e.g. Family" aria-label="Name"><input class="cc" type="color" value="#0ea5e9" aria-label="Color"><span></span></div>
      <div class="btn-row"><button class="btn-primary" type="submit">Save categories</button></div></form>`);
}

function customAmount(id) {
  const g = state.goals.find((x) => x.id === id); if (!g) return;
  openSheet(`<h2 style="margin:6px 0 0">${esc(g.icon)} ${esc(g.name)}</h2><p class="hint">How much did you just do?</p>
    <form id="amtForm"><input class="big-input" name="amount" type="number" step="any" min="0.01" inputmode="decimal" value="${g.step || 1}" required style="width:100%;padding:14px;border-radius:14px;border:1px solid var(--line);background:var(--card)">
    <div class="stepper">${[1, 5, 10, 25, 50].map((n) => `<button type="button" data-fill="${n}">${n}</button>`).join("")}</div>
    <div class="btn-row"><button class="btn-primary" type="submit">Add ${esc(unitOf(g))}</button></div></form>`);
  const f = $("#amtForm");
  f.addEventListener("click", (e) => { const b = e.target.closest("[data-fill]"); if (b) f.amount.value = b.dataset.fill; });
  f.addEventListener("submit", (e) => { e.preventDefault(); closeSheet(); logAndToast(id, Number(f.amount.value)); });
  setTimeout(() => f.amount.select(), 250);
}

// ---------------------------------------------------------------- actions
let toastTimer;
function toast(msg, undoFn) {
  const el = $("#toast");
  el.innerHTML = `<span>${esc(msg)}</span>${undoFn ? `<button id="undoBtn">Undo</button>` : ""}`;
  el.classList.add("show");
  if (undoFn) $("#undoBtn").onclick = () => { undoFn(); el.classList.remove("show"); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), undoFn ? 4500 : 2200);
}

function logAndToast(id, amount, date) {
  const g = state.goals.find((x) => x.id === id); if (!g || !(amount > 0)) return;
  const before = goalStats(g).status.cls;
  const log = addLog(id, amount, date);
  const s = goalStats(g);
  render();
  const msg = s.status.cls === "done" && before !== "done"
    ? `🎉 "${g.name}" completed!`
    : g.type === "daily" ? "Done for today ✓"
    : `+${fmt(amount)} ${unitOf(g)} · ${Math.floor(s.pct * 100)}% complete`;
  toast(msg, () => { removeLog(log.id); render(); });
}

document.addEventListener("click", (e) => {
  const tabBtn = e.target.closest("[data-tab]");
  if (tabBtn) {
    if (tabBtn.dataset.tab === "boards" && tab === "boards") window.Boards.resetView();   // tapping Boards again goes back to the overview
    tab = tabBtn.dataset.tab; render(); window.scrollTo(0, 0); return;
  }
  const el = e.target.closest("[data-act]"); if (!el) return;
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case "new": goalForm(); break;
    case "close": closeSheet(); break;
    case "account": accountSheet(); break;
    case "g-signin": if (window.GoogleAuth) GoogleAuth.signIn(); break;
    case "g-signout": if (window.GoogleAuth) { GoogleAuth.signOut(); accountSheet(); } break;
    case "sync-now": if (window.SheetsSync) SheetsSync.syncNow(); break;
    case "remind-request": if (window.Reminders) Reminders.requestPermission(); break;
    case "remind-check": if (window.Reminders) Reminders.check(); break;
    case "cloud-google": if (window.Cloud) Cloud.signInWithGoogle(); break;
    case "cloud-sync": if (window.Cloud) Cloud.syncNow(); break;
    case "cloud-signout": if (window.Cloud) Cloud.signOut(); closeSheet(); break;
    case "cloud-upload": closeSheet(); if (window.Cloud) Cloud.pushLocal(); break;
    case "cloud-keepdevice": closeSheet(); if (window.Cloud) Cloud.pushLocal(); break;
    case "cloud-usecloud": closeSheet(); if (window.Cloud) Cloud.useRemote(); break;
    case "open": showDetail(id); break;
    case "add": logAndToast(id, Number(el.dataset.amt)); break;
    case "custom": customAmount(id); break;
    case "toggle": {
      const t = todayStr(), mine = state.logs.filter((l) => l.goalId === id && l.date === t);
      if (mine.length) { state.logs = state.logs.filter((l) => !(l.goalId === id && l.date === t)); save(); render(); toast("Unmarked for today"); }
      else logAndToast(id, 1);
      break;
    }
    case "edit": { const g = state.goals.find((x) => x.id === id); if (g) { openDetailId = null; goalForm(g); } break; }
    case "delete": {
      const g = state.goals.find((x) => x.id === id);
      if (g && confirm(`Delete "${g.name}" and all its logs?`)) {
        state.goals = state.goals.filter((x) => x.id !== id);
        state.logs = state.logs.filter((l) => l.goalId !== id);
        save(); closeSheet(); render(); toast("Goal deleted");
      }
      break;
    }
    case "dellog": removeLog(id); render(); break;
    case "cyclepri": {
      const g = state.goals.find((x) => x.id === id); if (!g) break;
      const order = Object.keys(PRIORITIES);
      g.priority = order[(order.indexOf(g.priority) + 1) % order.length];
      save(); render(); toast(`Priority: ${PRIORITIES[g.priority].label}`);
      break;
    }
    case "goalfilter":
      goalFilter = el.dataset.k;
      render();
      break;
    case "theme": {
      const k = el.dataset.k;
      if (["auto", "light", "dark"].includes(k)) { state.settings.theme = k; save(); applyTheme(); render(); toast("Theme: " + k); }
      break;
    }
    case "archive": {
      const g = state.goals.find((x) => x.id === id);
      if (g) { g.archivedAt = todayStr(); save(); render(); toast("Goal archived 📦"); }
      break;
    }
    case "unarchive": {
      const g = state.goals.find((x) => x.id === id);
      if (g) { g.archivedAt = ""; g.keepCompleted = true; save(); render(); toast("Goal moved back to Completed"); }
      break;
    }
    case "startagain": startAgain(id); break;
    case "archivecompleted": archiveCompleted(); break;
    case "reorder":
      reorderMode = !reorderMode;
      if (reorderMode && state.settings.sort !== "manual") { state.settings.sort = "manual"; save(); toast('Order set to "My order"'); }
      render();
      break;
    case "up": case "down": {
      const ids = $$("[data-gid]", el.closest(".glist")).map((x) => x.dataset.gid);
      moveGoal(id, el.dataset.act === "up" ? -1 : 1, ids);
      break;
    }
    case "cats": categoryManager(); break;
    case "catdel": {
      const c = CATEGORIES[id];
      if (c && id !== "other" && confirm(`Delete category "${c.label}"? Its goals move to "Other".`)) {
        state.goals.forEach((g) => { if (g.cat === id) g.cat = "other"; });
        state.categories = state.categories.filter((x) => x.id !== id);
        rebuildCats(); save(); render(); categoryManager();
      }
      break;
    }
    case "export": exportData(); break;
    case "exportxlsx": exportXlsx(); break;
    case "exportcsv": exportCsv(); break;
    case "exporttasks": download(`habit-tracker-tasks-${todayStr()}.csv`, window.Boards.tasksCsv(), "text/csv"); toast("Tasks CSV downloaded"); break;
    case "sample": loadSample(); break;
    case "wipe":
      if (confirm("Delete ALL goals and logs on this device? This cannot be undone.")) { state = normalize({}); rebuildCats(); save(); render(); toast("Everything deleted"); }
      break;
  }
});

document.addEventListener("input", (e) => {
  if (e.target && e.target.id === "goalSearch") {
    goalSearch = e.target.value;
    render();
    const el = $("#goalSearch");
    if (el) { el.value = goalSearch; el.focus(); el.setSelectionRange(goalSearch.length, goalSearch.length); }
  }
});

window.setGoalSearch = (v) => { goalSearch = v; render(); };

document.addEventListener("submit", (e) => {
  if (e.target.id === "catForm") {
    e.preventDefault();
    for (const r of $$(".catedit", e.target)) {
      const label = $(".cn", r).value.trim(), icon = $(".ci", r).value.trim() || "🏷", color = $(".cc", r).value;
      if (r.dataset.cid === "__new") { if (label) addCategory(label, icon, color); continue; }
      const c = CATEGORIES[r.dataset.cid];
      if (c && label) { c.label = label; c.icon = icon; c.color = color; }
    }
    rebuildCats(); save(); closeSheet(); render(); toast("Categories saved");
    return;
  }
  if (e.target.id !== "logForm") return;
  e.preventDefault();
  const f = new FormData(e.target), g = state.goals.find((x) => x.id === openDetailId);
  if (!g) return;
  const date = f.get("date");
  if (g.type === "daily") {
    if (state.logs.some((l) => l.goalId === g.id && l.date === date)) { toast("Already marked for that day"); return; }
    addLog(g.id, 1, date);
  } else addLog(g.id, Number(f.get("amount")), date);
  render(); toast("Logged ✓");
});

document.addEventListener("change", (e) => {
  if (e.target.dataset.setting) { state.settings[e.target.dataset.setting] = e.target.value; save(); render(); return; }
  if (e.target.id !== "importFile") return;
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const res = parseImport(reader.result);
      const warn = res.warnings.length ? `\n\nSkipped:\n- ${res.warnings.slice(0, 5).join("\n- ")}${res.warnings.length > 5 ? "\n- ..." : ""}` : "";
      if (!confirm(`Import ${res.state.goals.length} goals and ${res.state.logs.length} logs? This replaces your current data.${warn}`)) return;
      state = res.state; rebuildCats(); save(); render();
      toast(res.warnings.length ? `Imported with ${res.warnings.length} warning(s)` : "Backup imported ✓");
    } catch (err) { toast("Import failed: " + err.message); }
    e.target.value = "";
  };
  reader.readAsText(file);
});

function exportData() {
  download(`habit-tracker-${todayStr()}.json`, JSON.stringify(exportPayload(), null, 2), "application/json");
  toast("Backup downloaded");
}
function exportCsv() {
  download(`habit-tracker-logs-${todayStr()}.csv`, logsCsv(), "text/csv");
  toast("CSV downloaded");
}

function loadSample() {
  const start = addDays(todayStr(), -20);
  const mk = (o) => ({ id: uid(), unit: "", step: 1, target: 0, days: 60, start, vis: "private", archivedAt: "", keepCompleted: false, ...o });
  const goals = [
    mk({ name: "Push-ups", icon: "💪", cat: "health", type: "total", target: 500, unit: "push-ups", step: 20, vis: "public", priority: "high" }),
    mk({ name: "Workouts", icon: "🏃", cat: "health", type: "times", target: 24, unit: "times", priority: "medium" }),
    mk({ name: "Read 20 pages", icon: "📚", cat: "learning", type: "daily", vis: "public", priority: "low" }),
    mk({ name: "Deep work hours", icon: "⚡", cat: "productivity", type: "total", target: 80, unit: "hours", step: 1, priority: "high" }),
  ];
  const logs = [];
  const put = (g, i, amt) => logs.push({ id: uid(), goalId: g.id, date: addDays(start, i), amount: amt, ts: Date.now() + logs.length });
  for (let i = 0; i <= 20; i++) {
    if (i % 3 !== 2) put(goals[0], i, [20, 25, 15, 30][i % 4]);
    if (i % 3 === 0) put(goals[1], i, 1);
    if (i % 5 !== 3) put(goals[2], i, 1);
    if (i % 7 < 5) put(goals[3], i, [1, 2, 1.5, 2.5][i % 4]);
  }
  state.goals.push(...goals); state.logs.push(...logs);
  save(); tab = "today"; render(); toast("Sample data loaded");
}

// ---------------------------------------------------------------- boot
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
applyTheme();
render();
// refresh when the date changes while the app stays open
let lastDay = todayStr();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (todayStr() !== lastDay) { lastDay = todayStr(); render(); }
  if (window.Cloud) Cloud.refreshIfClean();
});
window.addEventListener("online", () => { if (window.Cloud) Cloud.retry(); });
if (window.Cloud) Cloud.init();
if (window.GoogleAuth) GoogleAuth.init();
if (window.Users) Users.init();
if (window.SheetsSync) SheetsSync.init();
if (window.SheetsSync) SheetsSync.pullOnOpen();
if (window.Reminders) Reminders.init();
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
