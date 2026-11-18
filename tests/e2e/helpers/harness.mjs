import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { API_DIR, REPO_ROOT } from "./runtime.mjs";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const DEFAULT_OFF_PRODUCTS = [
  {
    code: "3017620422003",
    product_name: "Pâte à tartiner noisettes E2E",
    brands: "Clair Test Foods",
    quantity: "400 g",
    nutrition_grades: "e",
    nutriments: {
      "energy-kcal_100g": 539,
      proteins_100g: 6.3,
      carbohydrates_100g: 57.5,
      fat_100g: 30.9,
      fiber_100g: 3.4,
    },
  },
  {
    code: "3228857000166",
    product_name: "Pain complet tranche E2E",
    brands: "Boulangerie Test",
    quantity: "500 g",
    nutrition_grades: "a",
    nutriments: {
      "energy-kcal_100g": 248,
      proteins_100g: 9.2,
      carbohydrates_100g: 44.0,
      fat_100g: 2.5,
      fiber_100g: 6.8,
    },
  },
  {
    code: "3029330003533",
    product_name: "Flocons d'avoine E2E",
    brands: "Moulin Test",
    quantity: "500 g",
    nutrition_grades: "a",
    nutriments: {
      "energy-kcal_100g": 372,
      proteins_100g: 13.5,
      carbohydrates_100g: 58.7,
      fat_100g: 7.0,
      fiber_100g: 10.2,
    },
  },
  {
    code: "3560070123456",
    product_name: "Yaourt nature E2E",
    brands: "Laiterie Test",
    quantity: "4x125 g",
    nutrition_grades: "a",
    nutriments: {
      "energy-kcal_100g": 61,
      proteins_100g: 4.5,
      carbohydrates_100g: 5.1,
      fat_100g: 2.4,
      fiber_100g: 0,
    },
  },
  {
    code: "3000000000019",
    product_name: "Produit partiel E2E",
    brands: "Clair Partial",
    quantity: "250 g",
    nutrition_grades: "b",
    nutriments: {
      "energy-kcal_100g": 120,
      proteins_100g: 4.0,
    },
  },
  {
    code: "3888888888001",
    product_name: "Muesli réservé T3-08",
    brands: "Clair Uncached",
    quantity: "500 g",
    nutrition_grades: "a",
    nutriments: {
      "energy-kcal_100g": 360,
      proteins_100g: 10.0,
      carbohydrates_100g: 62.0,
      fat_100g: 6.0,
      fiber_100g: 8.0,
    },
  },
];

function toSqliteUrl(dbPath) {
  const normalized = dbPath.replace(/\\/g, "/");
  return normalized.startsWith("/") ? `sqlite:///${normalized}` : `sqlite:///${normalized}`;
}

export async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : null;
      srv.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

