import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const REA_REQUIRED_NODE_RANGE = "^24.22.1 || >=26.12.1";
const REA_PACKAGE_SPEC = "rea-agents@6.9.0";

export function parseSemver(versionString) {
  if (typeof versionString !== "string") return null;
  const cleaned = versionString.trim().replace(/^v/, "").split("-")[0];
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(cleaned);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function satisfiesReaNodeRange(versionString) {
  const parsed = parseSemver(versionString);
  if (!parsed) return false;
  const { major, minor, patch } = parsed;
  if (major === 24) {
    return minor > 22 || (minor === 22 && patch >= 1);
  }
  if (major > 26) {
    return true;
  }
  if (major === 26) {
    return minor > 12 || (minor === 12 && patch >= 1);
  }
  return false;
}

function probeNodeVersion(nodeBin) {
  if (!nodeBin || !existsSync(nodeBin)) {
    return null;
  }
  const result = spawnSync(nodeBin, ["-p", "process.versions.node"], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (result.error || result.status !== 0) {
    return null;
  }
  const version = (result.stdout || "").trim();
  return parseSemver(version) ? version : null;
}

function collectVersionManagerNodes() {
  const candidates = [];
  const home = homedir();
  const nvmDir = join(home, ".nvm", "versions", "node");
  if (existsSync(nvmDir)) {
    for (const entry of readdirSync(nvmDir).sort().reverse()) {
      candidates.push(join(nvmDir, entry, "bin", "node"));
    }
  }
  const fnmRoots = [
    join(home, ".local", "share", "fnm", "node-versions"),
    join(home, "Library", "Application Support", "fnm", "node-versions"),
  ];
  for (const fnmRoot of fnmRoots) {
    if (existsSync(fnmRoot)) {
      for (const entry of readdirSync(fnmRoot).sort().reverse()) {
        candidates.push(join(fnmRoot, entry, "installation", "bin", "node"));
      }
    }
  }
  return candidates;
}

function collectPathNodes(pathEnv = process.env.PATH || "") {
  const names = process.platform === "win32" ? ["node.exe", "node"] : ["node"];
  const results = [];
  for (const dir of pathEnv.split(delimiter).filter(Boolean)) {
    for (const name of names) {
      results.push(join(dir, name));
    }
  }
  return results;
}

export function findReaNodeBinary(options = {}) {
  const explicitBin =
    options.reaNodeBin !== undefined ? options.reaNodeBin : process.env.REA_NODE_BIN;

  if (explicitBin && explicitBin.trim() !== "") {
    const candidate = explicitBin.trim();
    const version = probeNodeVersion(candidate);
    if (!version || !satisfiesReaNodeRange(version)) {
      throw new Error(
        `REA_NODE_BIN (${candidate}) reports Node.js ${version ?? "unavailable"}, which does not satisfy ${REA_REQUIRED_NODE_RANGE}.`
      );
    }
    return { bin: candidate, version };
  }

  const rawCandidates = [
    options.execPath ?? process.execPath,
    "/opt/homebrew/opt/node@24/bin/node",
    "/opt/homebrew/bin/node",
    "/usr/local/opt/node@24/bin/node",
    "/usr/local/bin/node",
    ...collectVersionManagerNodes(),
    ...collectPathNodes(options.pathEnv),
  ];

  const seen = new Set();
  for (const candidate of rawCandidates) {
    if (!candidate) continue;
    const normalized = resolve(candidate);
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const version = probeNodeVersion(normalized);
    if (version && satisfiesReaNodeRange(version)) {
      return { bin: normalized, version };
    }
  }

  throw new Error(
    `No compatible Node.js runtime found for morluto/rea (requires ${REA_REQUIRED_NODE_RANGE}). Install with 'brew install node@24' or set REA_NODE_BIN.`
  );
}

export function resolveReaInvocation(nodeBin, repoRoot = REPO_ROOT) {
  const explicitReaBin = process.env.REA_BIN;
  if (explicitReaBin && explicitReaBin.trim() !== "") {
    const reaPath = resolve(explicitReaBin.trim());
    if (!existsSync(reaPath)) {
      throw new Error(`REA_BIN does not exist: ${reaPath}`);
    }
    return {
      command: nodeBin,
      baseArgs: [reaPath],
      source: "REA_BIN",
    };
  }

  const localReaScript = join(repoRoot, "node_modules", "rea-agents", "scripts", "rea.mjs");
  if (existsSync(localReaScript)) {
    return {
      command: nodeBin,
      baseArgs: [localReaScript],
      source: "local-node_modules",
    };
  }

  const npxName = process.platform === "win32" ? "npx.cmd" : "npx";
  const siblingNpx = join(dirname(nodeBin), npxName);
  const npxCommand = existsSync(siblingNpx) ? siblingNpx : npxName;
  return {
    command: npxCommand,
    baseArgs: ["--yes", `--package=${REA_PACKAGE_SPEC}`, "rea"],
    source: "npx",
  };
}

export function runReaSubcommand(invocation, nodeBin, args, cwd = REPO_ROOT) {
  const nodeDir = dirname(nodeBin);
  const env = {
    ...process.env,
    PATH: `${nodeDir}${delimiter}${process.env.PATH ?? ""}`,
    npm_config_omit: "optional",
  };

  const result = spawnSync(invocation.command, [...invocation.baseArgs, ...args], {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error) {
    throw result.error;
  }

  let json = null;
  const trimmed = (result.stdout || "").trim();
  if (trimmed) {
    try {
      json = JSON.parse(trimmed);
    } catch {
      const lastLine = trimmed.split(/\r?\n/).filter(Boolean).pop();
      if (lastLine) {
        try {
          json = JSON.parse(lastLine);
        } catch {
          json = null;
        }
      }
    }
  }

  return {
    status: result.status ?? 1,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    json,
  };
}

function findApkCandidate(repoRoot) {
  const apkRoot = join(repoRoot, "android", "app", "build", "outputs", "apk");
  if (!existsSync(apkRoot)) return null;
  const matches = [];
  const stack = [apkRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".apk")) {
        matches.push({ path: fullPath, mtimeMs: statSync(fullPath).mtimeMs });
      }
    }
  }
  matches.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return matches[0]?.path ?? null;
}

