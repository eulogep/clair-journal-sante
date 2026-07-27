import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const coreOnly = source.slice(0, source.indexOf('$("entryDate").value=today()'));
const memory = new Map();
const calls = [];
const entry = {
  id: "local-entry-1",
  category: "food",
  title: "200 g Riz cuit",
  source: "200 g de riz",
  values: { calories: 260, protein: 5.4, carbs: 56, fat: 0.6 },
  estimated: true,
  createdAt: "2026-07-26T10:00:00Z",
  syncState: "new"
};
const staleRemoteEntry = {
  id: "local-stale",
  remoteId: "remote-deleted",
  category: "note",
  title: "Supprimée ailleurs",
  source: "ancienne note",
  values: {},
  estimated: false,
  createdAt: "2026-07-25T10:00:00Z",
  updatedAt: "2026-07-25T10:00:00Z",
  syncState: "synced"
};
memory.set("clair-health-journal-v2", JSON.stringify({
  days: { "2026-07-26": { date: "2026-07-26", status: "draft", entries: [entry, staleRemoteEntry] } }
}));

const context = {
  console,
  crypto: { randomUUID: () => "generated-id" },
  structuredClone,
  localStorage: {
    getItem: key => memory.get(key) || null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: key => memory.delete(key)
  },
  document: {
    getElementById: () => ({ classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }),
    querySelectorAll: () => []
  },
  setTimeout,
  clearTimeout,
  ClairApi: {
    isAuthenticated: () => true,
    email: () => "alice@example.com",
    async deleteEntry(id) { calls.push(["delete", id]); },
    async setDayStatus(date, status) { calls.push(["status", date, status]); },
    async reopenReport(date) { calls.push(["reopen", date]); },
    async completeReport(date) { calls.push(["complete", date]); },
    async createEntry(localEntry, date, key) {
      calls.push(["create", localEntry.id, date, key]);
      return { id: "remote-entry-1" };
    },
    async updateEntry(id) { calls.push(["update", id]); },
    async listDays() {
      return [{
        date: "2026-07-26", timezone: "Europe/Paris", status: "draft",
        created_at: "2026-07-26T09:00:00Z", updated_at: "2026-07-26T12:00:00Z",
        entries: [{
          id: "remote-entry-1", category: "food", title: "Riz synchronisé", source: "200 g de riz",
          values: { calories: 260 }, estimated: true, confidence: "medium",
          created_at: "2026-07-26T10:00:00Z", updated_at: "2026-07-26T12:00:00Z"
        }]
      }];
    }
  }
};

vm.createContext(context);
vm.runInContext(`${coreOnly};render=()=>{};updateAccountUi=()=>{};globalThis.syncAllForTest=syncAll;`, context);
await context.syncAllForTest({ silent: true });

const stored = JSON.parse(memory.get("clair-health-journal-v2"));
assert.equal(stored.days["2026-07-26"].entries[0].remoteId, "remote-entry-1");
assert.equal(stored.days["2026-07-26"].entries[0].syncState, "synced");
assert.equal(stored.days["2026-07-26"].entries[0].title, "Riz synchronisé");
assert.equal(stored.days["2026-07-26"].entries.some(item => item.remoteId === "remote-deleted"), false);
assert.equal(memory.get("clair-sync-enabled-v1"), "yes");
assert.equal(calls.some(call => call[0] === "create"), true);
assert.equal(calls.some(call => call[0] === "reopen"), true);
console.log("Sync smoke tests passed.");
