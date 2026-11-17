import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const session = new Map();
const local = new Map();
const calls = [];

const storage = map => ({
  getItem: key => map.has(key) ? map.get(key) : null,
  setItem: (key, value) => map.set(key, String(value)),
  removeItem: key => map.delete(key)
});

const sessionEvents = [];
const context = {
  window: { Capacitor: { isNativePlatform: () => true }, dispatchEvent: event => sessionEvents.push(event.type) },
  CustomEvent: class { constructor(type) { this.type = type; } },
  URL,
  URLSearchParams,
  sessionStorage: storage(session),
  localStorage: storage(local),
  fetch: async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith("/v1/notifications?limit=401")) return response(401, { detail: "Jeton invalide ou expiré" });
    if (url.endsWith("/v1/account") && options.method === "DELETE") return response(204, null);
    if (url.endsWith("/v1/auth/password")) return response(200, { access_token: "rotated-token", token_type: "bearer", expires_in: 3600 });
    if (url.endsWith("/health")) return response(200, { status: "ok" });
    if (url.endsWith("/v1/auth/register")) return response(201, { access_token: "signed-token", token_type: "bearer", expires_in: 3600 });
    if (url.endsWith("/v1/me/student-profile")) return response(200, {
      first_name: "Alice", last_name: null, birth_date: null, height_cm: 170,
      target_weight_kg: null, fitness_level: "beginner", goals: ["Bouger"],
      dietary_preferences: [], allergies: [], physical_limitations: [],
      training_frequency: 3, created_at: "2026-07-27T10:00:00Z",
      updated_at: "2026-07-27T10:00:00Z"
    });
    if (url.endsWith("/v1/me") && (!options.method || options.method === "GET")) {
      return response(200, {
        id: "user-1", email: "alice@example.com", role: "student",
        coach_profile: null, student_profile: {
          first_name: null, last_name: null, birth_date: null, height_cm: null,
          target_weight_kg: null, fitness_level: null, goals: [],
          dietary_preferences: [], allergies: [], physical_limitations: [],
          training_frequency: null, created_at: "2026-07-27T10:00:00Z",
          updated_at: "2026-07-27T10:00:00Z"
        }
      });
    }
    if (url.endsWith("/v1/coach/invitations/invite-1/revoke")) return response(200, {
      id: "invite-1", invited_email: "student@example.com",
      invited_first_name: "Alice", invited_last_name: "Test", status: "revoked",
      expires_at: "2026-08-03T10:00:00Z", accepted_at: null, declined_at: null,
      revoked_at: "2026-07-27T11:00:00Z", created_at: "2026-07-27T10:00:00Z"
    });
    if (url.endsWith("/v1/coach/invitations") && options.method === "POST") return response(201, {
      id: "invite-1", invited_email: "student@example.com",
      invited_first_name: "Alice", invited_last_name: "Test", status: "active",
      expires_at: "2026-08-03T10:00:00Z", accepted_at: null, declined_at: null,
      revoked_at: null, created_at: "2026-07-27T10:00:00Z",
      token: "invitation-token-that-is-long-enough-0001",
      url: "https://clair.example/#invite=invitation-token-that-is-long-enough-0001"
    });
    if (url.endsWith("/v1/coach/invitations")) return response(200, []);
    if (url.endsWith("/v1/invitations/resolve")) return response(200, {
      invited_first_name: "Alice", invited_last_name: "Test",
      coach_name: "Coach Test", coach_professional_title: "Coach sportif",
      expires_at: "2026-08-03T10:00:00Z"
    });
    if (url.endsWith("/v1/invitations/accept")) return response(200, {
      id: "relationship-1", coach_id: "coach-1", student_id: "user-1",
      coach_name: "Coach Test", student_name: "Alice", status: "accepted",
      permissions: JSON.parse(options.body).permissions,
      invited_at: "2026-07-27T10:00:00Z", accepted_at: "2026-07-27T11:00:00Z",
      revoked_at: null, created_at: "2026-07-27T11:00:00Z",
      updated_at: "2026-07-27T11:00:00Z"
    });
    if (url.endsWith("/v1/student/relationships")) return response(200, []);
    if (url.endsWith("/v1/coach/dashboard")) return response(200, {
      generated_at: "2026-07-27T12:00:00Z",
      summary: {
        total_students: 1, active_students_7: 1, pending_invitations: 0,
        completed_reports_7: 1, unreviewed_reports: 1, unread_notifications: 1
      },
      students: [],
      recent_reports: []
    });
    if (url.endsWith("/v1/notifications?limit=50")) return response(200, []);
    if (url.endsWith("/v1/notifications/notification-1/read")) return response(200, {
      id: "notification-1", type: "student_report_completed", title: "Rapport complété",
      body: "Un élève lié a terminé un rapport journalier.", related_entity_type: "day",
      related_entity_id: "day-1", read_at: "2026-07-27T12:00:00Z",
      created_at: "2026-07-27T11:00:00Z"
    });
    if (url.endsWith("/v1/reports/2026-07-26/complete")) return response(200, {
      date: "2026-07-26", status: "completed"
    });
    if (url.endsWith("/v1/reports/2026-07-26/reopen")) return response(200, {
      date: "2026-07-26", status: "reopened"
    });
    if (url.endsWith("/v1/coach/students/user-1/reports/2026-07-26/review")) {
      return response(200, { date: "2026-07-26", status: "reviewed" });
    }
    if (url.endsWith("/v1/goals") && options.method === "POST") return response(201, {
      id: "goal-1", title: "Journal quotidien", status: "active", tasks: []
    });
    if (url.endsWith("/v1/goals") && (!options.method || options.method === "GET")) {
      return response(200, [{ id: "goal-1", title: "Journal quotidien", status: "active", tasks: [] }]);
    }
    if (url.endsWith("/v1/progress-charts?period=7")) return response(200, {
      student_id: "user-1", student_name: "Alice", period_days: 7,
      date_from: "2026-07-21", date_to: "2026-07-27",
      series: [{ metric: "sleep", label: "Sommeil", unit: "h", aggregation: "sum", points: [] }]
    });
    if (url.endsWith("/v1/ai-summaries")) return response(200, {
      student_id: "user-1", student_name: "Alice", period: "weekly",
      date_from: "2026-07-21", date_to: "2026-07-27",
      headline: "Résumé descriptif de la semaine",
      observations: ["1 rapport finalisé sur 7 jours."],
      missing_data: [], cautious_note: "Suivi de coaching uniquement.",
      disclaimer: "Aucun diagnostic.", provider: "deterministic",
      model: null, fallback_reason: "ai_api_key_missing",
      authorized_metrics: ["report_frequency"],
      generated_at: "2026-07-27T12:00:00Z"
    });
    if (url.endsWith("/v1/goals/goal-1") && options.method === "PATCH") {
      return response(200, { id: "goal-1", title: "Journal quotidien", status: "completed", tasks: [] });
    }
    if (url.endsWith("/v1/goals/goal-1/tasks") && options.method === "POST") {
      return response(201, { id: "task-1", goal_id: "goal-1", title: "Valider", completion_count: 0 });
    }
    if (url.endsWith("/v1/tasks/task-1/complete")) {
      return response(200, { id: "completion-1", task_id: "task-1", source: "manual" });
    }
    if (url.endsWith("/v1/reports/day-1/comments") && options.method === "POST") {
      return response(201, { id: "comment-1", daily_report_id: "day-1", body: JSON.parse(options.body).body });
    }
    if (url.endsWith("/v1/reports/day-1/comments")) {
      return response(200, [{ id: "comment-1", daily_report_id: "day-1", body: "Bravo" }]);
    }
    if (url.endsWith("/v1/comments/comment-1") && options.method === "PATCH") {
      return response(200, { id: "comment-1", body: JSON.parse(options.body).body });
    }
    if (url.endsWith("/v1/comments/comment-1") && options.method === "DELETE") {
      return response(204, null);
    }
    if (url.endsWith("/v1/cloud/onedrive/status")) return response(200, {
      provider: "onedrive", enabled: true, configured: true, connected: true
    });
    if (url.endsWith("/v1/cloud/onedrive/connect")) return response(200, {
      provider: "onedrive",
      authorization_url: "https://login.microsoftonline.com/authorize?state=test"
    });
    if (url.includes("/v1/progress-photos?") && options.method === "POST") {
      return response(201, {
        id: "photo-1", category: "front", capture_date: "2026-07-27",
        content_url: "/v1/progress-photos/photo-1/content"
      });
    }
    if (url.endsWith("/v1/progress-photos?category=front")) return response(200, [
      { id: "photo-1", category: "front", capture_date: "2026-07-27" }
    ]);
    if (url.endsWith("/v1/progress-photos/photo-1/content")) {
      return response(200, new Blob(["photo"], { type: "image/jpeg" }));
    }
    if (url.endsWith("/v1/progress-photos/photo-1") && options.method === "PATCH") {
      return response(200, { id: "photo-1", note: JSON.parse(options.body).note });
    }
    if (url.endsWith("/v1/progress-photos/photo-1") && options.method === "DELETE") {
      return response(204, null);
    }
    if (url.endsWith("/v1/agent/extract")) return response(200, {
      entries: [{
        date: "2026-07-26", timezone: "Europe/Paris", category: "sleep",
        title: "Sommeil : 8 h", source: "J’ai dormi 8 h", values: { hours: 8 },
        estimated: false, confidence: "high"
      }],
      uncertainties: [], safety_message: null, provider: "openai", model: "gpt-5.6"
    });
    if (url.endsWith("/v1/public/shares/resolve")) return response(200, {
      name: "Bilan partagé", date_from: "2026-07-26", date_to: "2026-07-26",
      permissions: { daily_summary: true }, expires_at: "2026-08-02T10:00:00Z",
      days: [], disclaimer: "Estimation"
    });
    if (url.endsWith("/v1/shares") && options.method === "POST") return response(201, {
      id: "share-1", name: "Bilan partagé", date_from: "2026-07-26",
      date_to: "2026-07-26", permissions: { daily_summary: true },
      status: "active", expires_at: "2026-08-02T10:00:00Z", revoked_at: null,
      last_accessed_at: null, access_count: 0, created_at: "2026-07-26T10:00:00Z",
      token: "share-token-that-is-long-enough-0001",
      url: "https://clair.example/#share=share-token-that-is-long-enough-0001"
    });
    if (url.endsWith("/v1/shares") && (!options.method || options.method === "GET")) {
      return response(200, [{ id: "share-1", name: "Bilan partagé", status: "active" }]);
    }
    if (url.endsWith("/v1/shares/share-1/accesses")) return response(200, []);
    if (url.endsWith("/v1/shares/share-1/revoke")) return response(200, {
      id: "share-1", name: "Bilan partagé", status: "revoked"
    });
    if (url.endsWith("/v1/entries")) return response(201, {
      id: "remote-entry", category: "food", title: "Riz", source: "200 g de riz",
      values: { calories: 260 }, estimated: true, confidence: "medium",
      created_at: "2026-07-26T10:00:00Z", updated_at: "2026-07-26T10:00:00Z"
    });
    if (url.includes("/v1/foods/barcode/")) return response(200, {
      code: "3017624010701", product_name: "Produit test", calories_100g: 500, data_quality: "complete"
    });
    if (url.endsWith("/v1/foods/favorites") && (!options.method || options.method === "GET")) {
      return response(200, [{
        code: "3017624010701", product_name: "Produit test", calories_100g: 500,
        data_quality: "complete", default_grams: 30
      }]);
    }
    if (url.includes("/v1/foods/favorites/")) {
      if (options.method === "DELETE") return response(204, null);
      return response(200, {
        code: "3017624010701", product_name: "Produit test", calories_100g: 500,
        data_quality: "complete", default_grams: JSON.parse(options.body).default_grams
      });
    }
    if (url.endsWith("/v1/recipes") && (!options.method || options.method === "GET")) {
      return response(200, [{ id: "recipe-1", name: "Recette test", servings: 2 }]);
    }
    if (url.endsWith("/v1/recipes") && options.method === "POST") {
      return response(201, { id: "recipe-1", ...JSON.parse(options.body) });
    }
    if (url.endsWith("/v1/recipes/recipe-1/portion")) {
      return response(200, {
        recipe_id: "recipe-1", recipe_name: "Recette test", servings: 1,
        calories_estimated: 300, protein_g: 12, carbohydrates_g: 40, fat_g: 8,
        fiber_g: 4, confidence: "medium"
      });
    }
    if (url.endsWith("/v1/recipes/recipe-1") && options.method === "DELETE") {
      return response(204, null);
    }
    if (url.includes("/v1/foods/3017624010701/portion")) return response(200, {
      code: "3017624010701", product_name: "Produit test", grams: 200,
      calories_estimated: 1000, protein_g: 12, carbohydrates_g: 120, fat_g: 56,
      fiber_g: 8, confidence: "medium", source: "Open Food Facts"
    });
    return response(404, { detail: "Introuvable" });
  }
};

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
    async blob() { return body; }
  };
}

