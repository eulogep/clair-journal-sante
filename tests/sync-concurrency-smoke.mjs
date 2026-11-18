// Garantit qu'aucune saisie locale effectuée pendant une synchronisation
// (réseau lent, démarrage à froid de l'API) n'est écrasée par celle-ci.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
const coreOnly = source.slice(0, source.indexOf('$("entryDate").value=today()'));
const STORE_KEY = "clair-health-journal-v2";
const DAY = "2026-07-26";

function entry(id, overrides = {}) {
  return {
    id,
    category: "note",
    title: `Note ${id}`,
    source: `note ${id}`,
    values: {},
    estimated: false,
    createdAt: "2026-07-26T10:00:00Z",
    syncState: "new",
    ...overrides
  };
}

function createHarness(initialStore, api) {
  const memory = new Map([[STORE_KEY, JSON.stringify(initialStore)], ["clair-sync-enabled-v1", "yes"]]);
  const calls = [];
  const scheduled = [];
  let counter = 0;
  const context = {
    console,
    crypto: { randomUUID: () => `generated-${++counter}` },
    structuredClone,
    localStorage: {
      getItem: key => (memory.has(key) ? memory.get(key) : null),
      setItem: (key, value) => memory.set(key, String(value)),
      removeItem: key => memory.delete(key)
    },
    document: {
      getElementById: () => ({ classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }),
      querySelectorAll: () => []
    },
    setTimeout: callback => { scheduled.push(callback); return scheduled.length; },
    clearTimeout() {},
    ClairApi: {
      isAuthenticated: () => true,
      email: () => "alice@example.com",
      async deleteEntry(remoteId) { calls.push(["delete", remoteId]); },
      async setDayStatus(date, status) { calls.push(["status", date, status]); },
      async reopenReport(date) { calls.push(["reopen", date]); },
      async completeReport(date) { calls.push(["complete", date]); },
      async createEntry(localEntry, date) {
        calls.push(["create", localEntry.id, date]);
        return { id: `remote-${localEntry.id}` };
      },
      async updateEntry(remoteId) { calls.push(["update", remoteId]); },
      async listDays() { return []; },
      ...api(calls, memory)
    }
  };
  vm.createContext(context);
  vm.runInContext(
    `${coreOnly};render=()=>{};updateAccountUi=()=>{};toast=()=>{};globalThis.syncAllForTest=syncAll;globalThis.maybeSyncForTest=maybeSync;globalThis.getStore=get;globalThis.saveStore=save;`,
    context
  );
  return { context, memory, calls, scheduled, read: () => JSON.parse(memory.get(STORE_KEY)) };
}

// 1. Une entrée ajoutée pendant l'envoi réseau n'est ni écrasée ni perdue.
{
  let harness;
  harness = createHarness(
    { days: { [DAY]: { date: DAY, status: "draft", entries: [entry("a")] } } },
    () => ({
      async createEntry(localEntry, date) {
        harness.calls.push(["create", localEntry.id, date]);
        if (localEntry.id === "a") {
          const store = harness.context.getStore();
          store.days[DAY].entries.push(entry("typed-during-sync"));
          harness.context.saveStore(store);
          harness.context.maybeSyncForTest();
        }
        return { id: `remote-${localEntry.id}` };
      }
    })
  );
  await harness.context.syncAllForTest({ silent: true });
  const entries = harness.read().days[DAY].entries;
  assert.ok(entries.some(item => item.id === "typed-during-sync"), "la saisie concurrente doit être conservée");
  assert.equal(entries.find(item => item.id === "a").remoteId, "remote-a");
  assert.equal(entries.find(item => item.id === "a").syncState, "synced");
  assert.equal(harness.scheduled.length, 1, "une nouvelle synchronisation doit être planifiée");
}

// 2. Une modification faite pendant l'envoi reste marquée à synchroniser.
{
  let harness;
  harness = createHarness(
    { days: { [DAY]: { date: DAY, status: "draft", entries: [entry("a")] } } },
    () => ({
      async createEntry(localEntry) {
        const store = harness.context.getStore();
        const local = store.days[DAY].entries.find(item => item.id === "a");
        local.title = "Titre corrigé pendant la synchro";
        local.updatedAt = "2026-07-26T10:05:00Z";
        harness.context.saveStore(store);
        return { id: `remote-${localEntry.id}` };
      }
    })
  );
  await harness.context.syncAllForTest({ silent: true });
  const local = harness.read().days[DAY].entries.find(item => item.id === "a");
  assert.equal(local.title, "Titre corrigé pendant la synchro");
  assert.equal(local.remoteId, "remote-a");
  assert.equal(local.syncState, "dirty", "la correction doit être renvoyée au prochain cycle");
}

// 3. Une entrée supprimée localement pendant sa création distante est supprimée à distance ensuite.
{
  let harness;
  harness = createHarness(
    { days: { [DAY]: { date: DAY, status: "draft", entries: [entry("a")] } } },
    () => ({
      async createEntry(localEntry) {
        const store = harness.context.getStore();
        store.days[DAY].entries = [];
        harness.context.saveStore(store);
        return { id: `remote-${localEntry.id}` };
      }
    })
  );
  await harness.context.syncAllForTest({ silent: true });
  const stored = harness.read();
  assert.equal(stored.days[DAY].entries.length, 0);
  assert.deepEqual(stored.pendingDeletes, [{ remoteId: "remote-a", date: DAY }]);
}

