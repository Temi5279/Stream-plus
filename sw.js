/* WatchStream Plus — Lightweight Offline Service Worker */

const CACHE_NAME = "watchstream-plus-v3";

const APP_SHELL_ASSETS = [
  "/",
  "/index.html",
  "/404.html",
  "/box-office/",
  "/library/",
  "/watch/",
  "/auth/",
  "/privacy/",
  "/terms/",
  "/cookies/",
  "/refunds/",
  "/legal/",
  "/css/style.css",
  "/js/config.js",
  "/js/guard.js",
  "/js/auth.js",
  "/js/db.js",
  "/js/player.js",
  "/js/ui.js",
  "/manifest.json",
  "/assets/favicon.svg",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/icons/apple-touch-icon.png",
  "/assets/images/nocturne-for-two.jpg",
  "/assets/images/salt-and-glass.jpg",
  "/assets/images/the-quiet-architect.jpg",
  "/assets/images/harbor-echoes.jpg",
  "/assets/images/meridian-zero.jpg",
  "/assets/images/the-velvet-rehearsal.jpg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          APP_SHELL_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: "reload" }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Only cache safe GET requests on the same origin; never intercept video range or Supabase calls.
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // HTML navigations: network-first with offline cache fallback.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return (
            (await caches.match("/index.html")) ||
            (await caches.match("/")) ||
            new Response("Offline", { status: 503, statusText: "Offline" })
          );
        })
    );
    return;
  }

  // Same-origin static assets: cache-first with background refresh.
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
