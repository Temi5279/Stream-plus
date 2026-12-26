/* WatchStream Plus — Offline Service Worker (Network-First for HTML/CSS/JS) */

const CACHE_NAME = "watchstream-plus-v28";

const APP_SHELL_ASSETS = [
  "/",
  "/index.html",
  "/404.html",
  "/search/",
  "/box-office/",
  "/library/",
  "/account/",
  "/watch/",
  "/auth/",
  "/about/",
  "/contact/",
  "/privacy/",
  "/terms/",
  "/cookies/",
  "/refunds/",
  "/legal/",
  "/css/style.css?v=20",
  "/js/config.js",
  "/js/analytics.js",
  "/js/pricing.js?v=4",
  "/js/guard.js",
  "/js/auth.js?v=3",
  "/js/db.js",
  "/js/player.js?v=13",
  "/js/ui.js?v=24",
  "/manifest.json",
  "/assets/favicon.svg",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/icons/apple-touch-icon.png",
  "/assets/images/tears-of-steel.jpg",
  "/assets/images/sintel.jpg",
  "/assets/images/big-buck-bunny.jpg",
  "/assets/images/nocturne-for-two.jpg",
  "/assets/images/salt-and-glass.jpg",
  "/assets/images/the-quiet-architect.jpg",
  "/assets/images/harbor-echoes.jpg",
  "/assets/images/meridian-zero.jpg",
  "/assets/images/the-velvet-rehearsal.jpg",
];

function isNetworkFirstRequest(request, url) {
  if (request.mode === "navigate") return true;
  const pathname = url.pathname.toLowerCase();
  return (
    pathname.endsWith(".html") ||
    pathname.endsWith(".css") ||
    pathname.endsWith(".js") ||
    pathname.endsWith(".mjs")
  );
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        APP_SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" }))
        )
      )
    )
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

  // Only handle safe GET requests on the same origin; never intercept video range or external API calls.
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept sw.js itself so browser update checks always hit the network.
  if (url.pathname === "/sw.js") return;

  // Network-first for HTML, CSS, and JS: fetch latest, update cache, fall back to cache offline.
  if (isNetworkFirstRequest(request, url)) {
    event.respondWith(
      fetch(request, { cache: "no-cache" })
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match(request)) ||
            (await caches.match(request, { ignoreSearch: true }));
          if (cached) return cached;

          if (request.mode === "navigate") {
            return (
              (await caches.match("/index.html")) ||
              (await caches.match("/")) ||
              new Response("Offline", { status: 503, statusText: "Offline" })
            );
          }

          return new Response("Offline", { status: 503, statusText: "Offline" });
        })
    );
    return;
  }

  // Cache-first with background refresh for images, icons, manifest, and other static assets.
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
