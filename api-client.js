(function () {
  const TOKEN_KEY = "clair-api-token-v1";
  const EMAIL_KEY = "clair-api-email-v1";
  const API_URL_KEY = "clair-api-url-v1";
  const NATIVE_API_URL = "https://clair-api.proudmoss-95f09691.francecentral.azurecontainerapps.io";
  const defaultUrl = window.Capacitor?.isNativePlatform?.()
    ? NATIVE_API_URL
    : window.location?.protocol === "https:"
      ? window.location.origin
      : "http://localhost:8000";

  const token = () => sessionStorage.getItem(TOKEN_KEY);
  const configuredBaseUrl = () => localStorage.getItem(API_URL_KEY) || "";
  const baseUrl = () => (localStorage.getItem(API_URL_KEY) || defaultUrl).replace(/\/$/, "");

  function normalizeBaseUrl(value) {
    const raw = value.trim().replace(/\/$/, "");
    let url;
    try { url = new URL(raw); } catch { throw new Error("Adresse serveur invalide."); }
    const localDevelopment = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && localDevelopment)) {
      throw new Error("Le serveur doit utiliser HTTPS.");
    }
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("Indique uniquement l’adresse de base du serveur.");
    }
    return raw;
  }

  // Un 401 sur une requête authentifiée signifie que le jeton a expiré ou a été
  // invalidé : on l'oublie (l'adresse est conservée pour la reconnexion) et l'app
  // est prévenue, au lieu de laisser chaque appel échouer indéfiniment.
  function expireSession(sentToken) {
    if (!sentToken || token() !== sentToken) return;
    sessionStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent?.(new CustomEvent("clair:session-expired"));
  }

  async function failure(response, sentToken) {
    let detail = `Erreur ${response.status}`;
    try { detail = (await response.json()).detail || detail; } catch {}
    if (response.status === 401) expireSession(sentToken);
    const error = new Error(detail);
    error.status = response.status;
    return error;
  }

  async function request(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    const sentToken = options.auth !== false ? token() : null;
    if (sentToken) headers.Authorization = `Bearer ${sentToken}`;
    const fetchOptions = { ...options, headers };
    delete fetchOptions.auth;
    let response;
    try {
      response = await fetch(`${baseUrl()}${path}`, fetchOptions);
    } catch {
      throw new Error("API_INDISPONIBLE");
    }
    if (!response.ok) throw await failure(response, sentToken);
    return response.status === 204 ? null : response.json();
  }

  async function requestBlob(path) {
    const sentToken = token();
    let response;
    try {
      response = await fetch(`${baseUrl()}${path}`, {
        headers: sentToken ? { Authorization: `Bearer ${sentToken}` } : {}
      });
    } catch {
      throw new Error("API_INDISPONIBLE");
    }
    if (!response.ok) throw await failure(response, sentToken);
    return response.blob();
  }

  function rememberSession(result, email) {
    sessionStorage.setItem(TOKEN_KEY, result.access_token);
    sessionStorage.setItem(EMAIL_KEY, email.trim().toLowerCase());
    return result;
  }

  window.ClairApi = {
    isAuthenticated: () => Boolean(token()),
    isNativePlatform: () => Boolean(window.Capacitor?.isNativePlatform?.()),
    email: () => sessionStorage.getItem(EMAIL_KEY) || "",
    baseUrl,
    configuredBaseUrl,
    setBaseUrl(url) { localStorage.setItem(API_URL_KEY, normalizeBaseUrl(url)); },
    async health() { return request("/health"); },
    async register(email, password) {
      return rememberSession(await request("/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password, consent_scope: "health-journal-sync", policy_version: "1.0" })
      }), email);
    },
    async login(email, password) {
      return rememberSession(await request("/v1/auth/token", {
        method: "POST",
        body: JSON.stringify({ email, password })
      }), email);
    },
    async changePassword(currentPassword, newPassword) {
      const result = await request("/v1/auth/password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword })
      });
      // Le serveur révoque toutes les sessions antérieures et renvoie le seul jeton valide.
      sessionStorage.setItem(TOKEN_KEY, result.access_token);
      return result;
    },
    async me() { return request("/v1/me"); },
    async updateStudentProfile(profile) {
      return request("/v1/me/student-profile", {
        method: "PUT",
        body: JSON.stringify(profile)
      });
    },
    async updateCoachProfile(profile) {
      return request("/v1/me/coach-profile", {
        method: "PUT",
        body: JSON.stringify(profile)
      });
    },
    async createCoachInvitation(invitation) {
      return request("/v1/coach/invitations", {
        method: "POST",
        body: JSON.stringify(invitation)
      });
    },
    async listCoachInvitations() { return request("/v1/coach/invitations"); },
    async revokeCoachInvitation(invitationId) {
      return request(`/v1/coach/invitations/${encodeURIComponent(invitationId)}/revoke`, {
        method: "POST"
      });
    },
    async resolveCoachInvitation(invitationToken) {
      return request("/v1/invitations/resolve", {
        method: "POST",
        body: JSON.stringify({ token: invitationToken })
      });
    },
    async acceptCoachInvitation(invitationToken, permissions) {
      return request("/v1/invitations/accept", {
        method: "POST",
        body: JSON.stringify({ token: invitationToken, permissions })
      });
    },
    async declineCoachInvitation(invitationToken) {
      return request("/v1/invitations/decline", {
        method: "POST",
        body: JSON.stringify({ token: invitationToken })
      });
    },
    async listCoachRelationships() { return request("/v1/coach/relationships"); },
    async listStudentRelationships() { return request("/v1/student/relationships"); },
    async getCoachDashboard() { return request("/v1/coach/dashboard"); },
    async updateCoachPermissions(relationshipId, permissions) {
      return request(`/v1/student/relationships/${encodeURIComponent(relationshipId)}/permissions`, {
        method: "PUT",
        body: JSON.stringify(permissions)
      });
    },
    async revokeStudentRelationship(relationshipId) {
      return request(`/v1/student/relationships/${encodeURIComponent(relationshipId)}/revoke`, {
        method: "POST"
      });
    },
    async revokeCoachRelationship(relationshipId) {
      return request(`/v1/coach/relationships/${encodeURIComponent(relationshipId)}/revoke`, {
        method: "POST"
      });
    },
    async getAuthorizedStudentDay(studentId, date) {
      return request(`/v1/coach/students/${encodeURIComponent(studentId)}/days/${date}`);
    },
    async reviewStudentReport(studentId, date) {
      return request(`/v1/coach/students/${encodeURIComponent(studentId)}/reports/${date}/review`, {
        method: "POST"
      });
    },
    async listNotifications(limit = 50) {
      return request(`/v1/notifications?limit=${limit}`);
    },
    async markNotificationRead(notificationId) {
      return request(`/v1/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: "POST"
      });
    },
    async listGoals(studentId = "") {
      const query = studentId ? `?student_id=${encodeURIComponent(studentId)}` : "";
      return request(`/v1/goals${query}`);
    },
    async getProgressCharts(period = 30, studentId = "") {
      const query = new URLSearchParams({ period: String(period) });
      if (studentId) query.set("student_id", studentId);
      return request(`/v1/progress-charts?${query}`);
    },
    async createAISummary(period = "weekly", studentId = "", dateTo = "") {
      const body = { period };
      if (studentId) body.student_id = studentId;
      if (dateTo) body.date_to = dateTo;
      return request("/v1/ai-summaries", {
        method: "POST",
        body: JSON.stringify(body)
      });
    },
    async createGoal(goal) {
      return request("/v1/goals", {
        method: "POST",
        body: JSON.stringify(goal)
      });
    },
    async updateGoal(goalId, changes) {
      return request(`/v1/goals/${encodeURIComponent(goalId)}`, {
        method: "PATCH",
        body: JSON.stringify(changes)
      });
    },
    async createGoalTask(goalId, task) {
      return request(`/v1/goals/${encodeURIComponent(goalId)}/tasks`, {
        method: "POST",
        body: JSON.stringify(task)
      });
    },
    async completeTask(taskId, completion = {}) {
      return request(`/v1/tasks/${encodeURIComponent(taskId)}/complete`, {
        method: "POST",
        body: JSON.stringify(completion)
      });
    },
    async listReportComments(reportId) {
      return request(`/v1/reports/${encodeURIComponent(reportId)}/comments`);
    },
    async createReportComment(reportId, body, entryId=null) {
      return request(`/v1/reports/${encodeURIComponent(reportId)}/comments`, {
        method: "POST",
        body: JSON.stringify({ body, entry_id:entryId })
      });
    },
    async replyToComment(commentId, body) {
      return request(`/v1/comments/${encodeURIComponent(commentId)}/replies`,{method:"POST",body:JSON.stringify({body})});
    },
    async updateReportComment(commentId, body) {
      return request(`/v1/comments/${encodeURIComponent(commentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ body })
      });
    },
    async deleteReportComment(commentId) {
      return request(`/v1/comments/${encodeURIComponent(commentId)}`, {
        method: "DELETE"
      });
    },
    async getOneDriveStatus() {
      return request("/v1/cloud/onedrive/status");
    },
    async connectOneDrive() {
      return request("/v1/cloud/onedrive/connect");
    },
    async disconnectOneDrive() {
      return request("/v1/cloud/onedrive/disconnect", { method: "DELETE" });
    },
    async uploadProgressPhoto(blob, metadata) {
      const query = new URLSearchParams({
        category: metadata.category,
        capture_date: metadata.captureDate,
        local_client_id: metadata.localClientId,
        original_filename: metadata.originalFilename || "photo.jpg"
      });
      return request(`/v1/progress-photos?${query}`, {
        method: "POST",
        headers: { "Content-Type": blob.type || "image/jpeg" },
        body: blob
      });
    },
    async listProgressPhotos(filters = {}) {
      const query = new URLSearchParams();
      if (filters.studentId) query.set("student_id", filters.studentId);
      if (filters.category) query.set("category", filters.category);
      if (filters.dateFrom) query.set("date_from", filters.dateFrom);
      if (filters.dateTo) query.set("date_to", filters.dateTo);
      const suffix = query.toString() ? `?${query}` : "";
      return request(`/v1/progress-photos${suffix}`);
    },
    async getProgressPhotoContent(photoId) {
      return requestBlob(`/v1/progress-photos/${encodeURIComponent(photoId)}/content`);
    },
    async updateProgressPhotoNote(photoId, note) {
      return request(`/v1/progress-photos/${encodeURIComponent(photoId)}`, {
        method: "PATCH",
        body: JSON.stringify({ note })
      });
    },
    async deleteProgressPhoto(photoId) {
      return request(`/v1/progress-photos/${encodeURIComponent(photoId)}`, {
        method: "DELETE"
      });
    },
    logout() {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(EMAIL_KEY);
    },
    async listDays(limit = 100) {
      const days = [];
      let before = "";
      while (true) {
        const page = await request(`/v1/days?limit=${limit}${before ? "&before="+encodeURIComponent(before) : ""}`);
        days.push(...page);
        if(page.length < limit) return days;
        const next = page.at(-1).date;
        if(!next || (before && next >= before)) throw new Error("Pagination du journal incohérente");
        before = next;
      }
    },
    async getDay(date) { return request(`/v1/days/${date}`); },
    async setDayStatus(date, status) {
      return request(`/v1/days/${date}/status`, { method: "PUT", body: JSON.stringify({ status }) });
    },
    async completeReport(date) {
      return request(`/v1/reports/${date}/complete`, { method: "POST" });
    },
    async reopenReport(date) {
      return request(`/v1/reports/${date}/reopen`, { method: "POST" });
    },
    async extractJournal(text, date, timezone = "Europe/Paris") {
      return request("/v1/agent/extract", {
        method: "POST",
        body: JSON.stringify({ text, date, timezone })
      });
    },
    async createShare(share) {
      return request("/v1/shares", {
        method: "POST",
        body: JSON.stringify(share)
      });
    },
    async listShares() { return request("/v1/shares"); },
    async revokeShare(shareId) {
      return request(`/v1/shares/${encodeURIComponent(shareId)}/revoke`, {
        method: "POST"
      });
    },
    async listShareAccesses(shareId) {
      return request(`/v1/shares/${encodeURIComponent(shareId)}/accesses`);
    },
    async resolvePublicShare(shareToken) {
      return request("/v1/public/shares/resolve", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ token: shareToken })
      });
    },
    async createEntry(entry, date, idempotencyKey) {
      return request("/v1/entries", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          date,
          timezone: "Europe/Paris",
          category: entry.category,
          title: entry.title,
          source: entry.source,
          values: entry.values || {},
          estimated: Boolean(entry.estimated),
          confidence: entry.values?.confidence || entry.confidence || null
        })
      });
    },
    async updateEntry(remoteId, entry) {
      return request(`/v1/entries/${remoteId}`, {
        method: "PATCH",
        body: JSON.stringify({
          expected_updated_at: entry.remoteVersion,
          title: entry.title,
          source: entry.source,
          values: entry.values || {},
          estimated: Boolean(entry.estimated),
          confidence: entry.values?.confidence || entry.confidence || null
        })
      });
    },
    async deleteEntry(remoteId, version) { return request(`/v1/entries/${remoteId}${version?"?expected_updated_at="+encodeURIComponent(version):""}`, { method: "DELETE" }); },
    async getProduct(code) { return request(`/v1/foods/barcode/${encodeURIComponent(code)}`); },
    async searchFoods(query) { return request(`/v1/foods/search?q=${encodeURIComponent(query)}`); },
    async listFavoriteFoods() { return request("/v1/foods/favorites"); },
    async saveFavoriteFood(code, defaultGrams) {
      return request(`/v1/foods/favorites/${encodeURIComponent(code)}`, {
        method: "PUT",
        body: JSON.stringify({ default_grams: defaultGrams })
      });
    },
    async deleteFavoriteFood(code) {
      return request(`/v1/foods/favorites/${encodeURIComponent(code)}`, {
        method: "DELETE"
      });
    },
    async listRecipes() { return request("/v1/recipes"); },
    async createRecipe(recipe) {
      return request("/v1/recipes", {
        method: "POST",
        body: JSON.stringify(recipe)
      });
    },
    async updateRecipe(recipeId, recipe) {
      return request(`/v1/recipes/${encodeURIComponent(recipeId)}`, {
        method: "PUT",
        body: JSON.stringify(recipe)
      });
    },
    async calculateRecipePortion(recipeId, servings) {
      return request(`/v1/recipes/${encodeURIComponent(recipeId)}/portion`, {
        method: "POST",
        body: JSON.stringify({ servings })
      });
    },
    async deleteRecipe(recipeId) {
      return request(`/v1/recipes/${encodeURIComponent(recipeId)}`, {
        method: "DELETE"
      });
    },
    async calculatePortion(code, grams) {
      return request(`/v1/foods/${encodeURIComponent(code)}/portion`, {
        method: "POST",
        body: JSON.stringify({ grams })
      });
    },
    async deleteAccount(password) {
      return request("/v1/account", { method: "DELETE", body: JSON.stringify({ password }) });
    }
  };
})();
