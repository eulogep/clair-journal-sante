import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  findReaNodeBinary,
  resolveReaInvocation,
  runReaAudit,
  runReaSubcommand,
  satisfiesReaNodeRange,
} from "../tools/rea_audit.mjs";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function createMinimalZip(filePath) {
  // Minimal valid empty ZIP archive (End of Central Directory record: 22 bytes).
  const eocd = Buffer.alloc(22, 0);
  eocd.writeUInt32LE(0x06054b50, 0);
  writeFileSync(filePath, eocd);
}

// 1. Unit checks on strict runtime range admission (never bypass ^24.22.1 || >=26.12.1)
assert.equal(satisfiesReaNodeRange("24.22.1"), true);
assert.equal(satisfiesReaNodeRange("24.22.3"), true);
assert.equal(satisfiesReaNodeRange("26.12.1"), true);
assert.equal(satisfiesReaNodeRange("27.0.0"), true);
assert.equal(satisfiesReaNodeRange("26.8.1"), false);
assert.equal(satisfiesReaNodeRange("26.12.0"), false);
assert.equal(satisfiesReaNodeRange("24.22.0"), false);
assert.equal(satisfiesReaNodeRange("22.23.4"), false);

const runtime = findReaNodeBinary();
const invocation = resolveReaInvocation(runtime.bin, REPO_ROOT);

// 2. End-to-end audit on Clair's www/ (+ clair.db if present)
const auditReport = runReaAudit({ repoRoot: REPO_ROOT });
assert.equal(auditReport.status, "passed");
assert.match(auditReport.steps.audit_release_exposure.evidence_id, /^ev_/);
assert.equal(
  auditReport.steps.audit_release_exposure.summary.no_exposure_observed_in_assessed_checks,
  true
);
assert.match(auditReport.steps.analyze_javascript_application.evidence_id, /^ev_/);
assert.equal(
  auditReport.steps.analyze_javascript_application.statistics.parse_failures,
  0
);
if (existsSync(join(REPO_ROOT, "clair.db"))) {
  assert.equal(auditReport.steps.inspect_sqlite_database.status, "passed");
  assert.match(auditReport.steps.inspect_sqlite_database.evidence_id, /^ev_/);
} else {
  assert.equal(auditReport.steps.inspect_sqlite_database.status, "skipped");
  assert.equal(auditReport.steps.inspect_sqlite_database.reason, "no_sqlite_db_found");
}

