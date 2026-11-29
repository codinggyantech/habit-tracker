/* Friends and shared goals — Google Sheets backend (no Supabase).
 *
 * Identity comes from GoogleAuth (email). Shared data lives in a Google Sheet
 * that all friends can edit (shared via Google's normal sharing). The app reads
 * and writes these tabs:
 *   Friends        : requester_email, addressee_email, status, created_at
 *   SharedGoals    : group_id, name, type, target, unit, days, start, owner_email, created_at
 *   Members        : group_id, user_email, role, joined_at
 *   Contributions  : group_id, user_email, date, amount, ts
 *
 * Each member still keeps their own personal goal instance locally; the shared
 * sheet only carries the group definition and each member's contributions so
 * friends can see who did what.
 */
(function () {
  "use strict";

  const SHEET_TABS = ["Friends", "SharedGoals", "Members", "Contributions"];
  const HEADERS = {
    Friends: ["requester_email", "addressee_email", "status", "created_at", "requester_id", "addressee_id"],
    SharedGoals: ["group_id", "name", "type", "target", "unit", "days", "start", "owner_email", "created_at", "owner_id"],
    Members: ["group_id", "user_email", "role", "joined_at", "user_id"],
    Contributions: ["group_id", "user_email", "date", "amount", "ts", "user_id"],
  };

  function email() { return (window.GoogleAuth && GoogleAuth.state) ? (GoogleAuth.state().email || "") : ""; }
  function myId() { return (window.Users && Users.me) ? (Users.me().id || "") : ""; }
  function idFor(mail) { return (window.Users && Users.idFor) ? Users.idFor(mail) : ""; }
  function name() { return (window.GoogleAuth && GoogleAuth.state) ? (GoogleAuth.state().name || "") : ""; }
  function signedIn() { return !!(window.GoogleAuth && GoogleAuth.state && GoogleAuth.state().signedIn); }
  function configured() { return !!(window.SheetsSync && SheetsSync.state && SheetsSync.state().sheetId); }
  function sheetId() { return (window.SheetsSync && SheetsSync.getSheetId) ? SheetsSync.getSheetId() : ""; }

  async function token() {
    if (!window.GoogleAuth || !GoogleAuth.getToken) return null;
    return await GoogleAuth.getToken();
  }

  async function sheetsGet(tab) {
    const id = sheetId();
    const t = await token();
    if (!id || !t) return [];
    const url = "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(id) + "/values/" + encodeURIComponent(tab);
    const res = await fetch(url, { headers: { Authorization: "Bearer " + t } });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.values) ? data.values : [];
  }

  async function sheetsAppend(tab, rows) {
    const id = sheetId();
    const t = await token();
    if (!id || !t || !rows.length) return false;
    const url = "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(id) + "/values/" + encodeURIComponent(tab) + ":append?valueInputOption=USER_ENTERED";
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
      body: JSON.stringify({ values: rows }),
    });
    return res.ok;
  }

  async function ensureTabs() {
    const id = sheetId();
    const t = await token();
    if (!id || !t) return;
    // Read spreadsheet metadata to see which tabs exist.
    const url = "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(id) + "?fields=sheets.properties.title";
    const res = await fetch(url, { headers: { Authorization: "Bearer " + t } });
    if (!res.ok) return;
    const data = await res.json();
    const existing = (data.sheets || []).map((s) => s.properties && s.properties.title);
    const missing = SHEET_TABS.filter((tab) => existing.indexOf(tab) === -1);
    if (!missing.length) return;
    // Add missing tabs via batchUpdate.
    const requests = missing.map((title) => ({ addSheet: { properties: { title: title } } }));
    await fetch("https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(id) + ":batchUpdate", {
      method: "POST",
      headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
      body: JSON.stringify({ requests: requests }),
    });
    // Write header rows. Extra user_id columns are appended so existing sheets
    // keep working; old rows simply have empty IDs and fall back to email.
    for (const tab of missing) {
      await sheetsAppend(tab, [HEADERS[tab]]);
    }
  }

  function parseRows(rows) {
    if (!rows || rows.length < 2) return [];
    const headers = rows[0];
    return rows.slice(1).map((r) => {
      const o = {};
      headers.forEach((h, i) => { o[h] = (r[i] !== undefined ? r[i] : ""); });
      return o;
    });
  }

  let _friends = [];
  let _groups = [];
  let _members = [];
  let _contribs = [];
  let _loading = false;
  let _error = "";

  async function refresh() {
    if (!signedIn() || !configured()) return;
    _loading = true;
    _error = "";
    try {
      if (window.Users && window.Users.ensure) await window.Users.ensure();
      await ensureTabs();
      const [f, g, m, c] = await Promise.all([
        sheetsGet("Friends"), sheetsGet("SharedGoals"), sheetsGet("Members"), sheetsGet("Contributions"),
      ]);
      _friends = parseRows(f);
      _groups = parseRows(g);
      _members = parseRows(m);
      _contribs = parseRows(c);
    } catch (e) {
      _error = (e && e.message) ? e.message : String(e);
    }
    _loading = false;
    if (window.render) window.render();
  }

  function myEmail() { return email().toLowerCase(); }

  function friendsOfMe() {
    const me = myEmail();
    return _friends
      .filter((f) => (f.status === "accepted") && (f.requester_email.toLowerCase() === me || f.addressee_email.toLowerCase() === me))
      .map((f) => (f.requester_email.toLowerCase() === me ? f.addressee_email : f.requester_email));
  }

  function pendingIncoming() {
    const me = myEmail();
    return _friends.filter((f) => f.status === "pending" && f.addressee_email.toLowerCase() === me);
  }

  function pendingOutgoing() {
    const me = myEmail();
    return _friends.filter((f) => f.status === "pending" && f.requester_email.toLowerCase() === me);
  }

  async function addFriend(friendEmail) {
    const me = myEmail();
    const fe = String(friendEmail || "").trim().toLowerCase();
    if (!fe || fe === me) { toast("Enter a friend's email"); return; }
    if (_friends.some((f) => (f.requester_email.toLowerCase() === me && f.addressee_email.toLowerCase() === fe) ||
        (f.requester_email.toLowerCase() === fe && f.addressee_email.toLowerCase() === me))) {
      toast("Already friends or request pending"); return;
    }
    const ok = await sheetsAppend("Friends", [[me, fe, "pending", new Date().toISOString(), myId(), idFor(fe)]]);
    if (ok) { toast("Friend request sent"); await refresh(); }
    else toast("Could not send request");
  }

  async function acceptFriend(requesterEmail) {
    // Rewrite the Friends tab is complex; instead append an "accepted" row and
    // leave the pending row. We handle duplicates by preferring accepted.
    const me = myEmail();
    const re = String(requesterEmail || "").trim().toLowerCase();
    const ok = await sheetsAppend("Friends", [[re, me, "accepted", new Date().toISOString(), idFor(re), myId()]]);
    if (ok) { toast("Friend added"); await refresh(); }
    else toast("Could not accept");
  }

  async function removeFriend(friendEmail) {
    // Append a "removed" marker row; readers filter it out.
    const me = myEmail();
    const fe = String(friendEmail || "").trim().toLowerCase();
    const ok = await sheetsAppend("Friends", [[me, fe, "removed", new Date().toISOString(), myId(), idFor(fe)]]);
    if (ok) { toast("Friend removed"); await refresh(); }
    else toast("Could not remove");
  }

  function isFriendActive(f) {
    // A friend pair is active unless a "removed" row exists after the latest accepted/pending.
    const me = myEmail();
    const a = (f.requester_email || "").toLowerCase();
    const b = (f.addressee_email || "").toLowerCase();
    const other = (a === me ? b : a);
    const rows = _friends.filter((r) => {
      const ra = (r.requester_email || "").toLowerCase();
      const rb = (r.addressee_email || "").toLowerCase();
      return (ra === me && rb === other) || (ra === other && rb === me);
    });
    if (!rows.length) return false;
    // latest by created_at
    rows.sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
    const last = rows[rows.length - 1];
    return last.status === "accepted";
  }

  function activeFriends() {
    const me = myEmail();
    const others = new Set();
    for (const f of _friends) {
      const a = (f.requester_email || "").toLowerCase();
      const b = (f.addressee_email || "").toLowerCase();
      if (a === me) others.add(b);
      if (b === me) others.add(a);
    }
    return [...others].filter((o) => {
      // active if any accepted row and no later removed
      const rows = _friends.filter((r) => {
        const ra = (r.requester_email || "").toLowerCase();
        const rb = (r.addressee_email || "").toLowerCase();
        return (ra === me && rb === o) || (ra === o && rb === me);
      }).sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
      if (!rows.length) return false;
      return rows[rows.length - 1].status === "accepted";
    });
  }

  async function createSharedGoal(payload) {
    const me = myEmail();
    const groupId = "g-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const now = new Date().toISOString();
    const ok1 = await sheetsAppend("SharedGoals", [[groupId, payload.name, payload.type, payload.target, payload.unit || "", payload.days, payload.start, me, now, myId()]]);
    const ok2 = await sheetsAppend("Members", [[groupId, me, "owner", now, myId()]]);
    if (ok1 && ok2) {
      // create local goal instance linked to group
      const g = (window.makeGoal ? makeGoal({ ...payload, group_id: groupId, vis: "public" }, CATEGORIES).goal : null);
      if (g) { g.group_id = groupId; state.goals.push(g); save(); }
      toast("Shared goal created");
      await refresh();
    } else {
      toast("Could not create shared goal");
    }
    return groupId;
  }

  async function joinSharedGoal(groupId) {
    const me = myEmail();
    const group = _groups.find((g) => g.group_id === groupId);
    if (!group) { toast("Shared goal not found"); return; }
    if (_members.some((m) => m.group_id === groupId && m.user_email.toLowerCase() === me)) {
      toast("Already a member"); return;
    }
    const now = new Date().toISOString();
    const ok = await sheetsAppend("Members", [[groupId, me, "editor", now, myId()]]);
    if (ok) {
      const g = (window.makeGoal ? makeGoal({
        name: group.name, type: group.type, target: Number(group.target), unit: group.unit,
        days: Number(group.days), start: group.start, group_id: groupId, vis: "public",
      }, CATEGORIES).goal : null);
      if (g) { g.group_id = groupId; state.goals.push(g); save(); }
      toast("Joined shared goal");
      await refresh();
    } else toast("Could not join");
  }

  async function logContribution(groupId, amount) {
    const me = myEmail();
    const ok = await sheetsAppend("Contributions", [[groupId, me, todayStr(), amount, Date.now(), myId()]]);
    if (ok) { toast("Contribution logged"); await refresh(); }
    else toast("Could not log contribution");
  }

  function groupMembers(groupId) {
    return _members.filter((m) => m.group_id === groupId);
  }

  function groupContributions(groupId) {
    return _contribs.filter((c) => c.group_id === groupId).slice().sort((a, b) =>
      String(a.date || "").localeCompare(String(b.date || "")) || Number(a.ts || 0) - Number(b.ts || 0)
    );
  }

  function memberProgress(groupId) {
    const group = _groups.find((g) => g.group_id === groupId);
    if (!group) return [];
    const members = groupMembers(groupId).slice().sort((a, b) => String(a.user_email || "").localeCompare(String(b.user_email || "")));
    const contribs = groupContributions(groupId);
    return members.map((m) => {
      const me = (m.user_email || "").toLowerCase();
      const mine = contribs.filter((c) => (c.user_email || "").toLowerCase() === me);
      const done = mine.reduce((a, c) => a + (Number(c.amount) || 0), 0);
      const last = mine.length ? mine.map((c) => c.date).sort().pop() : "";
      return { email: m.user_email, role: m.role, done: Math.round(done * 100) / 100, target: Number(group.target), last };
    });
  }

  async function inviteFriend() {
    // With Google Sheets backend, inviting = sharing the sheet URL.
    const id = sheetId();
    if (!id) { toast("Set a Google Sheet ID first (Backup tab)"); return; }
    const url = "https://docs.google.com/spreadsheets/d/" + id;
    const text = "Join my Habit Tracker shared goals: " + url;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try { await navigator.clipboard.writeText(url); toast("Sheet link copied — share it with a friend"); return; } catch (e) { /* fall through */ }
    }
    window.prompt("Share this link with a friend:", url);
  }

  function renderFriends() {
    // One sheet is used for everything: personal sync tabs + Friends,
    // SharedGoals, Members and Contributions. Show which account and sheet are
    // in use so it is always clear where everyone's data is going.
    const sheetLink = configured() ? "https://docs.google.com/spreadsheets/d/" + sheetId() : "";
    const accountCard = `<div class="card">
      <h3 class="h">Your account &amp; one shared sheet</h3>
      <div class="cloud-account"><div class="avatar">${esc((name() || "?").charAt(0).toUpperCase())}</div><div><b>${esc(name() || (signedIn() ? "Signed in" : "Not signed in"))}</b><div class="hint">${esc(email() || "Sign in with Google to see your account")}</div></div></div>
      <p class="hint">All tabs live in the same sheet: <code>${esc(sheetId() || "not set")}</code></p>
      <p class="hint">Your user ID: <code>${esc(myId() || "not registered yet")}</code> — stored in the <b>Users</b> tab. Your personal tabs are <code>Goals_${esc(myId() || "uid")}</code>, <code>Logs_${esc(myId() || "uid")}</code>, <code>Tasks_${esc(myId() || "uid")}</code> and <code>Summary_${esc(myId() || "uid")}</code>.</p>
      <p class="hint">Friends, SharedGoals, Members and Contributions are shared by group ID. Anyone you give Editor access can see and edit all tabs.</p>
      ${configured() ? `<div class="btn-row">${sheetLink ? `<a class="btn-ghost small" href="${esc(sheetLink)}" target="_blank" rel="noopener">Open sheet</a>` : ""}
        <button class="btn-ghost small" data-friends-act="invite">Copy invite link</button>
        <button class="btn-ghost small" data-friends-act="refresh">Refresh</button></div>` : ""}
    </div>`;

    if (!signedIn()) {
      return accountCard + `<div class="card empty"><div class="big">👥</div><h2>Sign in with Google</h2>
        <p>Sign in with the Google account that owns (or can edit) the shared sheet.</p>
        <div class="btn-row"><button class="btn-primary" data-act="g-signin">Sign in with Google</button></div></div>`;
    }
    if (!configured()) {
      return accountCard + `<div class="card empty"><div class="big">👥</div><h2>Set up the shared Google Sheet</h2>
        <p>Your goals, logs, tasks, friends and shared goals all live in one sheet you control.</p>
        <ol class="steps"><li>Create a Google Sheet with your Google account.</li><li>Share it with your friends (Editor access).</li><li>Paste the Sheet ID in <b>Backup → Google Sheet sync</b> (or set it as a deploy secret).</li><li>Come back here and tap <b>Refresh</b>.</li></ol>
        <div class="btn-row"><button class="btn-primary" data-act="sync-now">Open sync settings</button></div></div>`;
    }

    const me = myEmail();
    const friends = activeFriends().slice().sort((a, b) => String(a).localeCompare(String(b)));
    const incoming = pendingIncoming();
    const outgoing = pendingOutgoing();
    const shared = _groups.slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

    let html = accountCard;

    // Incoming requests
    if (incoming.length) {
      html += `<div class="card"><h3 class="h">Friend requests (${incoming.length})</h3>`;
      for (const f of incoming) {
        html += `<div class="friend-row"><div class="friend-name">${esc(f.requester_email)}</div>
          <div class="btn-row"><button class="btn-primary small" data-friends-act="accept" data-email="${esc(f.requester_email)}">Accept</button>
          <button class="btn-ghost small" data-friends-act="decline" data-email="${esc(f.requester_email)}">Decline</button></div></div>`;
      }
      html += `</div>`;
    }

    // Add friend + invite
    html += `<div class="card"><h3 class="h">Friends (${friends.length})</h3>
      <div class="btn-row"><button class="btn-primary small" data-friends-act="add">+ Add friend</button>
      <button class="btn-ghost small" data-friends-act="invite">Invite link</button>
      <button class="btn-ghost small" data-friends-act="refresh">Refresh</button></div>`;

    if (_loading) html += `<p class="hint">Loading…</p>`;
    if (_error) html += `<p class="hint" style="color:var(--bad)">${esc(_error)}</p>`;

    if (friends.length === 0 && !incoming.length) {
      html += `<p class="hint">No friends yet. Add one by email, or share an invite link.</p>`;
    } else {
      for (const fe of friends) {
        const theirGroups = shared.filter((g) => _members.some((m) => m.group_id === g.group_id && (m.user_email || "").toLowerCase() === fe.toLowerCase()));
        html += `<div class="friend-row"><div class="friend-name">👤 ${esc(fe)}</div>`;
        if (theirGroups.length) {
          html += `<div class="hint">${theirGroups.length} shared goal${theirGroups.length === 1 ? "" : "s"}</div>`;
        }
        html += `<div class="btn-row"><button class="btn-ghost small" data-friends-act="view" data-email="${esc(fe)}">View goals</button>
          <button class="btn-ghost small" data-friends-act="remove" data-email="${esc(fe)}">Remove</button></div></div>`;
      }
    }
    html += `</div>`;

    // Outgoing pending
    if (outgoing.length) {
      html += `<div class="card"><h3 class="h">Pending requests (${outgoing.length})</h3>`;
      for (const f of outgoing) {
        html += `<div class="friend-row"><div class="friend-name">${esc(f.addressee_email)}</div>
          <button class="btn-ghost small" data-friends-act="cancel" data-email="${esc(f.addressee_email)}">Cancel</button></div>`;
      }
      html += `</div>`;
    }

    // Shared goals
    html += `<div class="card"><h3 class="h">Shared goals (${shared.length})</h3>
      <div class="btn-row"><button class="btn-primary small" data-friends-act="create-shared">+ Create shared goal</button>
      <button class="btn-ghost small" data-friends-act="join-shared">Join a shared goal</button></div>`;
    if (!shared.length) {
      html += `<p class="hint">No shared goals yet. Create one and invite friends.</p>`;
    } else {
      for (const g of shared) {
        const members = groupMembers(g.group_id);
        const progress = memberProgress(g.group_id);
        const totalDone = progress.reduce((a, p) => a + p.done, 0);
        const totalTarget = progress.reduce((a, p) => a + p.target, 0);
        html += `<div class="shared-goal">
          <div class="shared-head"><b>${esc(g.name)}</b> <span class="chip">${esc(g.type)}</span></div>
          <div class="hint">${esc(g.target)} ${esc(g.unit)} · ${g.days} days · ${members.length} member${members.length === 1 ? "" : "s"}</div>
          <div class="shared-members">`;
        for (const p of progress) {
          const pct = p.target > 0 ? Math.min(100, Math.round((p.done / p.target) * 100)) : 0;
          html += `<div class="member-row">
            <div class="member-info"><span class="member-email">${esc(p.email)}</span>${p.last ? ` <span class="hint">last ${esc(p.last)}</span>` : ""}</div>
            <div class="bar dark" style="--c:var(--brand);margin:4px 0"><i style="width:${pct}%"></i></div>
            <div class="hint">${fmt(p.done)} / ${fmt(p.target)} (${pct}%)</div>
          </div>`;
        }
        html += `</div>
          <div class="hint" style="margin-top:6px">Combined: ${fmt(totalDone)} / ${fmt(totalTarget)}</div>
          <div class="btn-row">
            <button class="btn-ghost small" data-friends-act="log-contrib" data-group="${esc(g.group_id)}">Log my contribution</button>
            ${_members.some((m) => m.group_id === g.group_id && m.user_email.toLowerCase() === me && m.role === "owner")
              ? `<button class="btn-ghost small" data-friends-act="delete-shared" data-group="${esc(g.group_id)}">Delete</button>` : ""}
          </div>
        </div>`;
      }
    }
    html += `</div>`;

    return html;
  }

  // ---- event wiring (delegated) ----
  document.addEventListener("click", async (e) => {
    const el = e.target && typeof e.target.closest === "function" ? e.target.closest("[data-friends-act]") : null;
    if (!el) return;
    const act = el.dataset.friendsAct;
    const emailVal = el.dataset.email;
    const group = el.dataset.group;
    try {
      if (act === "refresh") { await refresh(); }
      else if (act === "add") {
        const val = window.prompt("Friend's email:");
        if (val) await addFriend(val);
      } else if (act === "invite") {
        await inviteFriend();
      } else if (act === "accept") {
        await acceptFriend(emailVal);
      } else if (act === "decline" || act === "cancel") {
        // append a removed marker
        const me = myEmail();
        const other = String(emailVal || "").toLowerCase();
        await sheetsAppend("Friends", [[me, other, "removed", new Date().toISOString(), myId(), idFor(other)]]);
        toast("Removed"); await refresh();
      } else if (act === "remove") {
        const me = myEmail();
        const other = String(emailVal || "").toLowerCase();
        await sheetsAppend("Friends", [[me, other, "removed", new Date().toISOString(), myId(), idFor(other)]]);
        toast("Friend removed"); await refresh();
      } else if (act === "view") {
        const fe = emailVal;
        const theirGroups = _groups.filter((g) => _members.some((m) => m.group_id === g.group_id && (m.user_email || "").toLowerCase() === fe.toLowerCase()));
        let body = `<h2 style="margin:6px 0 0">👤 ${esc(fe)}</h2>`;
        if (!theirGroups.length) body += `<p class="hint">No shared goals with this friend yet.</p>`;
        else {
          body += `<p class="hint">${theirGroups.length} shared goal${theirGroups.length === 1 ? "" : "s"}</p>`;
          for (const g of theirGroups) {
            const progress = memberProgress(g.group_id);
            const p = progress.find((x) => (x.email || "").toLowerCase() === fe.toLowerCase());
            if (p) {
              const pct = p.target > 0 ? Math.min(100, Math.round((p.done / p.target) * 100)) : 0;
              body += `<div class="card"><b>${esc(g.name)}</b><div class="bar dark" style="--c:var(--brand);margin:6px 0"><i style="width:${pct}%"></i></div><div class="hint">${fmt(p.done)} / ${fmt(p.target)} (${pct}%)</div></div>`;
            }
          }
        }
        openSheet(body + `<div class="btn-row"><button class="btn-ghost" data-act="close">Close</button></div>`);
      } else if (act === "create-shared") {
        const nameVal = window.prompt("Shared goal name:");
        if (!nameVal) return;
        const typeVal = window.prompt("Type: daily / times / total", "total") || "total";
        const targetVal = typeVal === "daily" ? 0 : Number(window.prompt("Target:", "100")) || 100;
        const unitVal = typeVal === "daily" ? "" : (window.prompt("Unit:", "reps") || "");
        const daysVal = Number(window.prompt("Days:", "30")) || 30;
        const startVal = todayStr();
        await createSharedGoal({ name: nameVal, type: typeVal, target: targetVal, unit: unitVal, days: daysVal, start: startVal });
      } else if (act === "join-shared") {
        const gid = window.prompt("Shared goal ID:");
        if (gid) await joinSharedGoal(gid.trim());
      } else if (act === "log-contrib") {
        const amt = Number(window.prompt("Your contribution amount:"));
        if (amt > 0) await logContribution(group, amt);
      } else if (act === "delete-shared") {
        if (!confirm("Delete this shared goal for everyone?")) return;
        // remove group + members + contributions rows is complex; just mark by removing from local view
        toast("Shared goal deletion is not yet supported");
      }
    } catch (err) {
      toast("⚠ " + (err && err.message ? err.message : err));
    }
  });

  // Redefine the global renderFriends so the Friends tab uses this implementation.
  window.renderFriends = renderFriends;
  window.Friends = {
    render: renderFriends,
    refresh: refresh,
    state: () => ({ friends: activeFriends(), groups: _groups, loading: _loading, error: _error }),
  };

  // Auto-refresh when the tab becomes visible.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && signedIn() && configured()) refresh();
  });

  // Init: refresh if already signed in with a sheet.
  setTimeout(() => { if (signedIn() && configured()) refresh(); }, 1500);
})();
