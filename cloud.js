/* Cloud sync and authentication (Supabase).
 *
 * The app always works from local state. When someone signs in, this file
 * mirrors that state to Supabase:
 *
 *   - every save marks the state dirty and schedules a push (debounced)
 *   - sign-in pulls the cloud copy, then asks what to do if both copies have data
 *   - coming back online or back to the tab retries / refreshes
 *
 * Guest mode is untouched: with no config, or while signed out, nothing leaves
 * the browser. Requires config.js and the supabase-js CDN script (see index.html).
 */
(function () {
  "use strict";

  const CFG = window.HABIT_CONFIG || {};
  const URL = String(CFG.SUPABASE_URL || "").trim();
  const KEY = String(CFG.SUPABASE_ANON_KEY || "").trim();
  const DIRTY_KEY = "habitTracker.cloud.dirty";
  const SYNCED_KEY = "habitTracker.cloud.syncedAt";
  const PUSH_DELAY = 1200;
  const PULL_THROTTLE = 60000;

  let client = null;
  let session = null;
  let pushTimer = null;
  let syncing = false;
  let pendingPush = false;
  let lastError = "";
  let lastPullAt = 0;
  let bootstrappedFor = "";

  // ------------------------------------------------------------ small helpers
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage full */ } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } };

  function isDirty() { return lsGet(DIRTY_KEY) === "1"; }
  function setDirty() { lsSet(DIRTY_KEY, "1"); }
  function markClean(at) {
    lsDel(DIRTY_KEY);
    if (at) lsSet(SYNCED_KEY, String(at));
  }
  function lastSyncedAt() { return lsGet(SYNCED_KEY) || ""; }

  function configured() {
    return !!(URL && KEY && window.supabase && typeof window.supabase.createClient === "function");
  }
  function isSignedIn() { return !!session; }
  function userEmail() { return (session && session.user && session.user.email) || ""; }
  function userName() {
    const u = (session && session.user) || {};
    const m = u.user_metadata || {};
    return m.full_name || m.name || (u.email ? u.email.split("@")[0] : "");
  }

  function appPayload() {
    // state is an app.js global; this runs only after the app has booted.
    return {
      categories: state.categories,
      goals: state.goals,
      logs: state.logs,
      boards: state.boards,
      tasks: state.tasks,
      settings: state.settings,
    };
  }

  function hasData(p) {
    if (!p) return false;
    const goals = Array.isArray(p.goals) ? p.goals.length : 0;
    const logs = Array.isArray(p.logs) ? p.logs.length : 0;
    const tasks = Array.isArray(p.tasks) ? p.tasks.length : 0;
    const boards = Array.isArray(p.boards) ? p.boards.filter((b) => b.id !== "inbox").length : 0;
    return goals > 0 || logs > 0 || tasks > 0 || boards > 0;
  }

  function redirectUrl() {
    return location.origin + location.pathname;
  }
  function canRedirect() {
    return location.protocol === "http:" || location.protocol === "https:";
  }

  function notify() {
    const btn = document.getElementById("accountBtn");
    if (btn) {
      const initial = userName().trim().charAt(0).toUpperCase();
      btn.textContent = session ? (initial || "👤") : "👤";
      btn.classList.toggle("signed-in", !!session);
      btn.title = session ? `${userName() || "Account"} · ${userEmail()}` : "Sign in to sync";
      btn.setAttribute("aria-label", btn.title);
    }
    if (window.CloudUI && typeof window.CloudUI.refresh === "function") window.CloudUI.refresh();
  }

  function fail(err) {
    lastError = (err && (err.message || err.error_description || err.error)) || String(err || "Unknown error");
    console.warn("Cloud sync:", lastError);
    if (window.toast) window.toast("⚠ " + lastError);
    notify();
  }

  // ------------------------------------------------------------ auth
  function init() {
    if (!configured()) { notify(); return; }
    try {
      client = window.supabase.createClient(URL, KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
    } catch (e) {
      lastError = "Could not start cloud sync: " + (e && e.message ? e.message : e);
      notify();
      return;
    }

    client.auth.onAuthStateChange((event, s) => {
      const before = session && session.user ? session.user.id : "";
      session = s;
      const after = session && session.user ? session.user.id : "";
      if (after !== before) { lastError = ""; lastPullAt = 0; }
      notify();
      if (after && bootstrappedFor !== after) bootstrap();
      if (!after) bootstrappedFor = "";
    });

    client.auth.getSession().then(({ data }) => {
      session = (data && data.session) || null;
      notify();
      if (session && bootstrappedFor !== session.user.id) bootstrap();
    }).catch((e) => { lastError = e && e.message ? e.message : String(e); notify(); });
  }

  async function signInWithGoogle() {
    if (!configured()) { if (window.toast) window.toast("Add your Supabase URL and anon key to config.js first"); return; }
    if (!canRedirect()) { if (window.toast) window.toast("Sign-in needs the app served over http(s), not opened as a file"); return; }
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: redirectUrl() },
    });
    if (error) fail(error);
  }

  async function sendMagicLink(address) {
    if (!configured()) { if (window.toast) window.toast("Add your Supabase URL and anon key to config.js first"); return; }
    if (!canRedirect()) { if (window.toast) window.toast("Sign-in needs the app served over http(s), not opened as a file"); return; }
    if (!address || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) { if (window.toast) window.toast("Enter a valid email address"); return; }
    const { error } = await client.auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: redirectUrl() },
    });
    if (error) { fail(error); return; }
    if (window.toast) window.toast("Check your email for the sign-in link ✉️");
    notify();
  }

  async function signOut() {
    if (!client) return;
    const { error } = await client.auth.signOut();
    if (error) fail(error);
    session = null;
    bootstrappedFor = "";
    markClean("");
    notify();
    if (window.toast) window.toast("Signed out. This browser keeps its copy.");
  }

  // ------------------------------------------------------------ sync
  async function bootstrap() {
    if (!client || !session) return;
    const uid = session.user.id;
    if (bootstrappedFor === uid) return;
    bootstrappedFor = uid;
    syncing = true; notify();

    try {
      const { data, error } = await client.rpc("sync_pull");
      if (error) throw error;
      const remote = data || {};
      const remoteHasData = hasData(remote);
      const localHasData = hasData(appPayload());
      const dirty = isDirty();

      if (!remoteHasData) {
        if (localHasData) {
          // First sign-in on this device: let the user choose explicitly.
          if (window.CloudUI && window.CloudUI.uploadPrompt) window.CloudUI.uploadPrompt();
          else await pushNow({ silent: true });
        } else {
          markClean(remote.updatedAt || "");
        }
      } else if (dirty && localHasData) {
        if (window.CloudUI && window.CloudUI.conflict) window.CloudUI.conflict(remote);
        else await pushNow({ silent: true });
      } else {
        applyRemote(remote);
      }
    } catch (e) {
      bootstrappedFor = "";   // allow a retry
      fail(e);
    } finally {
      syncing = false; notify();
      if (pendingPush) { pendingPush = false; pushNow({ silent: true }); }
    }
  }

  function applyRemote(remote) {
    if (typeof window.applyCloudState !== "function") return;
    window.applyCloudState(remote);
    markClean(remote.updatedAt || "");
    lastError = "";
    notify();
    if (window.toast) window.toast("Cloud data loaded ☁️");
  }

  async function pushNow(opts = {}) {
    if (!client || !session) return;
    if (syncing) { pendingPush = true; return; }
    syncing = true; notify();
    try {
      const { data, error } = await client.rpc("sync_push", { payload: appPayload() });
      if (error) throw error;
      markClean(data || new Date().toISOString());
      lastError = "";
      if (!opts.silent && window.toast) window.toast("Synced to cloud ☁️");
    } catch (e) {
      setDirty();
      fail(e);
    } finally {
      syncing = false;
      notify();
      if (pendingPush) { pendingPush = false; pushNow({ silent: true }); }
    }
  }

  function schedulePush() {
    if (!session) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => pushNow({ silent: true }), PUSH_DELAY);
  }

  // Called by app.js save() after every change.
  function changed() {
    if (!session) return;
    setDirty();
    schedulePush();
    notify();
  }

  async function syncNow() {
    if (!session) { if (window.toast) window.toast("Sign in to sync"); return; }
    if (isDirty()) { await pushNow(); return; }
    await pullAndApply();
  }

  async function pullAndApply() {
    if (!client || !session || syncing) return;
    syncing = true; notify();
    try {
      const { data, error } = await client.rpc("sync_pull");
      if (error) throw error;
      const remote = data || {};
      if (hasData(remote)) applyRemote(remote);
      else { markClean(remote.updatedAt || ""); if (window.toast) window.toast("Nothing in the cloud yet"); }
      lastPullAt = Date.now();
    } catch (e) {
      fail(e);
    } finally {
      syncing = false; notify();
    }
  }

  // Pull other-device changes when the tab becomes visible again.
  function refreshIfClean() {
    if (!session || syncing || isDirty()) return;
    if (Date.now() - lastPullAt < PULL_THROTTLE) return;
    lastPullAt = Date.now();
    pullAndApply();
  }

  function retry() {
    if (!session) return;
    if (isDirty()) pushNow({ silent: true });
    else refreshIfClean();
  }

  function pushLocal() {
    return pushNow({ silent: false });
  }
  function useRemote() {
    return pullAndApply();
  }

  function stateSummary() {
    return {
      configured: configured(),
      signedIn: isSignedIn(),
      email: userEmail(),
      name: userName(),
      syncing,
      dirty: isDirty(),
      lastError,
      lastSyncedAt: lastSyncedAt(),
    };
  }

  window.Cloud = {
    init, changed, notify, state: stateSummary,
    signInWithGoogle, sendMagicLink, signOut,
    syncNow, pushLocal, useRemote, retry, refreshIfClean,
  };
})();
