(function (global) {
  "use strict";

  function announce(state) {
    global.ClairBarcodePolyfillState = state;
    if (typeof global.CustomEvent === "function") {
      global.dispatchEvent(new CustomEvent("clair-barcode-ready", {
        detail: { state },
      }));
    }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = global.document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Impossible de charger ${src}`));
      global.document.head.appendChild(script);
    });
  }

  async function ensureBarcodeDetector() {
    try {
      if (typeof global.BarcodeDetector === "function") {
        await global.BarcodeDetector.getSupportedFormats();
        announce("native");
        return global.BarcodeDetector;
      }
    } catch {
      // Le moteur natif existe mais n'est pas utilisable : activer le polyfill.
    }

    announce("loading");
    try {
      await loadScript("vendor/barcode/zbar-wasm.js");
      await loadScript("vendor/barcode/barcode-detector-polyfill.js");
      const Polyfill = global.barcodeDetectorPolyfill?.BarcodeDetectorPolyfill;
      if (typeof Polyfill !== "function") throw new Error("Polyfill invalide");
      global.BarcodeDetector = Polyfill;
      announce("ready");
      return Polyfill;
    } catch (error) {
      announce("error");
      throw error;
    }
  }

  global.ClairBarcodePolyfillReady = ensureBarcodeDetector();
})(globalThis);
