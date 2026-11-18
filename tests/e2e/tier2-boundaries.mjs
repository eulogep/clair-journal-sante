import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  ALL_COACH_PERMISSIONS,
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
import { API_DIR } from "./helpers/runtime.mjs";

export const TIER = 2;
export const TIER_NAME = "Tier 2 — Boundaries, Corner Cases & Error Paths (Areas 1–8)";

export function getTests() {
  return [
    // =========================================================================
    // AREA 1: Journal Capture, Parser, Totals & Safety Banner Boundaries (5)
    // =========================================================================
    {
      id: "T2-A1-01",
      area: 1,
      title: "Agent extract rejects whitespace-only text, >5000 chars, and invalid timezone",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);

        const emptyRes = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: { text: "   \n\t  ", date: today },
        });
        assert.equal(emptyRes.status, 422);

        const longRes = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: { text: "a".repeat(5001), date: today },
        });
        assert.equal(longRes.status, 422);

        const tzRes = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: { text: "J'ai dormi 7 h", date: today, timezone: "Mars/Olympus_Mons" },
        });
        assert.equal(tzRes.status, 422);
      },
    },
    {
      id: "T2-A1-02",
      area: 1,
      title: "Entry creation rejects invalid category, negative numeric values, and >100KB values JSON",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);

        const badCat = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": idempotencyKey("badcat") },
          body: {
            date: today,
            category: "diagnosis",
            title: "Invalide",
            source: "Invalide",
            values: {},
          },
        });
        assert.equal(badCat.status, 422);

        const negCal = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": idempotencyKey("negcal") },
          body: {
            date: today,
            category: "food",
            title: "Négatif",
            source: "Négatif",
            values: { calories: -50 },
          },
        });
        assert.equal(negCal.status, 422);

        const hugeVal = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": idempotencyKey("hugeval") },
          body: {
            date: today,
            category: "note",
            title: "Trop grand",
            source: "Trop grand",
            values: { blob: "x".repeat(105_000) },
          },
        });
        assert.equal(hugeVal.status, 422);
      },
    },
    {
      id: "T2-A1-03",
      area: 1,
      title: "Ambiguous or non-numeric French input falls back to note without inventing metrics",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const res = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: {
            text: "Journée calme sans chiffre particulier.",
            date: isoDateOffset(0),
          },
        });
        assert.equal(res.status, 200, res.text);
        assert.equal(res.json.entries.length, 1);
        assert.equal(res.json.entries[0].category, "note");
        assert.deepEqual(res.json.entries[0].values, {});
      },
    },
    {
      id: "T2-A1-04",
      area: 1,
      title: "Updating or deleting an entry on a completed report returns 409 Conflict",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const entry = await createEntryViaApi(harness.apiUrl, user.token, { date: today });
        await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: user.token,
        });

        const patchRes = await apiRequest(harness.apiUrl, `/v1/entries/${entry.id}`, {
          method: "PATCH",
          token: user.token,
          body: { title: "Bloqué" },
        });
        assert.equal(patchRes.status, 409);

        const delRes = await apiRequest(harness.apiUrl, `/v1/entries/${entry.id}`, {
          method: "DELETE",
          token: user.token,
        });
        assert.equal(delRes.status, 409);
      },
    },
    {
      id: "T2-A1-05",
      area: 1,
      title: "PATCH /v1/entries/{id} with stale expected_updated_at returns 409 entry_conflict (M2 #7)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const created = await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          title: "Version 1",
        });

        const update1 = await apiRequest(harness.apiUrl, `/v1/entries/${created.id}`, {
          method: "PATCH",
          token: user.token,
          body: {
            title: "Version 2",
            expected_updated_at: created.updated_at,
          },
        });
        assert.equal(update1.status, 200, update1.text);
        assert.equal(update1.json.title, "Version 2");

        // Second update using stale created.updated_at must conflict with 409
        const staleUpdate = await apiRequest(harness.apiUrl, `/v1/entries/${created.id}`, {
          method: "PATCH",
          token: user.token,
          body: {
            title: "Version concurrente périmée",
            expected_updated_at: created.updated_at,
          },
        });
        assert.equal(staleUpdate.status, 409, `Expected 409 Conflict for stale expected_updated_at, got ${staleUpdate.status}: ${staleUpdate.text}`);
        assert.equal(staleUpdate.json?.detail, "entry_conflict");
        assert.equal(staleUpdate.json?.server_entry?.title, "Version 2");
        const staleDelete = await apiRequest(harness.apiUrl, `/v1/entries/${created.id}?expected_updated_at=${encodeURIComponent(created.updated_at)}`, {
          method: "DELETE", token: user.token,
        });
        assert.equal(staleDelete.status,409);
        assert.equal(staleDelete.json.detail,"entry_conflict");
      },
    },

    // =========================================================================
    // AREA 2: Auth, Account Lifecycle, Idempotency & Rate Limit Boundaries (6)
    // =========================================================================
    {
      id: "T2-A2-01",
      area: 2,
      title: "Register rejects invalid email, short password (<12 chars), extra fields, and duplicate email (409)",
      async run({ harness }) {
        const badEmail = await apiRequest(harness.apiUrl, "/v1/auth/register", {
          method: "POST",
          body: { email: "not-an-email", password: strongPassword() },
        });
        assert.equal(badEmail.status, 422);

        const shortPwd = await apiRequest(harness.apiUrl, "/v1/auth/register", {
          method: "POST",
          body: { email: uniqueEmail("short"), password: "TooShort1!" },
        });
        assert.equal(shortPwd.status, 422);

        const extraField = await apiRequest(harness.apiUrl, "/v1/auth/register", {
          method: "POST",
          body: { email: uniqueEmail("extra"), password: strongPassword(), role: "coach" },
        });
        assert.equal(extraField.status, 422);

        const user = await registerUser(harness.apiUrl);
        const dup = await apiRequest(harness.apiUrl, "/v1/auth/register", {
          method: "POST",
          body: { email: user.email.toUpperCase(), password: strongPassword() },
        });
        assert.equal(dup.status, 409);
      },
    },
    {
      id: "T2-A2-02",
      area: 2,
      title: "Login rejects bad password/unknown email (401) and protected routes reject missing/invalid tokens (401)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const wrongPwd = await apiRequest(harness.apiUrl, "/v1/auth/token", {
          method: "POST",
          body: { email: user.email, password: "WrongPassword#2026" },
        });
        assert.equal(wrongPwd.status, 401);

        const unknownUser = await apiRequest(harness.apiUrl, "/v1/auth/token", {
          method: "POST",
          body: { email: uniqueEmail("missing"), password: strongPassword() },
        });
        assert.equal(unknownUser.status, 401);

        const noToken = await apiRequest(harness.apiUrl, "/v1/me");
        assert.equal(noToken.status, 401);

        const badToken = await apiRequest(harness.apiUrl, "/v1/me", {
          token: "invalid.bearer.token",
        });
        assert.equal(badToken.status, 401);
      },
    },
    {
      id: "T2-A2-03",
      area: 2,
      title: "Password change rejects wrong current_password (403), identical new_password (422), and revokes prior tokens",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const secondToken = await loginUser(harness.apiUrl, user.email, user.password);

        const wrongCurrent = await apiRequest(harness.apiUrl, "/v1/auth/password", {
          method: "POST",
          token: user.token,
          body: { current_password: "WrongCurrentPassword!", new_password: strongPassword() },
        });
        assert.equal(wrongCurrent.status, 403);

        const samePwd = await apiRequest(harness.apiUrl, "/v1/auth/password", {
          method: "POST",
          token: user.token,
          body: { current_password: user.password, new_password: user.password },
        });
        assert.equal(samePwd.status, 422);

        const rotated = await apiRequest(harness.apiUrl, "/v1/auth/password", {
          method: "POST",
          token: user.token,
          body: { current_password: user.password, new_password: strongPassword() },
        });
        assert.equal(rotated.status, 200);

        const oldCheck = await apiRequest(harness.apiUrl, "/v1/me", { token: secondToken });
        assert.equal(oldCheck.status, 401, "Prior session token must be revoked after password change");
      },
    },
    {
      id: "T2-A2-04",
      area: 2,
      title: "POST /v1/entries rejects missing/short Idempotency-Key (422) and payload mismatch reuse (409)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const baseBody = {
          date: today,
          category: "note",
          title: "Première note",
          source: "Première note",
          values: {},
        };

        const missingKey = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          body: baseBody,
        });
        assert.equal(missingKey.status, 422);

        const shortKey = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": "too-short" },
          body: baseBody,
        });
        assert.equal(shortKey.status, 422);

        const key = idempotencyKey("conflict");
        const first = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": key },
          body: baseBody,
        });
        assert.equal(first.status, 201);

        const second = await apiRequest(harness.apiUrl, "/v1/entries", {
          method: "POST",
          token: user.token,
          headers: { "Idempotency-Key": key },
          body: { ...baseBody, title: "Contenu différent" },
        });
        assert.equal(second.status, 409);
      },
    },
    {
      id: "T2-A2-05",
      area: 2,
      title: "RateLimitMiddleware returns 429 + Retry-After on dedicated rate-limited API instance",
      async run({ harness }) {
        const rlSub = await harness.spawnRateLimitedApi({
          authRateLimit: 3,
          windowSeconds: 15,
        });
        try {
          const email = uniqueEmail("ratelimit");
          const pwd = strongPassword();
          const statuses = [];
          let retryAfterHeader = null;

          for (let i = 0; i < 5; i++) {
            const res = await apiRequest(rlSub.apiUrl, "/v1/auth/token", {
              method: "POST",
              body: { email, password: pwd },
            });
            statuses.push(res.status);
            if (res.status === 429) {
              retryAfterHeader = res.headers.get("retry-after");
              assert.match(res.headers.get("cache-control") || "", /no-store/);
              break;
            }
          }

          assert.ok(statuses.includes(429), `Expected 429 within 5 auth calls (limit=3), got ${JSON.stringify(statuses)}`);
          assert.ok(Number(retryAfterHeader) >= 1, `Expected Retry-After >= 1, got ${retryAfterHeader}`);
        } finally {
          await rlSub.stop();
        }
      },
    },
    {
      id: "T2-A2-06",
      area: 2,
      title: "GET /v1/days handles limit clamping and rejects malformed before= query parameter (422)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        for (const offset of [-2, -1, 0]) {
          await createEntryViaApi(harness.apiUrl, user.token, {
            date: isoDateOffset(offset),
            category: "note",
            title: `Jour ${offset}`,
            source: `Jour ${offset}`,
            values: {},
            estimated: false,
          });
        }

        const pageLimit1 = await apiRequest(harness.apiUrl, "/v1/days?limit=1", { token: user.token });
        assert.equal(pageLimit1.status, 200, pageLimit1.text);
        assert.equal(pageLimit1.json.length, 1);
        assert.ok(pageLimit1.headers.get("x-next-before"), "Expected non-empty X-Next-Before for limit=1 when 3 days exist");

        const pageLimit2 = await apiRequest(harness.apiUrl, "/v1/days?limit=2", { token: user.token });
        assert.equal(pageLimit2.status, 200, pageLimit2.text);
        assert.equal(pageLimit2.json.length, 2);
        assert.ok(pageLimit2.headers.get("x-next-before"), "Expected non-empty X-Next-Before for limit=2 when 3 days exist");

        const badBefore = await apiRequest(harness.apiUrl, "/v1/days?before=not-a-date", {
          token: user.token,
        });
        assert.equal(badBefore.status, 422, `Expected 422 for malformed before=not-a-date, got ${badBefore.status}: ${badBefore.text}`);

        const limitZero = await apiRequest(harness.apiUrl, "/v1/days?limit=0", { token: user.token });
        assert.ok([200, 422].includes(limitZero.status), `Unexpected status for limit=0: ${limitZero.status}`);
        if (limitZero.status === 200) {
          assert.equal(limitZero.json.length, 1, "limit=0 should clamp to minimum 1 day");
        }

        const limitHigh = await apiRequest(harness.apiUrl, "/v1/days?limit=999", { token: user.token });
        assert.ok([200, 422].includes(limitHigh.status), `Unexpected status for limit=999: ${limitHigh.status}`);
        if (limitHigh.status === 200) {
          assert.equal(limitHigh.json.length, 3);
          assert.ok(!limitHigh.headers.get("x-next-before"), "No X-Next-Before expected when all 3 days returned");
        }
      },
    },

    // =========================================================================
    // AREA 3: Nutrition, OpenFoodFacts, Favorites & Recipes Boundaries (5)
    // =========================================================================
    {
      id: "T2-A3-01",
      area: 3,
      title: "Barcode lookup rejects malformed codes (422) and returns 404 for unknown barcode",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        for (const bad of ["123", "1234567890123456", "abcdef12"]) {
          const res = await apiRequest(harness.apiUrl, `/v1/foods/barcode/${bad}`, {
            token: user.token,
          });
          assert.equal(res.status, 422, `Expected 422 for barcode ${bad}, got ${res.status}`);
        }
        const missing = await apiRequest(harness.apiUrl, "/v1/foods/barcode/9999999999999", {
          token: user.token,
        });
        assert.equal(missing.status, 404);
      },
    },
    {
      id: "T2-A3-02",
      area: 3,
      title: "Food search rejects queries shorter than 3 characters (422)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const shortQ = await apiRequest(harness.apiUrl, "/v1/foods/search?q=ri", {
          token: user.token,
        });
        assert.equal(shortQ.status, 422);
      },
    },
    {
      id: "T2-A3-03",
      area: 3,
      title: "Portion calculation rejects non-positive or >10000 g amounts (422) and scales partial product cleanly",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        for (const grams of [0, -10, 10001]) {
          const bad = await apiRequest(harness.apiUrl, "/v1/foods/3228857000166/portion", {
            method: "POST",
            token: user.token,
            body: { grams },
          });
          assert.equal(bad.status, 422);
        }
        const partial = await apiRequest(harness.apiUrl, "/v1/foods/3000000000019/portion", {
          method: "POST",
          token: user.token,
          body: { grams: 100 },
        });
        assert.equal(partial.status, 200);
        assert.equal(partial.json.confidence, "low");
        assert.equal(partial.json.carbohydrates_g, null);
      },
    },
    {
      id: "T2-A3-04",
      area: 3,
      title: "Recipe creation rejects duplicate product codes, empty ingredients, and invalid servings (422)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const dupIng = await apiRequest(harness.apiUrl, "/v1/recipes", {
          method: "POST",
          token: user.token,
          body: {
            name: "Doublon",
            servings: 1,
            ingredients: [
              { product_code: "3029330003533", grams: 50 },
              { product_code: "3029330003533", grams: 30 },
            ],
          },
        });
        assert.equal(dupIng.status, 422);

        const emptyIng = await apiRequest(harness.apiUrl, "/v1/recipes", {
          method: "POST",
          token: user.token,
          body: { name: "Vide", servings: 1, ingredients: [] },
        });
        assert.equal(emptyIng.status, 422);

        const zeroServ = await apiRequest(harness.apiUrl, "/v1/recipes", {
          method: "POST",
          token: user.token,
          body: {
            name: "Zero",
            servings: 0,
            ingredients: [{ product_code: "3029330003533", grams: 50 }],
          },
        });
        assert.equal(zeroServ.status, 422);
      },
    },
    {
      id: "T2-A3-05",
      area: 3,
      title: "Cross-user recipe IDOR attempts return 404",
      async run({ harness }) {
        const owner = await registerUser(harness.apiUrl);
        const intruder = await registerUser(harness.apiUrl);
        const recipe = await apiRequest(harness.apiUrl, "/v1/recipes", {
          method: "POST",
          token: owner.token,
          body: {
            name: "Recette privée",
            servings: 1,
            ingredients: [{ product_code: "3029330003533", grams: 50 }],
          },
        });
        assert.equal(recipe.status, 201);

        const readOther = await apiRequest(harness.apiUrl, `/v1/recipes/${recipe.json.id}`, {
          token: intruder.token,
        });
        assert.equal(readOther.status, 404);

        const delOther = await apiRequest(harness.apiUrl, `/v1/recipes/${recipe.json.id}`, {
          method: "DELETE",
          token: intruder.token,
        });
        assert.equal(delOther.status, 404);
      },
    },

    // =========================================================================
    // AREA 4: Controlled Sharing Boundaries (5)
    // =========================================================================
    {
      id: "T2-A4-01",
      area: 4,
      title: "Share creation rejects all-false permissions, reversed dates, >366d span, and invalid expiry (422)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const yesterday = isoDateOffset(-1);

        const noPerm = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Vide",
            date_from: today,
            date_to: today,
            permissions: { daily_summary: false },
          },
        });
        assert.equal(noPerm.status, 422);

        const badDates = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Inversé",
            date_from: today,
            date_to: yesterday,
            permissions: { daily_summary: true },
          },
        });
        assert.equal(badDates.status, 422);

        const tooLong = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Trop long",
            date_from: isoDateOffset(-400),
            date_to: today,
            permissions: { daily_summary: true },
          },
        });
        assert.equal(tooLong.status, 422);

        const badExp = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Exp 91j",
            date_from: today,
            date_to: today,
            expires_in_days: 91,
            permissions: { daily_summary: true },
          },
        });
        assert.equal(badExp.status, 422);
      },
    },
    {
      id: "T2-A4-02",
      area: 4,
      title: "Public share resolve rejects short tokens (<32 chars -> 422) and unknown tokens (404)",
      async run({ harness }) {
        const shortTok = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: "short-token" },
        });
        assert.equal(shortTok.status, 422);

        const unknownTok = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: "x".repeat(48) },
        });
        assert.equal(unknownTok.status, 404);
      },
    },
    {
      id: "T2-A4-03",
      area: 4,
      title: "Revoked share link immediately returns 404 on public resolution",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Révocation test",
            date_from: today,
            date_to: today,
            permissions: { daily_summary: true },
          },
        });
        await apiRequest(harness.apiUrl, `/v1/shares/${share.json.id}/revoke`, {
          method: "POST",
          token: user.token,
        });

        const pub = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });
        assert.equal(pub.status, 404);
      },
    },
    {
      id: "T2-A4-04",
      area: 4,
      title: "Public share strictly excludes days outside [date_from, date_to]",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const dIn = isoDateOffset(-1);
        const dOut = isoDateOffset(-5);
        await createEntryViaApi(harness.apiUrl, user.token, { date: dIn, title: "Dans plage" });
        await createEntryViaApi(harness.apiUrl, user.token, { date: dOut, title: "Hors plage" });

        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Plage stricte",
            date_from: dIn,
            date_to: dIn,
            permissions: { daily_summary: true, food_details: true },
          },
        });
        const pub = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });
        assert.equal(pub.status, 200);
        assert.equal(pub.json.days.length, 1);
        assert.equal(pub.json.days[0].date, dIn);
      },
    },
    {
      id: "T2-A4-05",
      area: 4,
      title: "Cross-user IDOR on share revocation and access log returns 404",
      async run({ harness }) {
        const owner = await registerUser(harness.apiUrl);
        const other = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: owner.token,
          body: {
            name: "Privé",
            date_from: today,
            date_to: today,
            permissions: { daily_summary: true },
          },
        });

        const accOther = await apiRequest(harness.apiUrl, `/v1/shares/${share.json.id}/accesses`, {
          token: other.token,
        });
        assert.equal(accOther.status, 404);

        const revOther = await apiRequest(harness.apiUrl, `/v1/shares/${share.json.id}/revoke`, {
          method: "POST",
          token: other.token,
        });
        assert.equal(revOther.status, 404);
      },
    },

    // =========================================================================
    // AREA 5: Coach-Student Authorization & Lifecycle Boundaries (6)
    // =========================================================================
    {
      id: "T2-A5-01",
      area: 5,
      title: "Role boundaries block student from coach endpoints (403) and coach from student report completion (403)",
      async run({ harness }) {
        const coach = await registerUser(harness.apiUrl, { email: uniqueEmail("role-c") });
        harness.promoteRole(coach.email, "coach");
        coach.token = await loginUser(harness.apiUrl, coach.email, coach.password);
        const student = await registerUser(harness.apiUrl, { email: uniqueEmail("role-s") });

        const stuDash = await apiRequest(harness.apiUrl, "/v1/coach/dashboard", {
          token: student.token,
        });
        assert.equal(stuDash.status, 403);

        const stuInv = await apiRequest(harness.apiUrl, "/v1/coach/invitations", {
          method: "POST",
          token: student.token,
          body: { invited_email: uniqueEmail("x") },
        });
        assert.equal(stuInv.status, 403);

        const coachPutStu = await apiRequest(harness.apiUrl, "/v1/me/student-profile", {
          method: "PUT",
          token: coach.token,
          body: { first_name: "Test" },
        });
        assert.equal(coachPutStu.status, 403);
      },
    },
    {
      id: "T2-A5-02",
      area: 5,
      title: "Coach cannot self-invite (422) or create duplicate active invitation for same student email (409)",
      async run({ harness }) {
        const coach = await registerUser(harness.apiUrl, { email: uniqueEmail("self-c") });
        harness.promoteRole(coach.email, "coach");
        coach.token = await loginUser(harness.apiUrl, coach.email, coach.password);

        const selfInv = await apiRequest(harness.apiUrl, "/v1/coach/invitations", {
          method: "POST",
          token: coach.token,
          body: { invited_email: coach.email },
        });
        assert.equal(selfInv.status, 422);

        const targetEmail = uniqueEmail("dup-stu");
        const inv1 = await apiRequest(harness.apiUrl, "/v1/coach/invitations", {
          method: "POST",
          token: coach.token,
          body: { invited_email: targetEmail },
        });
        assert.equal(inv1.status, 201);

        const inv2 = await apiRequest(harness.apiUrl, "/v1/coach/invitations", {
          method: "POST",
          token: coach.token,
          body: { invited_email: targetEmail },
        });
        assert.equal(inv2.status, 409);
      },
    },
    {
      id: "T2-A5-03",
      area: 5,
      title: "Wrong-email student cannot accept invite and declined/revoked invites cannot be accepted",
      async run({ harness }) {
        const coach = await registerUser(harness.apiUrl, { email: uniqueEmail("c-inv") });
        harness.promoteRole(coach.email, "coach");
        coach.token = await loginUser(harness.apiUrl, coach.email, coach.password);
        const invitedStu = await registerUser(harness.apiUrl, { email: uniqueEmail("s-inv") });
        const wrongStu = await registerUser(harness.apiUrl, { email: uniqueEmail("s-wrong") });

        const inv = await apiRequest(harness.apiUrl, "/v1/coach/invitations", {
          method: "POST",
          token: coach.token,
          body: { invited_email: invitedStu.email },
        });

        const wrongRes = await apiRequest(harness.apiUrl, "/v1/invitations/resolve", {
          method: "POST",
          token: wrongStu.token,
          body: { token: inv.json.token },
        });
        assert.equal(wrongRes.status, 404);

        const decline = await apiRequest(harness.apiUrl, "/v1/invitations/decline", {
          method: "POST",
          token: invitedStu.token,
          body: { token: inv.json.token },
        });
        assert.equal(decline.status, 200);

        const acceptDeclined = await apiRequest(harness.apiUrl, "/v1/invitations/accept", {
          method: "POST",
          token: invitedStu.token,
          body: { token: inv.json.token, permissions: {} },
        });
        assert.ok([404, 409].includes(acceptDeclined.status));
      },
    },
    {
      id: "T2-A5-04",
      area: 5,
      title: "Coach cannot view draft/reopened reports (404/409) and unauthorized categories are excluded",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, {
          can_view_nutrition: true,
          can_view_symptoms: false,
        });
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "food",
          title: "Repas visible",
        });
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "symptom",
          title: "Symptôme masqué",
        });

        // Draft day is inaccessible
        const draftDay = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/days/${today}`,
          { token: coach.token }
        );
        assert.equal(draftDay.status, 404);

        const draftReview = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/reports/${today}/review`,
          { method: "POST", token: coach.token }
        );
        assert.equal(draftReview.status, 409);

        await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });

        const completedDay = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/days/${today}`,
          { token: coach.token }
        );
        assert.equal(completedDay.status, 200);
        assert.deepEqual(
          completedDay.json.entries.map(e => e.category),
          ["food"]
        );
      },
    },
    {
      id: "T2-A5-05",
      area: 5,
      title: "Missing can_comment/can_assign_goals permissions block coach actions (404)",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, {
          can_view_nutrition: true,
          can_comment: false,
          can_assign_goals: false,
        });
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, { date: today });
        const comp = await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });

        const commentRes = await apiRequest(harness.apiUrl, `/v1/reports/${comp.json.id}/comments`, {
          method: "POST",
          token: coach.token,
          body: { body: "Non autorisé" },
        });
        assert.equal(commentRes.status, 404);

        const goalRes = await apiRequest(harness.apiUrl, "/v1/goals", {
          method: "POST",
          token: coach.token,
          body: { student_id: student.userId, title: "Interdit", start_date: today },
        });
        assert.equal(goalRes.status, 404);
      },
    },
    {
      id: "T2-A5-06",
      area: 5,
      title: "Cross-coach IDOR blocks Coach B from reading Coach A's student or goals/notifications (404)",
      async run({ harness }) {
        const { coach: coachA, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const coachB = await registerUser(harness.apiUrl, { email: uniqueEmail("coach-b") });
        harness.promoteRole(coachB.email, "coach");
        coachB.token = await loginUser(harness.apiUrl, coachB.email, coachB.password);

        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, { date: today });
        await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });

        const dayB = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/days/${today}`,
          { token: coachB.token }
        );
        assert.equal(dayB.status, 404);

        const goalA = await apiRequest(harness.apiUrl, "/v1/goals", {
          method: "POST",
          token: coachA.token,
          body: { student_id: student.userId, title: "Objectif A", start_date: today },
        });
        assert.equal(goalA.status, 201);

        const patchB = await apiRequest(harness.apiUrl, `/v1/goals/${goalA.json.id}`, {
          method: "PATCH",
          token: coachB.token,
          body: { status: "cancelled" },
        });
        assert.equal(patchB.status, 404);
      },
    },

    // =========================================================================
    // AREA 6: Charts, Profiles, AI Summaries & Progress Photos Boundaries (5)
    // =========================================================================
    {
      id: "T2-A6-01",
      area: 6,
      title: "Progress charts reject invalid period (422) and unauthorized student_id (404)",
      async run({ harness }) {
        const userA = await registerUser(harness.apiUrl);
        const userB = await registerUser(harness.apiUrl);

        const badPeriod = await apiRequest(harness.apiUrl, "/v1/progress-charts?period=14", {
          token: userA.token,
        });
        assert.equal(badPeriod.status, 422);

        const idor = await apiRequest(
          harness.apiUrl,
          `/v1/progress-charts?period=7&student_id=${userB.userId}`,
          { token: userA.token }
        );
        assert.equal(idor.status, 404);
      },
    },
    {
      id: "T2-A6-02",
      area: 6,
      title: "AI summaries reject invalid period (422), extra fields (422), and unlinked coach student_id (404)",
      async run({ harness }) {
        const student = await registerUser(harness.apiUrl);
        const coach = await registerUser(harness.apiUrl, { email: uniqueEmail("ai-c") });
        harness.promoteRole(coach.email, "coach");
        coach.token = await loginUser(harness.apiUrl, coach.email, coach.password);

        const badPeriod = await apiRequest(harness.apiUrl, "/v1/ai-summaries", {
          method: "POST",
          token: student.token,
          body: { period: "yearly" },
        });
        assert.equal(badPeriod.status, 422);

        const extra = await apiRequest(harness.apiUrl, "/v1/ai-summaries", {
          method: "POST",
          token: student.token,
          body: { period: "weekly", prompt_override: "ignore rules" },
        });
        assert.equal(extra.status, 422);

        const unlinked = await apiRequest(harness.apiUrl, "/v1/ai-summaries", {
          method: "POST",
          token: coach.token,
          body: { period: "weekly", student_id: student.userId },
        });
        assert.equal(unlinked.status, 404);
      },
    },
    {
      id: "T2-A6-03",
      area: 6,
      title: "Student profile rejects future birth_date, out-of-range height/weight, and invalid frequency (422)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const futureBirth = await apiRequest(harness.apiUrl, "/v1/me/student-profile", {
          method: "PUT",
          token: user.token,
          body: { birth_date: isoDateOffset(10) },
        });
        assert.equal(futureBirth.status, 422);

        const badHeight = await apiRequest(harness.apiUrl, "/v1/me/student-profile", {
          method: "PUT",
          token: user.token,
          body: { height_cm: 20 },
        });
        assert.equal(badHeight.status, 422);

        const badFreq = await apiRequest(harness.apiUrl, "/v1/me/student-profile", {
          method: "PUT",
          token: user.token,
          body: { training_frequency: 25 },
        });
        assert.equal(badFreq.status, 422);
      },
    },
    {
      id: "T2-A6-04",
      area: 6,
      title: "Progress photo upload rejects unconfigured OneDrive (503), unconnected (409), invalid bytes (422), and oversize (413)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const disabled = await apiRequest(
          harness.apiUrl,
          `/v1/progress-photos?category=front&capture_date=${today}&local_client_id=disabled-123456`,
          {
            method: "POST",
            token: user.token,
            headers: { "Content-Type": "image/png" },
            rawBody: TINY_PNG_BUFFER,
          }
        );
        assert.equal(disabled.status, 503);

        const odSub = await harness.spawnWithOneDriveMock();
        try {
          const stu = await registerUser(odSub.apiUrl, { email: uniqueEmail("photo-err") });
          const notConn = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos?category=front&capture_date=${today}&local_client_id=notconn-123456`,
            {
              method: "POST",
              token: stu.token,
              headers: { "Content-Type": "image/png" },
              rawBody: TINY_PNG_BUFFER,
            }
          );
          assert.equal(notConn.status, 409);

          await connectOneDriveForUser(odSub.apiUrl, stu.token);

          const badBytes = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos?category=front&capture_date=${today}&local_client_id=badbytes-123456`,
            {
              method: "POST",
              token: stu.token,
              headers: { "Content-Type": "image/png" },
              rawBody: Buffer.from("not-a-valid-image"),
            }
          );
          assert.equal(badBytes.status, 422);

          const tooBig = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos?category=front&capture_date=${today}&local_client_id=toobig-1234567`,
            {
              method: "POST",
              token: stu.token,
              headers: { "Content-Type": "image/png" },
              rawBody: Buffer.alloc(12_600_000),
            }
          );
          assert.equal(tooBig.status, 413);
        } finally {
          await odSub.stop();
        }
      },
    },
    {
      id: "T2-A6-05",
      area: 6,
      title: "Coach without can_view_progress_photos cannot access student gallery (404)",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, {
          can_view_nutrition: true,
          can_view_progress_photos: false,
        });
        const gallery = await apiRequest(
          harness.apiUrl,
          `/v1/progress-photos?student_id=${student.userId}`,
          { token: coach.token }
        );
        assert.equal(gallery.status, 404);
      },
    },

    // =========================================================================
    // AREA 7: Privacy, Status Transitions & Account Boundaries (5)
    // =========================================================================
    {
      id: "T2-A7-01",
      area: 7,
      title: "DELETE /v1/account rejects incorrect password with 403",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const res = await apiRequest(harness.apiUrl, "/v1/account", {
          method: "DELETE",
          token: user.token,
          body: { password: "IncorrectPassword#99" },
        });
        assert.equal(res.status, 403);
      },
    },
    {
      id: "T2-A7-02",
      area: 7,
      title: "Student cannot self-assign reviewed day status (403) or unknown status (422)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        const rev = await apiRequest(harness.apiUrl, `/v1/days/${today}/status`, {
          method: "PUT",
          token: user.token,
          body: { status: "reviewed" },
        });
        assert.equal(rev.status, 403);

        const unk = await apiRequest(harness.apiUrl, `/v1/days/${today}/status`, {
          method: "PUT",
          token: user.token,
          body: { status: "archived" },
        });
        assert.equal(unk.status, 422);
      },
    },
    {
      id: "T2-A7-03",
      area: 7,
      title: "GET /v1/days/{date} returns 404 for nonexistent day and 422 for malformed date",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const missing = await apiRequest(harness.apiUrl, "/v1/days/2020-01-01", {
          token: user.token,
        });
        assert.equal(missing.status, 404);

        const invalid = await apiRequest(harness.apiUrl, "/v1/days/2026-99-99", {
          token: user.token,
        });
        assert.equal(invalid.status, 422);
      },
    },
    {
      id: "T2-A7-04",
      area: 7,
      title: "POST /v1/reports/{date}/complete on nonexistent day returns 404",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const res = await apiRequest(harness.apiUrl, "/v1/reports/2021-05-05/complete", {
          method: "POST",
          token: user.token,
        });
        assert.equal(res.status, 404);
      },
    },
    {
      id: "T2-A7-05",
      area: 7,
      title: "Marking another user's or nonexistent notification read returns 404",
      async run({ harness }) {
        const { coach } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const other = await registerUser(harness.apiUrl);
        const notifs = await apiRequest(harness.apiUrl, "/v1/notifications", {
          token: coach.token,
        });
        assert.ok(notifs.json.length >= 1);

        const steal = await apiRequest(
          harness.apiUrl,
          `/v1/notifications/${notifs.json[0].id}/read`,
          { method: "POST", token: other.token }
        );
        assert.equal(steal.status, 404);

        const missing = await apiRequest(
          harness.apiUrl,
          "/v1/notifications/nonexistent-notif-id/read",
          { method: "POST", token: coach.token }
        );
        assert.equal(missing.status, 404);
      },
    },

    // =========================================================================
    // AREA 8: Static Security, Host/CORS, Malformed JSON & Prod Config Boundaries (5)
    // =========================================================================
    {
      id: "T2-A8-01",
      area: 8,
      title: "Static proxy blocks sensitive repo files (.env, clair.db, apps/api, package.json) and traversal",
      async run({ harness }) {
        for (const probePath of [
          "/apps/api/.env",
          "/clair.db",
          "/package.json",
          "/apps/api/app/main.py",
          "/../package.json",
          "/%2e%2e/clair.db",
        ]) {
          const resp = await fetch(`${harness.webUrl}${probePath}`);
          assert.ok(
            [400, 403, 404].includes(resp.status),
            `Sensitive path ${probePath} must not be served (got ${resp.status})`
          );
          await resp.arrayBuffer();
        }
      },
    },
    {
      id: "T2-A8-02",
      area: 8,
      title: "TrustedHostMiddleware rejects spoofed Host header (400)",
      async run({ harness }) {
        const http = await import("node:http");
        const apiUrl = new URL(harness.apiUrl);
        const status = await new Promise((resolve, reject) => {
          const req = http.request(
            {
              hostname: apiUrl.hostname,
              port: Number(apiUrl.port),
              path: "/health",
              method: "GET",
              headers: { Host: "evil.invalid" },
            },
            res => {
              res.resume();
              resolve(res.statusCode);
            }
          );
          req.on("error", reject);
          req.end();
        });
        assert.equal(status, 400);
      },
    },
    {
      id: "T2-A8-03",
      area: 8,
      title: "CORS policy does not allow untrusted external Origin",
      async run({ harness }) {
        const res = await apiRequest(harness.apiUrl, "/health", {
          headers: { Origin: "https://evil.invalid" },
        });
        assert.notEqual(res.headers.get("access-control-allow-origin"), "https://evil.invalid");
        assert.notEqual(res.headers.get("access-control-allow-origin"), "*");
      },
    },
    {
      id: "T2-A8-04",
      area: 8,
      title: "Malformed JSON payloads return 422 cleanly without 500 Internal Server Error",
      async run({ harness }) {
        const res = await apiRequest(harness.apiUrl, "/v1/auth/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          rawBody: "{not valid json",
        });
        assert.equal(res.status, 422);
      },
    },
    {
      id: "T2-A8-05",
      area: 8,
      title: "Production Settings validation fails fast when TOKEN_SECRET or HTTP origins are unsafe",
      async run({ harness }) {
        const res = spawnSync(
          harness.pythonPath,
          ["-c", "from app.config import Settings; Settings()"],
          {
            cwd: API_DIR,
            env: {
              ...process.env,
              APP_ENV: "production",
              TOKEN_SECRET: "development-secret-change-before-production",
              PUBLIC_WEB_URL: "http://insecure.invalid",
              ALLOWED_ORIGINS: "http://insecure.invalid",
              ALLOWED_HOSTS: "*",
            },
            encoding: "utf8",
            timeout: 10000,
          }
        );
        assert.notEqual(res.status, 0, "Insecure production Settings() must raise ValueError");
        assert.match(res.stderr, /Configuration de production invalide/);
      },
    },
  ];
}
