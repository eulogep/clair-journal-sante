import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function listSortedFiles(dirPath, extension) {
  return readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => join(dirPath, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

export function discoverJsTargets(rootDir = REPO_ROOT) {
  const rootScripts = listSortedFiles(rootDir, ".js");
  const toolScripts = listSortedFiles(join(rootDir, "tools"), ".mjs");
  const testScripts = listSortedFiles(join(rootDir, "tests"), ".mjs");
  return {
    rootScripts,
    toolScripts,
    testScripts,
    syntaxTargets: [...rootScripts, ...toolScripts, ...testScripts],
  };
}

function runNodeStep(args, cwd) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if ((result.status ?? 1) !== 0) {
    return result.status ?? 1;
  }
  return 0;
}

export function runJsTests(rootDir = REPO_ROOT) {
  const targets = discoverJsTargets(rootDir);
  for (const file of targets.syntaxTargets) {
    const status = runNodeStep(["--check", file], rootDir);
    if (status !== 0) {
      return status;
    }
  }
  for (const testFile of targets.testScripts) {
    console.log(`\n==> Running ${testFile}`);
    const status = runNodeStep([testFile], rootDir);
    if (status !== 0) {
      return status;
    }
  }
  return 0;
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const status = runJsTests();
  process.exit(status);
}
