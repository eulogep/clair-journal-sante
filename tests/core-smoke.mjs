import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const coreOnly = source.slice(0, source.indexOf('$("entryDate").value=today()'));
const memory = {};
const context = {
  console,
  crypto: { randomUUID: () => `test-${Math.random()}` },
  structuredClone,
  localStorage: { getItem: key => memory[key] || null, setItem: (key, value) => { memory[key] = value; } },
  document: { getElementById: () => ({ classList: { add() {}, remove() {} } }) },
  setTimeout() {}
};
vm.createContext(context);
vm.runInContext(`${coreOnly};globalThis.core={parse,command,totals,summary,safetyMessage,requestKey,isDuplicate,rememberRequest,validateImport,resolveDate,repeatedFoodEntry};`, context);

const { parse, command, totals, summary, safetyMessage, requestKey, isDuplicate, rememberRequest, validateImport, resolveDate, repeatedFoodEntry } = context.core;

assert.ok(parse("150 g de boeuf").entries.every(entry => !entry.title.includes("Œuf")));
const combined = parse("J’ai mangé 3 œufs et 200 g de riz. J’ai dormi 7 h.");
assert.equal(combined.entries.filter(entry => entry.category === "food").length, 2);
assert.equal(combined.entries.find(entry => entry.category === "sleep").values.hours, 7);
assert.equal(Math.round(totals({ entries: combined.entries }).k), 517);

const store = { days: { "2026-07-26": { date: "2026-07-26", entries: combined.entries } } };
const corrected = command("En fait le riz faisait 150 g", store, "2026-07-26");
assert.equal(corrected.ok, true);
assert.equal(store.days["2026-07-26"].entries.find(entry => entry.title.includes("Riz")).values.grams, 150);

const deleted = command("Supprime le riz", store, "2026-07-26");
assert.equal(deleted.ok, true);
assert.equal(store.days["2026-07-26"].entries.some(entry => entry.title.includes("Riz")), false);

const activity = parse("J’ai fait une séance de course.");
store.days["2026-07-26"].entries.push(...activity.entries);
const moved = command("Cette séance était hier", store, "2026-07-26");
assert.equal(moved.ok, true);
assert.equal(store.days["2026-07-25"].entries.at(-1).category, "activity");
assert.equal(store.audit.some(item => item.action === "update"), true);
assert.equal(store.audit.some(item => item.action === "delete"), true);
assert.equal(store.audit.some(item => item.action === "move"), true);

memory["clair-health-journal-v2"] = JSON.stringify(store);
const shared = summary({ activity: false, sleep: false, weight: false });
assert.equal(shared.includes("Poids :"), false);
assert.equal(shared.includes("Sommeil :"), false);
assert.equal(shared.includes("Activité :"), false);

const sensitive = parse("J’ai une douleur thoracique et des difficultés à respirer.");
assert.equal(sensitive.entries.some(entry => entry.category === "symptom"), true);
assert.equal(safetyMessage("J’ai une douleur thoracique").includes("professionnel de santé"), true);

const duplicateStore = {};
const duplicateKey = requestKey("3 œufs", "2026-07-26");
rememberRequest(duplicateStore, duplicateKey);
assert.equal(isDuplicate(duplicateStore, duplicateKey), true);

const validImport = validateImport({ days: { "2026-07-26": { entries: combined.entries } } });
assert.equal(validImport.days["2026-07-26"].entries.length, combined.entries.length);
assert.throws(() => validateImport({ days: { "../../escape": { entries: [] } } }));
assert.throws(() => validateImport({ days: { "2026-07-26": { entries: "invalid" } } }));

assert.equal(resolveDate("Avant-hier", "2026-07-26"), "2026-07-24");
assert.equal(resolveDate("Lundi dernier", "2026-07-26"), "2026-07-20");

const workout = parse("J’ai fait 1 h 20 min de kick-boxing, intensité forte.");
const workoutEntry = workout.entries.find(entry => entry.category === "activity");
assert.equal(workoutEntry.values.minutes, 80);
assert.equal(workoutEntry.values.intensity, "élevée");

const ambiguousChicken = parse("3 poulets");
assert.equal(ambiguousChicken.entries[0].values.calories, null);
assert.equal(ambiguousChicken.uncertain.length, 1);

const riceOne = parse("200 g de riz").entries[0];
const riceTwo = parse("150 g de riz").entries[0];
riceOne.remoteId = "remote-rice";
const repeatedRice = repeatedFoodEntry(riceOne);
assert.notEqual(repeatedRice.id, riceOne.id);
assert.equal(repeatedRice.values.repeatedFrom, riceOne.id);
assert.equal(repeatedRice.remoteId, undefined);
assert.equal(repeatedRice.syncState, "new");
const ambiguousStore = { days: { "2026-07-26": { entries: [riceOne, riceTwo] } } };
const ambiguousCorrection = command("En fait le riz faisait 100 g", ambiguousStore, "2026-07-26");
assert.equal(ambiguousCorrection.ok, false);

console.log("Core smoke tests passed.");
