import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const listeners = new Map();
const context = {
  URL,
  Response,
  self: {
    location: { href: "https://clair.example/service-worker.js", origin: "https://clair.example" },
    addEventListener: (name, handler) => listeners.set(name, handler),
    skipWaiting() {},
    clients: { claim() {} }
  },
  caches: {
    open: async () => ({ addAll: async () => {}, put: async () => {} }),
    keys: async () => [],
    delete: async () => true,
    match: async () => null
  },
  fetch: async () => new Response("ok", { status: 200 })
};

vm.createContext(context);
vm.runInContext(
  fs.readFileSync(new URL("../service-worker.js", import.meta.url), "utf8"),
  context
);

const fetchHandler = listeners.get("fetch");
assert.equal(typeof fetchHandler, "function");

function isIntercepted(url, mode = "cors") {
  let intercepted = false;
  fetchHandler({
    request: { method: "GET", url, mode },
    respondWith() { intercepted = true; }
  });
  return intercepted;
}

assert.equal(isIntercepted("https://clair.example/v1/me"), false);
assert.equal(isIntercepted("https://clair.example/health"), false);
assert.equal(isIntercepted("https://api.deepseek.com/v1/models"), false);
assert.equal(isIntercepted("https://clair.example/app.js"), true);
assert.equal(isIntercepted("https://clair.example/assets/fonts/figtree.woff2"), true);
assert.equal(isIntercepted("https://clair.example/", "navigate"), true);

console.log("Service worker cache-boundary smoke tests passed.");
