import assert from "node:assert/strict";
import crypto from "node:crypto";

let seq = 1;

export const ALL_COACH_PERMISSIONS = Object.freeze({
  can_view_nutrition: true,
  can_view_activity: true,
  can_view_hydration: true,
  can_view_sleep: true,
  can_view_weight: true,
  can_view_wellbeing: true,
  can_view_digestion: true,
  can_view_symptoms: true,
  can_view_notes: true,
  can_view_progress_photos: true,
  can_comment: true,
  can_assign_goals: true,
});

export const NONE_COACH_PERMISSIONS = Object.freeze({
  can_view_nutrition: false,
  can_view_activity: false,
  can_view_hydration: false,
  can_view_sleep: false,
  can_view_weight: false,
  can_view_wellbeing: false,
  can_view_digestion: false,
  can_view_symptoms: false,
  can_view_notes: false,
  can_view_progress_photos: false,
  can_comment: false,
  can_assign_goals: false,
});

export const ALL_SHARE_PERMISSIONS = Object.freeze({
  daily_summary: true,
  food_details: true,
  activity: true,
  hydration: true,
  weight: true,
  sleep: true,
  wellbeing: true,
  digestion: true,
  symptoms: true,
  notes: true,
});

// Valid 1x1 transparent PNG image for Pillow verification in progress photo tests
export const TINY_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

export function uniqueEmail(prefix = "e2e-user") {
  return `${prefix}-${Date.now()}-${seq++}-${crypto.randomBytes(3).toString("hex")}@example.invalid`;
}

export function strongPassword() {
  return `ClairE2E!Pass#${seq++}_2026`;
}

