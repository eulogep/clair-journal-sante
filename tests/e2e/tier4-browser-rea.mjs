import { studioVaultJourney } from "./helpers/studio-vault.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  isoDateOffset,
  strongPassword,
  uniqueEmail,
} from "./helpers/fixtures.mjs";
import { REPO_ROOT } from "./helpers/runtime.mjs";

export const TIER = 4;
export const TIER_NAME = "Tier 4 — Real-World Playwright Journeys, WCAG 2.1 AA, Mobile 390x844 & morluto/rea";

const KNOWN_MODAL_IDS = new Set([
  "consentDialog",
  "editDialog",
  "authDialog",
  "passwordDialog",
  "deleteAccountDialog",
  "productDialog",
  "recipeDialog",
  "summaryDialog",
  "publicShareDialog",
  "profileDialog",
  "aboutDialog",
  "invitationDialog",
  "coachReportDialog",
  "photoDetailDialog",
]);

function attachTelemetry(page, { allowOffline = false } = {}) {
  const pageErrors = [];
  const server5xx = [];
  page.on("pageerror", err => {
    pageErrors.push(err?.stack || err?.message || String(err));
  });
  page.on("response", res => {
    if (res.status() >= 500) {
      server5xx.push(`${res.status()} ${res.url()}`);
    }
  });
  return {
    assertClean() {
      assert.deepEqual(pageErrors, [], `Uncaught pageerror(s): ${pageErrors.join(" | ")}`);
      if (!allowOffline) {
        assert.deepEqual(server5xx, [], `Unexpected HTTP 5xx response(s): ${server5xx.join(" | ")}`);
      }
    },
  };
}

async function acceptConsentIfOpen(page) {
  await page.waitForFunction(() => Boolean(window.ClairStudio));
  const dialog = page.locator("#consentDialog[open]");
  if ((await dialog.count()) > 0) {
    await page.locator("#localConsent").check();
    await page.locator("#acceptConsent").click();
    await page.locator("#consentDialog").waitFor({ state: "hidden" });
  }
}

async function confirmAction(page, triggerFn, promptValue = "") {
  let nativeHandled = false;
  const dialogHandler = async dialog => {
    nativeHandled = true;
    if (dialog.type() === "prompt") {
      await dialog.accept(promptValue);
    } else {
      await dialog.accept();
    }
  };
  page.once("dialog", dialogHandler);
  await triggerFn();
  // Give native dialog or custom <dialog> a moment to appear
  await page.waitForTimeout(150);
  page.off("dialog", dialogHandler);

  if (!nativeHandled) {
    // Check if an M3 confirmation <dialog[open]> (not one of the main domain modals) opened
    const openDialogs = page.locator("dialog[open]");
    const count = await openDialogs.count();
    for (let i = 0; i < count; i++) {
      const dlg = openDialogs.nth(i);
      const id = (await dlg.getAttribute("id")) || "";
      if (KNOWN_MODAL_IDS.has(id)) continue;
      const input = dlg.locator("input, textarea");
      if (promptValue && (await input.count()) > 0) {
        await input.first().fill(promptValue);
      }
      const confirmBtn = dlg
        .locator('button.danger, button.primary, button[data-confirm-accept], button:has-text("Confirmer"), button:has-text("Supprimer"), button:has-text("Valider"), button:has-text("Oui")')
        .first();
      if ((await confirmBtn.count()) > 0) {
        await confirmBtn.click();
        break;
      }
    }
  }
}

async function registerViaUi(page, webUrl, { email, password }) {
  await page.locator("#accountBtn").click();
  await page.locator("#authDialog[open]").waitFor({ state: "visible" });
  await page.locator("#apiServerUrl").fill(webUrl);
  await page.locator("#authEmail").fill(email);
  await page.locator("#authPassword").fill(password);
  await page.locator("#registerBtn").click();
  await page.locator("#authDialog").waitFor({ state: "hidden" });
}

async function loginViaUi(page, webUrl, { email, password }) {
  await page.locator("#accountBtn").click();
  await page.locator("#authDialog[open]").waitFor({ state: "visible" });
  await page.locator("#apiServerUrl").fill(webUrl);
  await page.locator("#authEmail").fill(email);
  await page.locator("#authPassword").fill(password);
  await page.locator("#loginBtn").click();
  await page.locator("#authDialog").waitFor({ state: "hidden" });
}

function stageCleanWebDir(tmpDir) {
  const stageDir = path.join(tmpDir, "web-stage");
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(stageDir, "vendor", "barcode"), { recursive: true });
  const files = [
    "index.html",
    "styles.css",
    "share.css",
    "mobile.css",
    "api-client.js",
    "progress-photos.js",
    "progress-charts.js",
    "ai-summaries.js",
    "barcode-polyfill-loader.js",
    "barcode-scanner.js",
    "app.js",
    "studio.js",
    "vault.html",
    "vault.js",
    "boot.js",

    "manifest.webmanifest",
    "icon.svg",
    "service-worker.js",
    "vendor/barcode/zbar-wasm.js",
    "vendor/barcode/zbar.wasm",
    "vendor/barcode/barcode-detector-polyfill.js",
  ];
  for (const rel of files) {
    const src = path.join(REPO_ROOT, rel);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(stageDir, rel));
    }
  }
  fs.cpSync(path.join(REPO_ROOT, "assets", "fonts"), path.join(stageDir, "assets", "fonts"), { recursive: true });
  return stageDir;
}