function parseCliArgs(argv) {
  const parsed = {
    wwwDir: null,
    dbPath: null,
    apkPath: null,
    outPath: null,
    staging: "www",
    requireDb: false,
    requireApk: false,
  };
  function takeOptionValue(flag, index) {
    const value = argv[index + 1];
    if (!value || value.startsWith("-")) {
      throw new Error(`Missing value for ${flag}`);
    }
    return value;
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--www-dir") {
      parsed.wwwDir = resolve(takeOptionValue(arg, i));
      i += 1;
    } else if (arg === "--db") {
      parsed.dbPath = resolve(takeOptionValue(arg, i));
      i += 1;
    } else if (arg === "--apk") {
      parsed.apkPath = resolve(takeOptionValue(arg, i));
      i += 1;
    } else if (arg === "--out") {
      parsed.outPath = resolve(takeOptionValue(arg, i));
      i += 1;
    } else if (arg === "--staging") {
      const stagingValue = takeOptionValue(arg, i);
      if (stagingValue !== "www" && stagingValue !== "temp") {
        throw new Error(
          `Invalid --staging value: ${stagingValue} (expected "www" or "temp")`
        );
      }
      parsed.staging = stagingValue;
      i += 1;
    } else if (arg === "--require-db") {
      parsed.requireDb = true;
    } else if (arg === "--require-apk") {
      parsed.requireApk = true;
    } else if (arg === "--json") {
      // Output is always structured JSON.
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

export function runReaAudit(options = {}) {
  const staging = options.staging ?? "www";
  if (staging !== "www" && staging !== "temp") {
    throw new Error(
      `Invalid staging mode: ${staging} (expected "www" or "temp")`
    );
  }
  const repoRoot = options.repoRoot ? resolve(options.repoRoot) : REPO_ROOT;
  const runtime = findReaNodeBinary({ reaNodeBin: options.reaNodeBin });
  const invocation = resolveReaInvocation(runtime.bin, repoRoot);

  const versionResult = runReaSubcommand(
    invocation,
    runtime.bin,
    ["--version", "--json"],
    repoRoot
  );
  if (
    versionResult.status !== 0 ||
    !versionResult.json ||
    versionResult.json.supported_runtime?.satisfied !== true
  ) {
    throw new Error(
      `rea --version failed or runtime unsupported: ${versionResult.stderr || versionResult.stdout}`
    );
  }

  let tempStagingRoot = null;
  let targetWwwDir = options.wwwDir ?? null;

  try {
    if (!targetWwwDir) {
      const buildResult = spawnSync(
        runtime.bin,
        [join(repoRoot, "tools", "build-mobile.mjs")],
        { cwd: repoRoot, encoding: "utf8" }
      );
      if (buildResult.error || buildResult.status !== 0) {
        throw new Error(
          `build-mobile.mjs failed: ${buildResult.stderr || buildResult.stdout}`
        );
      }
      const builtWww = join(repoRoot, "www");
      if (staging === "temp") {
        tempStagingRoot = mkdtempSync(join(tmpdir(), "clair-rea-www-"));
        const stagedWww = join(tempStagingRoot, "www");
        cpSync(builtWww, stagedWww, { recursive: true });
        targetWwwDir = stagedWww;
      } else {
        targetWwwDir = builtWww;
      }
    }

    const steps = {};
    let passed = true;

    const exposureRes = runReaSubcommand(
      invocation,
      runtime.bin,
      ["audit-release-exposure", targetWwwDir, "--fail_on", "medium", "--json"],
      repoRoot
    );
    const exposureResult = exposureRes.json?.normalized_result;
    const checks = Array.isArray(exposureResult?.checks) ? exposureResult.checks : [];
    const checkMap = new Map(checks.map((check) => [check.id, check]));
    const exposedChecks = checks.filter((check) => check.status === "exposed");
    const requiredCleanChecks = [
      "text.credential_markers",
      "native.debug_companions",
      "packaging.extractable_payload",
    ];
    const cleanNonExposed = requiredCleanChecks.every(
      (id) => checkMap.get(id)?.status === "not_observed"
    );
    const exposureOk =
      exposureRes.status === 0 &&
      exposureResult?.summary?.no_exposure_observed_in_assessed_checks === true &&
      exposureResult?.summary?.by_status?.exposed === 0 &&
      exposedChecks.length === 0 &&
      cleanNonExposed;

    steps.audit_release_exposure = {
      status: exposureOk ? "passed" : "failed",
      exit_code: exposureRes.status,
      evidence_id: exposureRes.json?.evidence_id ?? null,
      target: targetWwwDir,
      summary: exposureResult?.summary ?? null,
    };
    if (!exposureOk) passed = false;

    const jsRes = runReaSubcommand(
      invocation,
      runtime.bin,
      [
        "analyze-javascript-application",
        targetWwwDir,
        "--artifact-format",
        "directory",
        "--integrity-policy",
        "fail",
        "--json",
      ],
      repoRoot
    );
    const jsNorm = jsRes.json?.normalized_result;
    const jsStats = jsNorm?.statistics ?? {};
    const contradictions = Array.isArray(jsNorm?.integrity_contradictions)
      ? jsNorm.integrity_contradictions
      : null;
    const jsOk =
      jsRes.status === 0 &&
      jsStats.parse_failures === 0 &&
      Number(jsStats.parsed_javascript_files) >= 8 &&
      contradictions !== null &&
      contradictions.length === 0;

    steps.analyze_javascript_application = {
      status: jsOk ? "passed" : "failed",
      exit_code: jsRes.status,
      evidence_id: jsRes.json?.evidence_id ?? null,
      statistics: jsStats,
      integrity_contradictions_count: contradictions?.length ?? null,
    };
    if (!jsOk) passed = false;

    const defaultDb = join(repoRoot, "clair.db");
    const hasExplicitDb = typeof options.dbPath === "string";
    const dbTarget = hasExplicitDb
      ? options.dbPath
      : existsSync(defaultDb)
        ? defaultDb
        : null;
    if (dbTarget && existsSync(dbTarget)) {
      const dbRes = runReaSubcommand(
        invocation,
        runtime.bin,
        ["inspect-sqlite-database", dbTarget, "--schema-scope", "database", "--json"],
        repoRoot
      );
      const dbNorm = dbRes.json?.normalized_result;
      const dbSha = dbNorm?.artifact?.sha256 ?? "";
      const dbOk =
        dbRes.status === 0 &&
        dbNorm?.schema?.completeness === "complete" &&
        /^[0-9a-f]{64}$/i.test(dbSha);
      steps.inspect_sqlite_database = {
        status: dbOk ? "passed" : "failed",
        exit_code: dbRes.status,
        evidence_id: dbRes.json?.evidence_id ?? null,
        path: dbTarget,
        sha256: dbSha,
        table_count: Array.isArray(dbNorm?.schema?.tables)
          ? dbNorm.schema.tables.length
          : 0,
      };
      if (!dbOk) passed = false;
    } else if (hasExplicitDb) {
      steps.inspect_sqlite_database = {
        status: "failed",
        reason: "no_sqlite_db_found",
        path: options.dbPath,
      };
      passed = false;
    } else if (options.requireDb) {
      steps.inspect_sqlite_database = {
        status: "failed",
        reason: "no_sqlite_db_found",
      };
      passed = false;
    } else {
      steps.inspect_sqlite_database = {
        status: "skipped",
        reason: "no_sqlite_db_found",
      };
    }

    const hasExplicitApk = typeof options.apkPath === "string";
    const apkTarget = hasExplicitApk
      ? options.apkPath
      : findApkCandidate(repoRoot);
    if (apkTarget && existsSync(apkTarget)) {
      const apkRes = runReaSubcommand(
        invocation,
        runtime.bin,
        ["inspect-apk-signature", apkTarget, "--json"],
        repoRoot
      );
      const apkNorm = apkRes.json?.normalized_result;
      const apkOk =
        apkRes.status === 0 &&
        typeof apkNorm?.posture?.strongest_scheme === "string";
      steps.inspect_apk_signature = {
        status: apkOk ? "passed" : "failed",
        exit_code: apkRes.status,
        evidence_id: apkRes.json?.evidence_id ?? null,
        path: apkTarget,
        strongest_scheme: apkNorm?.posture?.strongest_scheme ?? null,
      };
      if (!apkOk) passed = false;
    } else if (hasExplicitApk) {
      steps.inspect_apk_signature = {
        status: "failed",
        reason: "no_apk_found",
        path: options.apkPath,
      };
      passed = false;
    } else if (options.requireApk) {
      steps.inspect_apk_signature = {
        status: "failed",
        reason: "no_apk_found",
      };
      passed = false;
    } else {
      steps.inspect_apk_signature = {
        status: "skipped",
        reason: "no_apk_found",
      };
    }

    const report = {
      status: passed ? "passed" : "failed",
      runtime: {
        node_bin: runtime.bin,
        node_version: runtime.version,
        rea_version: versionResult.json.version,
        invocation_source: invocation.source,
      },
      steps,
    };

    if (options.outPath) {
      writeFileSync(options.outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    }

    return report;
  } finally {
    if (tempStagingRoot) {
      rmSync(tempStagingRoot, { recursive: true, force: true });
    }
  }
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const cliOptions = parseCliArgs(process.argv.slice(2));
    const report = runReaAudit(cliOptions);
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.status === "passed" ? 0 : 1);
  } catch (error) {
    console.error(
      JSON.stringify({
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      })
    );
    process.exit(1);
  }
}
