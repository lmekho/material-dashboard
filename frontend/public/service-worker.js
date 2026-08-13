// Mekho — minimal service worker.
// Purpose: register the app as an installable PWA (a fetch handler is required
// by browsers to enable the "Install app" prompt) and cache the app shell so
// the icon works instantly on cold start. Network is the source of truth for
// everything else — we never cache API responses.

const APP_SHELL = ["/", "/index.html", "/manifest.json", "/icon-192.png", "/icon-512.png"];
const CACHE = "mekho-shell-v1";

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP_SHELL).catch(() => {})));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Never touch API, WebSocket, or third-party requests
  if (url.pathname.startsWith("/api") || e.request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;
  // Cache-first for shell files, network-first for everything else
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const net = fetch(e.request)
        .then((resp) => {
          if (resp && resp.status === 200 && APP_SHELL.includes(url.pathname)) {
            const clone = resp.clone();
            caches.open(CACHE).then((c) => c.put(e.request, clone));
          }
          return resp;
        })
        .catch(() => cached);
      return cached || net;
    })
  );
});
