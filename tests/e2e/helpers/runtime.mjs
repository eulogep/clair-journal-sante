import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "../../..");
export const API_DIR = path.join(REPO_ROOT, "apps", "api");

function canImportPythonModules(pythonPath, modules = ["fastapi", "uvicorn", "sqlalchemy", "alembic", "PIL"]) {
  const probe = spawnSync(
    pythonPath,
    ["-c", `import ${modules.join(", ")}; print("OK")`],
    { encoding: "utf8", timeout: 10000 }
  );
  return {
    ok: probe.status === 0 && probe.stdout.trim() === "OK",
    stderr: (probe.stderr || "").trim(),
    status: probe.status,
  };
}

export function findPython() {
  const explicitPython = process.env.CLAIR_E2E_PYTHON?.trim();
  const candidates = [];
  if (explicitPython) {
    candidates.push(explicitPython);
  } else {
    if (process.platform === "win32") {
      candidates.push(path.join(REPO_ROOT, ".venv", "Scripts", "python.exe"));
    } else {
      candidates.push(path.join(REPO_ROOT, ".venv", "bin", "python"));
      candidates.push(path.join(REPO_ROOT, ".venv", "bin", "python3"));
    }
    candidates.push("python3", "python");
  }

  const tried = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const isExplicitPath = candidate.includes(path.sep) || candidate.includes("/");
    if (isExplicitPath && !fs.existsSync(candidate)) {
      tried.push(`${candidate} (missing)`);
      continue;
    }
    const check = canImportPythonModules(candidate);
    if (check.ok) {
      return {
        ok: true,
        pythonPath: candidate,
        tried,
        hint: null,
      };
    }
    tried.push(`${candidate} (missing deps or failed: ${check.stderr || `exit ${check.status}`})`);
  }

  return {
    ok: false,
    pythonPath: null,
    tried,
    hint: explicitPython
      ? `CLAIR_E2E_PYTHON (${explicitPython}) is invalid or missing required packages (fastapi, uvicorn, sqlalchemy, alembic, PIL). Fix CLAIR_E2E_PYTHON or unset it to use .venv.`
      : "Provision macOS/Linux .venv with Python 3.12+ and `pip install -r apps/api/requirements-dev.txt`, or set CLAIR_E2E_PYTHON.",
  };
}

function listPlaywrightCacheDirs() {
  const dirs = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    dirs.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  }
  const home = os.homedir();
  dirs.push(
    path.join(home, "Library", "Caches", "ms-playwright"),
    path.join(home, ".cache", "ms-playwright"),
    path.join(home, "AppData", "Local", "ms-playwright")
  );
  return dirs.filter(d => fs.existsSync(d));
}