function startMockOpenFoodFactsServer() {
  const state = {
    failUpstream: false,
    products: new Map(DEFAULT_OFF_PRODUCTS.map(p => [p.code, p])),
    requests: [],
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    state.requests.push({ method: req.method, path: url.pathname, query: url.search });

    if (state.failUpstream) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: 0, status_verbose: "upstream unavailable" }));
      return;
    }

    const productMatch = url.pathname.match(/^\/api\/v3\/product\/(\d+)\.json$/);
    if (productMatch) {
      const code = productMatch[1];
      const product = state.products.get(code);
      if (!product) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "failure", result: { id: "product_not_found" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "success", code, product }));
      return;
    }

    if (url.pathname === "/cgi/search.pl") {
      const terms = (url.searchParams.get("search_terms") || "").trim().toLowerCase();
      const matches = [...state.products.values()].filter(p => {
        if (!terms) return true;
        return (
          p.product_name.toLowerCase().includes(terms) ||
          (p.brands || "").toLowerCase().includes(terms) ||
          p.code.includes(terms)
        );
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ count: matches.length, products: matches }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}`,
        setFailUpstream(val) {
          state.failUpstream = Boolean(val);
        },
        reset() {
          state.failUpstream = false;
          state.requests.length = 0;
        },
        getRequests() {
          return [...state.requests];
        },
      });
    });
  });
}

function startMockOneDriveServer() {
  const files = new Map();
  let fileSeq = 1;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      const bodyBuf = Buffer.concat(chunks);
      // Entra token exchange / refresh
      if (req.method === "POST" && url.pathname.endsWith("/oauth2/v2.0/token")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            token_type: "Bearer",
            expires_in: 3600,
            scope: "offline_access Files.ReadWrite.AppFolder",
            access_token: "e2e-onedrive-access-token",
            refresh_token: "e2e-onedrive-refresh-token",
          })
        );
        return;
      }

      // Graph /me
      if (req.method === "GET" && url.pathname === "/me") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "e2e-ms-user-1" }));
        return;
      }

      // Graph /me/drive
      if (req.method === "GET" && url.pathname === "/me/drive") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "e2e-drive-1", owner: { user: { id: "e2e-ms-user-1" } } }));
        return;
      }

      // Graph /me/drive/special/approot
      if (req.method === "GET" && url.pathname === "/me/drive/special/approot") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "e2e-approot-1", parentReference: { driveId: "e2e-drive-1" } }));
        return;
      }

      // Graph /me/drive/items/{id}/children (folder lookup/create)
      if (url.pathname.match(/^\/me\/drive\/items\/[^/]+\/children$/)) {
        if (req.method === "GET") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ value: [] }));
          return;
        }
        if (req.method === "POST") {
          const payload = JSON.parse(bodyBuf.toString("utf8") || "{}");
          res.writeHead(201, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id: `folder-${payload.name || "default"}`, name: payload.name || "folder" }));
          return;
        }
      }

      // Graph upload: PUT /me/drive/items/{parentId}:/{filename}:/content
      const uploadMatch = url.pathname.match(/^\/me\/drive\/items\/([^/]+):\/([^:]+):\/content$/);
      if (req.method === "PUT" && uploadMatch) {
        const fileId = `od-file-${fileSeq++}`;
        files.set(fileId, bodyBuf);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: fileId, parentReference: { id: uploadMatch[1] } }));
        return;
      }

      // Graph download / delete: /me/drive/items/{id}/content or /me/drive/items/{id}
      const contentMatch = url.pathname.match(/^\/me\/drive\/items\/([^/]+)\/content$/);
      if (req.method === "GET" && contentMatch) {
        const content = files.get(contentMatch[1]);
        if (!content) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { code: "itemNotFound" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "image/jpeg" });
        res.end(content);
        return;
      }

      const itemMatch = url.pathname.match(/^\/me\/drive\/items\/([^/]+)$/);
      if (req.method === "DELETE" && itemMatch) {
        files.delete(itemMatch[1]);
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "mock_onedrive_not_found", path: url.pathname }));
    });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}`, files });
    });
  });
}

function isAllowedStaticAsset(relPath) {
  const clean = relPath.replace(/^\/+/, "");
  if (!clean) return "index.html";
  if (clean.includes("..") || clean.includes("\\") || clean.startsWith(".")) return null;
  // Allow root-level static PWA files (no directory slash) or vendor/barcode/* or assets/*
  if (!clean.includes("/")) {
    const ext = path.extname(clean).toLowerCase();
    if ([".html", ".css", ".js", ".mjs", ".svg", ".webmanifest", ".ico", ".png"].includes(ext)) {
      return clean;
    }
    return null;
  }
  if (clean.startsWith("vendor/barcode/") || clean.startsWith("assets/")) {
    return clean;
  }
  return null;
}

function startStaticProxyServer(getApiPort) {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    const shouldProxy =
      pathname.startsWith("/v1/") ||
      pathname === "/health" || pathname === "/metrics" ||
      pathname === "/ready" ||
      pathname === "/metrics" ||
      pathname === "/openapi.json" ||
      pathname === "/docs" ||
      pathname === "/redoc";

    if (shouldProxy) {
      const apiPort = getApiPort();
      const headers = { ...req.headers };
      headers.host = `127.0.0.1:${apiPort}`;
      const proxyReq = http.request(
        {
          hostname: "127.0.0.1",
          port: apiPort,
          path: reqUrl.pathname + reqUrl.search,
          method: req.method,
          headers,
        },
        proxyRes => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on("error", err => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
        }
        res.end(JSON.stringify({ detail: `Proxy error: ${err.message}` }));
      });
      req.pipe(proxyReq);
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Bad Request");
      return;
    }

    const allowedRel = isAllowedStaticAsset(decodedPath);
    if (!allowedRel) {
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Not Found");
      return;
    }

    const absPath = path.resolve(REPO_ROOT, allowedRel);
    if (!absPath.startsWith(REPO_ROOT + path.sep) || !fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(absPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const headers = {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(self), geolocation=(), microphone=()",
      "Content-Security-Policy":
        "default-src 'self'; base-uri 'none'; connect-src 'self' http://127.0.0.1:* http://localhost:*; font-src 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: blob:; manifest-src 'self'; media-src 'self' blob:; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self' blob:",
    };
    if (allowedRel === "service-worker.js") {
      headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
    }

    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(absPath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port, url: `http://127.0.0.1:${port}` });
    });
  });
}