// 3. Temp-fixture tests with real rea CLI invocations (cleaned up in finally)
const workDir = mkdtempSync(join(tmpdir(), "clair-rea-smoke-"));
try {
  // 3a. Planted .js.map with sourcesContent -> exit 3 on --fail_on high without leaking secret
  const exposureDir = join(workDir, "exposure");
  spawnSync(runtime.bin, ["-e", `require("node:fs").mkdirSync(${JSON.stringify(exposureDir)}, { recursive: true })`]);
  const plantedMarker = "SYNTHETIC_SOURCE_MARKER_DO_NOT_LEAK_98765";
  writeFileSync(
    join(exposureDir, "bundle.js"),
    "console.log('ok');\n//# sourceMappingURL=bundle.js.map\n",
    "utf8"
  );
  writeFileSync(
    join(exposureDir, "bundle.js.map"),
    JSON.stringify({
      version: 3,
      sources: ["src/secret.js"],
      sourcesContent: [`const marker = "${plantedMarker}";`],
      mappings: "AAAA",
    }),
    "utf8"
  );
  const exposureRes = runReaSubcommand(
    invocation,
    runtime.bin,
    ["audit-release-exposure", exposureDir, "--fail_on", "high", "--json"],
    REPO_ROOT
  );
  assert.equal(exposureRes.status, 3);
  assert.ok(exposureRes.json?.normalized_result?.summary?.by_status?.exposed >= 1);
  const sourceMapCheck = exposureRes.json.normalized_result.checks.find(
    (c) => c.id === "javascript.source_map_sources"
  );
  assert.equal(sourceMapCheck?.status, "exposed");
  assert.equal(sourceMapCheck?.severity, "high");
  assert.equal(exposureRes.stdout.includes(plantedMarker), false);

  // 3b. Temp SQLite DB created with node:sqlite DatabaseSync -> read-only inspect-sqlite-database
  const sqlitePath = join(workDir, "smoke.db");
  const createDbRes = spawnSync(
    runtime.bin,
    [
      "-e",
      [
        'const { DatabaseSync } = require("node:sqlite");',
        `const db = new DatabaseSync(${JSON.stringify(sqlitePath)});`,
        'db.exec("CREATE TABLE smoke_items (id INTEGER PRIMARY KEY, label TEXT NOT NULL);");',
        'db.exec("INSERT INTO smoke_items (label) VALUES (\'ok\');");',
        "db.close();",
      ].join(" "),
    ],
    { encoding: "utf8" }
  );
  assert.equal(createDbRes.status, 0, createDbRes.stderr);
  const shaBefore = sha256File(sqlitePath);
  const dbRes = runReaSubcommand(
    invocation,
    runtime.bin,
    ["inspect-sqlite-database", sqlitePath, "--schema-scope", "database", "--json"],
    REPO_ROOT
  );
  assert.equal(dbRes.status, 0, dbRes.stderr);
  assert.equal(dbRes.json?.normalized_result?.schema?.completeness, "complete");
  const tableNames = dbRes.json.normalized_result.schema.tables.map((t) => t.name);
  assert.ok(tableNames.includes("smoke_items"));
  assert.equal(sha256File(sqlitePath), shaBefore);

  // 3c. Minimal ZIP -> inspect-apk-signature returns strongest_scheme: "none"; nonexistent -> exit 1
  const zipPath = join(workDir, "unsigned.apk");
  createMinimalZip(zipPath);
  const apkRes = runReaSubcommand(
    invocation,
    runtime.bin,
    ["inspect-apk-signature", zipPath, "--json"],
    REPO_ROOT
  );
  assert.equal(apkRes.status, 0, apkRes.stderr);
  assert.equal(apkRes.json?.normalized_result?.posture?.strongest_scheme, "none");

  const missingApkRes = runReaSubcommand(
    invocation,
    runtime.bin,
    ["inspect-apk-signature", join(workDir, "does-not-exist.apk"), "--json"],
    REPO_ROOT
  );
  assert.equal(missingApkRes.status, 1);

  // 3d. Unsupported Node (26.8.1) via REA_NODE_BIN must fail closed (exit 1)
  if (process.platform !== "win32") {
    const fakeNode = join(workDir, "fake-node-26-8-1");
    writeFileSync(fakeNode, "#!/bin/sh\necho '26.8.1'\n", "utf8");
    chmodSync(fakeNode, 0o755);
    const failClosedRes = spawnSync(
      process.execPath,
      [join(REPO_ROOT, "tools", "rea_audit.mjs")],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, REA_NODE_BIN: fakeNode },
        encoding: "utf8",
      }
    );
    assert.equal(failClosedRes.status, 1);
    assert.match(failClosedRes.stderr, /26\.8\.1/);
  }

  // 3e. Explicit missing --db / --apk (without --require-*) and flag-token option values must fail (exit 1)
  const cleanWwwDir = join(workDir, "clean-www");
  mkdirSync(cleanWwwDir, { recursive: true });
  for (let i = 1; i <= 8; i += 1) {
    writeFileSync(
      join(cleanWwwDir, `mod${i}.js`),
      `export const item${i} = ${i};\n`,
      "utf8"
    );
  }

  const missingDbPath = join(workDir, "missing.db");
  const explicitMissingDbRes = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, "tools", "rea_audit.mjs"),
      "--www-dir",
      cleanWwwDir,
      "--db",
      missingDbPath,
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(explicitMissingDbRes.status, 1);
  const explicitMissingDbReport = JSON.parse(explicitMissingDbRes.stdout);
  assert.equal(explicitMissingDbReport.status, "failed");
  assert.equal(
    explicitMissingDbReport.steps.inspect_sqlite_database.status,
    "failed"
  );
  assert.equal(
    explicitMissingDbReport.steps.inspect_sqlite_database.reason,
    "no_sqlite_db_found"
  );
  assert.equal(
    explicitMissingDbReport.steps.inspect_sqlite_database.path,
    missingDbPath
  );

  const missingApkPath = join(workDir, "missing.apk");
  const explicitMissingApkRes = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, "tools", "rea_audit.mjs"),
      "--www-dir",
      cleanWwwDir,
      "--apk",
      missingApkPath,
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(explicitMissingApkRes.status, 1);
  const explicitMissingApkReport = JSON.parse(explicitMissingApkRes.stdout);
  assert.equal(explicitMissingApkReport.status, "failed");
  assert.equal(
    explicitMissingApkReport.steps.inspect_apk_signature.status,
    "failed"
  );
  assert.equal(
    explicitMissingApkReport.steps.inspect_apk_signature.reason,
    "no_apk_found"
  );
  assert.equal(
    explicitMissingApkReport.steps.inspect_apk_signature.path,
    missingApkPath
  );

  const flagAsValueRes = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, "tools", "rea_audit.mjs"),
      "--www-dir",
      cleanWwwDir,
      "--db",
      "--require-db",
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(flagAsValueRes.status, 1);
  assert.match(flagAsValueRes.stderr, /Missing value for --db/);

  // 3f. Reject single-dash flag-like option values and invalid --staging modes
  const singleDashDbRes = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, "tools", "rea_audit.mjs"),
      "--www-dir",
      cleanWwwDir,
      "--db",
      "-v",
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(singleDashDbRes.status, 1);
  assert.match(singleDashDbRes.stderr, /Missing value for --db/);

  const invalidStagingFlagRes = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, "tools", "rea_audit.mjs"),
      "--www-dir",
      cleanWwwDir,
      "--staging",
      "-bad",
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(invalidStagingFlagRes.status, 1);
  assert.match(invalidStagingFlagRes.stderr, /Missing value for --staging/);

  const bogusStagingRes = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, "tools", "rea_audit.mjs"),
      "--www-dir",
      cleanWwwDir,
      "--staging",
      "bogus",
    ],
    { cwd: REPO_ROOT, encoding: "utf8" }
  );
  assert.equal(bogusStagingRes.status, 1);
  assert.match(bogusStagingRes.stderr, /Invalid --staging value/);

  assert.throws(
    () => runReaAudit({ repoRoot: REPO_ROOT, wwwDir: cleanWwwDir, staging: "bogus" }),
    /Invalid staging mode/
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

console.log("rea-audit smoke ok");