export function idempotencyKey(prefix = "e2e-idem") {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(8).toString("hex")}`;
}

export function isoDateOffset(daysOffset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export async function apiRequest(
  baseUrl,
  pathname,
  { method = "GET", token = null, headers = {}, body = undefined, rawBody = undefined } = {}
) {
  const reqHeaders = { ...headers };
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }
  let finalBody = undefined;
  if (rawBody !== undefined) {
    finalBody = rawBody;
  } else if (body !== undefined) {
    if (!reqHeaders["Content-Type"] && !reqHeaders["content-type"]) {
      reqHeaders["Content-Type"] = "application/json";
    }
    finalBody = typeof body === "string" ? body : JSON.stringify(body);
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: reqHeaders,
    body: finalBody,
    redirect: "manual",
  });

  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    text,
    json,
    rawResponse: response,
  };
}

export async function registerUser(
  apiUrl,
  {
    email = uniqueEmail("student"),
    password = strongPassword(),
    consentScope = "health-journal-storage",
    policyVersion = "1.0",
  } = {}
) {
  const reg = await apiRequest(apiUrl, "/v1/auth/register", {
    method: "POST",
    body: {
      email,
      password,
      consent_scope: consentScope,
      policy_version: policyVersion,
    },
  });
  assert.equal(
    reg.status,
    201,
    `Expected 201 on register for ${email}, got ${reg.status}: ${reg.text}`
  );
  const token = reg.json.access_token;
  const me = await apiRequest(apiUrl, "/v1/me", { token });
  assert.equal(me.status, 200, `Expected 200 on /v1/me, got ${me.status}`);
  return {
    email: me.json.email,
    password,
    token,
    userId: me.json.id,
    me: me.json,
  };
}

export async function loginUser(apiUrl, email, password) {
  const res = await apiRequest(apiUrl, "/v1/auth/token", {
    method: "POST",
    body: { email, password },
  });
  assert.equal(res.status, 200, `Expected 200 on login for ${email}, got ${res.status}: ${res.text}`);
  return res.json.access_token;
}

export async function createEntryViaApi(apiUrl, token, overrides = {}) {
  const payload = {
    date: overrides.date || isoDateOffset(0),
    timezone: overrides.timezone || "Europe/Paris",
    category: overrides.category || "food",
    title: overrides.title || "Repas synthétique E2E",
    source: overrides.source || "200 g de riz complet",
    values: overrides.values || {
      grams: 200,
      calories: 260,
      protein: 5.5,
      carbs: 54,
      fat: 2.0,
    },
    estimated: overrides.estimated ?? true,
    confidence: overrides.confidence ?? "medium",
  };
  const key = overrides.idempotencyKey || idempotencyKey("entry");
  const res = await apiRequest(apiUrl, "/v1/entries", {
    method: "POST",
    token,
    headers: { "Idempotency-Key": key },
    body: payload,
  });
  assert.equal(res.status, 201, `Expected 201 creating entry, got ${res.status}: ${res.text}`);
  return res.json;
}

export async function createCoachAndStudent(
  harnessOrSub,
  permissions = ALL_COACH_PERMISSIONS,
  { coachPrefix = "coach", studentPrefix = "student" } = {}
) {
  const apiUrl = harnessOrSub.apiUrl;
  const coach = await registerUser(apiUrl, { email: uniqueEmail(coachPrefix) });
  harnessOrSub.promoteRole(coach.email, "coach");
  coach.token = await loginUser(apiUrl, coach.email, coach.password);

  const coachProfileRes = await apiRequest(apiUrl, "/v1/me/coach-profile", {
    method: "PUT",
    token: coach.token,
    body: {
      first_name: "Camille",
      last_name: "CoachE2E",
      professional_title: "Préparatrice physique",
      specialties: ["Nutrition", "Endurance"],
    },
  });
  assert.equal(coachProfileRes.status, 200, `Expected 200 updating coach profile: ${coachProfileRes.text}`);

  const student = await registerUser(apiUrl, { email: uniqueEmail(studentPrefix) });
  const studentProfileRes = await apiRequest(apiUrl, "/v1/me/student-profile", {
    method: "PUT",
    token: student.token,
    body: {
      first_name: "Sacha",
      last_name: "EleveE2E",
      fitness_level: "intermediate",
      training_frequency: 3,
    },
  });
  assert.equal(studentProfileRes.status, 200, `Expected 200 updating student profile: ${studentProfileRes.text}`);

  const inviteRes = await apiRequest(apiUrl, "/v1/coach/invitations", {
    method: "POST",
    token: coach.token,
    body: {
      invited_email: student.email,
      invited_first_name: "Sacha",
      invited_last_name: "EleveE2E",
      expires_in_days: 7,
    },
  });
  assert.equal(inviteRes.status, 201, `Expected 201 creating invitation: ${inviteRes.text}`);

  const acceptRes = await apiRequest(apiUrl, "/v1/invitations/accept", {
    method: "POST",
    token: student.token,
    body: {
      token: inviteRes.json.token,
      permissions,
    },
  });
  assert.equal(acceptRes.status, 200, `Expected 200 accepting invitation: ${acceptRes.text}`);

  return {
    coach,
    student,
    invitation: inviteRes.json,
    relationship: acceptRes.json,
  };
}

export async function connectOneDriveForUser(apiUrl, studentToken) {
  const connectRes = await apiRequest(apiUrl, "/v1/cloud/onedrive/connect", {
    token: studentToken,
  });
  assert.equal(connectRes.status, 200, `Expected 200 on onedrive connect: ${connectRes.text}`);
  const authUrl = new URL(connectRes.json.authorization_url);
  const state = authUrl.searchParams.get("state");
  assert.ok(state, "Missing OAuth state in OneDrive authorization_url");

  const cbRes = await apiRequest(
    apiUrl,
    `/v1/cloud/onedrive/callback?state=${encodeURIComponent(state)}&code=e2e-auth-code`
  );
  assert.equal(cbRes.status, 307, `Expected 307 redirect on OneDrive callback, got ${cbRes.status}`);
  const location = cbRes.headers.get("location") || "";
  assert.ok(location.includes("#onedrive=connected"), `Expected #onedrive=connected redirect, got ${location}`);

  const statusRes = await apiRequest(apiUrl, "/v1/cloud/onedrive/status", {
    token: studentToken,
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.json.connected, true);
  return statusRes.json;
}

export function normalizeDaysList(body) {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.days)) return body.days;
  return null;
}
