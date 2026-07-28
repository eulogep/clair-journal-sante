import os
from pathlib import Path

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
    "api-client.js",
    "barcode-polyfill-loader.js",
    "barcode-scanner.js",
    "progress-photos.js",
    "progress-charts.js",
    "ai-summaries.js",
    "app.js",
    "manifest.webmanifest",
    "icon.svg",
    "service-worker.js",
}
BARCODE_ASSETS = {
    "zbar-wasm.js",
    "zbar.wasm",
    "barcode-detector-polyfill.js",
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


@app.api_route(
    "/health",
    methods=["GET"],
)
@app.api_route(
    "/v1/{path:path}",
    methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
)
async def proxy_api(request: Request, path: str = "") -> Response:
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
    target_path = "/health" if request.url.path == "/health" else f"/v1/{path}"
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
