import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const worker = fs.readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");

const referencedIds = [...app.matchAll(/\$\("([^"]+)"\)/g)].map(match => match[1]);
const missingIds = [...new Set(referencedIds)].filter(id =>
  !new RegExp(`id=["']${id}["']`).test(html)
);

assert.deepEqual(missingIds, []);
assert.ok(html.indexOf('src="barcode-polyfill-loader.js"') < html.indexOf('src="barcode-scanner.js"'));
assert.ok(html.indexOf('src="barcode-scanner.js"') < html.indexOf('src="app.js"'));
assert.ok(worker.includes('"./barcode-polyfill-loader.js"'));
assert.ok(worker.includes('"./barcode-scanner.js"'));
assert.ok(worker.includes('"./vendor/barcode/zbar.wasm"'));
assert.ok(html.includes('id="barcodeVideo"'));
assert.ok(html.includes('id="startScannerBtn"'));
assert.ok(html.includes('id="barcodePhotoInput"'));
assert.ok(html.includes('id="notificationPanel"'));
assert.ok(html.includes('id="notificationsList"'));
assert.ok(html.includes('id="coachReportDialog"'));
assert.ok(html.includes('id="reviewCoachReportBtn"'));
assert.ok(html.includes('id="coachDashboardNav"'));
assert.ok(html.includes('id="coachDashboardView"'));
assert.ok(html.includes('id="coachDashboardStudents"'));
assert.ok(html.includes('id="coachDashboardNotifications"'));
assert.ok(html.includes('id="goalsNav"'));
assert.ok(html.includes('id="goalsView"'));
assert.ok(html.includes('id="goalsList"'));
assert.ok(html.includes('id="studentReportComments"'));
assert.ok(html.includes('id="coachReportComments"'));

console.log("DOM contract smoke tests passed.");
