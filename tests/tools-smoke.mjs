import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { buildAndroidDebugSpec } from "../tools/run-android-debug.mjs";
import { discoverJsTargets } from "../tools/run-js-tests.mjs";

// 1. Cross-platform Gradle command selection (win32 vs darwin/linux)
const winSpec = buildAndroidDebugSpec("win32", "C:\\clair\\android");
assert.equal(winSpec.command, "cmd.exe");
assert.deepEqual(winSpec.args, ["/d", "/s", "/c", "gradlew.bat assembleDebug"]);
assert.equal(winSpec.needsChmod, false);

for (const posixPlatform of ["darwin", "linux"]) {
  const posixSpec = buildAndroidDebugSpec(posixPlatform, "/tmp/clair/android");
  assert.equal(posixSpec.command, "./gradlew");
  assert.deepEqual(posixSpec.args, ["assembleDebug"]);
  assert.equal(posixSpec.needsChmod, true);
  assert.equal(posixSpec.gradlewPath, join("/tmp/clair/android", "gradlew"));
}

// 2. Non-recursive JS/MJS target discovery (excludes tests/e2e/ and nested dirs)
const sandbox = mkdtempSync(join(tmpdir(), "clair-tools-smoke-"));
try {
  writeFileSync(join(sandbox, "app.js"), "console.log(1);\n", "utf8");
  writeFileSync(join(sandbox, "ignored.txt"), "skip\n", "utf8");
  mkdirSync(join(sandbox, "tools"), { recursive: true });
  writeFileSync(join(sandbox, "tools", "helper.mjs"), "export {};\n", "utf8");
  mkdirSync(join(sandbox, "tests", "e2e"), { recursive: true });
  writeFileSync(join(sandbox, "tests", "unit-smoke.mjs"), "console.log('ok');\n", "utf8");
  writeFileSync(
    join(sandbox, "tests", "e2e", "should-exclude.mjs"),
    "throw new Error('must not be discovered');\n",
    "utf8"
  );

  const discovered = discoverJsTargets(sandbox);
  assert.deepEqual(
    discovered.rootScripts.map((p) => basename(p)),
    ["app.js"]
  );
  assert.deepEqual(
    discovered.toolScripts.map((p) => basename(p)),
    ["helper.mjs"]
  );
  assert.deepEqual(
    discovered.testScripts.map((p) => basename(p)),
    ["unit-smoke.mjs"]
  );
  assert.equal(
    discovered.syntaxTargets.some((p) => p.includes("should-exclude.mjs")),
    false
  );
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}

console.log("tools smoke ok");