export function getTests() {
  return [
    {id:"T4-STUDIO",area:1,areas:[1,6,8],title:"Saisie ajustée, comparaison et coffre chiffré avec photo",run:studioVaultJourney},
    // =========================================================================
    // TIER 4A: Real-World Browser Journeys (J1..J6)
    // =========================================================================
    {
      id: "T4-J1",
      area: 1,
      areas: [1, 7],
      title: "J1: Consent gate -> French capture + safety warning + boeuf!=oeuf -> Edit/Repeat/Delete -> Reload & Export/Import",
      async run({ harness, browser }) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const telemetry = attachTelemetry(page);
        try {
          await page.goto(harness.webUrl, { waitUntil: "domcontentloaded" });

          // Consent dialog appears on first visit and blocks Escape
          await page.locator("#consentDialog[open]").waitFor({ state: "visible" });
          await assert.equal(await page.locator("#acceptConsent").isDisabled(), true);
          await page.keyboard.press("Escape");
          await page.waitForTimeout(100);
          await assert.equal(await page.locator("#consentDialog[open]").count(), 1);

          await page.locator("#localConsent").check();
          await assert.equal(await page.locator("#acceptConsent").isEnabled(), true);
          await page.locator("#acceptConsent").click();
          await page.locator("#consentDialog").waitFor({ state: "hidden" });

          // 1. Capture natural French journal entries + urgent safety phrase + riz (food)
          await page
            .locator("#naturalEntry")
            .fill("J'ai dormi 8 h. J'ai mangé 200 g de riz. Douleur thoracique.");
          await page.locator("#analyzeBtn").click();

          await page.locator("#healthWarning:not(.hidden)").waitFor({ state: "visible" });
          const warningText = await page.locator("#healthWarning").textContent();
          assert.match(warningText || "", /urgence|professionnel/i);

          const items = page.locator("#timeline .timeline-item");
          await page.waitForFunction(
            () => document.querySelectorAll("#timeline .timeline-item").length >= 3,
            null,
            { timeout: 10000 }
          );
          const itemCount = await items.count();
          assert.ok(itemCount >= 3, `Expected >=3 timeline items, got ${itemCount}`);
          assert.match((await page.locator("#timeline").textContent()) || "", /riz/i);

          // Edit sleep entry via #editDialog
          await items.filter({ hasText: "Sommeil" }).first().locator(".edit-entry").click();
          await page.locator("#editDialog[open]").waitFor({ state: "visible" });
          await page.locator("#editTitle").fill("Sommeil vérifié E2E");
          await page.locator("#saveEdit").click();
          await page.locator("#editDialog").waitFor({ state: "hidden" });
          assert.ok((await page.locator("#timeline").textContent()).includes("Sommeil vérifié E2E"));

          // Repeat food entry unconditionally and verify item count increases, then delete symptom entry
          const repeatBtns = page.locator("#timeline .repeat-entry:not(.hidden)");
          const repeatCount = await repeatBtns.count();
          assert.ok(repeatCount >= 1, `Expected >=1 visible .repeat-entry button, got ${repeatCount}`);
          const countBeforeRepeat = await items.count();
          await repeatBtns.first().click();
          assert.equal(await items.count(), countBeforeRepeat + 1);

          const countBeforeDelete = await items.count();
          await items.filter({ hasText: "Symptôme" }).first().locator(".delete-entry").click();
          assert.equal(await items.count(), countBeforeDelete - 1);

          // 2. Separate capture: verify boeuf is NOT misparsed as oeuf (M3 #12)
          const countBeforeBoeuf = await items.count();
          await page.locator("#naturalEntry").fill("J'ai mangé 150 g de boeuf.");
          await page.locator("#analyzeBtn").click();
          await page.waitForFunction(
            expected => document.querySelectorAll("#timeline .timeline-item").length >= expected,
            countBeforeBoeuf + 1,
            { timeout: 10000 }
          );
          const timelineText = (await page.locator("#timeline").textContent()) || "";
          assert.match(timelineText, /boeuf|bœuf/i, `Expected 'boeuf' in timeline: ${timelineText}`);
          assert.doesNotMatch(
            timelineText,
            /(?<![\p{L}\p{N}_])(?:œuf|oeuf)(?![\p{L}\p{N}_])/iu,
            `Word-boundary regression: 'boeuf' matched 'oeuf' in timeline: ${timelineText}`
          );

          // Reload persistence
          await page.reload({ waitUntil: "domcontentloaded" });
          assert.equal(await page.locator("#consentDialog[open]").count(), 0);
          assert.ok((await page.locator("#timeline").textContent()).includes("Sommeil vérifié E2E"));

          // JSON Export & Re-import round-trip in Privacy view
          await page.locator('.nav-link[data-view="privacy"]').click();
          const [download] = await Promise.all([
            page.waitForEvent("download"),
            page.locator("#exportBtn").click(),
          ]);
          const exportFile = path.join(harness.artifactsDir, `j1-export-${Date.now()}.json`);
          await download.saveAs(exportFile);
          const exported = JSON.parse(fs.readFileSync(exportFile, "utf8"));
          assert.equal(exported.version, 2);
          assert.ok(Object.keys(exported.days || {}).length >= 1);

          // Delete local data then re-import
          await confirmAction(page, () => page.locator("#deleteAllBtn").click());
          await page.locator("#importInput").setInputFiles(exportFile);
          await page.locator('.nav-link[data-view="journal"]').click();
          assert.ok((await page.locator("#timeline").textContent()).includes("Sommeil vérifié E2E"));

          // Unauthenticated #trendsView local SVG charts verification
          await page.locator('.nav-link[data-view="trends"]').click();
          await page.locator('#progressChartsGrid svg[role="img"]').first().waitFor({ state: "visible" });
          const localSvgCount = await page.locator('#progressChartsGrid svg[role="img"]').count();
          assert.ok(localSvgCount >= 9, `Expected >=9 local SVG charts, got ${localSvgCount}`);
          assert.match((await page.locator("#chartsPeriodLabel").textContent()) || "", /mode local/i);
          assert.match((await page.locator("#trendCards").textContent()) || "", /Jours renseignés|Période/);

          telemetry.assertClean();
        } finally {
          await context.close();
        }
      },
    },
    {
      id: "T4-J2",
      area: 2,
      areas: [2, 7],
      title: "J2: Register -> Configure API URL -> Opt-in Sync -> Re-login Re-hydration -> Password Change",
      async run({ harness, browser }) {
        const email = uniqueEmail("j2-stu");
        const password = strongPassword();
        const newPassword = strongPassword();

        const ctx1 = await browser.newContext();
        const page1 = await ctx1.newPage();
        const tel1 = attachTelemetry(page1);
        try {
          await page1.goto(harness.webUrl, { waitUntil: "domcontentloaded" });
          await acceptConsentIfOpen(page1);

          await page1.locator("#naturalEntry").fill("J'ai dormi 7,5 h.");
          await page1.locator("#analyzeBtn").click();
          await assert.equal(await page1.locator("#timeline .timeline-item").count(), 1);

          await registerViaUi(page1, harness.webUrl, { email, password });
          await page1.locator('.nav-link[data-view="privacy"]').click();
          assert.match((await page1.locator("#storageMode").textContent()) || "", /privé/i);
          assert.match((await page1.locator("#syncStatus").textContent()) || "", /local|aucune donnée envoyée/i);

          // Opt-in sync
          await page1.locator("#syncNowBtn").click();
          await page1.waitForFunction(
            () => (document.getElementById("syncStatus")?.textContent || "").includes("À jour"),
            null,
            { timeout: 10000 }
          );
          assert.match((await page1.locator("#storageMode").textContent()) || "", /synchronisé/i);

          // Logout
          await page1.locator("#logoutBtn").click();
          assert.equal((await page1.locator("#accountBtn").textContent()).trim(), "Se connecter");
          tel1.assertClean();
        } finally {
          await ctx1.close();
        }

        // Fresh BrowserContext re-login re-hydration + password change
        const ctx2 = await browser.newContext();
        const page2 = await ctx2.newPage();
        const tel2 = attachTelemetry(page2);
        try {
          await page2.goto(harness.webUrl, { waitUntil: "domcontentloaded" });
          await acceptConsentIfOpen(page2);
          await loginViaUi(page2, harness.webUrl, { email, password });

          // Trigger sync to re-hydrate from server
          await page2.locator('.nav-link[data-view="privacy"]').click();
          await page2.locator("#syncNowBtn").click();
          await page2.waitForFunction(
            () => (document.getElementById("syncStatus")?.textContent || "").includes("À jour"),
            null,
            { timeout: 10000 }
          );

          await page2.locator('.nav-link[data-view="journal"]').click();
          await page2.locator("#timeline .timeline-item").first().waitFor({ state: "visible" });
          assert.match((await page2.locator("#timeline").textContent()) || "", /7\.5|7,5/);

          // Change password
          await page2.locator('.nav-link[data-view="privacy"]').click();
          await page2.locator("#changePasswordBtn").click();
          await page2.locator("#passwordDialog[open]").waitFor({ state: "visible" });
          await page2.locator("#currentPassword").fill(password);
          await page2.locator("#newPassword").fill(newPassword);
          await page2.locator("#newPasswordConfirm").fill(newPassword);
          await page2.locator("#savePassword").click();
          await page2.locator("#passwordDialog").waitFor({ state: "hidden" });

          tel2.assertClean();
        } finally {
          await ctx2.close();
        }
      },
    },
    {
      id: "T4-J3",
      area: 4,
      areas: [1, 4],
      title: "J3: Complete Report -> Summary 9-Category Mask -> Share Link -> Incognito #share= -> Revoke -> Unavailable",
      async run({ harness, browser }) {
        const email = uniqueEmail("j3-owner");
        const password = strongPassword();

        const ownerCtx = await browser.newContext();
        const ownerPage = await ownerCtx.newPage();
        const ownerTel = attachTelemetry(ownerPage);
        let shareUrl = "";
        try {
          await ownerPage.goto(harness.webUrl, { waitUntil: "domcontentloaded" });
          await acceptConsentIfOpen(ownerPage);
          await registerViaUi(ownerPage, harness.webUrl, { email, password });

          await ownerPage.locator('.nav-link[data-view="privacy"]').click();
          await ownerPage.locator("#syncNowBtn").click();
          await ownerPage.waitForFunction(
            () => (document.getElementById("syncStatus")?.textContent || "").includes("À jour"),
            null,
            { timeout: 10000 }
          );

          await ownerPage.locator('.nav-link[data-view="journal"]').click();
          await ownerPage.locator("#naturalEntry").fill("J'ai couru 30 min.");
          await ownerPage.locator("#analyzeBtn").click();
          await ownerPage.waitForFunction(
            () => document.querySelectorAll("#timeline .timeline-item").length >= 1,
            null,
            { timeout: 10000 }
          );
          await ownerPage.locator("#naturalEntry").fill("Douleur intense secrète J3.");
          await ownerPage.locator("#analyzeBtn").click();
          await ownerPage.waitForFunction(
            () => document.querySelectorAll("#timeline .timeline-item").length >= 2,
            null,
            { timeout: 10000 }
          );

          // Complete report
          await Promise.all([
            ownerPage.waitForResponse(
              r => r.url().includes("/v1/reports/") && r.url().includes("/complete") && r.status() === 200,
              { timeout: 15000 }
            ),
            ownerPage.locator("#toggleDayStatus").click(),
          ]);
          await ownerPage.waitForFunction(
            () => (document.getElementById("toggleDayStatus")?.textContent || "").includes("Complété"),
            null,
            { timeout: 10000 }
          );

          // Open Summary Dialog and share Activity only (leave Symptoms unchecked)
          await ownerPage.locator("#openSummaryBtn").click();
          await ownerPage.locator("#summaryDialog[open]").waitFor({ state: "visible" });
          await ownerPage.locator("#shareActivity").check();
          assert.equal(await ownerPage.locator("#shareSymptoms").isChecked(), false);
          await ownerPage.locator("#shareLinkName").fill("Bilan J3 E2E");
          await ownerPage.locator("#createShareLinkBtn").click();
          await ownerPage.locator("#shareLinkResult:not(.hidden)").waitFor({ state: "visible" });
          shareUrl = await ownerPage.locator("#shareLinkOutput").inputValue();
          assert.ok(shareUrl.includes("#share="));
          await ownerPage.locator("#closeSummary").click();

          // Fresh incognito context visits #share=<token> (must bypass consentDialog!)
          const viewerCtx = await browser.newContext();
          const viewerPage = await viewerCtx.newPage();
          const viewerTel = attachTelemetry(viewerPage);
          try {
            const targetUrl = `${harness.webUrl}/#${shareUrl.split("#")[1]}`;
            await viewerPage.addInitScript(apiBase => {
              localStorage.setItem("clair-api-url-v1", apiBase);
            }, harness.webUrl);
            await viewerPage.goto(targetUrl, { waitUntil: "domcontentloaded" });
            await viewerPage.locator("#publicShareDialog[open]").waitFor({ state: "visible" });
            await viewerPage.waitForFunction(
              () => (document.getElementById("publicShareTitle")?.textContent || "").includes("Bilan J3 E2E"),
              null,
              { timeout: 10000 }
            );
            assert.equal(await viewerPage.locator("#consentDialog[open]").count(), 0);
            const pubContent = (await viewerPage.locator("#publicShareContent").textContent()) || "";
            assert.match(pubContent, /Activité|30 min/i);
            assert.doesNotMatch(pubContent, /secrète J3/i);
            viewerTel.assertClean();
          } finally {
            await viewerCtx.close();
          }

          // Owner revokes link in Privacy view
          await ownerPage.locator('.nav-link[data-view="privacy"]').click();
          await ownerPage.locator("#refreshShareLinksBtn").click();
          await ownerPage.locator('#shareLinksList .share-link-card button:has-text("Révoquer")').first().waitFor({ state: "visible" });
          await confirmAction(ownerPage, () =>
            ownerPage.locator('#shareLinksList .share-link-card button:has-text("Révoquer")').first().click()
          );
          await ownerPage.waitForFunction(
            () => (document.getElementById("shareLinksList")?.textContent || "").includes("Révoqué"),
            null,
            { timeout: 10000 }
          );

          // Viewer reloads -> shows unavailable
          const viewerCtx2 = await browser.newContext();
          const viewerPage2 = await viewerCtx2.newPage();
          try {
            await viewerPage2.addInitScript(apiBase => {
              localStorage.setItem("clair-api-url-v1", apiBase);
            }, harness.webUrl);
            await viewerPage2.goto(`${harness.webUrl}/#${shareUrl.split("#")[1]}`, { waitUntil: "domcontentloaded" });
            await viewerPage2.locator("#publicShareDialog[open]").waitFor({ state: "visible" });
            await viewerPage2.waitForFunction(
              () => (document.getElementById("publicShareTitle")?.textContent || "").includes("indisponible"),
              null,
              { timeout: 10000 }
            );
          } finally {
            await viewerCtx2.close();
          }

          ownerTel.assertClean();
        } finally {
          await ownerCtx.close();
        }
      },
    },
    {
      id: "T4-J4",
      area: 5,
      areas: [5],
      title: "J4: Coach-Student Flow (Invite -> #invite= Selective Perms -> Report Review & Comment -> Goal & Student Task Validation)",
      async run({ harness, browser }) {
        const coachEmail = uniqueEmail("j4-coach");
        const coachPwd = strongPassword();
        const studentEmail = uniqueEmail("j4-stu");
        const studentPwd = strongPassword();
        const today = isoDateOffset(0);

        const coachCtx = await browser.newContext();
        const stuCtx = await browser.newContext();
        const coachPage = await coachCtx.newPage();
        const stuPage = await stuCtx.newPage();
        const coachTel = attachTelemetry(coachPage);
        const stuTel = attachTelemetry(stuPage);

        try {
          // 1. Register Coach & promote via manage_roles
          await coachPage.goto(harness.webUrl, { waitUntil: "domcontentloaded" });
          await acceptConsentIfOpen(coachPage);
          await registerViaUi(coachPage, harness.webUrl, { email: coachEmail, password: coachPwd });
          harness.promoteRole(coachEmail, "coach");

          // Logout & login to refresh coach role UI
          await coachPage.locator('.nav-link[data-view="privacy"]').click();
          await coachPage.locator("#logoutBtn").click();
          await loginViaUi(coachPage, harness.webUrl, { email: coachEmail, password: coachPwd });
          await coachPage.locator("#coachDashboardNav:not(.hidden)").waitFor({ state: "visible" });

          // 2. Create Coach Invite
          await coachPage.locator('.nav-link[data-view="privacy"]').click();
          await coachPage.locator("#coachInviteFirstName").fill("Léo");
          await coachPage.locator("#coachInviteEmail").fill(studentEmail);
          await coachPage.locator("#createCoachInviteBtn").click();
          await coachPage.locator("#coachInviteResult:not(.hidden)").waitFor({ state: "visible" });
          const inviteUrl = await coachPage.locator("#coachInviteLink").inputValue();
          assert.ok(inviteUrl.includes("#invite="));

          // 3. Register Student & open #invite=<token> (full load so INVITATION_TOKEN is read)
          await stuPage.goto(harness.webUrl, { waitUntil: "domcontentloaded" });
          await acceptConsentIfOpen(stuPage);
          await registerViaUi(stuPage, harness.webUrl, { email: studentEmail, password: studentPwd });

          await stuPage.goto("about:blank");
          await stuPage.goto(`${harness.webUrl}/#${inviteUrl.split("#")[1]}`, { waitUntil: "domcontentloaded" });
          await stuPage.locator("#invitationDialog[open]").waitFor({ state: "visible" });
          await stuPage.locator('[data-coach-permission="can_view_nutrition"]').check();
          await stuPage.locator('[data-coach-permission="can_comment"]').check();
          await stuPage.locator('[data-coach-permission="can_assign_goals"]').check();
          assert.equal(await stuPage.locator('[data-coach-permission="can_view_symptoms"]').isChecked(), false);
          await stuPage.locator("#acceptInvitationBtn").click();
          await stuPage.locator("#invitationDialog").waitFor({ state: "hidden" });

          // 4. Student activates sync, captures food + hidden symptom, and completes report
          await stuPage.locator('.nav-link[data-view="privacy"]').click();
          await stuPage.locator("#syncNowBtn").click();
          await stuPage.waitForFunction(
            () => (document.getElementById("syncStatus")?.textContent || "").includes("À jour"),
            null,
            { timeout: 10000 }
          );
          await stuPage.locator('.nav-link[data-view="journal"]').click();
          await stuPage.locator("#naturalEntry").fill("J'ai mangé 150 g de riz.");
          await stuPage.locator("#analyzeBtn").click();
          await stuPage.waitForFunction(
            () => document.querySelectorAll("#timeline .timeline-item").length >= 1,
            null,
            { timeout: 10000 }
          );
          await stuPage.locator("#naturalEntry").fill("Symptôme privé J4.");
          await stuPage.locator("#analyzeBtn").click();
          await stuPage.waitForFunction(
            () => document.querySelectorAll("#timeline .timeline-item").length >= 2,
            null,
            { timeout: 10000 }
          );
          await Promise.all([
            stuPage.waitForResponse(
              r => r.url().includes("/v1/reports/") && r.url().includes("/complete") && r.status() === 200,
              { timeout: 15000 }
            ),
            stuPage.locator("#toggleDayStatus").click(),
          ]);
          await stuPage.waitForFunction(
            () => (document.getElementById("toggleDayStatus")?.textContent || "").includes("Complété"),
            null,
            { timeout: 10000 }
          );

          // 5. Coach views Dashboard -> Opens Report -> Comments & Marks Reviewed
          await coachPage.locator("#coachDashboardNav").click();
          await coachPage.locator("#refreshCoachDashboardBtn").click();
          await coachPage.locator('#coachDashboardStudents button:has-text("Consulter le dernier rapport")').first().waitFor({ state: "visible" });
          await coachPage.locator('#coachDashboardStudents button:has-text("Consulter le dernier rapport")').first().click();

          await coachPage.locator("#coachReportDialog[open]").waitFor({ state: "visible" });
          await coachPage.waitForFunction(
            () => /riz/i.test(document.getElementById("coachReportContent")?.textContent || ""),
            null,
            { timeout: 10000 }
          );
          assert.doesNotMatch((await coachPage.locator("#coachReportContent").textContent()) || "", /Symptôme privé J4/);

          await coachPage.locator("#coachCommentBody").fill("Très bon suivi du riz aujourd'hui.");
          await coachPage.locator("#addCoachCommentBtn").click();
          await coachPage.waitForFunction(
            () => (document.getElementById("coachReportComments")?.textContent || "").includes("Très bon suivi"),
            null,
            { timeout: 10000 }
          );
          await coachPage.locator("#reviewCoachReportBtn").click();
          await coachPage.waitForFunction(
            () => (document.getElementById("reviewCoachReportBtn")?.textContent || "").includes("Déjà relu"),
            null,
            { timeout: 10000 }
          );
          await coachPage.locator("#closeCoachReport").click();

          // 6. Coach assigns Goal & Task
          await coachPage.locator("#goalsNav").click();
          await coachPage.locator("#coachGoalComposer:not(.hidden)").waitFor({ state: "visible" });
          await coachPage.locator("#goalTitle").fill("Objectif Hydratation J4");
          await coachPage.locator("#goalStartDate").fill(today);
          await coachPage.locator("#goalTaskTitle").fill("Boire 1.5 L d'eau");
          await coachPage.locator("#createGoalBtn").click();
          await coachPage.waitForFunction(
            () => (document.getElementById("goalsList")?.textContent || "").includes("Objectif Hydratation J4"),
            null,
            { timeout: 10000 }
          );

          // 7. Student sees Coach Comment and completes Goal Task
          await stuPage.locator('.nav-link[data-view="journal"]').click();
          await stuPage.locator("#refreshStudentCommentsBtn").click();
          await stuPage.waitForFunction(
            () => (document.getElementById("studentReportComments")?.textContent || "").includes("Très bon suivi"),
            null,
            { timeout: 10000 }
          );

          await stuPage.locator("#goalsNav").click();
          await stuPage.locator('#goalsList button:has-text("Valider aujourd’hui")').first().waitFor({ state: "visible" });
          await stuPage.locator('#goalsList button:has-text("Valider aujourd’hui")').first().click();
          await stuPage.waitForFunction(
            () => (document.getElementById("goalsList")?.textContent || "").includes("Validée aujourd’hui"),
            null,
            { timeout: 10000 }
          );

          coachTel.assertClean();
          stuTel.assertClean();
        } finally {
          await coachCtx.close();
          await stuCtx.close();
        }
      },
    },
    {
      id: "T4-J5",
      area: 3,
      areas: [3, 6],
      title: "J5: Product Search (Mock OFF) -> Portion Add -> Recipe Create -> Trends Charts SVG & AI Summary",
      async run({ harness, browser }) {
        const email = uniqueEmail("j5-stu");
        const password = strongPassword();
        const context = await browser.newContext();
        const page = await context.newPage();
        const telemetry = attachTelemetry(page);
        try {
          await page.goto(harness.webUrl, { waitUntil: "domcontentloaded" });
          await acceptConsentIfOpen(page);
          await registerViaUi(page, harness.webUrl, { email, password });

          // Product Search, Save Favorite & Portion Add
          await page.locator("#productLookupBtn").click();
          await page.locator("#productDialog[open]").waitFor({ state: "visible" });
          await page.locator("#productQuery").fill("Pain");
          await page.locator("#searchProductBtn").click();
          await page.locator("#productResults .product-result button").first().waitFor({ state: "visible" });
          await page.locator("#productResults .product-result button").first().click();
          await page.locator("#portionPanel:not(.hidden)").waitFor({ state: "visible" });
          await page.locator("#productGrams").fill("100");
          await Promise.all([
            page.waitForResponse(
              r => r.url().includes("/v1/foods/favorites/") && r.request().method() === "PUT" && r.status() === 200,
              { timeout: 10000 }
            ),
            page.locator("#saveFavoriteBtn").click(),
          ]);
          await page.waitForFunction(
            () => (document.getElementById("favoriteProducts")?.textContent || "").includes("Pain complet"),
            null,
            { timeout: 10000 }
          );
          await page.locator("#addProductBtn").click();
          await page.locator("#productDialog").waitFor({ state: "hidden" });

          // Recipe Create & Portion Add
          await page.locator("#recipeBtn").click();
          await page.locator("#recipeDialog[open]").waitFor({ state: "visible" });
          await page.locator("#recipeName").fill("Bol Matin J5");
          await page.locator("#recipeProductQuery").fill("Avoine");
          await page.locator("#searchRecipeProductBtn").click();
          await page.locator("#recipeProductResults .recipe-product-option button").first().waitFor({ state: "visible" });
          await page.locator("#recipeProductResults .recipe-product-option button").first().click();
          await page.locator("#saveRecipeBtn").click();
          await page.locator("#selectedRecipePanel:not(.hidden)").waitFor({ state: "visible" });
          await page.locator("#addRecipeToJournalBtn").click();
          await page.locator("#recipeDialog").waitFor({ state: "hidden" });

          // Sync so server Trends & AI Summary reflect data
          await page.locator('.nav-link[data-view="privacy"]').click();
          await page.locator("#syncNowBtn").click();
          await page.waitForFunction(
            () => (document.getElementById("syncStatus")?.textContent || "").includes("À jour"),
            null,
            { timeout: 10000 }
          );

          // Trends View: SVG charts + un-clobbered #trendCards + AI Summary
          await page.locator('.nav-link[data-view="trends"]').click();
          await page.locator('#progressChartsGrid svg[role="img"]').first().waitFor({ state: "visible" });
          const svgCount = await page.locator('#progressChartsGrid svg[role="img"]').count();
          assert.ok(svgCount >= 9, `Expected >=9 SVG charts, got ${svgCount}`);
          assert.match((await page.locator("#trendCards").textContent()) || "", /Rapports finalisés|Période/);

          await page.locator("#generateAISummaryBtn").click();
          await page.waitForFunction(
            () => (document.getElementById("aiSummaryProvider")?.textContent || "").includes("Résumé local sécurisé"),
            null,
            { timeout: 10000 }
          );
          assert.match((await page.locator("#aiSummaryResult").textContent()) || "", /Résumé descriptif/);

          telemetry.assertClean();
        } finally {
          await context.close();
        }
      },
    },
    {
      id: "T4-J6",
      area: 8,
      areas: [1, 2, 7, 8],
      title: "J6: Offline PWA Service Worker Registration -> Offline Shell Reload & Local Capture -> Online Recovery",
      async run({ harness, browser }) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const telemetry = attachTelemetry(page, { allowOffline: true });
        try {
          await page.goto(harness.webUrl, { waitUntil: "networkidle" });
          await acceptConsentIfOpen(page);

          // Wait for Service Worker ready and precached shell
          await page.evaluate(async () => {
            if (!("serviceWorker" in navigator)) throw new Error("ServiceWorker not supported");
            await navigator.serviceWorker.ready;
          });
          // Ensure SW controls the page or cache has index.html before going offline
          await page.reload({ waitUntil: "networkidle" });
          const hasCache = await page.evaluate(async () => {
            const keys = await caches.keys();
            return keys.length > 0;
          });
          assert.equal(hasCache, true, "Service Worker should populate CacheStorage");

          // Capture entry online
          await page.locator("#naturalEntry").fill("J'ai bu 1 l d'eau.");
          await page.locator("#analyzeBtn").click();
          assert.equal(await page.locator("#timeline .timeline-item").count(), 1);

          // Go offline & reload PWA shell
          await context.setOffline(true);
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.locator("#journalView").waitFor({ state: "visible" });
          assert.equal(await page.locator("#timeline .timeline-item").count(), 1);

          // Capture second entry offline
          await page.locator("#naturalEntry").fill("J'ai dormi 7 h.");
          await page.locator("#analyzeBtn").click();
          assert.equal(await page.locator("#timeline .timeline-item").count(), 2);

          await context.setOffline(false);
          telemetry.assertClean();
        } finally {
          await context.close();
        }
      },
    },

    // =========================================================================
    // TIER 4B: @axe-core/playwright WCAG 2.1 AA Scans
    // =========================================================================
    {
      id: "T4-A11Y-01",
      area: 8,
      areas: [1, 2, 3, 4, 8],
      title: "WCAG 2.1 AA automated @axe-core/playwright scans across views and modals",
      async run({ harness, browser, runtime, options }) {
        const AxeBuilder = runtime.playwright.AxeBuilder;
        const context = await browser.newContext();
        const page = await context.newPage();
        const telemetry = attachTelemetry(page);
        const report = [];

        const scanTarget = async label => {
          const results = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
            .analyze();
          report.push({
            target: label,
            violations: results.violations.map(v => ({
              id: v.id,
              impact: v.impact,
              help: v.help,
              nodes: v.nodes.length,
              targets: v.nodes.slice(0, 3).map(n => n.target.join(" ")),
            })),
          });
        };

        try {
          await page.goto(harness.webUrl, { waitUntil: "domcontentloaded" });
          await page.locator("#consentDialog[open]").waitFor({ state: "visible" });
          await scanTarget("consentDialog");
          await acceptConsentIfOpen(page);

          await scanTarget("journalView");

          await page.locator("#openSummaryBtn").click();
          await page.locator("#summaryDialog[open]").waitFor({ state: "visible" });
          await scanTarget("summaryDialog");
          await page.locator("#closeSummary").click();

          await page.locator("#accountBtn").click();
          await page.locator("#authDialog[open]").waitFor({ state: "visible" });
          await scanTarget("authDialog");
          await page.locator("#closeAuth").click();

          await page.locator('.nav-link[data-view="trends"]').click();
          await scanTarget("trendsView");

          await page.locator('.nav-link[data-view="privacy"]').click();
          await scanTarget("privacyView");

          fs.writeFileSync(
            path.join(harness.artifactsDir, "axe-wcag21aa-report.json"),
            JSON.stringify(report, null, 2)
          );

          const totalViolations = report.reduce((acc, r) => acc + r.violations.length, 0);
          const seriousOrCritical = report.flatMap(r =>
            r.violations
              .filter(v => ["serious", "critical"].includes(v.impact))
              .map(v => `${r.target}:${v.id}(${v.impact},${v.nodes})`)
          );

          if (options.strictA11y) {
            assert.equal(
              totalViolations,
              0,
              `WCAG 2.1 AA strict gate failed with ${totalViolations} violation rule(s): ${JSON.stringify(report)}`
            );
          } else {
            // Non-strict mode records baseline cleanly without masking serious runtime crashes
            telemetry.assertClean();
            if (seriousOrCritical.length > 0 && !options.json) {
              console.log(`    [a11y-baseline] ${seriousOrCritical.length} serious/critical rule(s) (pass --strict-a11y to gate): ${seriousOrCritical.join(", ")}`);
            }
          }
          telemetry.assertClean();
        } finally {
          await context.close();
        }
      },
    },

    // =========================================================================
    // TIER 4C: Mobile 390x844 Responsive & Layout Checks
    // =========================================================================
    {
      id: "T4-MOB-01",
      area: 8,
      areas: [1, 8],
      title: "Mobile 390x844 layout: mobile.css 200 OK, zero horizontal overflow, interactive controls visible",
      async run({ harness, browser }) {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        });
        const page = await context.newPage();
        const telemetry = attachTelemetry(page);
        let mobileCssStatus = null;
        page.on("response", res => {
          if (new URL(res.url()).pathname === "/mobile.css") {
            mobileCssStatus = res.status();
          }
        });

        try {
          await page.goto(harness.webUrl, { waitUntil: "networkidle" });
          assert.equal(mobileCssStatus, 200, `Expected mobile.css 200 OK, got ${mobileCssStatus}`);
          await acceptConsentIfOpen(page);

          for (const view of ["journal", "trends", "privacy"]) {
            await page.locator(`.nav-link[data-view="${view}"]`).click();
            await page.waitForTimeout(100);
            const overflow = await page.evaluate(() => ({
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
            }));
            assert.ok(
              overflow.scrollWidth <= overflow.innerWidth,
              `Horizontal overflow on mobile ${view}View: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`
            );
          }

          await page.locator('.nav-link[data-view="journal"]').click();
          const analyzeBox = await page.locator("#analyzeBtn").boundingBox();
          assert.ok(analyzeBox && analyzeBox.width > 0 && analyzeBox.height > 0, "#analyzeBtn must be visible on 390x844");

          await page.locator("#accountBtn").click();
          await page.locator("#authDialog[open]").waitFor({ state: "visible" });
          const loginBox = await page.locator("#loginBtn").boundingBox();
          assert.ok(loginBox && loginBox.width > 0 && loginBox.height > 0, "#loginBtn must be visible on 390x844");
          await page.locator("#closeAuth").click();

          telemetry.assertClean();
        } finally {
          await context.close();
        }
      },
    },

    // =========================================================================
    // TIER 4D: morluto/rea Release, AST, SQLite & Browser Verification (R1..R4)
    // =========================================================================
    {
      id: "T4-REA-01",
      area: 8,
      areas: [8],
      title: "morluto/rea audit-release-exposure, analyze-javascript-application, inspect-sqlite-database & browser scenario",
      async run({ harness, runtime, options }) {
        if (!runtime.rea.ok) {
          if (options.requireRea) {
            assert.fail(`--require-rea enabled, but morluto/rea runtime is unavailable: ${runtime.rea.reason}`);
          }
          return {
            skippedPrecondition: true,
            reason: runtime.rea.reason,
          };
        }

        const stageDir = stageCleanWebDir(harness.tmpDir);
        const reaOutDir = path.join(harness.artifactsDir, "rea");
        fs.mkdirSync(reaOutDir, { recursive: true });

        if (runtime.rea.reaAuditScript) {
          const outPath = path.join(reaOutDir, "rea-audit-report.json");
          const res = spawnSync(
            runtime.rea.nodePath,
            [
              runtime.rea.reaAuditScript,
              "--www-dir",
              stageDir,
              "--db",
              harness.dbPath,
              "--out",
              outPath,
              "--require-db",
              "--json",
            ],
            { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024 }
          );
          assert.equal(
            res.status,
            0,
            `tools/rea_audit.mjs failed (exit ${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
          );
          const report = JSON.parse(fs.readFileSync(outPath, "utf8"));
          assert.equal(report.status, "passed");
          assert.equal(report.steps.audit_release_exposure.status, "passed");
          assert.equal(report.steps.analyze_javascript_application.status, "passed");
          assert.equal(report.steps.inspect_sqlite_database.status, "passed");

          // Verify rea-agents validate-browser-scenario against live harness webUrl
          if (runtime.rea.reaCliPath) {
            const scenarioPath = path.join(reaOutDir, "clair-browser-scenario.json");
            fs.writeFileSync(
              scenarioPath,
              JSON.stringify(
                {
                  browser: {
                    mode: "launch",
                    executable_path: runtime.playwright.executablePath,
                  },
                  start_url: { url: `${harness.webUrl}/` },
                  actions: [
                    {
                      step_id: "wait_consent",
                      action: "wait_for",
                      locator: { kind: "css", selector: "#consentDialog[open]" },
                      state: "visible",
                    },
                    {
                      step_id: "check_consent",
                      action: "check",
                      locator: { kind: "css", selector: "#localConsent" },
                    },
                    {
                      step_id: "accept_consent",
                      action: "click",
                      locator: { kind: "css", selector: "#acceptConsent" },
                    },
                    { step_id: "settle", action: "wait_for_timeout", duration_ms: 150 },
                  ],
                },
                null,
                2
              )
            );
            const valRes = spawnSync(
              runtime.rea.nodePath,
              [runtime.rea.reaCliPath, "validate-browser-scenario", scenarioPath, "--json"],
              { cwd: REPO_ROOT, encoding: "utf8", timeout: 30000 }
            );
            assert.equal(
              valRes.status,
              0,
              `rea validate-browser-scenario failed (exit ${valRes.status}): ${valRes.stderr || valRes.stdout}`
            );
            const valJson = JSON.parse(valRes.stdout);
            assert.equal(valJson.valid, true, `Expected scenario valid=true, got ${valRes.stdout}`);
          }
          return;
        }

        // Direct rea CLI invocation if tools/rea_audit.mjs is absent
        const reaBin = runtime.rea.reaCliPath;
        assert.ok(reaBin, "No rea CLI binary resolved");

        const checks = [
          ["audit-release-exposure", stageDir, "--fail_on", "high", "--json"],
          ["analyze-javascript-application", stageDir, "--json"],
          ["inspect-sqlite-database", harness.dbPath, "--json"],
        ];
        for (const args of checks) {
          const r = spawnSync(runtime.rea.nodePath, [reaBin, ...args], {
            cwd: REPO_ROOT,
            encoding: "utf8",
            timeout: 120000,
            maxBuffer: 64 * 1024 * 1024,
          });
          assert.equal(
            r.status,
            0,
            `rea ${args[0]} failed (exit ${r.status}, signal ${r.signal}): ${r.error?.message || ""} ${r.stderr || r.stdout.slice(-500)}`
          );
        }
      },
    },
  ];
}