// 4. Une erreur réseau ne restaure pas un ancien instantané par-dessus les nouvelles saisies.
{
  let harness;
  harness = createHarness(
    { days: { [DAY]: { date: DAY, status: "draft", entries: [entry("a"), entry("b")] } } },
    () => ({
      async createEntry(localEntry) {
        if (localEntry.id === "a") return { id: "remote-a" };
        const store = harness.context.getStore();
        store.days[DAY].entries.push(entry("typed-before-failure"));
        harness.context.saveStore(store);
        throw new Error("API_INDISPONIBLE");
      }
    })
  );
  await harness.context.syncAllForTest({ silent: true });
  const entries = harness.read().days[DAY].entries;
  assert.ok(entries.some(item => item.id === "typed-before-failure"));
  assert.equal(entries.find(item => item.id === "a").remoteId, "remote-a", "le travail déjà confirmé est conservé");
  assert.equal(entries.find(item => item.id === "b").syncState, "new");
}

// 5. Un effacement volontaire des données locales pendant la synchro n'est pas annulé.
{
  let harness;
  harness = createHarness(
    { days: { [DAY]: { date: DAY, status: "draft", entries: [entry("a")] } } },
    () => ({
      async createEntry(localEntry) {
        harness.memory.delete(STORE_KEY);
        return { id: `remote-${localEntry.id}` };
      },
      async listDays() {
        return [{ date: DAY, timezone: "Europe/Paris", status: "draft", created_at: "2026-07-26T09:00:00Z", updated_at: "2026-07-26T09:00:00Z", entries: [] }];
      }
    })
  );
  await harness.context.syncAllForTest({ silent: true });
  assert.equal(harness.memory.has(STORE_KEY), false, "les données effacées ne doivent pas réapparaître");
}

// 6. Une entrée dont la suppression distante est en attente n'est pas réimportée.
{
  const harness = createHarness(
    { days: { [DAY]: { date: DAY, status: "draft", entries: [] } }, pendingDeletes: [{ remoteId: "remote-x", date: DAY }] },
    () => ({
      async deleteEntry() { const error = new Error("Erreur 500"); error.status = 500; throw error; },
      async listDays() {
        return [{
          date: DAY, timezone: "Europe/Paris", status: "draft", created_at: "2026-07-26T09:00:00Z", updated_at: "2026-07-26T09:00:00Z",
          entries: [{ id: "remote-x", category: "note", title: "Supprimée", source: "x", values: {}, estimated: false, confidence: null, created_at: "2026-07-26T09:00:00Z", updated_at: "2026-07-26T09:00:00Z" }]
        }];
      }
    })
  );
  await harness.context.syncAllForTest({ silent: true });
  const stored = harness.read();
  assert.equal(stored.days[DAY].entries.length, 0, "l'entrée supprimée localement ne doit pas revenir");
  assert.equal(stored.pendingDeletes.length, 1, "la suppression reste en attente");
}

// 7. Un 401 (session expirée) ne remplace pas le message dédié par l'erreur brute du serveur.
{
  let harness;
  harness = createHarness(
    { days: {} },
    () => ({
      async listDays() {
        vm.runInContext('lastSyncMessage="Session expirée — reconnecte-toi";lastSyncError=true', harness.context);
        const error = new Error("Jeton invalide ou expiré");
        error.status = 401;
        throw error;
      }
    })
  );
  await harness.context.syncAllForTest({ silent: true });
  assert.equal(vm.runInContext("lastSyncMessage", harness.context), "Session expirée — reconnecte-toi");
  assert.equal(harness.scheduled.length, 0, "aucune nouvelle tentative n'est planifiée sans session");
}

// 8. Supprimer une ligne encore affichée mais déjà retirée par la synchro ne plante pas.
{
  const harness = createHarness({ days: {} }, () => ({}));
  vm.runInContext('toast=message=>{globalThis.lastToast=message}', harness.context);
  vm.runInContext("remove", harness.context)("already-gone");
  assert.equal(harness.context.lastToast, "Cette entrée a déjà été supprimée");
  assert.deepEqual(harness.read(), { days: {} }, "le store n'est pas modifié");
}

console.log("Sync concurrency smoke tests passed.");

// A stale write retains the latest local draft, even if edited during the rejected request.
{
  const local=entry("local",{remoteId:"remote",remoteVersion:"2026-07-25",syncState:"dirty"});
  const server={id:"remote",category:"note",title:"Version distante",source:"",values:{},updated_at:"2026-07-26"};
  const day={date:DAY,status:"draft",entries:[server]};
  const harness=createHarness({days:{[DAY]:{date:DAY,status:"draft",entries:[local]}}},()=>({
    async updateEntry(){
      const store=harness.read();store.days[DAY].entries[0].title="Dernière saisie locale";
      harness.context.saveStore(store);
      throw Object.assign(new Error("entry_conflict"),{status:409});
    },
    async getDay(){return day},
    async listDays(){return [day]}
  }));
  await harness.context.syncAllForTest({silent:true});
  assert.equal(harness.read().days[DAY].entries[0].title,server.title);
  assert.equal(harness.read().conflicts[0].entry.title,"Dernière saisie locale");
}
