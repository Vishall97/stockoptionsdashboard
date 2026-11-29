/**
 * Service Worker for NSE Stock Options Matrix & Delivery Scanner PWA (v4)
 *
 * Production Caching & Bypass Strategy:
 * 1. Non-HTTP(S) schemes (chrome-extension://, data:, blob:) -> Ignored
 * 2. Live Market APIs (Fyers V3, NSE India, localhost)       -> Network-Only (never cached)
 * 3. Same-Origin API / Netlify Functions (/.netlify/*, /api/*)-> Network-Only (never cached, no HTML fallback)
 * 4. App Shell Navigations (index.html, manifest.json)       -> Network-First (cache: "no-cache") with offline fallback
 * 5. Static Versioned CDN Assets (Fonts, Tailwind CDN)       -> Stale-While-Revalidate
 */
const CACHE_NAME = "nse-options-matrix-pwa-v4";
const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./manifest.json"
];

// Apex domains (matches exact domain AND all *.subdomains automatically)
const NETWORK_ONLY_HOSTS = [
  "fyers.in",
  "nseindia.com",
  "nseindia.in",
  "127.0.0.1",
  "localhost"
];

// Same-origin serverless proxy paths that must NEVER be cached or fallback to index.html
const NETWORK_ONLY_PATH_PREFIXES = [
  "/.netlify/functions/",
  "/api/",
  "/nse-delivery",
  "/nse-option"
];

function isNetworkOnlyUrl(url) {
  if (
    NETWORK_ONLY_HOSTS.some(
      (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
    )
  ) {
    return true;
  }
  if (
    url.origin === self.location.origin &&
    NETWORK_ONLY_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  ) {
    return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        // Force network reload during install so browser HTTP disk cache never seeds stale HTML
        Promise.all(
          APP_SHELL_URLS.map((assetUrl) =>
            fetch(new Request(assetUrl, { cache: "reload" })).then((resp) => {
              if (resp && resp.ok) {
                return cache.put(assetUrl, resp);
              }
              return undefined;
            })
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
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (msg.type === "CLEAR_CACHES") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Never intercept non-GET requests (e.g. Fyers POST /validate-authcode)
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  // Ignore browser extension schemes (chrome-extension://, moz-extension://, data:, blob:)
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  // Bypass Service Worker cache completely for Fyers, NSE, localhost, and Netlify Functions
  if (isNetworkOnlyUrl(url)) {
    event.respondWith(fetch(request, { cache: "no-store" }));
    return;
  }

  const isHtmlNavigation =
    request.mode === "navigate" ||
    (request.headers.get("accept") || "").includes("text/html");

  // App Shell & Same-Origin Static Files: Network-First (bypassing stale HTTP cache)
  if (isHtmlNavigation || url.origin === self.location.origin) {
    event.respondWith(
      fetch(request, { cache: "no-cache" })
        .then((networkResp) => {
          if (networkResp && networkResp.status === 200 && networkResp.type === "basic") {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResp;
        })
        .catch(() =>
          caches.match(request).then((cached) => {
            if (cached) return cached;
            // Only fall back to index.html for actual page navigations (never for manifest.json or JSON)
            return isHtmlNavigation ? caches.match("./index.html") : Response.error();
          })
        )
    );
    return;
  }

  // External CDN assets (Google Fonts / Tailwind CDN): Stale-While-Revalidate
  event.respondWith(
    caches.match(request).then((cachedResp) => {
      const fetchPromise = fetch(request)
        .then((networkResp) => {
          if (
            networkResp &&
            (networkResp.status === 200 || networkResp.type === "opaque")
          ) {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResp;
        })
        .catch(() => cachedResp);

      return cachedResp || fetchPromise;
    })
  );
});