vm.createContext(context);
vm.runInContext(fs.readFileSync(new URL("../api-client.js", import.meta.url), "utf8"), context);
const api = context.window.ClairApi;

assert.equal(api.isNativePlatform(), true);
assert.equal(api.baseUrl(), "https://clair-api.proudmoss-95f09691.francecentral.azurecontainerapps.io");
assert.throws(() => api.setBaseUrl("http://api.example.com"), /HTTPS/);
assert.throws(() => api.setBaseUrl("https://api.example.com/v1"), /adresse de base/);
api.setBaseUrl("https://api.clair.test/");
assert.equal(api.configuredBaseUrl(), "https://api.clair.test");
assert.equal(api.baseUrl(), "https://api.clair.test");
assert.deepEqual(await api.health(), { status: "ok" });
await api.register("alice@example.com", "correct-horse-battery-staple");
assert.equal(api.isAuthenticated(), true);
assert.equal(api.email(), "alice@example.com");
const me = await api.me();
assert.equal(me.role, "student");
const profile = await api.updateStudentProfile({
  first_name: "Alice", height_cm: 170, fitness_level: "beginner",
  goals: ["Bouger"], training_frequency: 3
});
assert.equal(profile.first_name, "Alice");
const profileCall = calls.at(-1);
assert.equal(profileCall.options.method, "PUT");
assert.equal(profileCall.options.headers.Authorization, "Bearer signed-token");
const invitation = await api.createCoachInvitation({
  invited_email: "student@example.com", invited_first_name: "Alice",
  invited_last_name: "Test", expires_in_days: 7
});
assert.equal(invitation.status, "active");
assert.deepEqual(await api.listCoachInvitations(), []);
const resolvedInvitation = await api.resolveCoachInvitation(invitation.token);
assert.equal(resolvedInvitation.coach_name, "Coach Test");
const acceptedRelationship = await api.acceptCoachInvitation(
  invitation.token, { can_view_nutrition: true }
);
assert.equal(acceptedRelationship.permissions.can_view_nutrition, true);
assert.deepEqual(await api.listStudentRelationships(), []);
assert.equal((await api.getCoachDashboard()).summary.total_students, 1);
assert.deepEqual(await api.listNotifications(), []);
assert.equal((await api.markNotificationRead("notification-1")).read_at, "2026-07-27T12:00:00Z");
assert.equal((await api.completeReport("2026-07-26")).status, "completed");
assert.equal((await api.reopenReport("2026-07-26")).status, "reopened");
assert.equal((await api.reviewStudentReport("user-1", "2026-07-26")).status, "reviewed");
const goal = await api.createGoal({
  student_id: "user-1", title: "Journal quotidien", start_date: "2026-07-26"
});
assert.equal(goal.id, "goal-1");
assert.equal((await api.listGoals())[0].id, "goal-1");
assert.equal((await api.getProgressCharts(7)).period_days, 7);
const aiSummary = await api.createAISummary("weekly");
assert.equal(aiSummary.provider, "deterministic");
const aiSummaryCall = calls.at(-1);
assert.equal(aiSummaryCall.options.method, "POST");
assert.deepEqual(JSON.parse(aiSummaryCall.options.body), { period: "weekly" });
assert.equal((await api.updateGoal("goal-1", { status: "completed" })).status, "completed");
assert.equal((await api.createGoalTask("goal-1", { title: "Valider" })).id, "task-1");
assert.equal((await api.completeTask("task-1")).source, "manual");
assert.equal((await api.listReportComments("day-1"))[0].body, "Bravo");
assert.equal((await api.createReportComment("day-1", "Bravo")).id, "comment-1");
assert.equal((await api.updateReportComment("comment-1", "Continue")).body, "Continue");
assert.equal(await api.deleteReportComment("comment-1"), null);
assert.equal((await api.getOneDriveStatus()).connected, true);
assert.ok((await api.connectOneDrive()).authorization_url.startsWith("https://"));
const photoBlob = new Blob(["photo"], { type: "image/jpeg" });
const uploadedPhoto = await api.uploadProgressPhoto(photoBlob, {
  category: "front", captureDate: "2026-07-27",
  localClientId: "device-photo-0001", originalFilename: "photo.jpg"
});
assert.equal(uploadedPhoto.id, "photo-1");
const uploadCall = calls.at(-1);
assert.equal(uploadCall.options.body, photoBlob);
assert.equal(uploadCall.options.headers["Content-Type"], "image/jpeg");
assert.ok(uploadCall.url.includes("local_client_id=device-photo-0001"));
assert.equal((await api.listProgressPhotos({ category: "front" }))[0].id, "photo-1");
assert.equal((await api.getProgressPhotoContent("photo-1")).type, "image/jpeg");
assert.equal((await api.updateProgressPhotoNote("photo-1", "Même lumière")).note, "Même lumière");
assert.equal(await api.deleteProgressPhoto("photo-1"), null);

