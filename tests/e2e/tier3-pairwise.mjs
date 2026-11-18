import assert from "node:assert/strict";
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

export const TIER = 3;
export const TIER_NAME = "Tier 3 — Cross-Feature Pairwise Combinations";

export function getTests() {
  return [
    {
      id: "T3-01",
      area: 6,
      areas: [1, 6],
      title: "Extract -> Entry Create -> Report Complete -> Progress Charts -> AI Summary",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);

        const extractRes = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
          method: "POST",
          token: user.token,
          body: { text: "J'ai dormi 8 h et bu 1,5 l d'eau.", date: today },
        });
        assert.equal(extractRes.status, 200);
        assert.ok(extractRes.json.entries.length >= 2);

        for (const item of extractRes.json.entries) {
          await createEntryViaApi(harness.apiUrl, user.token, {
            date: today,
            category: item.category,
            title: item.title,
            source: item.source,
            values: item.values,
            estimated: item.estimated,
            confidence: item.confidence,
          });
        }

        const completeRes = await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: user.token,
        });
        assert.equal(completeRes.status, 200);
        assert.equal(completeRes.json.totals.water_ml, 1500);

        const charts = await apiRequest(harness.apiUrl, "/v1/progress-charts?period=7", {
          token: user.token,
        });
        assert.equal(charts.status, 200);
        const sleepSeries = charts.json.series.find(s => s.metric === "sleep");
        const hydrationSeries = charts.json.series.find(s => s.metric === "hydration");
        const reportSeries = charts.json.series.find(s => s.metric === "report_frequency");
        assert.equal(sleepSeries.points.at(-1).value, 8);
        assert.equal(hydrationSeries.points.at(-1).value, 1500);
        assert.equal(reportSeries.points.at(-1).value, 1);

        const summary = await apiRequest(harness.apiUrl, "/v1/ai-summaries", {
          method: "POST",
          token: user.token,
          body: { period: "daily", date_to: today },
        });
        assert.equal(summary.status, 200);
        assert.equal(summary.json.provider, "deterministic");
        assert.ok(summary.json.observations.length >= 1);
      },
    },
    {
      id: "T3-02",
      area: 5,
      areas: [4, 5],
      title: "Student Report Complete -> Coach Notification -> Dashboard -> Review & Comment -> Student Read",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "activity",
          title: "Vélo 40 min",
          values: { minutes: 40 },
        });
        const comp = await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });
        assert.equal(comp.status, 200);

        const coachNotifs = await apiRequest(harness.apiUrl, "/v1/notifications", {
          token: coach.token,
        });
        assert.ok(coachNotifs.json.some(n => n.type === "student_report_completed"));

        const dash = await apiRequest(harness.apiUrl, "/v1/coach/dashboard", {
          token: coach.token,
        });
        assert.equal(dash.json.summary.completed_reports_7, 1);
        assert.equal(dash.json.summary.unreviewed_reports, 1);

        await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/reports/${today}/review`,
          { method: "POST", token: coach.token }
        );
        await apiRequest(harness.apiUrl, `/v1/reports/${comp.json.id}/comments`, {
          method: "POST",
          token: coach.token,
          body: { body: "Séance bien documentée." },
        });

        const stuNotifs = await apiRequest(harness.apiUrl, "/v1/notifications", {
          token: student.token,
        });
        assert.ok(stuNotifs.json.some(n => n.type === "coach_report_reviewed"));
        assert.ok(stuNotifs.json.some(n => n.type === "coach_comment_added"));

        const stuComments = await apiRequest(
          harness.apiUrl,
          `/v1/reports/${comp.json.id}/comments`,
          { token: student.token }
        );
        assert.equal(stuComments.json.length, 1);
        assert.equal(stuComments.json[0].body, "Séance bien documentée.");
      },
    },
    {
      id: "T3-03",
      area: 5,
      areas: [5, 6],
      title: "Coach Goal + Extra Task -> Student Task Completion -> Progress Charts & Goal Complete",
      async run({ harness }) {
        const { coach, student } = await createCoachAndStudent(harness, ALL_COACH_PERMISSIONS);
        const today = isoDateOffset(0);
        const goal = await apiRequest(harness.apiUrl, "/v1/goals", {
          method: "POST",
          token: coach.token,
          body: {
            student_id: student.userId,
            title: "Routine hebdo",
            start_date: today,
            tasks: [{ title: "Tâche 1", frequency: "daily" }],
          },
        });
        assert.equal(goal.status, 201);

        const task2 = await apiRequest(harness.apiUrl, `/v1/goals/${goal.json.id}/tasks`, {
          method: "POST",
          token: coach.token,
          body: { title: "Tâche 2", frequency: "once" },
        });
        assert.equal(task2.status, 201);

        await apiRequest(harness.apiUrl, `/v1/tasks/${goal.json.tasks[0].id}/complete`, {
          method: "POST",
          token: student.token,
          body: {},
        });
        const midGoals = await apiRequest(harness.apiUrl, "/v1/goals", { token: student.token });
        assert.equal(midGoals.json[0].progress_percent, 50);

        await apiRequest(harness.apiUrl, `/v1/tasks/${task2.json.id}/complete`, {
          method: "POST",
          token: student.token,
          body: {},
        });
        await apiRequest(harness.apiUrl, `/v1/goals/${goal.json.id}`, {
          method: "PATCH",
          token: coach.token,
          body: { status: "completed" },
        });

        const charts = await apiRequest(
          harness.apiUrl,
          `/v1/progress-charts?period=7&student_id=${student.userId}`,
          { token: coach.token }
        );
        assert.equal(charts.status, 200);
        const tasksSeries = charts.json.series.find(s => s.metric === "tasks_completed");
        const goalsSeries = charts.json.series.find(s => s.metric === "goals_completed");
        assert.equal(tasksSeries.points.at(-1).value, 2);
        assert.equal(goalsSeries.points.at(-1).value, 1);
      },
    },
    {
      id: "T3-04",
      area: 3,
      areas: [1, 3],
      title: "Barcode Lookup -> Favorite Food -> Recipe Create -> Portion -> Journal Entry & Totals",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);

        const prod = await apiRequest(harness.apiUrl, "/v1/foods/barcode/3029330003533", {
          token: user.token,
        });
        assert.equal(prod.status, 200);

        await apiRequest(harness.apiUrl, "/v1/foods/favorites/3029330003533", {
          method: "PUT",
          token: user.token,
          body: { default_grams: 80 },
        });

        const recipe = await apiRequest(harness.apiUrl, "/v1/recipes", {
          method: "POST",
          token: user.token,
          body: {
            name: "Porridge E2E",
            servings: 2,
            ingredients: [
              { product_code: "3029330003533", grams: 100 },
              { product_code: "3560070123456", grams: 200 },
            ],
          },
        });
        assert.equal(recipe.status, 201);

        const portion = await apiRequest(
          harness.apiUrl,
          `/v1/recipes/${recipe.json.id}/portion`,
          { method: "POST", token: user.token, body: { servings: 1 } }
        );
        assert.equal(portion.status, 200);

        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "food",
          title: `${portion.json.recipe_name} (1 portion)`,
          source: `Recette ${portion.json.recipe_name}`,
          values: {
            calories: portion.json.calories_estimated,
            protein: portion.json.protein_g,
            carbs: portion.json.carbohydrates_g,
            fat: portion.json.fat_g,
          },
          confidence: portion.json.confidence,
        });

        const day = await apiRequest(harness.apiUrl, `/v1/days/${today}`, { token: user.token });
        assert.equal(day.json.totals.calories_estimated, 247);
      },
    },
    {
      id: "T3-05",
      area: 4,
      areas: [4, 7],
      title: "Share Link Create -> Filtered Public Resolve -> Access Audit -> Revoke -> 404",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "food",
          title: "Salade composée",
          values: { calories: 350, protein: 12, carbs: 30, fat: 18 },
        });
        await createEntryViaApi(harness.apiUrl, user.token, {
          date: today,
          category: "digestion",
          title: "Observation digestive",
          values: { notes: "CONFIDENTIEL_DIGESTION" },
        });

        const share = await apiRequest(harness.apiUrl, "/v1/shares", {
          method: "POST",
          token: user.token,
          body: {
            name: "Partage nutrition sans digestion",
            date_from: today,
            date_to: today,
            permissions: { daily_summary: true, food_details: true, digestion: false },
          },
        });
        assert.equal(share.status, 201);

        const resolve1 = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });
        assert.equal(resolve1.status, 200);
        assert.ok(!resolve1.text.includes("CONFIDENTIEL_DIGESTION"));
        assert.equal(resolve1.json.days[0].totals.calories_estimated, 350);

        const accesses = await apiRequest(harness.apiUrl, `/v1/shares/${share.json.id}/accesses`, {
          token: user.token,
        });
        assert.equal(accesses.json.length, 1);

        await apiRequest(harness.apiUrl, `/v1/shares/${share.json.id}/revoke`, {
          method: "POST",
          token: user.token,
        });
        const resolve2 = await apiRequest(harness.apiUrl, "/v1/public/shares/resolve", {
          method: "POST",
          body: { token: share.json.token },
        });
        assert.equal(resolve2.status, 404);
      },
    },
    {
      id: "T3-06",
      area: 5,
      areas: [5, 6],
      title: "Student revokes coach permissions & relationship mid-session -> immediate coach cutoff",
      async run({ harness }) {
        const { coach, student, relationship } = await createCoachAndStudent(
          harness,
          ALL_COACH_PERMISSIONS
        );
        const today = isoDateOffset(0);
        await createEntryViaApi(harness.apiUrl, student.token, {
          date: today,
          category: "food",
          title: "Repas initial",
        });
        const comp = await apiRequest(harness.apiUrl, `/v1/reports/${today}/complete`, {
          method: "POST",
          token: student.token,
        });

        // Initially coach can comment and view nutrition
        const initialDay = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/days/${today}`,
          { token: coach.token }
        );
        assert.equal(initialDay.status, 200);
        assert.equal(initialDay.json.entries.length, 1);

        // Downgrade permissions: remove can_view_nutrition and can_comment
        const downgrade = await apiRequest(
          harness.apiUrl,
          `/v1/student/relationships/${relationship.id}/permissions`,
          {
            method: "PUT",
            token: student.token,
            body: { ...ALL_COACH_PERMISSIONS, can_view_nutrition: false, can_comment: false },
          }
        );
        assert.equal(downgrade.status, 200);

        const postDowngradeDay = await apiRequest(
          harness.apiUrl,
          `/v1/coach/students/${student.userId}/days/${today}`,
          { token: coach.token }
        );
        assert.equal(postDowngradeDay.status, 200);
        assert.equal(postDowngradeDay.json.entries.length, 0);

        const blockedComment = await apiRequest(
          harness.apiUrl,
          `/v1/reports/${comp.json.id}/comments`,
          { method: "POST", token: coach.token, body: { body: "Devrait échouer" } }
        );
        assert.equal(blockedComment.status, 404);

        // Revoke entire relationship
        const revoke = await apiRequest(
          harness.apiUrl,
          `/v1/student/relationships/${relationship.id}/revoke`,
          { method: "POST", token: student.token }
        );
        assert.equal(revoke.status, 200);
        assert.equal(revoke.json.status, "revoked");

        const blockedCharts = await apiRequest(
          harness.apiUrl,
          `/v1/progress-charts?period=7&student_id=${student.userId}`,
          { token: coach.token }
        );
        assert.equal(blockedCharts.status, 404);
      },
    },
    {
      id: "T3-07",
      area: 2,
      areas: [2, 7],
      title: "Password change revokes all active multi-session tokens while new token continues syncing",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const sessionBToken = await loginUser(harness.apiUrl, user.email, user.password);
        const newPassword = strongPassword();

        const rot = await apiRequest(harness.apiUrl, "/v1/auth/password", {
          method: "POST",
          token: user.token,
          body: { current_password: user.password, new_password: newPassword },
        });
        assert.equal(rot.status, 200);
        const freshToken = rot.json.access_token;

        const oldACheck = await apiRequest(harness.apiUrl, "/v1/days", { token: user.token });
        const oldBCheck = await apiRequest(harness.apiUrl, "/v1/days", { token: sessionBToken });
        assert.equal(oldACheck.status, 401);
        assert.equal(oldBCheck.status, 401);

        const synced = await createEntryViaApi(harness.apiUrl, freshToken, {
          date: isoDateOffset(0),
          title: "Post-rotation sync",
        });
        assert.equal(synced.title, "Post-rotation sync");
      },
    },
    {
      id: "T3-08",
      area: 3,
      areas: [1, 3],
      title: "OpenFoodFacts upstream 503 resilience preserves cached lookup while deterministic extract continues",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        harness.offMock.reset();
        try {
          // Warm cache for 3017620422003
          const warm = await apiRequest(harness.apiUrl, "/v1/foods/barcode/3017620422003", {
            token: user.token,
          });
          assert.equal(warm.status, 200);

          // Simulate upstream OpenFoodFacts outage
          harness.offMock.setFailUpstream(true);

          const cachedHit = await apiRequest(harness.apiUrl, "/v1/foods/barcode/3017620422003", {
            token: user.token,
          });
          assert.equal(cachedHit.status, 200);

          const uncachedMiss = await apiRequest(harness.apiUrl, "/v1/foods/barcode/3888888888001", {
            token: user.token,
          });
          assert.equal(uncachedMiss.status, 503);

          const extractOk = await apiRequest(harness.apiUrl, "/v1/agent/extract", {
            method: "POST",
            token: user.token,
            body: { text: "J'ai dormi 7 h", date: isoDateOffset(0) },
          });
          assert.equal(extractOk.status, 200);
          assert.equal(extractOk.json.entries[0].category, "sleep");
        } finally {
          harness.offMock.reset();
        }
      },
    },
    {
      id: "T3-09",
      area: 2,
      areas: [1, 2],
      title: "Optimistic concurrency 409 conflict + paginated /v1/days?before=&tz= sync continuity (M2 #7)",
      async run({ harness }) {
        const user = await registerUser(harness.apiUrl);
        const d0 = isoDateOffset(0);
        const d1 = isoDateOffset(-1);
        const d2 = isoDateOffset(-2);

        const e0 = await createEntryViaApi(harness.apiUrl, user.token, { date: d0, title: "J0" });
        await createEntryViaApi(harness.apiUrl, user.token, { date: d1, title: "J-1" });
        await createEntryViaApi(harness.apiUrl, user.token, { date: d2, title: "J-2" });

        // Device A updates e0 successfully with expected_updated_at
        const devAUpdate = await apiRequest(harness.apiUrl, `/v1/entries/${e0.id}`, {
          method: "PATCH",
          token: user.token,
          body: { title: "J0 par Appareil A", expected_updated_at: e0.updated_at },
        });
        assert.equal(devAUpdate.status, 200);

        // Device B attempts update with stale e0.updated_at -> 409 conflict
        const devBConflict = await apiRequest(harness.apiUrl, `/v1/entries/${e0.id}`, {
          method: "PATCH",
          token: user.token,
          body: { title: "J0 par Appareil B", expected_updated_at: e0.updated_at },
        });
        assert.equal(devBConflict.status, 409);
        assert.equal(devBConflict.json?.detail, "entry_conflict");

        // Paginated sync recovers all 3 days across 2 pages via X-Next-Before
        const p1 = await apiRequest(harness.apiUrl, "/v1/days?limit=2&tz=Europe/Paris", {
          token: user.token,
        });
        assert.equal(p1.status, 200);
        assert.equal(p1.json.length, 2);
        const cursor = p1.headers.get("x-next-before");
        assert.ok(cursor, "Expected X-Next-Before cursor header");

        const p2 = await apiRequest(
          harness.apiUrl,
          `/v1/days?limit=2&before=${encodeURIComponent(cursor)}&tz=Europe/Paris`,
          { token: user.token }
        );
        assert.equal(p2.status, 200);
        assert.equal(p2.json.length, 1);
        assert.equal(p2.json[0].date, d2);
      },
    },
    {
      id: "T3-10",
      area: 6,
      areas: [5, 6],
      title: "OneDrive Mock OAuth -> Progress Photo Upload -> Coach Permission Filter -> Delete",
      async run({ harness }) {
        const odSub = await harness.spawnWithOneDriveMock();
        try {
          const { coach, student } = await createCoachAndStudent(odSub, {
            can_view_progress_photos: true,
            can_view_weight: false,
          });
          await connectOneDriveForUser(odSub.apiUrl, student.token);
          const today = isoDateOffset(0);
          await createEntryViaApi(odSub.apiUrl, student.token, {
            date: today,
            category: "weight",
            title: "Poids : 70.0 kg",
            values: { kg: 70.0 },
          });

          const up = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos?category=side&capture_date=${today}&local_client_id=${idempotencyKey("photo")}`,
            {
              method: "POST",
              token: student.token,
              headers: { "Content-Type": "image/png" },
              rawBody: TINY_PNG_BUFFER,
            }
          );
          assert.equal(up.status, 201);
          assert.equal(up.json.weight_kg, 70.0);

          const coachList = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos?student_id=${student.userId}`,
            { token: coach.token }
          );
          assert.equal(coachList.status, 200);
          assert.equal(coachList.json.length, 1);
          assert.equal(coachList.json[0].weight_kg, null, "can_view_weight=false must hide weight_kg from coach");

          const coachImg = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos/${up.json.id}/content`,
            { token: coach.token }
          );
          assert.equal(coachImg.status, 200);

          await apiRequest(odSub.apiUrl, `/v1/progress-photos/${up.json.id}`, {
            method: "DELETE",
            token: student.token,
          });
          const afterDel = await apiRequest(
            odSub.apiUrl,
            `/v1/progress-photos/${up.json.id}/content`,
            { token: coach.token }
          );
          assert.equal(afterDel.status, 404);
        } finally {
          await odSub.stop();
        }
      },
    },
  ];
}
