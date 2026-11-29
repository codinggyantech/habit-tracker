/* Reminders: in-app + browser notifications for unlogged goals. */
"use strict";
(function () {
  const ENABLED_KEY = "habitTracker.reminders.enabled";
  const TIME_KEY = "habitTracker.reminders.time";
  const LAST_CHECK_KEY = "habitTracker.reminders.lastCheck";
  const PERM_KEY = "habitTracker.reminders.permission";

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function showToast(msg) {
    try {
      if (typeof toast === "function") { toast(msg); return; }
    } catch (e) { /* ignore */ }
    try { if (window && typeof window.toast === "function") window.toast(msg); } catch (e) { /* ignore */ }
  }

  function readEnabled() {
    try {
      const v = localStorage.getItem(ENABLED_KEY);
      if (v === null) return true;
      return v === "true" || v === "1" || v === "yes";
    } catch (e) { return true; }
  }
  function readTime() {
    try { return localStorage.getItem(TIME_KEY) || "09:00"; } catch (e) { return "09:00"; }
  }
  function readLastCheck() {
    try { return localStorage.getItem(LAST_CHECK_KEY); } catch (e) { return null; }
  }
  function readPermission() {
    try {
      const stored = localStorage.getItem(PERM_KEY);
      if (stored !== null) return stored;
    } catch (e) { /* ignore */ }
    try {
      if (typeof Notification !== "undefined") return Notification.permission;
    } catch (e) { /* ignore */ }
    return "default";
  }

  function today() {
    try { if (typeof todayStr === "function") return todayStr(); } catch (e) { /* ignore */ }
    const d = new Date();
    const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return z.toISOString().slice(0, 10);
  }
  function isActiveGoal(g) {
    try {
      if (typeof isActive === "function") return isActive(g);
    } catch (e) { /* ignore */ }
    return true;
  }
  function getState() {
    try { return (typeof state !== "undefined") ? state : null; } catch (e) { return null; }
  }

  let timerId = null;
  function schedule() {
    try { if (timerId !== null) { clearTimeout(timerId); timerId = null; } } catch (e) { timerId = null; }
    if (typeof setTimeout !== "function") return null;
    const time = readTime();
    const parts = String(time).split(":");
    const h = parseInt(parts[0], 10) || 0;
    const m = parseInt(parts[1], 10) || 0;
    const now = new Date();
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
    if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
    const delay = Math.max(0, target.getTime() - now.getTime());
    timerId = setTimeout(function () { check(); schedule(); }, delay);
    return timerId;
  }

  function collectUnlogged() {
    const s = getState();
    const goals = (s && Array.isArray(s.goals)) ? s.goals : [];
    const logs = (s && Array.isArray(s.logs)) ? s.logs : [];
    const t = today();
    const out = [];
    for (const g of goals) {
      if (!isActiveGoal(g)) continue;
      const loggedToday = logs.some((l) => l && l.goalId === g.id && l.date === t);
      if (!loggedToday) out.push(g);
    }
    return out;
  }

  function check() {
    const unlogged = collectUnlogged();
    if (unlogged.length) {
      showToast("You have " + unlogged.length + " goals to log today");
      if (readEnabled() && readPermission() === "granted") {
        try {
          if (typeof Notification !== "undefined") {
            const body = unlogged.slice(0, 3).map((g) => g && g.name).filter(Boolean).join(", ");
            new Notification("Habit Tracker", { body: body });
          }
        } catch (e) { /* ignore */ }
      }
    }
    try { localStorage.setItem(LAST_CHECK_KEY, today()); } catch (e) { /* ignore */ }
    return unlogged.length;
  }

  function init() {
    schedule();
    check();
  }

  function requestPermission() {
    if (typeof Notification === "undefined" || typeof Notification.requestPermission !== "function") {
      try { localStorage.setItem(PERM_KEY, "denied"); } catch (e) { /* ignore */ }
      showToast("Notifications not supported");
      try { return Promise.resolve("denied"); } catch (e) { return "denied"; }
    }
    try {
      const result = Notification.requestPermission();
      if (result && typeof result.then === "function") {
        return result.then(function (r) {
          try { localStorage.setItem(PERM_KEY, String(r)); } catch (e) { /* ignore */ }
          showToast("Notification permission: " + r);
          return r;
        });
      }
      try { localStorage.setItem(PERM_KEY, String(result)); } catch (e) { /* ignore */ }
      showToast("Notification permission: " + result);
      return result;
    } catch (e) {
      try { localStorage.setItem(PERM_KEY, "denied"); } catch (e2) { /* ignore */ }
      showToast("Notification permission: denied");
      return "denied";
    }
  }

  function setEnabled(v) {
    try { localStorage.setItem(ENABLED_KEY, String(!!v)); } catch (e) { /* ignore */ }
    schedule();
  }
  function setTime(v) {
    if (typeof v === "string" && /^\d{2}:\d{2}$/.test(v)) {
      try { localStorage.setItem(TIME_KEY, v); } catch (e) { /* ignore */ }
      schedule();
    }
  }

  function remindersState() {
    return {
      permission: readPermission(),
      enabled: readEnabled(),
      lastCheck: readLastCheck(),
    };
  }

  function renderRemindersCard() {
    const enabled = readEnabled();
    const time = readTime();
    const perm = readPermission();
    return `<div class="card reminders-card">
  <h3 class="h">Reminders</h3>
  <label class="row"><input type="checkbox" ${enabled ? "checked" : ""} onchange="window.Reminders.setEnabled(this.checked)"> Enable reminders</label>
  <label class="row">Reminder time <input type="time" value="${esc(time)}" onchange="window.Reminders.setTime(this.value)"></label>
  <div class="btn-row">
    <button class="btn-ghost small" type="button" onclick="window.Reminders.requestPermission()">Request notification permission</button>
    <button class="btn-ghost small" type="button" onclick="window.Reminders.check()">Check now</button>
  </div>
  <div class="muted">Notification permission: ${esc(perm)}</div>
</div>`;
  }

  const Reminders = {
    init: init,
    check: check,
    requestPermission: requestPermission,
    state: remindersState,
    setEnabled: setEnabled,
    setTime: setTime,
    schedule: schedule,
    renderCard: renderRemindersCard,
    renderRemindersCard: renderRemindersCard,
  };

  try { window.Reminders = Reminders; } catch (e) { /* ignore */ }
  try { window.renderRemindersCard = renderRemindersCard; } catch (e) { /* ignore */ }
})();
