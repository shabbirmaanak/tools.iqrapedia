// Service worker for the Abjad calculator's offline install.
// Scope is set to /abjad at registration time (see abjad.html); this file
// is served from a top-level path only so that scope is allowed at all.
//
// Strategy: cache-first for the page's own assets (so it opens instantly
// offline), falling back to the network, and a background "update the
// cache" fetch so the next offline run has whatever last loaded online.
const CACHE_NAME = "abjad-cache-v1";
const CORE_ASSETS = [
  "/abjad",
  "/static/js/abjad.js",
  "/static/abjad-manifest.webmanifest",
  "/static/img/abjad-icon-192.png",
  "/static/img/abjad-icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Only handle this tool's own page and assets; leave every other path
  // (other tools, the API, Google Fonts) to the network as normal.
  if (!(url.pathname === "/abjad" || CORE_ASSETS.includes(url.pathname))) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) caches.open(CACHE_NAME).then((cache) => cache.put(req, res.clone()));
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
