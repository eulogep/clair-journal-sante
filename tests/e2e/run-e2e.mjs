import fs from "node:fs";
import process from "node:process";
import { findPlaywrightAndAxe, findPython, findReaRuntime } from "./helpers/runtime.mjs";
import { createHarness } from "./helpers/harness.mjs";
import * as tier1 from "./tier1-happy-path.mjs";
import * as tier2 from "./tier2-boundaries.mjs";
import * as tier3 from "./tier3-pairwise.mjs";
import * as tier4 from "./tier4-browser-rea.mjs";

const ALL_TIERS = [tier1, tier2, tier3, tier4];

function printHelp() {
  console.log(`Clair Opaque-Box E2E Test Suite (Tiers 1–4)

Usage:
  node tests/e2e/run-e2e.mjs [options]

Options:
  --tier=<list>      Tiers to run: 1, 2, 3, 4, or all (repeatable or comma-separated; default: all -> 1->2->3->4)
  --area=<list>      Feature area filter: 1..8 (repeatable or comma-separated)
  --strict-a11y      Fail on any @axe-core/playwright WCAG 2.1 AA violation (mandatory post-M3)
  --require-rea      Fail if morluto/rea runtime or tools/rea_audit.mjs is unavailable (mandatory post-M1)
  --headed           Launch Chromium headed during Tier 4 browser journeys
  --keep-artifacts   Preserve temp dir (DB, exported JSON, axe & rea reports) after completion
  --json             Emit machine-readable JSON report to stdout
  -h, --help         Show this help text and exit 0

Exit codes:
  0  All executed tests and enabled gates passed
  1  One or more tests, WCAG AA gates, or morluto/rea audits failed
  2  Invalid CLI argument or missing required local runtime precondition`);
}

function parseArgs(argv) {
  const options = {
    tiers: [],
    areas: [],
    strictA11y: false,
    requireRea: false,
    headed: false,
    keepArtifacts: false,
    json: false,
    help: false,
  };

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--strict-a11y") {
      options.strictA11y = true;
      continue;
    }
    if (arg === "--require-rea") {
      options.requireRea = true;
      continue;
    }
    if (arg === "--headed") {
      options.headed = true;
      continue;
    }
    if (arg === "--keep-artifacts") {
      options.keepArtifacts = true;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg.startsWith("--tier=")) {
      const raw = arg.slice("--tier=".length);
      const tokens = raw.split(",").map(s => s.trim()).filter(Boolean);
      if (!tokens.length) {
        throw new Error(`Invalid --tier value: '${raw}' (expected 1|2|3|4|all)`);
      }
      for (const token of tokens) {
        if (token === "all") {
          options.tiers.push(1, 2, 3, 4);
        } else if (["1", "2", "3", "4"].includes(token)) {
          options.tiers.push(Number(token));
        } else {
          throw new Error(`Invalid --tier value: '${token}' (expected 1|2|3|4|all)`);
        }
      }
      continue;
    }
    if (arg.startsWith("--area=")) {
      const raw = arg.slice("--area=".length);
      const tokens = raw.split(",").map(s => s.trim()).filter(Boolean);
      if (!tokens.length) {
        throw new Error(`Invalid --area value: '${raw}' (expected integer 1..8)`);
      }
      for (const token of tokens) {
        const num = Number(token);
        if (!Number.isInteger(num) || num < 1 || num > 8) {
          throw new Error(`Invalid --area value: '${token}' (expected integer 1..8)`);
        }
        options.areas.push(num);
      }
      continue;
    }
    throw new Error(`Unknown CLI flag: '${arg}'`);
  }

  options.tiers = options.tiers.length
    ? [...new Set(options.tiers)].sort((a, b) => a - b)
    : [1, 2, 3, 4];
  options.areas = [...new Set(options.areas)].sort((a, b) => a - b);
  return options;
}

