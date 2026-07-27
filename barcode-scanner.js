(function (global) {
  "use strict";

  const FOOD_BARCODE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"];

  function normalizeBarcode(value) {
    const digits = String(value || "").replace(/\D/g, "");
    return digits.length >= 8 && digits.length <= 14 ? digits : null;
  }

  function isSupported() {
    return Boolean(
      typeof global.BarcodeDetector === "function"
      && global.navigator?.mediaDevices?.getUserMedia
    );
  }

  async function createFoodDetector(detectorClass = global.BarcodeDetector) {
    if (typeof detectorClass !== "function") {
      const error = new Error("Détecteur de codes-barres indisponible.");
      error.code = "SCANNER_UNAVAILABLE";
      throw error;
    }
    const supported = typeof detectorClass.getSupportedFormats === "function"
      ? await detectorClass.getSupportedFormats()
      : [];
    const formats = FOOD_BARCODE_FORMATS.filter(format => supported.includes(format));
    if (supported.length && !formats.length) {
      const error = new Error("Aucun format alimentaire compatible.");
      error.code = "SCANNER_UNAVAILABLE";
      throw error;
    }
    return formats.length ? new detectorClass({ formats }) : new detectorClass();
  }

  async function detectImage(source, detectorClass = global.BarcodeDetector) {
    const detector = await createFoodDetector(detectorClass);
    const detected = await detector.detect(source);
    const match = detected.find(item =>
      FOOD_BARCODE_FORMATS.includes(item.format)
      && normalizeBarcode(item.rawValue)
    );
    return match ? normalizeBarcode(match.rawValue) : null;
  }

  function createScanner({
    video,
    onDetected,
    onStatus = () => {},
    detectorClass = global.BarcodeDetector,
    mediaDevices = global.navigator?.mediaDevices,
    schedule = global.requestAnimationFrame?.bind(global),
    cancel = global.cancelAnimationFrame?.bind(global),
  }) {
    if (!video || typeof onDetected !== "function") {
      throw new TypeError("Une vidéo et un gestionnaire de détection sont requis.");
    }

    let stream = null;
    let detector = null;
    let frameId = null;
    let running = false;
    let detecting = false;
    let lastDetectionAt = 0;
    let startSequence = 0;

    function stop() {
      startSequence += 1;
      running = false;
      detecting = false;
      if (frameId != null && cancel) cancel(frameId);
      frameId = null;
      for (const track of stream?.getTracks?.() || []) track.stop();
      stream = null;
      video.pause?.();
      video.srcObject = null;
      onStatus("stopped");
    }

    async function detectFrame(timestamp = 0) {
      if (!running) return;
      frameId = schedule?.(detectFrame) ?? null;
      if (detecting || timestamp - lastDetectionAt < 250) return;
      detecting = true;
      lastDetectionAt = timestamp;
      try {
        const detected = await detector.detect(video);
        const match = detected.find(item =>
          FOOD_BARCODE_FORMATS.includes(item.format)
          && normalizeBarcode(item.rawValue)
        );
        if (match && running) {
          const code = normalizeBarcode(match.rawValue);
          stop();
          onDetected(code, match);
        }
      } catch {
        onStatus("detect-error");
      } finally {
        detecting = false;
      }
    }

    async function start() {
      if (running) return;
      if (
        typeof detectorClass !== "function"
        || !mediaDevices?.getUserMedia
        || typeof schedule !== "function"
      ) {
        const error = new Error("Scanner indisponible dans ce navigateur.");
        error.code = "SCANNER_UNAVAILABLE";
        throw error;
      }

      const sequence = ++startSequence;
      try {
        detector = await createFoodDetector(detectorClass);
        const acquiredStream = await mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (sequence !== startSequence) {
          for (const track of acquiredStream.getTracks?.() || []) track.stop();
          return;
        }
        stream = acquiredStream;
        video.srcObject = stream;
        video.muted = true;
        video.setAttribute?.("playsinline", "");
        await video.play?.();
        running = true;
        onStatus("scanning");
        frameId = schedule(detectFrame);
      } catch (error) {
        stop();
        throw error;
      }
    }

    return {
      start,
      stop,
      isRunning: () => running,
    };
  }

  global.ClairBarcodeScanner = {
    FOOD_BARCODE_FORMATS,
    normalizeBarcode,
    isSupported,
    detectImage,
    createScanner,
  };
})(globalThis);
