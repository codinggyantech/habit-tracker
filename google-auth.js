/* Google sign-in via Google Identity Services (GIS).
 *
 * No Supabase dependency. Identity (access token + profile) is stored in
 * localStorage under `habitTracker.google.token`.
 */
(function () {
  "use strict";

  const GIS_URL = "https://accounts.google.com/gsi/client";
  const TOKEN_KEY = "habitTracker.google.token";
  const CLIENT_ID_KEY = "habitTracker.google.clientId";
  const SCOPES = "openid email profile https://www.googleapis.com/auth/spreadsheets";
  const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";

  const root = (typeof window !== "undefined") ? window : (typeof globalThis !== "undefined" ? globalThis : this);

  const lsGet = (k) => { try { return root.localStorage ? root.localStorage.getItem(k) : null; } catch (e) { return null; } };
  const lsSet = (k, v) => { try { if (root.localStorage) root.localStorage.setItem(k, v); } catch (e) { /* ignore */ } };
  const lsDel = (k) => { try { if (root.localStorage) root.localStorage.removeItem(k); } catch (e) { /* ignore */ } };

  function emptyState() { return { token: "", tokenExpires: 0, email: "", name: "", picture: "" }; }

  function normalizeStored(o) {
    if (!o || typeof o !== "object") return emptyState();
    const token = o.token || o.access_token || o.accessToken || "";
    let expires = o.tokenExpires || o.expires || o.expiry || o.expires_at || o.expiresAt || 0;
    if (expires && Number(expires) < 1e12) expires = Number(expires) * 1000;
    else expires = Number(expires) || 0;
    return {
      token: String(token || ""),
      tokenExpires: expires,
      email: o.email || o.email_address || "",
      name: o.name || o.full_name || "",
      picture: o.picture || o.picture_url || ""
    };
  }

  function loadStored() {
    const raw = lsGet(TOKEN_KEY);
    if (raw == null) return emptyState();
    try {
      const o = JSON.parse(raw);
      if (o && typeof o === "object") return normalizeStored(o);
    } catch (e) { /* fall through */ }
    return { token: String(raw), tokenExpires: 0, email: "", name: "", picture: "" };
  }

  function saveStored(d) {
    const o = {
      token: d.token,
      access_token: d.token,
      tokenExpires: d.tokenExpires,
      expires: d.tokenExpires,
      expires_at: d.tokenExpires,
      expiresAt: d.tokenExpires,
      email: d.email,
      name: d.name,
      picture: d.picture,
      scope: SCOPES
    };
    try { lsSet(TOKEN_KEY, JSON.stringify(o)); } catch (e) { /* ignore */ }
  }

  let current = loadStored();
  let clientId = "";
  let tokenClient = null;
  const listeners = [];

  function readClientId() {
    if (clientId) return clientId;
    try {
      const saved = lsGet(CLIENT_ID_KEY);
      if (saved && String(saved).trim()) clientId = String(saved).trim();
    } catch (e) {}
    try {
      if (!clientId && root.GOOGLE_CLIENT_ID) clientId = String(root.GOOGLE_CLIENT_ID);
    } catch (e) {}
    try {
      const cfg = root.HABIT_CONFIG || root.HABIT || {};
      if (!clientId) clientId = String(cfg.GOOGLE_CLIENT_ID || cfg.googleClientId || cfg.google_client_id || "");
    } catch (e) {}
    return clientId;
  }

  function gisLoaded() {
    try {
      return !!(root.google && root.google.accounts && root.google.accounts.oauth2 &&
        typeof root.google.accounts.oauth2.initTokenClient === "function");
    } catch (e) {
      return false;
    }
  }

  function parseJwt(t) {
    try {
      const parts = String(t).split(".");
      if (parts.length < 2) return {};
      let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      let json = "";
      if (typeof atob === "function") {
        json = atob(b64);
      } else if (typeof Buffer !== "undefined") {
        json = Buffer.from(b64, "base64").toString("binary");
      } else {
        return {};
      }
      try { json = decodeURIComponent(escape(json)); } catch (e) { /* keep */ }
      return JSON.parse(json);
    } catch (e) {
      return {};
    }
  }

  function isValid(d) {
    return !!(d && d.token && d.tokenExpires && Number(d.tokenExpires) > Date.now());
  }

  function state() {
    return {
      signedIn: !!(current.token || current.email),
      email: current.email || "",
      name: current.name || "",
      picture: current.picture || "",
      token: current.token || null,
      tokenExpires: current.tokenExpires || null
    };
  }

  function notifyAuth() {
    const s = state();
    listeners.slice().forEach((cb) => {
      try { cb(s); } catch (e) { /* ignore listener errors */ }
    });
  }

  async function handleTokenResponse(resp) {
    resp = resp || {};
    if (resp.error) {
      try { console.warn("Google auth error:", resp.error); } catch (e) {}
      return;
    }
    const token = resp.access_token || resp.token || resp.accessToken || "";
    if (!token) return;

    const expiresIn = Number(resp.expires_in || resp.expiresIn || 3600);
    const expiresAt = Date.now() + (isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000;

    let email = resp.email || resp.email_address || "";
    let name = resp.name || resp.full_name || "";
    let picture = resp.picture || resp.picture_url || "";

    if (resp.profile && typeof resp.profile === "object") {
      email = email || resp.profile.email || "";
      name = name || resp.profile.name || "";
      picture = picture || resp.profile.picture || "";
    }

    if ((!email || !name || !picture) && resp.id_token) {
      const payload = parseJwt(resp.id_token);
      email = email || payload.email || "";
      name = name || payload.name || payload.given_name || "";
      picture = picture || payload.picture || "";
    }

    current = { token: String(token), tokenExpires: expiresAt, email, name, picture };
    saveStored(current);
    notifyAuth();

    if ((!current.email || !current.name || !current.picture) && typeof fetch === "function") {
      try {
        const r = await fetch(USERINFO_URL, { headers: { Authorization: "Bearer " + token } });
        if (r && r.ok) {
          const j = await r.json();
          if (j) {
            current = {
              token: current.token,
              tokenExpires: current.tokenExpires,
              email: current.email || j.email || "",
              name: current.name || j.name || "",
              picture: current.picture || j.picture || ""
            };
            saveStored(current);
            notifyAuth();
          }
        }
      } catch (e) { /* ignore network errors */ }
    }
  }

  function ensureTokenClient() {
    if (tokenClient) return tokenClient;
    readClientId();
    if (!gisLoaded()) return null;
    try {
      tokenClient = root.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES,
        callback: handleTokenResponse
      });
    } catch (e) {
      tokenClient = null;
    }
    return tokenClient;
  }

  function loadGis() {
    return new Promise((resolve) => {
      if (gisLoaded()) { resolve(true); return; }
      const doc = root.document;
      if (!doc || typeof doc.createElement !== "function") { resolve(false); return; }

      try {
        const existing = (typeof doc.querySelector === "function")
          ? doc.querySelector('script[src="' + GIS_URL + '"]')
          : null;
        if (existing) {
          let tries = 0;
          const iv = setInterval(() => {
            tries++;
            if (gisLoaded()) { clearInterval(iv); resolve(true); }
            else if (tries > 40) { clearInterval(iv); resolve(false); }
          }, 50);
          return;
        }
      } catch (e) { /* ignore */ }

      let script = null;
      try { script = doc.createElement("script"); } catch (e) { resolve(false); return; }
      if (!script) { resolve(false); return; }
      script.src = GIS_URL;
      script.async = true;
      script.defer = true;
      let done = false;
      const finish = (ok) => { if (done) return; done = true; resolve(!!ok); };
      try { script.onload = () => finish(true); } catch (e) {}
      try { script.onerror = () => finish(false); } catch (e) {}
      try {
        const parent = doc.head || doc.body || doc.documentElement;
        if (parent && typeof parent.appendChild === "function") parent.appendChild(script);
        else finish(false);
      } catch (e) { finish(false); }
      setTimeout(() => { if (!gisLoaded()) finish(false); else finish(true); }, 8000);
    });
  }

  function init(clientIdArg) {
    if (typeof clientIdArg === "string" && clientIdArg.trim()) clientId = clientIdArg.trim();
    readClientId();

    if (gisLoaded()) {
      ensureTokenClient();
      setupButton();
      return;
    }

    loadGis().then(() => {
      ensureTokenClient();
      setupButton();
    }).catch(() => { /* offline: no crash */ });

    setTimeout(() => {
      if (!tokenClient) {
        ensureTokenClient();
        setupButton();
      }
    }, 300);
    setTimeout(() => {
      if (!tokenClient) {
        ensureTokenClient();
        setupButton();
      }
    }, 1200);
  }

  // Save an OAuth Client ID entered in the UI and rebuild the token client.
  // This lets sign-in work even when config.js was deployed with empty values.
  function setClientId(id) {
    const v = String(id || "").trim();
    if (!v) return false;
    clientId = v;
    tokenClient = null;
    try { lsSet(CLIENT_ID_KEY, v); } catch (e) { /* ignore */ }
    init(v);
    return true;
  }

  function clientIdValue() { return readClientId(); }

  function signIn() {
    readClientId();
    let tc = tokenClient || ensureTokenClient();
    if (!tc) {
      loadGis().then(() => {
        tc = ensureTokenClient();
        if (tc && typeof tc.requestAccessToken === "function") {
          try { tc.requestAccessToken(); } catch (e) { /* ignore */ }
        }
      }).catch(() => { /* ignore */ });
      return;
    }
    if (typeof tc.requestAccessToken === "function") {
      try { tc.requestAccessToken(); } catch (e) { /* ignore */ }
    }
  }

  function signOut() {
    current = emptyState();
    lsDel(TOKEN_KEY);
    notifyAuth();
    setupButton();
  }

  function getToken() {
    if (isValid(current)) return current.token;
    if (!current.token) return null;
    const tc = tokenClient || ensureTokenClient();
    if (tc && typeof tc.requestAccessToken === "function") {
      try { tc.requestAccessToken({ prompt: "" }); } catch (e) { /* ignore */ }
    }
    if (isValid(current)) return current.token;
    return null;
  }

  function onAuth(cb) {
    if (typeof cb !== "function") return function () {};
    listeners.push(cb);
    return function unsubscribe() {
      const i = listeners.indexOf(cb);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function setupButton() {
    const doc = root.document;
    if (!doc || typeof doc.getElementById !== "function") return;
    let container = null;
    try { container = doc.getElementById("googleSignInBtn"); } catch (e) { return; }
    if (!container) return;
    try {
      if (typeof container.innerHTML !== "undefined") {
        container.innerHTML = '<button type="button" class="google-sign-in-btn">Sign in with Google</button>';
      }
    } catch (e) { /* ignore */ }
    let btn = null;
    try {
      if (typeof container.querySelector === "function") btn = container.querySelector("button");
    } catch (e) { /* ignore */ }
    if (!btn) btn = container;
    if (btn && !btn.__googleAuthBound) {
      try { if (typeof btn.addEventListener === "function") btn.addEventListener("click", signIn); } catch (e) { /* ignore */ }
      try { btn.__googleAuthBound = true; } catch (e) { /* ignore */ }
    }
  }

  // Attempt to render a default button if the container already exists at load.
  try { setupButton(); } catch (e) { /* ignore */ }

  root.GoogleAuth = {
    init: init,
    setClientId: setClientId,
    clientId: clientIdValue,
    signIn: signIn,
    signOut: signOut,
    state: state,
    getToken: getToken,
    onAuth: onAuth
  };
})();