function buildIsolatedEnv({
  dbPath,
  offMockUrl,
  webUrl,
  appEnv = "development",
  rateLimitEnabled = "true",
  rateLimitWindowSeconds = 60,
  authRateLimit = 500,
  publicShareRateLimit = 500,
  agentRateLimit = 500,
  oneDriveUrl = null,
}) {
  const tokenEncryptionKey = crypto.randomBytes(32).toString("base64url");
  return {
    ...process.env,
    PYTHONUNBUFFERED: "1",
    APP_ENV: appEnv,
    DATABASE_URL: toSqliteUrl(dbPath),
    TOKEN_SECRET: "clair-e2e-isolated-token-secret-at-least-32-chars",
    RATE_LIMIT_ENABLED: String(rateLimitEnabled),
    RATE_LIMIT_WINDOW_SECONDS: String(rateLimitWindowSeconds),
    AUTH_RATE_LIMIT: String(authRateLimit),
    PUBLIC_SHARE_RATE_LIMIT: String(publicShareRateLimit),
    AGENT_RATE_LIMIT: String(agentRateLimit),
    DEEPSEEK_API_KEY: "",
    OPENAI_API_KEY: "",
    OPEN_FOOD_FACTS_URL: offMockUrl,
    ONEDRIVE_ENABLED: oneDriveUrl ? "true" : "false",
    TOKEN_ENCRYPTION_KEY: oneDriveUrl ? tokenEncryptionKey : "",
    MICROSOFT_CLIENT_ID: oneDriveUrl ? "e2e-client-id" : "",
    MICROSOFT_CLIENT_SECRET: oneDriveUrl ? "e2e-client-secret" : "",
    MICROSOFT_LOGIN_URL: oneDriveUrl || "https://login.microsoftonline.com",
    MICROSOFT_GRAPH_URL: oneDriveUrl || "https://graph.microsoft.com/v1.0",
    ALLOWED_HOSTS: "localhost,127.0.0.1,testserver",
    ALLOWED_ORIGINS: webUrl ? `${webUrl},${webUrl.replace("127.0.0.1", "localhost")}` : "http://127.0.0.1:8080",
    PUBLIC_WEB_URL: webUrl || "http://127.0.0.1:8080",
  };
}

