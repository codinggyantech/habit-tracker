/* User registry — one row per Google account in the shared sheet.
 *
 * Identity on a device comes from GoogleAuth (email). On first sign-in the app
 * creates a stable user ID (u-xxxx), writes it to the `Users` tab of the shared
 * sheet, and reuses it on later visits. Personal data is pushed to tabs named
 * per user (Goals_u..., Logs_u..., Tasks_u..., Summary_u...) so two people
 * editing the same spreadsheet never overwrite each other's goals.
 *
 *   Users : user_id, email, name, created_at
 */
(function () {
  "use strict";

  const TAB = "Users";
  const HEADERS = ["user_id", "email", "name", "created_at"];
  const ID_KEY = "habitTracker.userId";
  const BASE = "https://sheets.googleapis.com/v4/spreadsheets";

  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

  let uid = String(lsGet(ID_KEY) || "").trim();
  let email = "";
  let displayName = "";
  let rows = [];
  let lastError = "";
  let initDone = false;

  function auth() { return (typeof window !== "undefined" && window.GoogleAuth) ? window.GoogleAuth : null; }

  function profile() {
    const ga = auth();
    if (!ga || !ga.state) return { email: "", name: "" };
    const s = ga.state();
    return { email: String(s.email || "").trim(), name: String(s.name || "").trim() };
  }

  async function token() {
    const ga = auth();
    if (!ga || !ga.getToken) return null;
    try { return await Promise.resolve(ga.getToken()); } catch (e) { return null; }
  }

  function sheetId() {
    const ss = (typeof window !== "undefined" && window.SheetsSync) ? window.SheetsSync : null;
    return (ss && ss.getSheetId) ? ss.getSheetId() : "";
  }

  async function api(url, options) {
    const res = await fetch(url, options);
    if (!res || !res.ok) {
      let text = "";
      try { if (res && res.text) text = await res.text(); } catch (e) {}
      throw new Error(text || ("Request failed (" + (res ? res.status : "?") + ")"));
    }
    return res;
  }

  function parse(data) {
    if (!data || !Array.isArray(data.values) || data.values.length < 2) return [];
    const headers = data.values[0];
    return data.values.slice(1).map((r) => {
      const o = {};
      headers.forEach((h, i) => { o[h] = (r[i] !== undefined ? r[i] : ""); });
      return o;
    });
  }

  async function getRows(sid, t) {
    const url = BASE + "/" + encodeURIComponent(sid) + "/values/" + encodeURIComponent(TAB);
    const res = await api(url, { headers: { Authorization: "Bearer " + t } });
    return parse(await res.json());
  }

  async function ensureTab(sid, t) {
    const metaUrl = BASE + "/" + encodeURIComponent(sid) + "?fields=sheets.properties.title";
    const res = await api(metaUrl, { headers: { Authorization: "Bearer " + t } });
    const data = await res.json();
    const existing = (data.sheets || []).map((s) => s.properties && s.properties.title);
    if (existing.indexOf(TAB) !== -1) return;
    try {
      await api(BASE + "/" + encodeURIComponent(sid) + ":batchUpdate", {
        method: "POST",
        headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
        body: JSON.stringify({ requests: [{ addSheet: { properties: { title: TAB } } }] }),
      });
    } catch (e) { /* someone else created it at the same time */ }
    try {
      await api(BASE + "/" + encodeURIComponent(sid) + "/values/" + encodeURIComponent(TAB) + "!A1?valueInputOption=USER_ENTERED", {
        method: "PUT",
        headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
        body: JSON.stringify({ values: [HEADERS] }),
      });
    } catch (e) { /* header write is best-effort */ }
  }

  function newId() {
    return "u-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  /** Register the signed-in Google account in the Users tab. Safe to call often. */
  async function ensure() {
    const p = profile();
    if (!p.email) { lastError = "Sign in with Google first"; return me(); }
    email = p.email.toLowerCase();
    displayName = p.name;

    const sid = sheetId();
    const t = await token();
    if (!sid || !t) { lastError = "Set a Sheet ID and sign in"; return me(); }

    try {
      await ensureTab(sid, t);
      rows = await getRows(sid, t);
      let found = rows.find((r) => String(r.email || "").toLowerCase() === email);
      if (!found && uid) found = rows.find((r) => String(r.user_id || "") === uid);
      if (found && found.user_id) {
        uid = String(found.user_id);
      } else {
        uid = uid || newId();
        const now = new Date().toISOString();
        const ok = await api(BASE + "/" + encodeURIComponent(sid) + "/values/" + encodeURIComponent(TAB) + ":append?valueInputOption=USER_ENTERED", {
          method: "POST",
          headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
          body: JSON.stringify({ values: [[uid, email, displayName, now]] }),
        });
        if (ok) rows.push({ user_id: uid, email: email, name: displayName, created_at: now });
      }
      lsSet(ID_KEY, uid);
      lastError = "";
    } catch (e) {
      lastError = (e && e.message) ? e.message : String(e);
      // Still keep a local ID so personal tabs stay stable while offline.
      if (!uid) uid = newId();
      lsSet(ID_KEY, uid);
    }
    return me();
  }

  function me() {
    return { id: uid, email: email || profile().email, name: displayName || profile().name };
  }

  function idFor(mail) {
    const e = String(mail || "").toLowerCase();
    const found = rows.find((r) => String(r.email || "").toLowerCase() === e);
    return found ? String(found.user_id || "") : "";
  }

  /** Namespaced personal tab, e.g. Goals_u1a2b3c4. Falls back to the legacy tab. */
  function personalTab(base) {
    const id = (me().id || "").replace(/[^A-Za-z0-9_]/g, "");
    return id ? base + "_" + id : base;
  }

  function init() {
    uid = String(lsGet(ID_KEY) || "").trim();
    const p = profile();
    email = p.email.toLowerCase();
    displayName = p.name;
    if (initDone) { if (p.email) ensure().catch(() => {}); return; }
    initDone = true;
    const ga = auth();
    if (ga && ga.onAuth) {
      ga.onAuth((s) => {
        if (s && s.signedIn) {
          email = String(s.email || "").toLowerCase();
          displayName = s.name || "";
          ensure().catch(() => {});
        } else {
          email = "";
          displayName = "";
          rows = [];
        }
      });
    }
    if (p.email) ensure().catch(() => {});
  }

  window.Users = {
    init: init,
    ensure: ensure,
    me: me,
    all: () => rows.slice(),
    idFor: idFor,
    personalTab: personalTab,
    state: () => ({ id: uid, email: email, name: displayName, users: rows.length, error: lastError }),
  };

  init();
})();
