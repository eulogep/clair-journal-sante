const CACHE = "clair-journal-v28";
const ASSETS = ["./", "./index.html", "./styles.css", "./share.css", "./mobile.css", "./api-client.js", "./progress-photos.js", "./progress-charts.js", "./ai-summaries.js", "./barcode-polyfill-loader.js", "./barcode-scanner.js", "./app.js", "./manifest.webmanifest", "./icon.svg", "./vendor/barcode/zbar-wasm.js", "./vendor/barcode/zbar.wasm", "./vendor/barcode/barcode-detector-polyfill.js"];
const STATIC_PATHS = new Set(ASSETS.map(asset => new URL(asset, self.location.href).pathname));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.mode !== "navigate" && !STATIC_PATHS.has(url.pathname)) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (event.request.mode === "navigate") return caches.match("./index.html");
        return Response.error();
      })
  );
});