const extraction = await api.extractJournal("J’ai dormi 8 h", "2026-07-26");
assert.equal(extraction.provider, "openai");
const extractCall = calls.at(-1);
assert.equal(JSON.parse(extractCall.options.body).timezone, "Europe/Paris");
assert.equal(extractCall.options.headers.Authorization, "Bearer signed-token");
const createdShare = await api.createShare({
  name: "Bilan partagé", date_from: "2026-07-26", date_to: "2026-07-26",
  expires_in_days: 7, permissions: { daily_summary: true }
});
assert.equal(createdShare.status, "active");
assert.equal((await api.listShares())[0].id, "share-1");
assert.deepEqual(await api.listShareAccesses("share-1"), []);
assert.equal((await api.revokeShare("share-1")).status, "revoked");
const publicShare = await api.resolvePublicShare("share-token-that-is-long-enough-0001");
assert.equal(publicShare.name, "Bilan partagé");
const publicCall = calls.at(-1);
assert.equal(publicCall.options.headers.Authorization, undefined);

await api.createEntry(
  { category: "food", title: "Riz", source: "200 g de riz", values: { calories: 260 }, estimated: true },
  "2026-07-26",
  "idempotency-key-0001"
);
const createCall = calls.at(-1);
assert.equal(createCall.options.headers["Idempotency-Key"], "idempotency-key-0001");
assert.equal(createCall.options.headers.Authorization, "Bearer signed-token");

