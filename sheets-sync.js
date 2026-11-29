/* Sync to Google Sheet (no Supabase).
 *
 * Pushes the current app state to a Google Sheet the user owns, using the
 * Google Sheets API v4 with a token from window.GoogleAuth.
 */
(function () {
  "use strict";

  const SHEET_ID_KEY = "habitTracker.sheets.sheetId";
  const LAST_SYNC_KEY = "habitTracker.sheets.lastSync";
  const LAST_ERROR_KEY = "habitTracker.sheets.lastError";
  const DIRTY_KEY = "habitTracker.sheets.dirty";

  const BASE = "https://sheets.googleapis.com/v4/spreadsheets";

  let sheetId = "";
  let syncing = false;
  let lastSync = "";
  let lastError = "";

  // ---------------------------------------------------------------- small helpers
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage full */ } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } };

  const isDirty = () => lsGet(DIRTY_KEY) === "1";
  const setDirty = () => lsSet(DIRTY_KEY, "1");
  const markClean = (at) => { lsDel(DIRTY_KEY); if (at) lsSet(LAST_SYNC_KEY, String(at)); };

  let pushTimer = null;

  function toast(msg) {
    if (typeof window !== "undefined" && typeof window.toast === "function") window.toast(msg);
  }

  // Top-bar push button. The dot means "changes waiting to be pushed".
  function markSyncButton(dirty) {
    try {
      const b = document.getElementById("syncBtn");
      if (!b) return;
      b.textContent = dirty ? "🔄 Sync •" : "🔄 Sync";
      b.title = dirty ? "Unsynced changes — tap to push now" : "Sync to Google Sheet";
      b.style.color = dirty ? "var(--warn, #d97706)" : "";
    } catch (e) { /* no DOM in tests */ }
  }

  function getFetch() {
    if (typeof fetch === "function") return fetch;
    if (window && typeof window.fetch === "function") return window.fetch;
    return null;
  }

  function getGoogleAuth() {
    if (window && window.GoogleAuth) return window.GoogleAuth;
    if (typeof GoogleAuth !== "undefined") return GoogleAuth;
    return null;
  }

  function getAppState() {
    try {
      if (typeof state !== "undefined" && state) return state;
    } catch (e) { /* ignore */ }
    try {
      if (window && window.state) return window.state;
    } catch (e) { /* ignore */ }
    return {};
  }

  function r2(n) { return Math.round(Number(n) * 100) / 100; }

  function isConfigured() {
    const ga = getGoogleAuth();
    return !!(ga && typeof ga.getToken === "function");
  }

  function errMsg(e) {
    if (!e) return "Unknown error";
    if (typeof e === "string") return e;
    return (e && (e.message || e.statusText)) || String(e);
  }

  // ---------------------------------------------------------------- sheet id
  // The sheet ID can come from a saved choice in the app, or from
  // config.js (injected from GitHub Secrets at deploy time). One sheet is used
  // for personal tabs (Goals/Logs/Tasks/Summary) and social tabs (Friends,
  // SharedGoals, Members, Contributions).
  function configSheetId() {
    try {
      const cfg = (typeof window !== "undefined" && (window.HABIT_CONFIG || window.HABIT)) || {};
      return String(cfg.GOOGLE_SHEET_ID || cfg.SHEET_ID || cfg.googleSheetId || "").trim();
    } catch (e) { return ""; }
  }

  function init() {
    sheetId = String(lsGet(SHEET_ID_KEY) || "").trim() || configSheetId();
    lastSync = String(lsGet(LAST_SYNC_KEY) || "").trim();
    lastError = String(lsGet(LAST_ERROR_KEY) || "").trim();
    markSyncButton(isDirty());
  }

  function getSheetId() {
    if (!sheetId) sheetId = String(lsGet(SHEET_ID_KEY) || "").trim() || configSheetId();
    return sheetId;
  }

  function setSheetId(id) {
    if (typeof id !== "string" || !id.trim()) return false;
    const v = id.trim();
    sheetId = v;
    lsSet(SHEET_ID_KEY, v);
    return true;
  }

  function currentUserId() {
    try {
      if (window.Users && window.Users.me) return String((window.Users.me().id) || "");
    } catch (e) { /* ignore */ }
    return "";
  }

  function personalTab(base) {
    try {
      if (window.Users && window.Users.personalTab) return window.Users.personalTab(base);
    } catch (e) { /* ignore */ }
    return base;
  }

  function getState() {
    if (!sheetId) sheetId = String(lsGet(SHEET_ID_KEY) || "").trim() || configSheetId();
    if (!lastSync) lastSync = String(lsGet(LAST_SYNC_KEY) || "").trim();
    return {
      sheetId: sheetId,
      sheetSource: lsGet(SHEET_ID_KEY) ? "saved" : (configSheetId() ? "deploy" : ""),
      syncing: !!syncing,
      lastSync: lastSync,
      lastError: lastError,
      configured: isConfigured(),
    };
  }

  // ---------------------------------------------------------------- data builders
  const GOALS_HEADER = ["Name", "Type", "Category", "Priority", "Visibility", "Lifecycle",
    "Start", "End", "Target", "Done", "Unit", "Percent", "Streak", "Archived", "Completed on", "Icon", "User ID"];
  const LOGS_HEADER = ["Date", "Goal", "Category", "Type", "Amount", "Unit", "Priority", "User ID"];
  const TASKS_HEADER = ["Board", "Title", "Notes", "Status", "Priority", "Due", "Minutes", "Focus", "Created", "Done", "User ID"];
  const SUMMARY_HEADER = ["Metric", "Value", "User ID"];

  function buildGoals() {
    const S = getAppState();
    const goals = Array.isArray(S.goals) ? S.goals : [];
    const rows = [GOALS_HEADER.slice()];
    const CATS = (typeof window.CATEGORIES !== "undefined") ? window.CATEGORIES : (typeof CATEGORIES !== "undefined" ? CATEGORIES : {});
    const PRIO = (typeof window.PRIORITIES !== "undefined") ? window.PRIORITIES : (typeof PRIORITIES !== "undefined" ? PRIORITIES : {});
    const goalStatsFn = (typeof window.goalStats === "function") ? window.goalStats : (typeof goalStats === "function" ? goalStats : null);
    const unitOfFn = (typeof window.unitOf === "function") ? window.unitOf : (typeof unitOf === "function" ? unitOf : null);
    const lifecycleOfFn = (typeof window.lifecycleOf === "function") ? window.lifecycleOf : (typeof lifecycleOf === "function" ? lifecycleOf : null);
    const isArchivedFn = (typeof window.isArchived === "function") ? window.isArchived : (typeof isArchived === "function" ? isArchived : null);

    // Deterministic order in the sheet: priority (High first), category, name.
    const rank = (p) => ((PRIO && PRIO[p] && PRIO[p].rank != null) ? PRIO[p].rank : 99);
    const catLabel = (g) => String((CATS && CATS[g.cat] && CATS[g.cat].label) || g.cat || "");
    const sortedGoals = [...goals].sort((a, b) =>
      (rank(a.priority) - rank(b.priority)) ||
      catLabel(a).localeCompare(catLabel(b)) ||
      String(a.name || "").localeCompare(String(b.name || ""))
    );

    for (const g of sortedGoals) {
      let s = null;
      try { if (goalStatsFn) s = goalStatsFn(g); } catch (e) { s = null; }
      const cat = (CATS && CATS[g.cat]) ? CATS[g.cat] : {};
      const prio = (PRIO && PRIO[g.priority]) ? PRIO[g.priority] : { label: g.priority };
      const end = (s && s.end) ? s.end : "";
      const done = (s && s.done != null) ? r2(s.done) : 0;
      const target = (s && s.target != null) ? s.target : (g.type === "daily" ? (g.days || 0) : (g.target || 0));
      const pct = (s && s.pct != null) ? Math.round(s.pct * 1000) / 10 : 0;
      const completedAt = (s && s.completedAt) ? s.completedAt : "";
      const streak = (s && s.streak != null) ? s.streak : 0;
      let lifecycle = "";
      try { if (lifecycleOfFn) lifecycle = lifecycleOfFn(g, s) || ""; } catch (e) { lifecycle = ""; }
      let archived = false;
      try {
        if (isArchivedFn) archived = !!isArchivedFn(g, s);
        else archived = !!g.archivedAt;
      } catch (e) { archived = !!g.archivedAt; }
      const u = unitOfFn ? unitOfFn(g) : (g.type === "daily" ? "days" : (g.unit || (g.type === "times" ? "times" : "")));
      rows.push([
        g.name || "", g.type || "", cat.label || g.cat || "", prio.label || g.priority || "",
        g.vis === "public" ? "Friends" : "Private", lifecycle,
        g.start || "", end, target, done, u, pct, streak,
        archived ? "Yes" : "No", completedAt, g.icon || "", currentUserId()
      ]);
    }
    return rows;
  }

  function buildLogs() {
    const S = getAppState();
    const goals = Array.isArray(S.goals) ? S.goals : [];
    const logs = Array.isArray(S.logs) ? S.logs : [];
    const byId = {};
    for (const g of goals) byId[g.id] = g;
    const CATS = (typeof window.CATEGORIES !== "undefined") ? window.CATEGORIES : (typeof CATEGORIES !== "undefined" ? CATEGORIES : {});
    const PRIO = (typeof window.PRIORITIES !== "undefined") ? window.PRIORITIES : (typeof PRIORITIES !== "undefined" ? PRIORITIES : {});
    const unitOfFn = (typeof window.unitOf === "function") ? window.unitOf : (typeof unitOf === "function" ? unitOf : null);

    const sorted = [...logs].sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.ts || 0) - (b.ts || 0));
    const rows = [LOGS_HEADER.slice()];
    for (const l of sorted) {
      const g = byId[l.goalId] || {};
      const cat = (CATS && CATS[g.cat]) ? CATS[g.cat] : {};
      const prio = (PRIO && PRIO[g.priority]) ? PRIO[g.priority] : { label: g.priority };
      const u = unitOfFn ? unitOfFn(g) : (g.type === "daily" ? "days" : (g.unit || ""));
      rows.push([
        l.date || "", g.name || "", cat.label || g.cat || "", g.type || "",
        (l.amount != null) ? l.amount : "", u, prio.label || g.priority || "", currentUserId()
      ]);
    }
    return rows;
  }

  function buildTasks() {
    const S = getAppState();
    const boards = Array.isArray(S.boards) ? S.boards : [];
    const tasks = Array.isArray(S.tasks) ? S.tasks : [];
    const boardById = {};
    for (const b of boards) boardById[b.id] = b;
    const PRIO = (typeof window.PRIORITIES !== "undefined") ? window.PRIORITIES : (typeof PRIORITIES !== "undefined" ? PRIORITIES : {});
    const rows = [TASKS_HEADER.slice()];
    // Deterministic order: due date (no date last), priority, title.
    const rank = (p) => ((PRIO && PRIO[p] && PRIO[p].rank != null) ? PRIO[p].rank : 99);
    const sortedTasks = [...tasks].sort((a, b) => {
      const da = String(a.due || ""), db = String(b.due || "");
      if (da !== db) {
        if (!da) return 1;
        if (!db) return -1;
        return da.localeCompare(db);
      }
      return (rank(a.priority) - rank(b.priority)) || String(a.title || "").localeCompare(String(b.title || ""));
    });
    for (const t of sortedTasks) {
      const b = boardById[t.boardId] || { name: t.boardId === "inbox" ? "Inbox" : (t.boardId || "") };
      const prio = (PRIO && PRIO[t.priority]) ? PRIO[t.priority] : { label: t.priority };
      const created = t.createdAt ? (function () { try { return new Date(t.createdAt).toISOString().slice(0, 10); } catch (e) { return ""; } })() : "";
      rows.push([
        b.name || "", t.title || "", t.notes || "", t.status || "",
        prio.label || t.priority || "", t.due || "", (t.minutes != null ? t.minutes : 0),
        t.focus || "", created, t.doneAt || "", currentUserId()
      ]);
    }
    return rows;
  }

  function buildSummary() {
    const S = getAppState();
    const goals = Array.isArray(S.goals) ? S.goals : [];
    const logs = Array.isArray(S.logs) ? S.logs : [];
    const boards = Array.isArray(S.boards) ? S.boards : [];
    const tasks = Array.isArray(S.tasks) ? S.tasks : [];
    const goalStatsFn = (typeof window.goalStats === "function") ? window.goalStats : (typeof goalStats === "function" ? goalStats : null);
    const isArchivedFn = (typeof window.isArchived === "function") ? window.isArchived : (typeof isArchived === "function" ? isArchived : null);
    const isActiveFn = (typeof window.isActive === "function") ? window.isActive : (typeof isActive === "function" ? isActive : null);

    let active = 0, completed = 0, archived = 0;
    for (const g of goals) {
      let s = null;
      try { if (goalStatsFn) s = goalStatsFn(g); } catch (e) { s = null; }
      let arch = false;
      try { if (isArchivedFn) arch = !!isArchivedFn(g, s); else arch = !!g.archivedAt; } catch (e) { arch = !!g.archivedAt; }
      if (arch) archived++;
      else if (s && s.completed) completed++;
      let act = false;
      try { if (isActiveFn) act = !!isActiveFn(g, s); } catch (e) { act = false; }
      if (act) active++;
    }

    const rows = [SUMMARY_HEADER.slice()];
    rows.push(["Goals", goals.length]);
    rows.push(["Active goals", active]);
    rows.push(["Completed goals", completed]);
    rows.push(["Archived goals", archived]);
    rows.push(["Logs", logs.length]);
    rows.push(["Boards", boards.length]);
    rows.push(["Tasks", tasks.length]);
    try { rows.push(["Generated", new Date().toLocaleString()]); } catch (e) { /* ignore */ }
    try { rows.push(["Today", (typeof todayStr === "function") ? todayStr() : new Date().toISOString().slice(0, 10)]); } catch (e) { /* ignore */ }
    const uid = currentUserId();
    const metrics = rows.slice(1).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    rows.length = 1;
    for (const m of metrics) { m.push(uid); rows.push(m); }
    return rows;
  }

  // ---------------------------------------------------------------- API calls
  async function sheetsFetch(url, options) {
    const f = getFetch();
    if (!f) throw new Error("fetch is not available");
    const res = await f(url, options);
    if (res && res.status === 404) {
      const err = new Error("Sheet not found. Check the ID and sharing.");
      err.status = 404;
      throw err;
    }
    if (!res || !res.ok) {
      let text = "";
      try { if (res && typeof res.text === "function") text = await res.text(); } catch (e) { text = ""; }
      throw new Error(text || ("Request failed (" + (res ? res.status : "?") + ")"));
    }
    return res;
  }

  async function clearTab(sheetId, token, tab) {
    const url = BASE + "/" + sheetId + "/values/" + tab + ":clear";
    await sheetsFetch(url, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
  }

  async function updateTab(sheetId, token, tab, values) {
    const url = BASE + "/" + sheetId + "/values/" + tab + "!A1?valueInputOption=USER_ENTERED";
    await sheetsFetch(url, {
      method: "PUT",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ values: values })
    });
  }

  // Personal tabs are named per user so people sharing one spreadsheet do not
  // overwrite each other's goals. Create any missing tab before writing to it.
  async function ensurePersonalTabs(sid, token, names) {
    let existing = [];
    try {
      const res = await sheetsFetch(BASE + "/" + sid + "?fields=sheets.properties.title", {
        headers: { Authorization: "Bearer " + token }
      });
      const data = await res.json();
      existing = (data.sheets || []).map((s) => s.properties && s.properties.title);
    } catch (e) { /* metadata may be unavailable; try adds individually */ }
    for (const name of names) {
      if (existing.indexOf(name) !== -1) continue;
      try {
        await sheetsFetch(BASE + "/" + sid + ":batchUpdate", {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({ requests: [{ addSheet: { properties: { title: name } } }] })
        });
        existing.push(name);
      } catch (e) { /* already exists or no permission */ }
    }
  }

  // ---------------------------------------------------------------- sync
  async function syncNow() {
    const ga = getGoogleAuth();
    let token = null;
    if (ga && typeof ga.getToken === "function") {
      try { token = await Promise.resolve(ga.getToken()); } catch (e) { token = null; }
    }
    if (!token) {
      toast("Sign in with Google to sync");
      return;
    }
    const sid = getSheetId();
    if (!sid) {
      toast("Set a Google Sheet ID first");
      return;
    }
    // Register this Google account in the Users tab before naming personal tabs.
    if (window.Users && window.Users.ensure && ga.state && ga.state().signedIn) {
      try { await window.Users.ensure(); } catch (e) { /* keep local ID */ }
    }

    syncing = true;
    try {
      const tabs = [
        { name: personalTab("Goals"), values: buildGoals() },
        { name: personalTab("Logs"), values: buildLogs() },
        { name: personalTab("Tasks"), values: buildTasks() },
        { name: personalTab("Summary"), values: buildSummary() },
      ];
      await ensurePersonalTabs(sid, token, tabs.map((t) => t.name));
      for (const t of tabs) {
        await clearTab(sid, token, t.name);
        await updateTab(sid, token, t.name, t.values);
      }
      const now = new Date().toISOString();
      lastSync = now;
      lastError = "";
      markClean(now);
      markSyncButton(false);
      toast("Synced to Google Sheet");
    } catch (e) {
      lastError = errMsg(e);
      lsSet(LAST_ERROR_KEY, lastError);
      setDirty();
      markSyncButton(true);
      if (lastError === "Sheet not found. Check the ID and sharing.") {
        toast("Sheet not found. Check the ID and sharing.");
      } else {
        toast("\u26a0 " + lastError);
      }
    } finally {
      syncing = false;
    }
  }

  // ---------------------------------------------------------------- auto-sync

  function changed() {
    const ga = getGoogleAuth();
    if (!ga || !ga.state || !ga.state().signedIn) return;
    if (!getSheetId()) return;
    setDirty();
    markSyncButton(true);
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { syncNow(); }, 1500);
  }

  async function pullOnOpen() {
    const ga = getGoogleAuth();
    if (!ga || !ga.state || !ga.state().signedIn) return;
    const sid = getSheetId();
    if (!sid) return;
    if (isDirty()) { await syncNow(); return; }
    if (window.Users && window.Users.ensure) {
      try { await window.Users.ensure(); } catch (e) { /* keep local ID */ }
    }
    // Pull: read this user's personal tabs and replace local state if present.
    syncing = true;
    try {
      const token = await Promise.resolve(ga.getToken());
      if (!token) return;
      const tabs = [personalTab("Goals"), personalTab("Logs"), personalTab("Tasks")];
      const data = {};
      for (const t of tabs) {
        const url = BASE + "/" + encodeURIComponent(sid) + "/values/" + encodeURIComponent(t);
        const res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
        if (!res.ok) continue;
        const j = await res.json();
        data[t] = Array.isArray(j.values) ? j.values : [];
      }
      // Only replace if this user's sheet has goals.
      const goalsRows = data[personalTab("Goals")] || [];
      if (goalsRows.length < 2) return; // nothing to pull
      // Build a minimal state from the sheet.
      const headers = goalsRows[0];
      const idx = (name) => headers.indexOf(name);
      const newGoals = goalsRows.slice(1).map((r) => ({
        id: r[idx("id")] || r[idx("name")],
        name: r[idx("name")] || "",
        type: r[idx("type")] || "total",
        target: Number(r[idx("target")] || 0),
        unit: r[idx("unit")] || "",
        step: Number(r[idx("step")] || 1),
        days: Number(r[idx("days")] || 30),
        start: r[idx("start")] || todayStr(),
        cat: r[idx("cat")] || "other",
        priority: r[idx("priority")] || "medium",
        vis: r[idx("vis")] || "private",
        icon: r[idx("icon")] || "🎯",
        archivedAt: r[idx("archivedAt")] || "",
        keepCompleted: r[idx("keepCompleted")] === "true",
      }));
      // Logs
      const logsRows = data[personalTab("Logs")] || [];
      const lHeaders = logsRows.length ? logsRows[0] : [];
      const li = (name) => lHeaders.indexOf(name);
      const newLogs = logsRows.slice(1).map((r) => ({
        id: r[li("id")] || ("log-" + Math.random().toString(36).slice(2)),
        goalId: r[li("goalId")] || r[li("goal_id")] || "",
        date: r[li("date")] || todayStr(),
        amount: Number(r[li("amount")] || 0),
        ts: Number(r[li("ts")] || Date.now()),
      })).filter((l) => l.goalId && l.amount > 0);
      if (typeof state !== "undefined" && typeof normalize === "function") {
        state = normalize({ goals: newGoals, logs: newLogs, categories: state.categories, settings: state.settings, boards: state.boards, tasks: state.tasks });
        rebuildCats();
        save({ localOnly: true });
        if (typeof render === "function") render();
        toast("Pulled latest from Google Sheet");
      }
      markClean(new Date().toISOString());
    } catch (e) {
      lastError = errMsg(e);
      lsSet(LAST_ERROR_KEY, lastError);
    } finally {
      syncing = false;
    }
  }

  // ---------------------------------------------------------------- render card
  function renderSyncCard() {
    const st = getState();
    const link = st.sheetId ? ("https://docs.google.com/spreadsheets/d/" + st.sheetId) : "";
    let status = "Ready";
    if (st.syncing) status = "Syncing\u2026";
    else if (st.lastError) status = st.lastError;
    const lastSyncText = st.lastSync ? (function () { try { return new Date(st.lastSync).toLocaleString(); } catch (e) { return st.lastSync; } })() : "not yet";
    let html = "";
    html += '<div class="card">';
    html += '<h3 class="h">One Google Sheet for everything</h3>';
    html += '<p class="hint">Your goals, logs, tasks and summary go to tabs named for your user ID (e.g. Goals_u1a2b3c4). The Users tab registers every account. Friends, SharedGoals, Members and Contributions are shared by group ID.</p>';
    const ga = getGoogleAuth();
    const clientId = (ga && typeof ga.clientId === "function") ? ga.clientId() : "";
    html += '<label class="f">Google Client ID<input id="clientIdInput" type="text" value="' + esc(clientId) + '" placeholder="1234567890-abc.apps.googleusercontent.com"></label>';
    html += '<label class="f">Sheet ID<input id="sheetIdInput" type="text" value="' + esc(st.sheetId) + '" placeholder="Paste Google Sheet ID"></label>';
    if (st.sheetSource === "deploy") html += '<p class="hint">Values from deployment config. Saving here overrides them on this device.</p>';
    if (st.sheetSource === "saved") html += '<p class="hint">Using the Sheet ID saved on this device.</p>';
    html += '<p class="hint">Get the Client ID from Google Cloud Console → APIs & Services → Credentials. Get the Sheet ID from the sheet URL: <code>/d/THIS_PART/edit</code>. These two values are public and safe to keep in the browser.</p>';
    html += '<div class="btn-row">';
    html += '<button class="btn-primary small" data-sheets-act="saveconnection">Save connection</button>';
    html += '<button class="btn-ghost small" data-sheets-act="setsheet">Save sheet only</button>';
    html += '<button class="btn-ghost small" data-sheets-act="sync">Sync now</button>';
    if (link) html += '<a class="btn-ghost small" href="' + esc(link) + '" target="_blank" rel="noopener">Open sheet</a>';
    html += '</div>';
    html += '<div class="cloud-status ' + (st.lastError ? "dirty" : "ok") + '"><span class="dot"></span>' + esc(status) + '</div>';
    html += '<p class="hint">Last sync: ' + esc(lastSyncText) + '</p>';
    html += '</div>';
    return html;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // event wiring for the card (best-effort)
  try {
    document.addEventListener("click", async (e) => {
      const el = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-sheets-act]") : null;
      if (!el) return;
      const act = el.dataset.sheetsAct;
      if (act === "saveconnection") {
        const ci = document.getElementById("clientIdInput");
        const si = document.getElementById("sheetIdInput");
        const ga = getGoogleAuth();
        const okClient = ci && ga && typeof ga.setClientId === "function" ? ga.setClientId(ci.value) : false;
        const okSheet = setSheetId(si ? si.value : "");
        if (okClient && okSheet && typeof window.toast === "function") window.toast("Connection saved — sign in with Google");
        else if (typeof window.toast === "function") window.toast("Enter both a Client ID and a Sheet ID");
        const view = document.getElementById("view");
        if (view) view.innerHTML = renderSyncCard();
      } else if (act === "setsheet") {
        const input = (typeof document !== "undefined") ? document.getElementById("sheetIdInput") : null;
        const val = input ? (input.value || "") : "";
        const ok = setSheetId(val);
        if (ok && typeof window.toast === "function") window.toast("Sheet ID saved");
      } else if (act === "sync") {
        await syncNow();
      }
    });
  } catch (e) { /* ignore */ }

  // ---------------------------------------------------------------- expose
  const api = {
    init: init,
    syncNow: syncNow,
    changed: changed,
    pullOnOpen: pullOnOpen,
    state: getState,
    setSheetId: setSheetId,
    getSheetId: getSheetId,
    renderCard: renderSyncCard,
  };

  window.SheetsSync = api;
  window.renderSyncCard = renderSyncCard;

  init();
})();