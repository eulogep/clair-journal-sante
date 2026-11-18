import { chmodSync, existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

export function buildAndroidDebugSpec(
  platform = process.platform,
  androidDir = join(REPO_ROOT, "android")
) {
  if (platform === "win32") {
    return {
      command: "cmd.exe",
      args: ["/d", "/s", "/c", "gradlew.bat assembleDebug"],
      cwd: androidDir,
      needsChmod: false,
      gradlewPath: join(androidDir, "gradlew.bat"),
    };
  }
  return {
    command: "./gradlew",
    args: ["assembleDebug"],
    cwd: androidDir,
    needsChmod: true,
    gradlewPath: join(androidDir, "gradlew"),
  };
}

export function ensureExecutable(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Gradle wrapper not found: ${filePath}`);
  }
  const mode = statSync(filePath).mode & 0o777;
  if ((mode & 0o111) === 0) {
    chmodSync(filePath, 0o755);
  }
}

export function runAndroidDebug(options = {}) {
  const platform = options.platform ?? process.platform;
  const androidDir = options.androidDir ?? join(REPO_ROOT, "android");
  const spec = buildAndroidDebugSpec(platform, androidDir);

  if (spec.needsChmod) {
    ensureExecutable(spec.gradlewPath);
  }

  const result = spawnSync(spec.command, spec.args, {
    cwd: spec.cwd,
    stdio: "inherit",
  });

  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const status = runAndroidDebug();
  process.exit(status);
}