function matchesAreaFilter(testCase, areas) {
  if (!areas.length) return true;
  if (Array.isArray(testCase.areas)) {
    return testCase.areas.some(a => areas.includes(a));
  }
  return areas.includes(testCase.area);
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`CLI error: ${err.message}`);
    console.error("Run with --help for usage.");
    process.exit(2);
  }

  if (options.help) {
    printHelp();
    process.exit(0);
  }

  const pyRuntime = findPython();
  if (!pyRuntime.ok) {
    const msg = `Missing Python runtime precondition: ${pyRuntime.hint}\nTried: ${pyRuntime.tried.join("; ")}`;
    if (options.json) {
      console.log(JSON.stringify({ status: "precondition_failed", exitCode: 2, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
    process.exit(2);
  }

  const needsTier4 = options.tiers.includes(4);
  let pwRuntime = { ok: false, chromium: null, AxeBuilder: null, executablePath: null };
  let reaRuntime = { ok: false, reason: "Not checked" };

  if (needsTier4) {
    pwRuntime = await findPlaywrightAndAxe();
    if (!pwRuntime.ok) {
      const msg = `Missing Tier 4 browser precondition: ${pwRuntime.reason}\nHint: ${pwRuntime.hint}`;
      if (options.json) {
        console.log(JSON.stringify({ status: "precondition_failed", exitCode: 2, error: msg }, null, 2));
      } else {
        console.error(msg);
      }
      process.exit(2);
    }
    reaRuntime = findReaRuntime();
    if (options.requireRea && !reaRuntime.ok) {
      const msg = `Missing --require-rea precondition: ${reaRuntime.reason}`;
      if (options.json) {
        console.log(JSON.stringify({ status: "precondition_failed", exitCode: 2, error: msg }, null, 2));
      } else {
        console.error(msg);
      }
      process.exit(2);
    }
  }

  const runtime = {
    python: pyRuntime,
    playwright: pwRuntime,
    rea: reaRuntime,
  };

  if (!options.json) {
    console.log(`Clair E2E Runner — Tiers: [${options.tiers.join(", ")}]${options.areas.length ? `, Areas: [${options.areas.join(", ")}]` : ""}`);
    console.log(`Python: ${pyRuntime.pythonPath}`);
    if (needsTier4) {
      console.log(`Chromium: ${pwRuntime.executablePath}`);
      console.log(`morluto/rea: ${reaRuntime.ok ? `ready (${reaRuntime.nodeVersion})` : `unavailable (${reaRuntime.reason})`}`);
    }
  }

  const harness = await createHarness({
    pythonPath: pyRuntime.pythonPath,
    keepArtifacts: options.keepArtifacts,
  });

  let browser = null;
  let launchPromise = null;
  let signalExitCode = null;
  const markSigInt = () => {
    signalExitCode = 130;
  };
  const markSigTerm = () => {
    signalExitCode = 143;
  };
  process.once("SIGINT", markSigInt);
  process.once("SIGTERM", markSigTerm);

  harness.setBeforeStop(async () => {
    if (launchPromise) {
      const pendingLaunch = launchPromise;
      await Promise.race([
        pendingLaunch
          .then(async launched => {
            if (launched) {
              await launched.close().catch(() => {});
            }
          })
          .catch(() => {}),
        new Promise(r => setTimeout(r, 3000)),
      ]);
    }
    if (browser) {
      const activeBrowser = browser;
      browser = null;
      await activeBrowser.close().catch(() => {});
    }
  });

  const summary = {
    startedAt: new Date().toISOString(),
    tiersRequested: options.tiers,
    areasRequested: options.areas,
    strictA11y: options.strictA11y,
    requireRea: options.requireRea,
    artifactsDir: options.keepArtifacts ? harness.artifactsDir : null,
    totals: { total: 0, passed: 0, failed: 0, skippedPrecondition: 0 },
    tiers: [],
  };

  try {
    if (needsTier4 && signalExitCode === null) {
      launchPromise = pwRuntime.chromium.launch({
        executablePath: pwRuntime.executablePath,
        headless: !options.headed,
        handleSIGINT: false,
        handleSIGTERM: false,
      });
      try {
        const launched = await launchPromise;
        if (signalExitCode !== null) {
          await launched.close().catch(() => {});
        } else {
          browser = launched;
        }
      } finally {
        launchPromise = null;
      }
    }

    for (const tierNum of options.tiers) {
      if (signalExitCode !== null) break;
      const tierMod = ALL_TIERS.find(t => t.TIER === tierNum);
      if (!tierMod) continue;

      const selectedTests = tierMod.getTests().filter(tc => matchesAreaFilter(tc, options.areas));
      const tierReport = {
        tier: tierNum,
        name: tierMod.TIER_NAME,
        passed: 0,
        failed: 0,
        skippedPrecondition: 0,
        tests: [],
      };

      if (!options.json) {
        console.log(`\n=== ${tierMod.TIER_NAME} (${selectedTests.length} tests) ===`);
      }

      for (const tc of selectedTests) {
        if (signalExitCode !== null) break;
        const t0 = Date.now();
        summary.totals.total++;
        try {
          const outcome = await tc.run({ harness, browser, runtime, options });
          const durationMs = Date.now() - t0;
          if (outcome && outcome.skippedPrecondition) {
            tierReport.skippedPrecondition++;
            summary.totals.skippedPrecondition++;
            tierReport.tests.push({
              id: tc.id,
              area: tc.area,
              title: tc.title,
              status: "SKIP:PRECONDITION",
              durationMs,
              reason: outcome.reason,
            });
            if (!options.json) {
              console.log(`  [SKIP:PRECONDITION] ${tc.id} (${durationMs}ms) — ${tc.title} :: ${outcome.reason}`);
            }
          } else {
            tierReport.passed++;
            summary.totals.passed++;
            tierReport.tests.push({
              id: tc.id,
              area: tc.area,
              title: tc.title,
              status: "PASS",
              durationMs,
            });
            if (!options.json) {
              console.log(`  [PASS] ${tc.id} (${durationMs}ms) — ${tc.title}`);
            }
          }
        } catch (err) {
          const durationMs = Date.now() - t0;
          const errMessage = err?.stack || err?.message || String(err);
          tierReport.failed++;
          summary.totals.failed++;
          tierReport.tests.push({
            id: tc.id,
            area: tc.area,
            title: tc.title,
            status: "FAIL",
            durationMs,
            error: errMessage,
          });
          if (!options.json) {
            console.error(`  [FAIL] ${tc.id} (${durationMs}ms) — ${tc.title}\n    ${err?.message || err}`);
          }
        }
      }

      summary.tiers.push(tierReport);
    }
  } finally {
    if (browser) {
      const activeBrowser = browser;
      browser = null;
      await activeBrowser.close().catch(() => {});
    }
    if (options.keepArtifacts && fs.existsSync(harness.artifactsDir)) {
      fs.writeFileSync(
        `${harness.artifactsDir}/e2e-summary.json`,
        JSON.stringify(summary, null, 2)
      );
    }
    await harness.stop();
    process.removeListener("SIGINT", markSigInt);
    process.removeListener("SIGTERM", markSigTerm);
  }

  summary.finishedAt = new Date().toISOString();

  if (signalExitCode === null) {
    if (options.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(
        `\nE2E Summary: ${summary.totals.passed} passed, ${summary.totals.failed} failed, ${summary.totals.skippedPrecondition} skipped-precondition (${summary.totals.total} total)`
      );
      if (options.keepArtifacts) {
        console.log(`Artifacts preserved at: ${harness.artifactsDir}`);
      }
    }
  }

  process.exit(signalExitCode ?? (summary.totals.failed > 0 ? 1 : 0));
}

main().catch(err => {
  console.error(`Fatal E2E runner error: ${err?.stack || err}`);
  process.exit(1);
});
