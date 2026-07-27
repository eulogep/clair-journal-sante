import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

let scheduledFrame = null;
let stopped = false;
let cameraConstraints = null;
const statuses = [];
const detectedCodes = [];

class FakeBarcodeDetector {
  constructor(options) {
    this.options = options;
  }

  static async getSupportedFormats() {
    return ["ean_13", "qr_code"];
  }

  async detect() {
    return [{ rawValue: "3017624010701", format: "ean_13" }];
  }
}

const fakeStream = {
  getTracks() {
    return [{ stop() { stopped = true; } }];
  },
};
const video = {
  srcObject: null,
  muted: false,
  played: false,
  paused: false,
  setAttribute() {},
  async play() { this.played = true; },
  pause() { this.paused = true; },
};
const context = {
  BarcodeDetector: FakeBarcodeDetector,
  navigator: {
    mediaDevices: {
      async getUserMedia(constraints) {
        cameraConstraints = constraints;
        return fakeStream;
      },
    },
  },
  requestAnimationFrame(callback) {
    scheduledFrame = callback;
    return 1;
  },
  cancelAnimationFrame() {},
};

vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL("../barcode-scanner.js", import.meta.url), "utf8"), context);
const api = context.ClairBarcodeScanner;

assert.equal(api.normalizeBarcode(" 3017 6240 1070 1 "), "3017624010701");
assert.equal(api.normalizeBarcode("123"), null);
assert.equal(api.isSupported(), true);
assert.equal(await api.detectImage({}), "3017624010701");

const scanner = api.createScanner({
  video,
  onDetected: code => detectedCodes.push(code),
  onStatus: status => statuses.push(status),
});
await scanner.start();
assert.equal(scanner.isRunning(), true);
assert.equal(video.played, true);
assert.equal(cameraConstraints.video.facingMode.ideal, "environment");
assert.equal(cameraConstraints.audio, false);

await scheduledFrame(300);
await Promise.resolve();
assert.deepEqual(detectedCodes, ["3017624010701"]);
assert.equal(scanner.isRunning(), false);
assert.equal(stopped, true);
assert.equal(video.srcObject, null);
assert.ok(statuses.includes("scanning"));

console.log("Barcode scanner smoke tests passed.");