const product = await api.getProduct("3017624010701");
assert.equal(product.product_name, "Produit test");
const favorites = await api.listFavoriteFoods();
assert.equal(favorites[0].default_grams, 30);
const savedFavorite = await api.saveFavoriteFood("3017624010701", 45);
assert.equal(savedFavorite.default_grams, 45);
await api.deleteFavoriteFood("3017624010701");
const recipes = await api.listRecipes();
assert.equal(recipes[0].name, "Recette test");
const createdRecipe = await api.createRecipe({
  name: "Recette test", servings: 2,
  ingredients: [{ product_code: "3017624010701", grams: 100 }]
});
assert.equal(createdRecipe.id, "recipe-1");
const recipePortion = await api.calculateRecipePortion("recipe-1", 1);
assert.equal(recipePortion.calories_estimated, 300);
await api.deleteRecipe("recipe-1");
const portion = await api.calculatePortion("3017624010701", 200);
assert.equal(portion.calories_estimated, 1000);

await api.changePassword("correct-horse-battery-staple", "a-brand-new-passphrase");
const passwordCall = calls.find(call => call.url.endsWith("/v1/auth/password"));
assert.equal(passwordCall.options.headers.Authorization, "Bearer signed-token");
assert.deepEqual(JSON.parse(passwordCall.options.body), { current_password: "correct-horse-battery-staple", new_password: "a-brand-new-passphrase" });
assert.equal(session.get("clair-api-token-v1"), "rotated-token", "le seul jeton encore valide remplace l'ancien");

assert.equal(api.isAuthenticated(), true);
await assert.rejects(api.listNotifications(401), error => error.status === 401);
assert.equal(api.isAuthenticated(), false, "un 401 authentifié efface le jeton expiré");
assert.notEqual(api.email(), "", "l'adresse reste disponible pour la reconnexion");
assert.deepEqual(sessionEvents, ["clair:session-expired"]);
await assert.rejects(api.listNotifications(401), error => error.status === 401);
assert.equal(sessionEvents.length, 1, "un 401 sans session ne déclenche pas d'événement");

session.set("clair-api-token-v1", "old-token");
const lateFailure = api.listNotifications(401);
session.set("clair-api-token-v1", "fresh-token");
await assert.rejects(lateFailure);
assert.equal(api.isAuthenticated(), true, "un 401 tardif ne supprime pas une nouvelle session");

await api.deleteAccount("fresh-password-confirmation");
const deleteCall = calls.findLast(call => call.url.endsWith("/v1/account"));
assert.equal(deleteCall.options.method, "DELETE");
assert.deepEqual(JSON.parse(deleteCall.options.body), { password: "fresh-password-confirmation" });

api.logout();
assert.equal(api.isAuthenticated(), false);
console.log("API client smoke tests passed.");