function runAlembicUpgrade(pythonPath, env) {
  const res = spawnSync(
    pythonPath,
    ["-m", "alembic", "-c", path.join(API_DIR, "alembic.ini"), "upgrade", "head"],
    { cwd: API_DIR, env, encoding: "utf8", timeout: 30000 }
  );
  if (res.status !== 0) {
    throw new Error(
      `Alembic upgrade head failed (exit ${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
    );
  }
}

async function terminateProcess(proc, graceMs = 2000) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  await new Promise(resolve => {
    let settled = false;
    let killTimer = null;
    let hardTimer = null;
    const done = () => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (hardTimer) clearTimeout(hardTimer);
      resolve();
    };
    proc.once("exit", done);
    try {
      proc.kill("SIGTERM");
    } catch {
      done();
      return;
    }
    if (proc.exitCode !== null || proc.signalCode !== null) {
      done();
      return;
    }
    killTimer = setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) {
        try {
          proc.kill("SIGKILL");
        } catch {
          // ignore ESRCH if already exited
        }
        hardTimer = setTimeout(done, 500);
      } else {
        done();
      }
    }, graceMs);
  });
}

async function waitForReady(apiUrl, proc, logBuffer, { timeoutMs = 20000, isStopping } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isStopping?.()) {
      throw new Error("Harness stopping while waiting for uvicorn readiness");
    }
    if (proc.exitCode !== null || proc.signalCode !== null) {
      throw new Error(
        `uvicorn exited prematurely with code ${proc.exitCode} (signal ${proc.signalCode}).\nLogs:\n${logBuffer.join("")}`
      );
    }
    try {
      const resp = await fetch(`${apiUrl}/ready`);
      if (resp.status === 200) return;
    } catch {
      // retry until ready
    }
    if (isStopping?.()) {
      throw new Error("Harness stopping while waiting for uvicorn readiness");
    }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${apiUrl}/ready.\nLogs:\n${logBuffer.join("")}`);
}

async function spawnUvicorn(pythonPath, env, port, { activeProcs, isStopping } = {}) {
  if (isStopping?.()) {
    throw new Error("Harness is stopping before uvicorn spawn");
  }
  const logs = [];
  const proc = spawn(
    pythonPath,
    ["-m", "uvicorn", "app.main:app", "--app-dir", API_DIR, "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"],
    { cwd: API_DIR, env, stdio: ["ignore", "pipe", "pipe"] }
  );
  activeProcs?.add(proc);
  const removeProc = () => activeProcs?.delete(proc);
  proc.once("exit", removeProc);
  proc.once("error", removeProc);

  const pushLog = chunk => {
    logs.push(chunk.toString("utf8"));
    if (logs.length > 200) logs.shift();
  };
  proc.stdout.on("data", pushLog);
  proc.stderr.on("data", pushLog);

  const apiUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForReady(apiUrl, proc, logs, { isStopping });
  } catch (err) {
    await terminateProcess(proc, 1000).catch(() => {});
    throw err;
  }
  return {
    proc,
    apiUrl,
    getLogs: () => logs.join(""),
    async stop() {
      await terminateProcess(proc, 2500);
    },
  };
}

