import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(
  new URL("../barcode-polyfill-loader.js", import.meta.url),
  "utf8"
);
const loadedScripts = [];
const events = [];

class FakePolyfill {
  static async getSupportedFormats() {
    return ["ean_13", "ean_8", "upc_a", "upc_e"];
  }
}

const context = {
  CustomEvent: class {
    constructor(type, options) {
      this.type = type;
      this.detail = options.detail;
    }
  },
  dispatchEvent(event) {
    events.push(event);
  },
  document: {
    createElement() {
      return {};
    },
    head: {
      appendChild(script) {
        loadedScripts.push(script.src);
        Promise.resolve().then(() => {
          if (script.src.endsWith("zbar-wasm.js")) context.zbarWasm = {};
          if (script.src.endsWith("barcode-detector-polyfill.js")) {
            context.barcodeDetectorPolyfill = {
              BarcodeDetectorPolyfill: FakePolyfill,
            };
          }
          script.onload();
        });
      },
    },
  },
};

vm.createContext(context);
vm.runInContext(source, context);
await context.ClairBarcodePolyfillReady;

assert.equal(context.ClairBarcodePolyfillState, "ready");
assert.equal(context.BarcodeDetector, FakePolyfill);
assert.deepEqual(loadedScripts, [
  "vendor/barcode/zbar-wasm.js",
  "vendor/barcode/barcode-detector-polyfill.js",
]);
assert.ok(events.some(event => event.detail.state === "loading"));
assert.ok(events.some(event => event.detail.state === "ready"));

console.log("Barcode polyfill loader smoke tests passed.");
