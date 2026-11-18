const CACHE = "clair-journal-v33";
const ASSETS = ["./", "./index.html", "./styles.css", "./share.css", "./mobile.css", "./theme-fil.css", "./api-client.js", "./progress-photos.js", "./progress-charts.js", "./ai-summaries.js", "./barcode-polyfill-loader.js", "./barcode-scanner.js", "./app.js", "./studio.js", "./rythme.js", "./fil-loom.js",
"./vault.html",
"./vault.js",
"./boot.js",
 "./manifest.webmanifest", "./icon.svg", "./assets/fonts/figtree.woff2", "./assets/fonts/instrument-serif.woff2", "./assets/fonts/instrument-serif-italic.woff2", "./assets/fonts/anybody.woff2", "./assets/fonts/martian-mono.woff2", "./vendor/barcode/zbar-wasm.js", "./vendor/barcode/zbar.wasm", "./vendor/barcode/barcode-detector-polyfill.js"];
const STATIC_PATHS = new Set(ASSETS.map(asset => new URL(asset, self.location.href).pathname));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("clair-journal-v") && key !== CACHE).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (!STATIC_PATHS.has(url.pathname) || url.search) return;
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