export async function createHarness({ pythonPath, keepArtifacts = false } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clair-e2e-"));
  const dbPath = path.join(tmpDir, "e2e.db");
  const artifactsDir = path.join(tmpDir, "artifacts");
  fs.mkdirSync(artifactsDir, { recursive: true });

  const offMock = await startMockOpenFoodFactsServer();
  let apiPort = await getFreePort();
  const webProxy = await startStaticProxyServer(() => apiPort);
  const activeProcs = new Set();
  const extraHttpServers = new Set();

  const env = buildIsolatedEnv({
    dbPath,
    offMockUrl: offMock.url,
    webUrl: webProxy.url,
    appEnv: "development",
    rateLimitEnabled: "true",
    authRateLimit: 500,
    publicShareRateLimit: 500,
    agentRateLimit: 500,
  });

  let mainApi = null;
  const extraServers = [];
  let stopPromise = null;
  let stopping = false;
  let signalExitCode = null;
  let beforeStopHook = null;
  const isStopping = () => stopping;

  const stopAll = () => {
    if (!stopPromise) {
      stopping = true;
      stopPromise = (async () => {
        if (beforeStopHook) {
          await beforeStopHook().catch(() => {});
        }
        for (const srv of [...extraServers]) {
          await srv.stop().catch(() => {});
        }
        if (mainApi) {
          await mainApi.stop().catch(() => {});
        }
        await Promise.all(
          [...activeProcs].map(proc => terminateProcess(proc, 2000).catch(() => {}))
        );
        for (const srv of [...extraHttpServers]) {
          srv.closeAllConnections?.();
          await new Promise(r => srv.close(() => r()));
          extraHttpServers.delete(srv);
        }
        webProxy.server.closeAllConnections?.();
        await new Promise(r => webProxy.server.close(() => r()));
        offMock.server.closeAllConnections?.();
        await new Promise(r => offMock.server.close(() => r()));
        if (!keepArtifacts) {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      })();
    }
    return stopPromise;
  };

  const onSigInt = () => {
    signalExitCode = 130;
    stopAll().finally(() => process.exit(130));
  };
  const onSigTerm = () => {
    signalExitCode = 143;
    stopAll().finally(() => process.exit(143));
  };
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  try {
    runAlembicUpgrade(pythonPath, env);
    mainApi = await spawnUvicorn(pythonPath, env, apiPort, { activeProcs, isStopping });
  } catch (err) {
    await stopAll();
    process.removeListener("SIGINT", onSigInt);
    process.removeListener("SIGTERM", onSigTerm);
    if (signalExitCode !== null) {
      process.exit(signalExitCode);
    }
    throw err;
  }

  return {
    tmpDir,
    dbPath,
    artifactsDir,
    apiUrl: mainApi.apiUrl,
    webUrl: webProxy.url,
    offMockUrl: offMock.url,
    pythonPath,
    offMock,
    getApiLogs: mainApi.getLogs,
    setBeforeStop(fn) {
      beforeStopHook = typeof fn === "function" ? fn : null;
    },
    promoteRole(email, role = "coach") {
      const res = spawnSync(
        pythonPath,
        ["-m", "app.manage_roles", email, role, "--confirm"],
        { cwd: API_DIR, env, encoding: "utf8", timeout: 15000 }
      );
      if (res.status !== 0) {
        throw new Error(`manage_roles failed for ${email} -> ${role}: ${res.stderr || res.stdout}`);
      }
      return res.stdout.trim();
    },
    async spawnRateLimitedApi({
      authRateLimit = 3,
      publicShareRateLimit = 3,
      agentRateLimit = 3,
      windowSeconds = 15,
    } = {}) {
      if (stopping) throw new Error("Harness is stopping");
      const subDbPath = path.join(tmpDir, `ratelimit-${Date.now()}-${extraServers.length}.db`);
      const subPort = await getFreePort();
      const subEnv = buildIsolatedEnv({
        dbPath: subDbPath,
        offMockUrl: offMock.url,
        webUrl: webProxy.url,
        appEnv: "development",
        rateLimitEnabled: "true",
        rateLimitWindowSeconds: windowSeconds,
        authRateLimit,
        publicShareRateLimit,
        agentRateLimit,
      });
      runAlembicUpgrade(pythonPath, subEnv);
      const subApi = await spawnUvicorn(pythonPath, subEnv, subPort, { activeProcs, isStopping });
      const handle = {
        apiUrl: subApi.apiUrl,
        dbPath: subDbPath,
        stop: () => subApi.stop(),
      };
      extraServers.push(handle);
      return handle;
    },
    async spawnWithOneDriveMock() {
      if (stopping) throw new Error("Harness is stopping");
      const odMock = await startMockOneDriveServer();
      extraHttpServers.add(odMock.server);
      if (stopping) {
        extraHttpServers.delete(odMock.server);
        odMock.server.closeAllConnections?.();
        await new Promise(r => odMock.server.close(() => r()));
        throw new Error("Harness is stopping");
      }
      try {
        const subDbPath = path.join(tmpDir, `onedrive-${Date.now()}-${extraServers.length}.db`);
        const subPort = await getFreePort();
        const subEnv = buildIsolatedEnv({
          dbPath: subDbPath,
          offMockUrl: offMock.url,
          webUrl: webProxy.url,
          appEnv: "development",
          rateLimitEnabled: "true",
          authRateLimit: 500,
          publicShareRateLimit: 500,
          agentRateLimit: 500,
          oneDriveUrl: odMock.url,
        });
        runAlembicUpgrade(pythonPath, subEnv);
        const subApi = await spawnUvicorn(pythonPath, subEnv, subPort, { activeProcs, isStopping });
        const handle = {
          apiUrl: subApi.apiUrl,
          dbPath: subDbPath,
          odMock,
          promoteRole(email, role = "coach") {
            const res = spawnSync(
              pythonPath,
              ["-m", "app.manage_roles", email, role, "--confirm"],
              { cwd: API_DIR, env: subEnv, encoding: "utf8", timeout: 15000 }
            );
            if (res.status !== 0) {
              throw new Error(`manage_roles (odSub) failed: ${res.stderr || res.stdout}`);
            }
            return res.stdout.trim();
          },
          async stop() {
            await subApi.stop();
            extraHttpServers.delete(odMock.server);
            odMock.server.closeAllConnections?.();
            await new Promise(r => odMock.server.close(() => r()));
          },
        };
        extraServers.push(handle);
        return handle;
      } catch (err) {
        extraHttpServers.delete(odMock.server);
        odMock.server.closeAllConnections?.();
        await new Promise(r => odMock.server.close(() => r()));
        throw err;
      }
    },
    async stop() {
      await stopAll();
      process.removeListener("SIGINT", onSigInt);
      process.removeListener("SIGTERM", onSigTerm);
    },
  };
}
