import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const worker = fs.readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
const photos = fs.readFileSync(new URL("../progress-photos.js", import.meta.url), "utf8");
const charts = fs.readFileSync(new URL("../progress-charts.js", import.meta.url), "utf8");
const summaries = fs.readFileSync(new URL("../ai-summaries.js", import.meta.url), "utf8");

const referencedIds = [...app.matchAll(/\$\("([^"]+)"\)/g)].map(match => match[1]);
const missingIds = [...new Set(referencedIds)].filter(id =>
  !new RegExp(`id=["']${id}["']`).test(html)
);

assert.deepEqual(missingIds, []);
const boot = fs.readFileSync(new URL("../boot.js", import.meta.url), "utf8");
assert.ok(html.includes('src="boot.js"'));
assert.ok(boot.indexOf('"barcode-polyfill-loader.js"') < boot.indexOf('"barcode-scanner.js"'));
assert.ok(boot.indexOf('"barcode-scanner.js"') < boot.indexOf('"app.js"'));
assert.ok(worker.includes('"./barcode-polyfill-loader.js"'));
assert.ok(worker.includes('"./barcode-scanner.js"'));
assert.ok(worker.includes('"./mobile.css"'));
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
assert.ok(html.includes('id="photosNav"'));
assert.ok(html.includes('id="photosView"'));
assert.ok(html.includes('id="progressCameraInput"'));
assert.ok(html.includes('capture="environment"'));
assert.ok(html.includes('id="photoGallery"'));
assert.ok(html.includes('id="photoCompare"'));
assert.ok(html.includes('id="photoStudentSelect"'));
assert.ok(worker.includes('"./progress-photos.js"'));
assert.ok(photos.includes("indexedDB.open"));
assert.ok(photos.includes("can_view_progress_photos"));
assert.ok(!photos.match(/morpholog|diagnostic automatique/i));
assert.ok(html.includes('id="chartPeriod"'));
assert.ok(html.includes('id="progressChartsGrid"'));
assert.ok(html.includes('id="chartStudent"'));
assert.ok(worker.includes('"./progress-charts.js"'));
assert.ok(charts.includes('createElementNS(SVG, "svg")'));
assert.ok(charts.includes("localCharts"));
assert.ok(html.includes('id="aiSummaryPeriod"'));
assert.ok(html.includes('id="generateAISummaryBtn"'));
assert.ok(html.includes('id="aiSummaryResult"'));
assert.ok(worker.includes('"./ai-summaries.js"'));
assert.ok(summaries.includes("ClairApi.createAISummary"));
assert.ok(!summaries.match(/diagnostiquer|prescrire|carence/i));

console.log("DOM contract smoke tests passed.");
