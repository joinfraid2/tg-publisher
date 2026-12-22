// Service worker for TG Market Assistant.
// It keeps the files of one app version on the device so the app opens
// quickly and without a network. Only same-origin GET requests for the app's
// own files are cached. Telegram traffic goes over WebSocket and is never
// seen here; no listings, drafts or sign-in data are stored by this worker.
// A new version is activated only when the page asks for it.
const VERSION = "__VERSION__";
const CACHE = "tgma-app-" + VERSION;
const SHELL = __ASSETS__;
// Large or optional files: cached on first use, within the same version.
const LAZY = [/\/vision\.js$/, /\/fonts\//];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: "reload" })))));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("tgma-app-") && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data === "activate-update") self.skipWaiting();
});

self.addEventListener("fetch", event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Exchange rates: fresh when online, the last copy when offline.
  if (url.pathname.endsWith("/rates.json")) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) || Response.error();
      }
    })());
    return;
  }
  // Pages always come from this version, so index.html and app.js match.
  if (request.mode === "navigate") {
    event.respondWith(caches.match("./index.html").then(response => response || fetch(request)));
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && LAZY.some(pattern => pattern.test(url.pathname))) {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
