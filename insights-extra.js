/* Monthly, yearly, and global insights for the Insights tab.
 *
 * Wraps app.js's renderInsights() so the original output stays intact and these
 * sections are appended below it. Loaded after app.js (see index.html).
 */
(function () {
  "use strict";

  const KEY = "habitTracker.insights.month";

  function currentMonth() {
    return todayStr().slice(0, 7);
  }

  function selectedMonth() {
    try {
      const v = localStorage.getItem(KEY);
      if (v && /^\d{4}-\d{2}$/.test(v)) return v;
    } catch (e) { /* ignore */ }
    return currentMonth();
  }

  function setSelectedMonth(v) {
    try { localStorage.setItem(KEY, v); } catch (e) { /* ignore */ }
    if (window.render) window.render();
  }
  window.InsightsExtra = window.InsightsExtra || {};
  window.InsightsExtra.setMonth = setSelectedMonth;

  function monthLabel(ym) {
    const p = ym.split("-");
    const d = new Date(Number(p[0]), Number(p[1]) - 1, 1);
    return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }

  function monthOptions() {
    const now = new Date();
    const out = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      out.push(iso(d).slice(0, 7));
    }
    return out;
  }

  function inMonth(dateStr, ym) {
    return typeof dateStr === "string" && dateStr.slice(0, 7) === ym;
  }

  function doneInMonth(g, ym) {
    const s = goalStats(g);
    let n = 0;
    if (g.type === "daily") {
      for (const d of Object.keys(s.byDate)) if (d.slice(0, 7) === ym && s.byDate[d] > 0) n++;
    } else {
      for (const l of state.logs) if (l.goalId === g.id && l.date.slice(0, 7) === ym) n += l.amount;
    }
    return Math.round(n * 100) / 100;
  }

  function activeDaysInMonth(ym) {
    const set = new Set();
    for (const l of state.logs) if (l.date.slice(0, 7) === ym) set.add(l.date);
    return set.size;
  }

  function completedInMonth(g, ym) {
    const s = goalStats(g);
    return !!(s.completed && s.completedAt && s.completedAt.slice(0, 7) === ym);
  }

  function longestStreakInMonth(g, ym) {
    const s = goalStats(g);
    const dates = Object.keys(s.byDate).filter((d) => d.slice(0, 7) === ym && s.byDate[d] > 0).sort();
    let best = 0, cur = 0, prev = null;
    for (const d of dates) {
      if (prev && diffDays(prev, d) === 1) cur++; else cur = 1;
      if (cur > best) best = cur;
      prev = d;
    }
    return best;
  }

  function monthlySummaryHtml(ym) {
    const completed = state.goals.filter((g) => completedInMonth(g, ym)).length;
    let logsCount = 0, totalAmount = 0;
    for (const l of state.logs) if (l.date.slice(0, 7) === ym) { logsCount++; totalAmount += l.amount; }
    const activeDays = activeDaysInMonth(ym);
    const totalGoals = state.goals.length;
    const activeGoals = state.goals.filter((g) => {
      const s = goalStats(g);
      return s.started && !s.ended && !s.completed;
    }).length;

    const rows = state.goals.map((g) => {
      const s = goalStats(g);
      const done = doneInMonth(g, ym);
      const target = g.type === "daily" ? g.days : g.target;
      const pct = target > 0 ? Math.min(100, Math.round((done / target) * 1000) / 10) : 0;
      const streak = longestStreakInMonth(g, ym);
      return { g, done, target, pct, streak, completed: completedInMonth(g, ym) };
    }).sort((a, b) => b.pct - a.pct || a.g.name.localeCompare(b.g.name));

    const tableRows = rows.map((r) => {
      const c = CATEGORIES[r.g.cat] || CATEGORIES.other || {};
      return `<tr>
        <td>${esc(r.g.icon)} ${esc(r.g.name)}</td>
        <td>${esc(c.label || r.g.cat)}</td>
        <td>${fmt(r.done)} / ${fmt(r.target)}</td>
        <td>${r.pct}%</td>
        <td>${r.streak ? "🔥 " + r.streak : "—"}</td>
        <td>${r.completed ? "✅" : (goalStats(r.g).completed ? "earlier" : "—")}</td>
      </tr>`;
    }).join("");

    return `<div class="card">
      <h3 class="h">Monthly summary — ${monthLabel(ym)}</h3>
      <div class="stats">
        <div class="stat"><b>${completed}</b><span>goals completed</span></div>
        <div class="stat"><b>${logsCount}</b><span>logs</span></div>
        <div class="stat"><b>${activeDays}</b><span>active days</span></div>
        <div class="stat"><b>${fmt(Math.round(totalAmount * 10) / 10)}</b><span>total amount</span></div>
        <div class="stat"><b>${activeGoals}</b><span>active goals</span></div>
        <div class="stat"><b>${totalGoals}</b><span>goals total</span></div>
      </div>
      ${rows.length ? `<table class="ins-table"><thead><tr><th>Goal</th><th>Category</th><th>Done / target</th><th>%</th><th>Streak</th><th>Done?</th></tr></thead><tbody>${tableRows}</tbody></table>` : `<p class="hint">No goals yet.</p>`}
    </div>`;
  }

  function yearlySummaryHtml() {
    const year = todayStr().slice(0, 4);
    const completed = state.goals.filter((g) => {
      const s = goalStats(g);
      return s.completed && s.completedAt && s.completedAt.slice(0, 4) === year;
    }).length;
    let logsCount = 0, totalAmount = 0, activeDays = 0;
    const days = new Set();
    for (const l of state.logs) if (l.date.slice(0, 4) === year) { logsCount++; totalAmount += l.amount; days.add(l.date); }
    activeDays = days.size;
    const monthsActive = new Set(state.logs.filter((l) => l.date.slice(0, 4) === year).map((l) => l.date.slice(0, 7))).size;

    // per-month completed counts
    const perMonth = {};
    for (let m = 1; m <= 12; m++) perMonth[String(m).padStart(2, "0")] = 0;
    for (const g of state.goals) {
      const s = goalStats(g);
      if (s.completed && s.completedAt && s.completedAt.slice(0, 4) === year) {
        perMonth[s.completedAt.slice(5, 7)]++;
      }
    }
    const bars = Object.keys(perMonth).map((m) => {
      const v = perMonth[m];
      const max = Math.max(1, ...Object.values(perMonth));
      const h = Math.round((v / max) * 100);
      return `<div class="ymb" title="${year}-${m}: ${v}"><i style="height:${h}%"></i><span>${m}</span></div>`;
    }).join("");

    return `<div class="card">
      <h3 class="h">Yearly summary — ${year}</h3>
      <div class="stats">
        <div class="stat"><b>${completed}</b><span>goals completed</span></div>
        <div class="stat"><b>${logsCount}</b><span>logs</span></div>
        <div class="stat"><b>${activeDays}</b><span>active days</span></div>
        <div class="stat"><b>${fmt(Math.round(totalAmount * 10) / 10)}</b><span>total amount</span></div>
        <div class="stat"><b>${monthsActive}</b><span>months active</span></div>
        <div class="stat"><b>${state.goals.length}</b><span>goals total</span></div>
      </div>
      <div class="card" style="margin-top:10px"><h3 class="h" style="font-size:14px">Goals completed per month</h3><div class="ymbars">${bars}</div></div>
    </div>`;
  }

  function exportInsightsCsv() {
    const ym = selectedMonth();
    const rows = [["month", "goal", "category", "type", "done", "target", "percent", "streak", "completed"]];
    for (const g of state.goals) {
      const c = CATEGORIES[g.cat] || {};
      const done = doneInMonth(g, ym);
      const target = g.type === "daily" ? g.days : g.target;
      const pct = target > 0 ? Math.round((done / target) * 1000) / 10 : 0;
      rows.push([ym, g.name, c.label || g.cat, g.type, done, target, pct, longestStreakInMonth(g, ym), completedInMonth(g, ym) ? "yes" : "no"]);
    }
    const csv = rows.map((r) => r.map((v) => (typeof v === "number" ? String(v) : `"${String(v).replace(/"/g, '""')}"`)).join(",")).join("\n");
    download(`habit-insights-${ym}.csv`, csv, "text/csv");
    toast("Insights CSV downloaded");
  }
  window.InsightsExtra.exportCsv = exportInsightsCsv;

  function weeklySummaryHtml() {
    const today = todayStr();
    const weekStart = addDays(today, -6);
    let logsCount = 0, totalAmount = 0, activeDays = 0;
    const days = new Set();
    const completed = state.goals.filter((g) => {
      const s = goalStats(g);
      return s.completed && s.completedAt && s.completedAt >= weekStart && s.completedAt <= today;
    }).length;
    for (const l of state.logs) if (l.date >= weekStart && l.date <= today) { logsCount++; totalAmount += l.amount; days.add(l.date); }
    activeDays = days.size;
    const top = state.goals.map((g) => {
      let n = 0;
      for (const l of state.logs) if (l.goalId === g.id && l.date >= weekStart && l.date <= today) n += (g.type === "daily" ? (l.amount > 0 ? 1 : 0) : l.amount);
      return { g, n };
    }).sort((a, b) => b.n - a.n)[0];

    return `<div class="card">
      <h3 class="h">This week (${shortDate(weekStart)} – ${shortDate(today)})</h3>
      <div class="stats">
        <div class="stat"><b>${completed}</b><span>goals completed</span></div>
        <div class="stat"><b>${logsCount}</b><span>logs</span></div>
        <div class="stat"><b>${activeDays}</b><span>active days</span></div>
        <div class="stat"><b>${fmt(Math.round(totalAmount * 10) / 10)}</b><span>total amount</span></div>
      </div>
      ${top && top.n > 0 ? `<p class="hint">Top goal this week: ${esc(top.g.icon)} ${esc(top.g.name)} — ${fmt(top.n)} ${esc(unitOf(top.g))}</p>` : `<p class="hint">No activity yet this week. Log something today.</p>`}
    </div>`;
  }

  function badgesHtml() {
    const badges = [];
    const totalLogs = state.logs.length;
    const completedGoals = state.goals.filter((g) => goalStats(g).completed).length;
    const maxStreak = state.goals.reduce((a, g) => Math.max(a, goalStats(g).streak), 0);
    const bestEverStreak = state.goals.reduce((a, g) => {
      // compute longest streak ever from byDate
      const dates = Object.keys(goalStats(g).byDate).filter((d) => goalStats(g).byDate[d] > 0).sort();
      let best = 0, cur = 0, prev = null;
      for (const d of dates) { if (prev && diffDays(prev, d) === 1) cur++; else cur = 1; if (cur > best) best = cur; prev = d; }
      return Math.max(a, best);
    }, 0);
    const activeGoals = state.goals.filter((g) => {
      const s = goalStats(g); return s.started && !s.ended && !s.completed;
    }).length;

    if (state.goals.length >= 1) badges.push({ icon: "🌱", label: "First goal", desc: "Created your first goal" });
    if (totalLogs >= 10) badges.push({ icon: "📝", label: "10 logs", desc: "Logged 10 times" });
    if (totalLogs >= 100) badges.push({ icon: "💯", label: "100 logs", desc: "Logged 100 times" });
    if (completedGoals >= 1) badges.push({ icon: "🎯", label: "First win", desc: "Completed a goal" });
    if (completedGoals >= 5) badges.push({ icon: "🏆", label: "5 wins", desc: "Completed 5 goals" });
    if (bestEverStreak >= 3) badges.push({ icon: "🔥", label: "3-day streak", desc: "3 days in a row" });
    if (bestEverStreak >= 7) badges.push({ icon: "🔥🔥", label: "Week streak", desc: "7 days in a row" });
    if (bestEverStreak >= 30) badges.push({ icon: "🔥🔥🔥", label: "Month streak", desc: "30 days in a row" });
    if (activeGoals >= 3) badges.push({ icon: "⚡", label: "3 active", desc: "3 goals active at once" });
    if (state.goals.length >= 5) badges.push({ icon: "🗂", label: "5 goals", desc: "Created 5 goals" });

    if (!badges.length) return `<div class="card"><h3 class="h">Badges</h3><p class="hint">Log your first goal to earn a badge.</p></div>`;
    return `<div class="card"><h3 class="h">Badges (${badges.length})</h3>
      <div class="badge-grid">${badges.map((b) => `<div class="badge"><div class="badge-icon">${b.icon}</div><div class="badge-label">${esc(b.label)}</div><div class="badge-desc">${esc(b.desc)}</div></div>`).join("")}</div></div>`;
  }
  function render() {
    const ym = selectedMonth();
    const options = monthOptions().map((m) => `<option value="${m}" ${m === ym ? "selected" : ""}>${monthLabel(m)}</option>`).join("");

    const friendsSection = (window.Cloud && Cloud.state && Cloud.state().signedIn)
      ? `<div class="card"><h3 class="h">Global &amp; friends tracking</h3>
          <p class="hint">Sign in is active. Friends, side-by-side goals, and shared boards arrive in Phase 3/4. For now this section shows your own global totals above.</p>
          ${window.Friends && typeof window.Friends.sharedSummaryHtml === "function" ? window.Friends.sharedSummaryHtml() : ""}</div>`
      : `<div class="card"><h3 class="h">Global &amp; friends tracking</h3>
          <p class="hint">Sign in to sync your data and, in the next phase, compare progress with friends side by side.</p></div>`;

    return `<div class="ins-extra">
      <div class="card" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <h3 class="h" style="margin:0;flex:1">Insights period</h3>
        <select id="insMonth" onchange="window.InsightsExtra.setMonth(this.value)" style="padding:8px 12px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--text);font-weight:600">${options}</select>
        <button class="btn-ghost small" type="button" onclick="window.InsightsExtra.exportCsv()">Export CSV</button>
      </div>
      ${weeklySummaryHtml()}
      ${monthlySummaryHtml(ym)}
      ${yearlySummaryHtml()}
      ${badgesHtml()}
      ${friendsSection}
    </div>`;
  }

  // Wrap app.js's renderInsights.
  const orig = (typeof renderInsights === "function") ? renderInsights : function () { return ""; };
  window.renderInsights = function () {
    let base = "";
    try { base = orig() || ""; } catch (e) { base = ""; }
    try { return base + render(); } catch (e) { console.error("InsightsExtra render failed", e); return base; }
  };

  // Inject minimal CSS once.
  (function injectCss() {
    if (document.getElementById("insights-extra-css")) return;
    const st = document.createElement("style");
    st.id = "insights-extra-css";
    st.textContent = `
      .ins-table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 10px; }
      .ins-table th, .ins-table td { padding: 6px 8px; border-bottom: 1px solid var(--line); text-align: left; }
      .ins-table th { color: var(--muted); font-weight: 700; font-size: 11.5px; text-transform: uppercase; letter-spacing: .3px; }
      .ymbars { display: flex; align-items: flex-end; gap: 4px; height: 70px; margin-top: 8px; }
      .ymb { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; height: 100%; justify-content: flex-end; }
      .ymb i { width: 100%; background: var(--brand); border-radius: 4px 4px 0 0; min-height: 2px; display: block; }
      .ymb span { font-size: 10px; color: var(--muted); }
    `;
    document.head.appendChild(st);
  })();
})();
