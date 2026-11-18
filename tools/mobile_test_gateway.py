import os
from pathlib import Path
from urllib.parse import unquote

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response


ROOT = Path(__file__).resolve().parents[1]
API_URL = os.getenv("MOBILE_TEST_API_URL", "http://127.0.0.1:8000")
STATIC_DEMO_ONLY = os.getenv("MOBILE_TEST_STATIC_DEMO_ONLY", "").lower() in {
    "1",
    "true",
    "yes",
}
ASSETS = {
    "index.html",
    "styles.css",
    "share.css",
    "mobile.css",
    "theme-fil.css",
    "api-client.js",
    "barcode-polyfill-loader.js",
    "barcode-scanner.js",
    "progress-photos.js",
    "progress-charts.js",
    "ai-summaries.js",
    "app.js",
    "studio.js",
    "rythme.js",
    "fil-loom.js",
    "vault.html",
    "vault.js",
    "boot.js",

    "manifest.webmanifest",
    "icon.svg",
    "service-worker.js",
}
BARCODE_ASSETS = {
    "zbar-wasm.js",
    "zbar.wasm",
    "barcode-detector-polyfill.js",
}
FONT_ASSETS = {
    "figtree.woff2",
    "instrument-serif.woff2",
    "instrument-serif-italic.woff2",
    "anybody.woff2",
    "martian-mono.woff2",
}
FORWARDED_REQUEST_HEADERS = {
    "authorization",
    "content-type",
    "idempotency-key",
}

app = FastAPI(
    title="Clair mobile test gateway",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


def _has_path_traversal(path: str, max_passes: int = 8) -> bool:
    candidate = path
    for _ in range(max_passes):
        if "\\" in candidate or ".." in candidate.split("/"):
            return True
        decoded = unquote(candidate)
        if decoded == candidate:
            return False
        candidate = decoded
    return (
        "\\" in candidate
        or ".." in candidate.split("/")
        or unquote(candidate) != candidate
    )


@app.api_route(
    "/health",
    methods=["GET"],
)
@app.api_route(
    "/ready",
    methods=["GET"],
)
@app.api_route(
    "/v1/{path:path}",
    methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
)
async def proxy_api(request: Request, path: str = "") -> Response:
    candidates = [path]
    raw_path = request.scope.get("raw_path")
    if isinstance(raw_path, (bytes, bytearray)):
        candidates.append(
            bytes(raw_path).decode("utf-8", errors="ignore").split("?", 1)[0]
        )
    if any(_has_path_traversal(candidate) for candidate in candidates):
        raise HTTPException(status_code=404, detail="Ressource introuvable")
    if STATIC_DEMO_ONLY:
        if request.url.path == "/health":
            return Response(
                content='{"status":"ok","mode":"static-demo"}',
                media_type="application/json",
            )
        return Response(
            content='{"detail":"API désactivée sur le lien de démonstration"}',
            status_code=503,
            media_type="application/json",
        )
    target_path = (
        request.url.path
        if request.url.path in {"/health", "/ready"}
        else f"/v1/{path}"
    )
    headers = {
        key: value
        for key, value in request.headers.items()
        if key.lower() in FORWARDED_REQUEST_HEADERS
    }
    headers["host"] = "127.0.0.1:8000"
    async with httpx.AsyncClient(timeout=15, follow_redirects=False) as client:
        upstream = await client.request(
            request.method,
            f"{API_URL}{target_path}",
            params=request.query_params,
            headers=headers,
            content=await request.body(),
        )
    response_headers = {}
    if content_type := upstream.headers.get("content-type"):
        response_headers["content-type"] = content_type
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=response_headers,
    )


@app.get("/", include_in_schema=False)
def frontend_index() -> FileResponse:
    return FileResponse(ROOT / "index.html")


@app.get("/vendor/barcode/{asset_name}", include_in_schema=False)
def barcode_asset(asset_name: str) -> FileResponse:
    if asset_name not in BARCODE_ASSETS:
        raise HTTPException(status_code=404, detail="Ressource introuvable")
    return FileResponse(ROOT / "vendor" / "barcode" / asset_name)


@app.get("/{asset_name}", include_in_schema=False)
def frontend_asset(asset_name: str) -> FileResponse:
    if asset_name not in ASSETS:
        raise HTTPException(status_code=404, detail="Ressource introuvable")
    return FileResponse(ROOT / asset_name)


@app.get("/assets/fonts/{asset_name}", include_in_schema=False)
def font_asset(asset_name: str) -> FileResponse:
    if asset_name not in FONT_ASSETS:
        raise HTTPException(status_code=404, detail="Ressource introuvable")
    return FileResponse(ROOT / "assets" / "fonts" / asset_name, media_type="font/woff2")