export function findChromiumExecutable(playwrightChromium = null) {
  if (process.env.CLAIR_E2E_CHROMIUM && fs.existsSync(process.env.CLAIR_E2E_CHROMIUM)) {
    return process.env.CLAIR_E2E_CHROMIUM;
  }
  if (playwrightChromium && typeof playwrightChromium.executablePath === "function") {
    try {
      const defaultPath = playwrightChromium.executablePath();
      if (defaultPath && fs.existsSync(defaultPath)) {
        return defaultPath;
      }
    } catch {
      // Fallback to cache probing below
    }
  }

  const cacheDirs = listPlaywrightCacheDirs();
  for (const cacheDir of cacheDirs) {
    let entries = [];
    try {
      entries = fs.readdirSync(cacheDir).sort().reverse();
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith("chromium_headless_shell-") && !entry.startsWith("chromium-")) {
        continue;
      }
      const base = path.join(cacheDir, entry);
      const possibleBins = [
        path.join(base, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
        path.join(base, "chrome-headless-shell-mac-x64", "chrome-headless-shell"),
        path.join(base, "chrome-headless-shell-linux", "chrome-headless-shell"),
        path.join(base, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
        path.join(base, "chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
        path.join(base, "chrome-linux", "chrome"),
        path.join(base, "chrome-win", "chrome.exe"),
      ];
      for (const bin of possibleBins) {
        if (fs.existsSync(bin)) {
          return bin;
        }
      }
    }
  }
  return null;
}

export async function findPlaywrightAndAxe() {
  const req = createRequire(path.join(REPO_ROOT, "package.json"));
  let playwrightPkg = null;
  let axePkg = null;
  try {
    playwrightPkg = req("playwright");
  } catch (err) {
    return {
      ok: false,
      chromium: null,
      AxeBuilder: null,
      executablePath: null,
      reason: `playwright package not found (${err.message})`,
      hint: "Run `npm install` (once M1 adds playwright and @axe-core/playwright to devDependencies).",
    };
  }
  try {
    axePkg = req("@axe-core/playwright");
  } catch (err) {
    return {
      ok: false,
      chromium: null,
      AxeBuilder: null,
      executablePath: null,
      reason: `@axe-core/playwright package not found (${err.message})`,
      hint: "Run `npm install` with @axe-core/playwright in devDependencies.",
    };
  }

  const chromium = playwrightPkg.chromium || playwrightPkg.default?.chromium;
  const AxeBuilder = axePkg.AxeBuilder || axePkg.default?.AxeBuilder || axePkg.default;
  const executablePath = findChromiumExecutable(chromium);
  if (!chromium || !executablePath) {
    return {
      ok: false,
      chromium: null,
      AxeBuilder: null,
      executablePath: null,
      reason: "No Chromium browser binary found in Playwright cache or CLAIR_E2E_CHROMIUM.",
      hint: "Run `npx playwright install chromium` or ensure ~/Library/Caches/ms-playwright contains chromium.",
    };
  }

  return {
    ok: true,
    chromium,
    AxeBuilder,
    executablePath,
    reason: null,
    hint: null,
  };
}

export function isReaSupportedNodeVersion(versionString) {
  const clean = String(versionString || "").replace(/^v/, "").trim();
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major === 24) return minor > 22 || (minor === 22 && patch >= 1);
  if (major === 26) return minor > 12 || (minor === 12 && patch >= 1);
  return major > 26;
}

function probeNodeVersion(bin) {
  try {
    const res = spawnSync(bin, ["-v"], { encoding: "utf8", timeout: 4000 });
    if (res.status !== 0) return null;
    const ver = res.stdout.trim();
    return isReaSupportedNodeVersion(ver) ? { bin, version: ver } : null;
  } catch {
    return null;
  }
}

export function findReaRuntime() {
  const reaAuditScript = path.join(REPO_ROOT, "tools", "rea_audit.mjs");
  const hasReaAuditScript = fs.existsSync(reaAuditScript);

  const nodeCandidates = [
    process.env.CLAIR_REA_NODE,
    process.execPath,
    "/opt/homebrew/opt/node@24/bin/node",
    "/usr/local/opt/node@24/bin/node",
    "/usr/local/bin/node",
    "node",
  ].filter(Boolean);

  let compatibleNode = null;
  for (const candidate of nodeCandidates) {
    const isPath = candidate.includes("/") || candidate.includes("\\");
    if (isPath && !fs.existsSync(candidate)) continue;
    const matched = probeNodeVersion(candidate);
    if (matched) {
      compatibleNode = matched;
      break;
    }
  }

  const localReaCli = path.join(REPO_ROOT, "node_modules", ".bin", "rea");
  const hasLocalReaCli = fs.existsSync(localReaCli);
  const localReaPkg = path.join(REPO_ROOT, "node_modules", "rea-agents");
  const hasLocalReaPkg = fs.existsSync(localReaPkg);

  let globalReaBin = null;
  const whichRea = spawnSync("which", ["rea"], { encoding: "utf8", timeout: 3000 });
  if (whichRea.status === 0 && whichRea.stdout.trim()) {
    globalReaBin = whichRea.stdout.trim();
  }

  if (!compatibleNode) {
    return {
      ok: false,
      nodePath: null,
      nodeVersion: null,
      reaAuditScript: hasReaAuditScript ? reaAuditScript : null,
      reaCliPath: hasLocalReaCli ? localReaCli : globalReaBin,
      hasLocalReaPkg,
      reason: `Host Node ${process.version} is not admitted by rea-agents (^24.22.1 || >=26.12.1) and no CLAIR_REA_NODE fallback was found.`,
    };
  }

  if (!hasReaAuditScript && !hasLocalReaPkg && !hasLocalReaCli && !globalReaBin) {
    return {
      ok: false,
      nodePath: compatibleNode.bin,
      nodeVersion: compatibleNode.version,
      reaAuditScript: null,
      reaCliPath: null,
      hasLocalReaPkg: false,
      reason: "Neither tools/rea_audit.mjs nor rea-agents CLI/package is installed yet.",
    };
  }

  return {
    ok: true,
    nodePath: compatibleNode.bin,
    nodeVersion: compatibleNode.version,
    reaAuditScript: hasReaAuditScript ? reaAuditScript : null,
    reaCliPath: hasLocalReaCli ? localReaCli : globalReaBin,
    hasLocalReaPkg,
    reason: null,
  };
}
