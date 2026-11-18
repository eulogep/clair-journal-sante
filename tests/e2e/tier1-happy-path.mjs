import assert from "node:assert/strict";
import {
  ALL_COACH_PERMISSIONS,
  ALL_SHARE_PERMISSIONS,
  TINY_PNG_BUFFER,
  apiRequest,
  connectOneDriveForUser,
  createCoachAndStudent,
  createEntryViaApi,
  idempotencyKey,
  isoDateOffset,
  loginUser,
  registerUser,
  strongPassword,
  uniqueEmail,
} from "./helpers/fixtures.mjs";

export const TIER = 1;
export const TIER_NAME = "Tier 1 — Happy Path (Areas 1–8)";

export function getTests() {
  return [
    // =========================================================================
    // AREA 1: Local Journal Capture, French Parser, Totals & Safety Banner (6)
    // =========================================================================
    {
      id: "T1-A1-01",
      area: 1,
      title: "Deterministic French extract parses sleep, weight, hydration, and activity",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const res = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: {
            text: "J'ai dormi 7,5 h. Je pèse 72,4 kg. J'ai bu 1,5 l d'eau. J'ai couru 45 min.",
            date: today,
            timezone: "Europe/Paris",
          },
        });
        assert.equal(res.status, 200, res.text);
        assert.equal(res.json.provider, "deterministic");
        assert.equal(res.json.safety_message, null);
        const cats = new Map(res.json.entries.map(e => [e.category, e]));
        assert.equal(cats.get("sleep")?.values.hours, 7.5);
        assert.equal(cats.get("weight")?.values.kg, 72.4);
        assert.equal(cats.get("hydration")?.values.ml, 1500);
        assert.equal(cats.get("activity")?.values.minutes, 45);
      },
    },
    {
      id: "T1-A1-02",
      area: 1,
      title: "Multi-item French extraction captures multiple foods in one input (M2 #8)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const res = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: {
            text: "J'ai mangé 200 g de poulet et 150 g de riz. J'ai dormi 8 h.",
            date: today,
          },
        });
        assert.equal(res.status, 200, res.text);
        const foods = res.json.entries.filter(e => e.category === "food");
        const sleeps = res.json.entries.filter(e => e.category === "sleep");
        assert.ok(foods.length >= 2, `Expected >= 2 food entries from multi-item text, got ${foods.length}: ${JSON.stringify(res.json.entries)}`);
        const poulet = foods.find(e => /poulet/i.test(e.title) && e.values?.grams === 200);
        const riz = foods.find(e => /\briz\b/i.test(e.title) && e.values?.grams === 150);
        assert.ok(poulet, `Expected distinct 'poulet' (200 g) food entry in ${JSON.stringify(foods)}`);
        assert.ok(riz, `Expected distinct 'riz' (150 g) food entry in ${JSON.stringify(foods)}`);
        assert.notEqual(poulet, riz);
        assert.equal(sleeps.length, 1);
        assert.equal(sleeps[0].values.hours, 8);
      },
    },
    {
      id: "T1-A1-03",
      area: 1,
      title: "Safety banner triggers urgent and moderate French symptom warnings",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);

        const urgent = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: { text: "J'ai une douleur thoracique depuis 10 min.", date: today },
        });
        assert.equal(urgent.status, 200, urgent.text);
        assert.ok(urgent.json.safety_message && urgent.json.safety_message.includes("urgence"), urgent.text);
        assert.ok(urgent.json.entries.some(e => e.category === "symptom"), urgent.text);

        const moderate = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: { text: "Douleur intense au mollet ce matin.", date: today },
        });
        assert.equal(moderate.status, 200, moderate.text);
        assert.ok(moderate.json.safety_message && moderate.json.safety_message.includes("professionnel"), moderate.text);
      },
    },
    {
      id: "T1-A1-04",
      area: 1,
      title: "Daily macro & water totals aggregate multiple entries accurately",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "food",
          title: "Bol avoine",
          values: { grams: 80, calories: 300, protein: 10, carbs: 50, fat: 6 },
        });
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "food",
          title: "Yaourt nature",
          values: { grams: 125, calories: 80, protein: 5.5, carbs: 6.5, fat: 3 },
        });
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "hydration",
          title: "Eau",
          source: "500 ml eau",
          values: { ml: 500 },
        });

        const dayRes = await apiRequest(harness.apiUrl, `/v1/days/${today}`, { token: user.token });
        assert.equal(dayRes.status, 200, dayRes.text);
        assert.equal(dayRes.json.entries.length, 3);
        assert.equal(dayRes.json.totals.calories_estimated, 380);
        assert.equal(dayRes.json.totals.protein_g, 15.5);
        assert.equal(dayRes.json.totals.carbohydrates_g, 56.5);
        assert.equal(dayRes.json.totals.fat_g, 9);
        assert.equal(dayRes.json.totals.water_ml, 500);
      },
    },
    {
      id: "T1-A1-05",
      area: 1,
      title: "Updating and deleting an entry recalculates daily totals cleanly",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const e1 = await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "food",
          title: "Riz",
          values: { grams: 100, calories: 130, protein: 2.5, carbs: 28, fat: 0.3 },
        });
        const e2 = await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "food",
          title: "Saumon",
          values: { grams: 150, calories: 310, protein: 30, carbs: 0, fat: 20 },
        });

        const patchRes = await apiRequest(harness.apiUrl, `/v1/entries/${e1.id}`, {
          method: "PATCH",
          token: user.token,
          body: {
            title: "Riz doublé",
            values: { grams: 200, calories: 260, protein: 5, carbs: 56, fat: 0.6 },
          },
        });
        assert.equal(patchRes.status, 200, patchRes.text);
        assert.equal(patchRes.json.title, "Riz doublé");

        const delRes = await apiRequest(harness.apiUrl, `/v1/entries/${e2.id}`, {
          method: "DELETE",
          token: user.token,
        });
        assert.equal(delRes.status, 204);

        const dayRes = await apiRequest(harness.apiUrl, `/v1/days/${today}`, { token: user.token });
        assert.equal(dayRes.status, 200);
        assert.equal(dayRes.json.entries.length, 1);
        assert.equal(dayRes.json.totals.calories_estimated, 260);
        assert.equal(dayRes.json.totals.protein_g, 5);
      },
    },
    {
      id: "T1-A1-06",
      area: 1,
      title: "French parser handles marche activity and preserves boeuf vs oeuf distinction",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const res = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: {
            text: "J'ai fait 35 min de marche puis mangé 150 g de boeuf.",
            date: today,
          },
        });
        assert.equal(res.status, 200, res.text);
        const activity = res.json.entries.find(e => e.category === "activity");
        assert.ok(activity, `Expected activity entry: ${JSON.stringify(res.json.entries)}`);
        assert.equal(activity.values.minutes, 35);
        const food = res.json.entries.find(e => e.category === "food");
        assert.ok(food, `Expected food entry: ${JSON.stringify(res.json.entries)}`);
        assert.match(food.title.toLowerCase(), /boeuf|bœuf/);
        assert.doesNotMatch(food.title.toLowerCase(), /\boeuf\b/);
      },
    },

    // =========================================================================
    // AREA 2: Consent, Auth, Account Lifecycle & Sync (6)
    // =========================================================================
    {
      id: "T1-A2-01",
      area: 2,
      title: "Register creates student account with consent and /v1/me returns user profile",
      async run({ harness }) {
        const email = uniqueEmail("reg");
        const password = strongPassword();
        const reg = await apiRequest(harness.apiUrl, "/v1/auth/register", {
          method: "POST",
          body: {
            email: `  ${email.toUpperCase()}  `,
            password,
            consent_scope: "health-journal-sync",
            policy_version: "1.0",
          },
        });
        assert.equal(reg.status, 201, reg.text);
        assert.equal(reg.json.token_type, "bearer");
        assert.ok(reg.json.access_token.length > 20);
        assert.ok(reg.json.expires_in >= 300);

        const me = await apiRequest(harness.apiUrl, "/v1/me", { token: reg.json.access_token });
        assert.equal(me.status, 200);
        assert.equal(me.json.email, email.toLowerCase());
        assert.equal(me.json.role, "student");
        assert.ok(me.json.student_profile);
      },
    },
    {
      id: "T1-A2-02",
      area: 2,
      title: "Login authenticates registered credentials and issues usable bearer token",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const token = await loginUser(harness.apiUrl, user.email, user.password);
        const me = await apiRequest(harness.apiUrl, "/v1/me", { token });
        assert.equal(me.status, 200);
        assert.equal(me.json.id, user.userId);
      },
    },
    {
      id: "T1-A2-03",
      area: 2,
      title: "Password change issues new token and accepts new password on re-login",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const newPassword = strongPassword();
        const ch = await apiRequest(harness.apiUrl, "/v1/auth/password", {
          method: "POST",
          token: user.token,
          body: { current_password: user.password, new_password: newPassword },
        });
        assert.equal(ch.status, 200, ch.text);
        assert.ok(ch.json.access_token);
        const me = await apiRequest(harness.apiUrl, "/v1/me", { token: ch.json.access_token });
        assert.equal(me.status, 200);
        const reloginToken = await loginUser(harness.apiUrl, user.email, newPassword);
        assert.ok(reloginToken.length > 20);
      },
    },
    {
      id: "T1-A2-04",
      area: 2,
      title: "POST /v1/entries with Idempotency-Key deduplicates identical retries",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const key = idempotencyKey("dedup");
        const payload = {
          date: today,
          timezone: "Europe/Paris",
          category: "note",
          title: "Note idempotente",
          source: "Note idempotente",
          values: {},
          estimated: false,
        };
        const r1 = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": key },
          body: payload,
        });
        const r2 = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": key },
          body: payload,
        });
        assert.equal(r1.status, 201);
        assert.equal(r2.status, 201);
        assert.equal(r1.json.id, r2.json.id);

        const day = await apiRequest(harness.apiUrl, `/v1/days/${today}`, { token: user.token });
        assert.equal(day.json.entries.length, 1);
      },
    },
    {
      id: "T1-A2-05",
      area: 2,
      title: "GET /v1/days returns array list[DayResponse] and before= pagination with X-Next-Before (M2 #7)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const dates = [isoDateOffset(-3), isoDateOffset(-2), isoDateOffset(-1), isoDateOffset(0)];
        for (const d of dates) {
          await createEntryViaApi(harness.apiUrl, user.token, {
            date: d,
            category: "note",
            title: `Entrée ${d}`,
            source: `Entrée ${d}`,
            values: {},
            estimated: false,
          });
        }

        const page1 = await apiRequest(harness.apiUrl, "/v1/days?limit=2&tz=Europe/Paris", {
          token: user.token,
        });
        assert.equal(page1.status, 200, page1.text);
        assert.ok(Array.isArray(page1.json), "GET /v1/days must return JSON array list[DayResponse]");
        assert.equal(page1.json.length, 2);
        assert.equal(page1.json[0].date, dates[3]);
        assert.equal(page1.json[1].date, dates[2]);

        const nextBefore = page1.headers.get("x-next-before");
        assert.ok(nextBefore, "Expected X-Next-Before HTTP response header when older days exist");

        const page2 = await apiRequest(
          harness.apiUrl,
          `/v1/days?limit=2&before=${encodeURIComponent(nextBefore)}&tz=Europe/Paris`,
          { token: user.token }
        );
        assert.equal(page2.status, 200, page2.text);
        assert.ok(Array.isArray(page2.json));
        assert.equal(page2.json.length, 2);
        assert.equal(page2.json[0].date, dates[1]);
        assert.equal(page2.json[1].date, dates[0]);
        assert.ok(!page2.headers.get("x-next-before"), `Final page should omit or return empty X-Next-Before, got ${JSON.stringify(page2.headers.get("x-next-before"))}`);
      },
    },
    {
      id: "T1-A2-06",
      area: 2,
      title: "DELETE /v1/account permanently deletes account and invalidates login",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        await createEntryViaApi(harness.apiUrl, user.token, { date: isoDateOffset(0) });
        const del = await apiRequest(harness.apiUrl, "/v1/account", {
          method: "DELETE",
          token: user.token,
          body: { password: user.password },
        });
        assert.equal(del.status, 204, del.text);

        const loginRetry = await apiRequest(harness.apiUrl, "/v1/auth/token", {
          method: "POST",
          body: { email: user.email, password: user.password },
        });
        assert.equal(loginRetry.status, 401);
        const meRetry = await apiRequest(harness.apiUrl, "/v1/me", { token: user.token });
        assert.equal(meRetry.status, 401);
      },
    },

    // =========================================================================
    // AREA 3: Nutrition, OpenFoodFacts Lookup/Cache, Favorites & Recipes (5)
    // =========================================================================
    {
      id: "T1-A3-01",
      area: 3,
      title: "GET /v1/foods/barcode/{code} fetches mock OpenFoodFacts and caches product",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const res = await apiRequest(harness.apiUrl, "/v1/foods/barcode/3017620422003", {
          token: user.token,
        });
        assert.equal(res.status, 200, res.text);
        assert.equal(res.json.code, "3017620422003");
        assert.equal(res.json.product_name, "Pâte à tartiner noisettes E2E");
        assert.equal(res.json.data_quality, "complete");
        assert.equal(res.json.calories_100g, 539);
        assert.equal(res.json.stale, false);
      },
    },
    {
      id: "T1-A3-02",
      area: 3,
      title: "GET /v1/foods/search searches mock OpenFoodFacts and serves subsequent call from cache",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const q = encodeURIComponent("Pain complet");
        const r1 = await apiRequest(harness.apiUrl, `/v1/foods/search?q=${q}`, { token: user.token });
        assert.equal(r1.status, 200, r1.text);
        assert.ok(r1.json.products.some(p => p.code === "3228857000166"));

        const r2 = await apiRequest(harness.apiUrl, `/v1/foods/search?q=${q}`, { token: user.token });
        assert.equal(r2.status, 200, r2.text);
        assert.equal(r2.json.cached, true);
        assert.ok(r2.json.products.some(p => p.code === "3228857000166"));
      },
    },
    {
      id: "T1-A3-03",
      area: 3,
      title: "POST /v1/foods/{code}/portion scales macros accurately for arbitrary grams",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const res = await apiRequest(harness.apiUrl, "/v1/foods/3228857000166/portion", {
          method: "POST",
          token: user.token,
          body: { grams: 150 },
        });
        assert.equal(res.status, 200, res.text);
        assert.equal(res.json.grams, 150);
        assert.equal(res.json.calories_estimated, 372);
        assert.equal(res.json.protein_g, 13.8);
        assert.equal(res.json.carbohydrates_g, 66);
        assert.equal(res.json.confidence, "medium");
      },
    },
    {
      id: "T1-A3-04",
      area: 3,
      title: "Favorite foods save, list, update default_grams, and delete",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const put1 = await apiRequest(harness.apiUrl, "/v1/foods/favorites/3029330003533", {
          method: "PUT",
          token: user.token,
          body: { default_grams: 60 },
        });
        assert.equal(put1.status, 200, put1.text);
        assert.equal(put1.json.default_grams, 60);

        const list1 = await apiRequest(harness.apiUrl, "/v1/foods/favorites", { token: user.token });
        assert.equal(list1.status, 200);
        assert.equal(list1.json.length, 1);
        assert.equal(list1.json[0].code, "3029330003533");

        const del = await apiRequest(harness.apiUrl, "/v1/foods/favorites/3029330003533", {
          method: "DELETE",
          token: user.token,
        });
        assert.equal(del.status, 204);

        const list2 = await apiRequest(harness.apiUrl, "/v1/foods/favorites", { token: user.token });
        assert.equal(list2.json.length, 0);
      },
    },
    {
      id: "T1-A3-05",
      area: 3,
      title: "Recipes full CRUD and portion calculation compute accurate totals",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const createRes = await apiRequest(harness.apiUrl, "/v1/recipes", {
          method: "POST",
          token: user.token,
          body: {
            name: "Bowl avoine yaourt",
            servings: 2,
            ingredients: [
              { product_code: "3029330003533", grams: 100 },
              { product_code: "3560070123456", grams: 200 },
            ],
          },
        });
        assert.equal(createRes.status, 201, createRes.text);
        const recipeId = createRes.json.id;
        // 372 + 2 * 61 = 494 kcal total; 247 per serving
        assert.equal(createRes.json.nutrition_total.calories_estimated, 494);
        assert.equal(createRes.json.nutrition_per_serving.calories_estimated, 247);

        const portionRes = await apiRequest(harness.apiUrl, `/v1/recipes/${recipeId}/portion`, {
          method: "POST",
          token: user.token,
          body: { servings: 1.5 },
        });
        assert.equal(portionRes.status, 200, portionRes.text);
        assert.equal(portionRes.json.calories_estimated, 370.5);

        const updateRes = await apiRequest(harness.apiUrl, `/v1/recipes/${recipeId}`, {
          method: "PUT",
          token: user.token,
          body: {
            name: "Bowl avoine modifié",
            servings: 1,
            ingredients: [{ product_code: "3029330003533", grams: 50 }],
          },
        });
        assert.equal(updateRes.status, 200);
        assert.equal(updateRes.json.nutrition_total.calories_estimated, 186);

        const delRes = await apiRequest(harness.apiUrl, `/v1/recipes/${recipeId}`, {
          method: "DELETE",
          token: user.token,
        });
        assert.equal(delRes.status, 204);
      },
    },

    // =========================================================================
    // AREA 4: Controlled Sharing Links (5)
    // =========================================================================
    {
      id: "T1-A4-01",
      area: 4,
      title: "POST /v1/shares creates link with raw token and #share= URL",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const res = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Partage nutritionnel",
            date_from: today,
            date_to: today,
            expires_in_days: 7,
            permissions: { daily_summary: true, activity: true },
          },
        });
        assert.equal(res.status, 201, res.text);
        assert.ok(res.json.token.length >= 32);
        assert.ok(res.json.url.includes(`#share=${res.json.token}`));
        assert.equal(res.json.status, "active");
      },
    },
    {
      id: "T1-A4-02",
      area: 4,
      title: "POST /v1/public/shares/resolve resolves without auth and sets noindex/no-store headers",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, user.token, { date: today });
        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Lien public",
            date_from: today,
            date_to: today,
            permissions: { daily_summary: true },
          },
        });
        const pub = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });
        assert.equal(pub.status, 200, pub.text);
        assert.match(pub.headers.get("cache-control") || "", /no-store/);
        assert.match(pub.headers.get("x-robots-tag") || "", /noindex/);
        assert.ok(pub.json.disclaimer.length > 10);
        assert.equal(pub.json.days.length, 1);
      },
    },
    {
      id: "T1-A4-03",
      area: 4,
      title: "Public share strictly filters entries according to 9-category permission mask",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "activity",
          title: "Course 30 min",
          values: { minutes: 30 },
        });
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "symptom",
          title: "Symptôme privé",
          source: "Céphalée privée",
          values: { notes: "Céphalée privée" },
        });
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "note",
          title: "Note privée",
          source: "Secret note",
          values: {},
        });

        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Activité seulement",
            date_from: today,
            date_to: today,
            permissions: { ...ALL_SHARE_PERMISSIONS, symptoms: false, notes: false, daily_summary: false },
          },
        });
        const pub = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });
        assert.equal(pub.status, 200, pub.text);
        const categories = pub.json.days[0].entries.map(e => e.category);
        assert.ok(categories.includes("activity"));
        assert.ok(!categories.includes("symptom"), "Symptom must be excluded");
        assert.ok(!categories.includes("note"), "Note must be excluded");
        assert.equal(pub.json.days[0].totals, null, "daily_summary=false should omit totals");
      },
    },
    {
      id: "T1-A4-04",
      area: 4,
      title: "Share link access log and access_count increment on public views",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Audit accès",
            date_from: today,
            date_to: today,
            permissions: { daily_summary: true },
          },
        });
        await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });
        await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });

        const accesses = await apiRequest(harness.apiUrl, `/v1/shares/${share.json.id}/accesses`, {
          token: user.token,
        });
        assert.equal(accesses.status, 200);
        assert.equal(accesses.json.length, 2);

        const list = await apiRequest(harness.apiUrl, "/v1/shares", { token: user.token });
        assert.equal(list.json[0].access_count, 2);
        assert.ok(list.json[0].last_accessed_at);
      },
    },
    {
      id: "T1-A4-05",
      area: 4,
      title: "POST /v1/shares/{id}/revoke marks share link revoked",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "À révoquer",
            date_from: today,
            date_to: today,
            permissions: { daily_summary: true },
          },
        });
        const rev = await apiRequest(harness.apiUrl, `/v1/shares/${share.json.id}/revoke`, {
          method: "POST",
          token: user.token,
        });
        assert.equal(rev.status, 200, rev.text);
        assert.equal(rev.json.status, "revoked");
        assert.ok(rev.json.revoked_at);
      },
    },

    // =========================================================================
    // AREA 5: Coach-Student Platform (6)
    // =========================================================================
    {
      id: "T1-A5-01",
      area: 5,
      title: "app.manage_roles promotes user to coach and persists coach/student profiles",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const cMe = await apiRequest(harness.apiUrl, "/v1/me", { token: coach.token });
        assert.equal(cMe.json.role, "coach");
        assert.equal(cMe.json.coach_profile.first_name, "Camille");
        assert.deepEqual(cMe.json.coach_profile.specialties, ["Nutrition", "Endurance"]);

        const sMe = await apiRequest(harness.apiUrl, "/v1/me", { token: student.token });
        assert.equal(sMe.json.role, "student");
        assert.equal(sMe.json.student_profile.first_name, "Sacha");
      },
    },
    {
      id: "T1-A5-02",
      area: 5,
      title: "Coach invitation resolve & accept enforces explicit 12-permission selection",
      async run({ harness }) {
        const coach = await registerUser(harness.apiUrl, { email: uniqueEmail("coach-inv") });
        harness.promoteRole(coach.email, "coach");
        coach.token = await loginUser(harness.apiUrl, coach.email, coach.password);
        const student = await registerUser(harness.apiUrl, { email: uniqueEmail("stu-inv") });

        const inv = await apiRequest(harness.apiUrl, "/v1/coach/invitations", {
          method: "POST",
          token: coach.token,
          body: { invited_email: student.email, invited_first_name: "Alex" },
        });
        assert.equal(inv.status, 201);

        const resolved = await apiRequest(harness.apiUrl, "/v1/invitations/resolve", {
          method: "POST",
          token: student.token,
          body: { token: inv.json.token },
        });
        assert.equal(resolved.status, 200);
        assert.equal(resolved.json.invited_first_name, "Alex");

        const accepted = await apiRequest(harness.apiUrl, "/v1/invitations/accept", {
          method: "POST",
          token: student.token,
          body: {
            token: inv.json.token,
            permissions: { can_view_nutrition: true, can_comment: true },
          },
        });
        assert.equal(accepted.status, 200);
        assert.equal(accepted.json.status, "accepted");
        assert.equal(accepted.json.permissions.can_view_nutrition, true);
        assert.equal(accepted.json.permissions.can_view_symptoms, false);
      },
    },
    {
      id: "T1-A5-03",
      area: 5,
      title: "Student completes report -> coach dashboard lists report -> coach reviews",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "weight",
          title: "Poids : 70 kg",
          values: { kg: 70 },
        });
        const comp = await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });
        assert.equal(comp.status, 200);
        assert.equal(comp.json.status, "completed");

        const dash = await apiRequest(harness.apiUrl, "/v1/coach/dashboard", { token: coach.token });
        assert.equal(dash.status, 200);
        assert.equal(dash.json.summary.total_students, 1);
        assert.equal(dash.json.summary.unreviewed_reports, 1);

        const dayView = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/days/${today}`,
          { token: coach.token }
        );
        assert.equal(dayView.status, 200);
        assert.equal(dayView.json.entries.length, 1);

        const review = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/reports/${today}/review`,
          { method: "POST", token: coach.token }
        );
        assert.equal(review.status, 200);
        assert.equal(review.json.status, "reviewed");
        assert.ok(review.json.reviewed_at);
      },
    },
    {
      id: "T1-A5-04",
      area: 5,
      title: "Coach comment create, edit, student read, and delete on completed report",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, { date: today });
        const comp = await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });
        const reportId = comp.json.id;

        const addC = await apiRequest(harness.apiUrl, `/v1/reports/${reportId}/comments`, {
          method: "POST",
          token: coach.token,
          body: { body: "Bon équilibre sur la journée." },
        });
        assert.equal(addC.status, 201, addC.text);

        const editC = await apiRequest(harness.apiUrl, `/v1/comments/${addC.json.id}`, {
          method: "PATCH",
          token: coach.token,
          body: { body: "Bon équilibre et belle régularité." },
        });
        assert.equal(editC.status, 200);
        assert.ok(editC.json.edited_at);

        const stuRead = await apiRequest(harness.apiUrl, `/v1/reports/${reportId}/comments`, {
          token: student.token,
        });
        assert.equal(stuRead.status, 200);
        assert.equal(stuRead.json[0].body, "Bon équilibre et belle régularité.");

        const delC = await apiRequest(harness.apiUrl, `/v1/comments/${addC.json.id}`, {
          method: "DELETE",
          token: coach.token,
        });
        assert.equal(delC.status, 204);
      },
    },
    {
      id: "T1-A5-05",
      area: 5,
      title: "Coach assigns goal with tasks, student completes task, progress updates to 100%",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const today = isoDateOffset(0);
        const goalRes = await apiRequest(harness.apiUrl, "/v1/goals", {
          method: "POST",
          token: coach.token,
          body: {
            student_id: student.userId,
            title: "Hydratation régulière",
            start_date: today,
            target_date: isoDateOffset(14),
            priority: "high",
            tasks: [{ title: "Boire 1.5 L", frequency: "daily", target_value: 1500, unit: "ml" }],
          },
        });
        assert.equal(goalRes.status, 201, goalRes.text);
        const goalId = goalRes.json.id;
        const taskId = goalRes.json.tasks[0].id;
        assert.equal(goalRes.json.progress_percent, 0);

        const compRes = await apiRequest(harness.apiUrl, `/v1/tasks/${taskId}/complete`, {
          method: "POST",
          token: student.token,
          body: { value: 1500 },
        });
        assert.equal(compRes.status, 200, compRes.text);

        const listStu = await apiRequest(harness.apiUrl, "/v1/goals", { token: student.token });
        assert.equal(listStu.status, 200);
        assert.equal(listStu.json[0].progress_percent, 100);
        assert.equal(listStu.json[0].tasks[0].completed_today, true);

        const patchGoal = await apiRequest(harness.apiUrl, `/v1/goals/${goalId}`, {
          method: "PATCH",
          token: coach.token,
          body: { status: "completed" },
        });
        assert.equal(patchGoal.status, 200);
        assert.equal(patchGoal.json.status, "completed");
      },
    },
    {
      id: "T1-A5-06",
      area: 5,
      title: "Internal notifications contain no health data and support mark-as-read",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "symptom",
          title: "MIGRAINE_SECRETE_123",
          source: "MIGRAINE_SECRETE_123",
          values: {},
        });
        await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });

        const notifs = await apiRequest(harness.apiUrl, "/v1/notifications", { token: coach.token });
        assert.equal(notifs.status, 200);
        assert.ok(notifs.json.length >= 1);
        const reportNotif = notifs.json.find(n => n.type === "student_report_completed");
        assert.ok(reportNotif);
        assert.ok(!JSON.stringify(notifs.json).includes("MIGRAINE_SECRETE_123"));

        const mark = await apiRequest(harness.apiUrl, `/v1/notifications/${reportNotif.id}/read`, {
          method: "POST",
          token: coach.token,
        });
        assert.equal(mark.status, 200);
        assert.ok(mark.json.read_at);
      },
    },

    // =========================================================================
    // AREA 6: Progress Charts, Progress Photos & AI Summaries (5)
    // =========================================================================
    {
      id: "T1-A6-01",
      area: 6,
      title: "Progress charts support 7/30/90 periods without zero-filling missing days",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "weight",
          title: "Poids : 71 kg",
          values: { kg: 71 },
        });
        for (const period of [7, 30, 90]) {
          const res = await apiRequest(
            harness.apiUrl,
            `/v1/progress-charts?period=${period}&tz=Europe/Paris`,
            { token: user.token }
          );
          assert.equal(res.status, 200, res.text);
          assert.equal(res.json.period_days, period);
          const weightSeries = res.json.series.find(s => s.metric === "weight");
          assert.ok(weightSeries);
          assert.equal(weightSeries.points.length, period);
          const missingPoints = weightSeries.points.filter(p => p.value === null);
          assert.equal(missingPoints.length, period - 1, "Missing days must stay null, never 0");
        }
      },
    },
    {
      id: "T1-A6-02",
      area: 6,
      title: "Coach progress charts expose only authorized metrics from completed/reviewed days",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, {
          can_view_weight: true,
          can_view_nutrition: false,
          can_view_sleep: false,
        });
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "weight",
          title: "Poids : 68.5 kg",
          values: { kg: 68.5 },
        });
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "food",
          title: "Déjeuner",
          values: { calories: 650, protein: 30, carbs: 70, fat: 20 },
        });
        await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });

        const res = await apiRequest(
          harness.apiUrl,
          `/v1/progress-charts?period=7&student_id=${student.userId}`,
          { token: coach.token }
        );
        assert.equal(res.status, 200, res.text);
        const metrics = res.json.series.map(s => s.metric);
        assert.ok(metrics.includes("weight"));
        assert.ok(metrics.includes("report_frequency"));
        assert.ok(!metrics.includes("calories"), "Unauthorized nutrition metric leaked");
      },
    },
    {
      id: "T1-A6-03",
      area: 6,
      title: "AI summaries generate deterministic daily/weekly/monthly outputs with non-medical disclaimer",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: isoDateOffset(0),
          category: "sleep",
          title: "Sommeil : 7.5 h",
          values: { hours: 7.5 },
        });
        for (const period of ["daily", "weekly", "monthly"]) {
          const res = await apiRequest(harness.apiUrl, "/v1/ai-summaries", {
            method: "POST",
            token: user.token,
            body: { period },
          });
          assert.equal(res.status, 200, res.text);
          assert.equal(res.json.provider, "deterministic");
          assert.equal(res.json.period, period);
          assert.ok(res.json.observations.length >= 1);
          assert.ok(res.json.disclaimer.includes("diagnostic"));
          const contentFields = [
            res.json.headline,
            ...res.json.observations,
            ...res.json.missing_data,
            res.json.cautious_note,
          ]
            .join(" ")
            .toLowerCase();
          assert.doesNotMatch(contentFields, /\bcarence\w*|\bpatholog\w*|\bprescri\w*/);
        }
      },
    },
    {
      id: "T1-A6-04",
      area: 6,
      title: "Progress photos upload, list, filter, note update, content fetch, and delete via mock OneDrive",
      async run({ harness }) {
        const odSub = await harness.spawnWithOneDriveMock();
        try {
          const student = await registerUser(odSub.apiUrl, { email: uniqueEmail("photo-stu") });
          await connectOneDriveForUser(odSub.apiUrl, student.token);
          const today = isoDateOffset(0);
          await createEntryViaApi(odSub.apiUrl, student.token, {
            date: today,
            category: "weight",
            title: "Poids : 74.2 kg",
            values: { kg: 74.2 },
          });

          const clientId = `e2e-photo-${Date.now()}`;
          const uploadRes = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos?category=front&capture_date=${today}&local_client_id=${clientId}&original_filename=front.png`,
            {
              method: "POST",
              token: student.token,
              headers: { "Content-Type": "image/png" },
              rawBody: TINY_PNG_BUFFER,
            }
          );
          assert.equal(uploadRes.status, 201, uploadRes.text);
          assert.equal(uploadRes.json.upload_status, "uploaded");
          assert.equal(uploadRes.json.weight_kg, 74.2);

          const photoId = uploadRes.json.id;
          const listRes = await apiRequest(odSub.apiUrl, "/v1/progress-photos?category=front", {
            token: student.token,
          });
          assert.equal(listRes.status, 200);
          assert.equal(listRes.json.length, 1);

          const patchRes = await apiRequest(odSub.apiUrl, `/v1/progress-photos/${photoId}`, {
            method: "PATCH",
            token: student.token,
            body: { note: "Lumière du matin" },
          });
          assert.equal(patchRes.status, 200);
          assert.equal(patchRes.json.note, "Lumière du matin");

          const contentRes = await apiRequest(odSub.apiUrl, `/v1/progress-photos/${photoId}/content`, {
            token: student.token,
          });
          assert.equal(contentRes.status, 200);
          assert.match(contentRes.headers.get("cache-control") || "", /no-store/);

          const delRes = await apiRequest(odSub.apiUrl, `/v1/progress-photos/${photoId}`, {
            method: "DELETE",
            token: student.token,
          });
          assert.equal(delRes.status, 204);
        } finally {
          await odSub.stop();
        }
      },
    },
    {
      id: "T1-A6-05",
      area: 6,
      title: "OneDrive status cleanly reports disabled state when ONEDRIVE_ENABLED=false",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const res = await apiRequest(harness.apiUrl, "/v1/cloud/onedrive/status", {
          token: user.token,
        });
        assert.equal(res.status, 200, res.text);
        assert.equal(res.json.enabled, false);
        assert.equal(res.json.configured, false);
        assert.equal(res.json.connected, false);
      },
    },

    // =========================================================================
    // AREA 7: Local Privacy, Data Isolation, Report Reopen & Lifecycle (5)
    // =========================================================================
    {
      id: "T1-A7-01",
      area: 7,
      title: "Newly registered account starts with zero server days until explicit sync",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const days = await apiRequest(harness.apiUrl, "/v1/days", { token: user.token });
        assert.equal(days.status, 200);
        assert.deepEqual(days.json, []);
      },
    },
    {
      id: "T1-A7-02",
      area: 7,
      title: "Student can reopen a reviewed report, clearing reviewed_at and unlocking edits",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const today = isoDateOffset(0);
        const entry = await createEntryViaApi(harness.apiUrl, student.token, { date: today });
        await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });
        await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/reports/${today}/review`,
          { method: "POST", token: coach.token }
        );

        const reopen = await apiRequest(harness.apiUrl, `/v1/reports/${today}/reopen`, {
          method: "POST",
          token: student.token,
        });
        assert.equal(reopen.status, 200, reopen.text);
        assert.equal(reopen.json.status, "reopened");
        assert.equal(reopen.json.reviewed_at, null);
        assert.equal(reopen.json.reviewed_by, null);

        const patch = await apiRequest(harness.apiUrl, `/v1/entries/${entry.id}`, {
          method: "PATCH",
          token: student.token,
          body: { title: "Modifié après réouverture" },
        });
        assert.equal(patch.status, 200);
      },
    },
    {
      id: "T1-A7-03",
      area: 7,
      title: "Account data isolation keeps days, shares, and recipes strictly private per user",
      async run({ harness }) {
        const userA = await registerUser(harness.apiUrl);
        const userB = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, userA.token, { date: today, title: "Donnée A" });
        await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: userA.token,
          body: { name: "Share A", date_from: today, date_to: today, permissions: { daily_summary: true } },
        });

        const daysB = await apiRequest(harness.apiUrl, "/v1/days", { token: userB.token });
        const sharesB = await apiRequest(harness.apiUrl, "/v1/shares", { token: userB.token });
        assert.deepEqual(daysB.json, []);
        assert.deepEqual(sharesB.json, []);
      },
    },
    {
      id: "T1-A7-04",
      area: 7,
      title: "PUT /v1/days/{date}/status supports closed/open and completed/reopened transitions",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const s1 = await apiRequest(harness.apiUrl, `/v1/days/${today}/status`, {
          method: "PUT",
          token: user.token,
          body: { status: "closed" },
        });
        assert.equal(s1.status, 200);
        assert.equal(s1.json.status, "completed");

        const s2 = await apiRequest(harness.apiUrl, `/v1/days/${today}/status`, {
          method: "PUT",
          token: user.token,
          body: { status: "open" },
        });
        assert.equal(s2.status, 200);
        assert.equal(s2.json.status, "reopened");
      },
    },
    {
      id: "T1-A7-05",
      area: 7,
      title: "Timezone metadata persists across entry sync and DayResponse",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          timezone: "America/Martinique",
          category: "note",
          title: "Note fuseau",
          source: "Note fuseau",
          values: {},
          estimated: false,
        });
        const day = await apiRequest(harness.apiUrl, `/v1/days/${today}`, { token: user.token });
        assert.equal(day.status, 200);
        assert.equal(day.json.timezone, "America/Martinique");
      },
    },

    // =========================================================================
    // AREA 8: Security Headers, Observability, Gateway & Static Parity (5)
    // =========================================================================
    {
      id: "T1-A8-01",
      area: 8,
      title: "Static proxy serves all PWA assets including mobile.css and zbar.wasm with MIME & security headers",
      async run({ harness }) {
        const expectedAssets = [
          ["/", "text/html"],
          ["/index.html", "text/html"],
          ["/styles.css", "text/css"],
          ["/share.css", "text/css"],
          ["/mobile.css", "text/css"],
          ["/app.js", "application/javascript"],
          ["/api-client.js", "application/javascript"],
          ["/progress-charts.js", "application/javascript"],
          ["/progress-photos.js", "application/javascript"],
          ["/ai-summaries.js", "application/javascript"],
          ["/barcode-scanner.js", "application/javascript"],
          ["/barcode-polyfill-loader.js", "application/javascript"],
          ["/service-worker.js", "application/javascript"],
          ["/manifest.webmanifest", "application/manifest+json"],
          ["/icon.svg", "image/svg+xml"],
          ["/vendor/barcode/zbar-wasm.js", "application/javascript"],
          ["/vendor/barcode/zbar.wasm", "application/wasm"],
          ["/vendor/barcode/barcode-detector-polyfill.js", "application/javascript"],
        ];
        for (const [assetPath, mimePrefix] of expectedAssets) {
          const resp = await fetch(`${harness.webUrl}${assetPath}`);
          assert.equal(resp.status, 200, `Expected 200 for ${assetPath}, got ${resp.status}`);
          assert.ok(
            (resp.headers.get("content-type") || "").includes(mimePrefix),
            `Expected ${mimePrefix} for ${assetPath}, got ${resp.headers.get("content-type")}`
          );
          assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
          assert.equal(resp.headers.get("x-frame-options"), "DENY");
          assert.equal(resp.headers.get("referrer-policy"), "no-referrer");
          await resp.arrayBuffer();
        }
      },
    },
    {
      id: "T1-A8-02",
      area: 8,
      title: "/health and /ready return 200 directly and through the reverse proxy",
      async run({ harness }) {
        for (const base of [harness.apiUrl, harness.webUrl]) {
          const h = await apiRequest(base, "/health");
          assert.equal(h.status, 200);
          assert.equal(h.json.status, "ok");

          const r = await apiRequest(base, "/ready");
          assert.equal(r.status, 200);
          assert.equal(r.json.status, "ready");
        }
      },
    },
    {
      id: "T1-A8-03",
      area: 8,
      title: "API responses enforce SecurityHeadersMiddleware headers",
      async run({ harness }) {
        const res = await apiRequest(harness.apiUrl, "/health");
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal(res.headers.get("content-security-policy"), "default-src 'none'");
        assert.equal(res.headers.get("x-content-type-options"), "nosniff");
        assert.equal(res.headers.get("x-frame-options"), "DENY");
        assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
      },
    },
    {
      id: "T1-A8-04",
      area: 8,
      title: "Observability: X-Correlation-ID header and /metrics Prometheus exposition (M2 #9)",
      async run({ harness }) {
        const res = await apiRequest(harness.webUrl, "/health", {
          headers: { "X-Correlation-ID": "e2e-trace-12345" },
        });
        assert.equal(res.status, 200);
        const corrId = res.headers.get("x-correlation-id");
        assert.ok(corrId && corrId.length > 0, "Expected X-Correlation-ID response header");

        const metrics = await apiRequest(harness.webUrl, "/metrics");
        assert.equal(metrics.status, 200, `Expected 200 on /metrics, got ${metrics.status}`);
        assert.match(metrics.text, /# (HELP|TYPE)/, "Expected Prometheus exposition format on /metrics");
      },
    },
    {
      id: "T1-A8-05",
      area: 8,
      title: "OpenAPI schema at /openapi.json is valid and exposes core Clair routes",
      async run({ harness }) {
        const res = await apiRequest(harness.webUrl, "/openapi.json");
        assert.equal(res.status, 200, res.text);
        assert.equal(res.json.info.title, "Clair Health Journal API");
        assert.match(res.json.info.version, /^\d+\.\d+\.\d+$/);
        for (const route of ["/v1/days", "/v1/entries", "/v1/shares", "/v1/coach/dashboard", "/v1/progress-charts"]) {
          assert.ok(res.json.paths[route], `Missing ${route} in OpenAPI schema`);
        }
      },
    },
  ];
}
