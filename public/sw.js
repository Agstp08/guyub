// Guyub service worker v3 — network-first HTML/JS, old caches purged on activate
const C = "guyub-v3";
self.addEventListener("install", e => e.waitUntil(
  caches.open(C)
    .then(c => c.addAll(["/manifest.webmanifest", "/icon.svg"]))
    .then(() => self.skipWaiting())
));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== C).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // API: network-first, cache fallback for offline catalog
  if (u.pathname.startsWith("/api/")) {
    e.respondWith(fetch(e.request).then(r => {
      const cl = r.clone();
      caches.open(C).then(c => c.put(e.request, cl));
      return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  // HTML/JS/CSS and everything else: network-first so updates arrive immediately,
  // cache only as offline fallback.
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => {
    const cl = r.clone();
    caches.open(C).then(c => c.put(e.request, cl));
    return r;
  }).catch(() => caches.match(e.request).then(m => m || caches.match("/"))));
});
