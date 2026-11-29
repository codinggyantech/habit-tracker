// Network-first service worker: always tries fresh files, falls back to cache when offline.
const CACHE = "habit-tracker-v8";
const FILES = ["./", "index.html", "style.css", "app.js", "boards.js", "cloud.js", "config.js", "google-auth.js", "users.js", "sheets-sync.js", "friends.js", "reminders.js", "insights-extra.js", "xlsx.js", "plans/builtin-plan.js", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
