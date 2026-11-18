import asyncio
import importlib.util
import json
import re
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path
from types import ModuleType
from typing import cast

import httpx
import pytest
from fastapi.testclient import TestClient


REPO_ROOT = Path(__file__).resolve().parents[3]
GATEWAY_PATH = REPO_ROOT / "tools" / "mobile_test_gateway.py"


def _load_gateway() -> ModuleType:
    spec = importlib.util.spec_from_file_location("mobile_test_gateway", GATEWAY_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_gateway_assets_match_build_mobile_and_serve_mobile_css() -> None:
    gateway = _load_gateway()
    build_mobile_source = (REPO_ROOT / "tools" / "build-mobile.mjs").read_text(
        encoding="utf-8"
    )
    match = re.search(r"const files = \[(.*?)\];", build_mobile_source, re.DOTALL)
    assert match is not None
    build_files = set(re.findall(r'"([^"]+)"', match.group(1)))

    assert "mobile.css" in gateway.ASSETS
    assert build_files == gateway.ASSETS

    client = TestClient(gateway.app)

    index_resp = client.get("/")
    assert index_resp.status_code == 200
    assert "text/html" in index_resp.headers["content-type"]

    css_resp = client.get("/mobile.css")
    assert css_resp.status_code == 200
    assert css_resp.content == (REPO_ROOT / "mobile.css").read_bytes()

    wasm_resp = client.get("/vendor/barcode/zbar.wasm")
    assert wasm_resp.status_code == 200
    assert wasm_resp.content == (REPO_ROOT / "vendor" / "barcode" / "zbar.wasm").read_bytes()

    assert client.get("/nonexistent.js").status_code == 404
    assert client.get("/vendor/barcode/nonexistent.wasm").status_code == 404


def test_gateway_static_demo_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    gateway = _load_gateway()
    monkeypatch.setattr(gateway, "STATIC_DEMO_ONLY", True)
    client = TestClient(gateway.app)

    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    assert health_resp.json() == {"status": "ok", "mode": "static-demo"}

    ready_resp = client.get("/ready")
    assert ready_resp.status_code == 503
    assert ready_resp.json() == {"detail": "API désactivée sur le lien de démonstration"}

    me_resp = client.get("/v1/me")
    assert me_resp.status_code == 503
    assert me_resp.json() == {"detail": "API désactivée sur le lien de démonstration"}


def test_gateway_proxy_mode_forwards_health_ready_and_v1_requests(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gateway = _load_gateway()
    monkeypatch.setattr(gateway, "STATIC_DEMO_ONLY", False)
    monkeypatch.setattr(gateway, "API_URL", "http://upstream.local:8000")

    recorded_calls: list[dict[str, object]] = []
    queued_responses: list[httpx.Response] = [
        httpx.Response(200, json={"status": "ok"}),
        httpx.Response(200, json={"status": "ready"}),
        httpx.Response(503, json={"detail": "Schéma de base de données non à jour"}),
        httpx.Response(201, json={"created": True}),
    ]

    class FakeAsyncClient:
        def __init__(self, *args: object, **kwargs: object) -> None:
            pass

        async def __aenter__(self) -> "FakeAsyncClient":
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def request(
            self,
            method: str,
            url: str,
            *,
            params: Mapping[str, str] | None = None,
            headers: dict[str, str] | None = None,
            content: bytes = b"",
        ) -> httpx.Response:
            recorded_calls.append(
                {
                    "method": method,
                    "url": url,
                    "params": dict(params) if params is not None else {},
                    "headers": dict(headers or {}),
                    "content": content,
                }
            )
            return queued_responses.pop(0)

    monkeypatch.setattr(gateway.httpx, "AsyncClient", FakeAsyncClient)
    client = TestClient(gateway.app)

    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    assert health_resp.json() == {"status": "ok"}

    ready_ok = client.get("/ready")
    assert ready_ok.status_code == 200
    assert ready_ok.json() == {"status": "ready"}

    ready_fail = client.get("/ready")
    assert ready_fail.status_code == 503
    assert ready_fail.json() == {"detail": "Schéma de base de données non à jour"}

    post_resp = client.post(
        "/v1/entries?date=2026-11-18",
        json={"text": "Pomme"},
        headers={
            "Authorization": "Bearer secret-token",
            "Idempotency-Key": "idem-123",
            "Cookie": "session=should-not-forward",
            "X-Custom-Header": "strip-me",
        },
    )
    assert post_resp.status_code == 201
    assert post_resp.json() == {"created": True}

    assert [call["url"] for call in recorded_calls] == [
        "http://upstream.local:8000/health",
        "http://upstream.local:8000/ready",
        "http://upstream.local:8000/ready",
        "http://upstream.local:8000/v1/entries",
    ]
    v1_call = recorded_calls[3]
    assert v1_call["method"] == "POST"
    assert v1_call["params"] == {"date": "2026-11-18"}
    v1_content = v1_call["content"]
    assert isinstance(v1_content, bytes)
    assert json.loads(v1_content) == {"text": "Pomme"}
    forwarded_headers = v1_call["headers"]
    assert isinstance(forwarded_headers, dict)
    assert forwarded_headers["authorization"] == "Bearer secret-token"
    assert forwarded_headers["idempotency-key"] == "idem-123"
    assert forwarded_headers["host"] == "127.0.0.1:8000"
    assert "content-type" in forwarded_headers
    assert "cookie" not in forwarded_headers
    assert "x-custom-header" not in forwarded_headers


def test_gateway_rejects_v1_path_traversal_without_calling_upstream(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gateway = _load_gateway()
    monkeypatch.setattr(gateway, "STATIC_DEMO_ONLY", False)
    monkeypatch.setattr(gateway, "API_URL", "http://upstream.local:8000")

    client_calls: list[str] = []

    class FakeAsyncClient:
        def __init__(self, *args: object, **kwargs: object) -> None:
            client_calls.append("init")

        async def __aenter__(self) -> "FakeAsyncClient":
            client_calls.append("enter")
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def request(self, method: str, url: str, **kwargs: object) -> httpx.Response:
            client_calls.append(f"{method} {url}")
            return httpx.Response(200, json={"unexpected": True})

    monkeypatch.setattr(gateway.httpx, "AsyncClient", FakeAsyncClient)
    client = TestClient(gateway.app)

    for traversal_path in (
        "/v1/..%2Fmetrics",
        "/v1/sub/..%2F..%2Fmetrics",
        "/v1/..%5Cmetrics",
    ):
        resp = client.get(traversal_path)
        assert resp.status_code == 404
        assert client_calls == []


async def _invoke_raw_asgi(
    asgi_app: Callable[
        [
            dict[str, object],
            Callable[[], Awaitable[dict[str, object]]],
            Callable[[dict[str, object]], Awaitable[None]],
        ],
        Awaitable[None],
    ],
    path: str,
    raw_path: bytes,
) -> tuple[int, bytes]:
    scope: dict[str, object] = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": raw_path,
        "query_string": b"",
        "headers": [],
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8080),
    }
    sent_messages: list[dict[str, object]] = []

    async def receive() -> dict[str, object]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: dict[str, object]) -> None:
        sent_messages.append(message)

    await asgi_app(scope, receive, send)
    start_msg = next(m for m in sent_messages if m["type"] == "http.response.start")
    body = b"".join(
        cast(bytes, m.get("body", b""))
        for m in sent_messages
        if m["type"] == "http.response.body"
    )
    return cast(int, start_msg["status"]), body


def test_gateway_raw_asgi_blocks_double_encoded_traversal_and_allows_dotdot_segments(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gateway = _load_gateway()
    monkeypatch.setattr(gateway, "STATIC_DEMO_ONLY", False)
    monkeypatch.setattr(gateway, "API_URL", "http://upstream.local:8000")

    client_calls: list[str] = []

    class FakeAsyncClient:
        def __init__(self, *args: object, **kwargs: object) -> None:
            client_calls.append("init")

        async def __aenter__(self) -> "FakeAsyncClient":
            client_calls.append("enter")
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def request(self, method: str, url: str, **kwargs: object) -> httpx.Response:
            client_calls.append(f"{method} {url}")
            return httpx.Response(200, json={"forwarded": url})

    monkeypatch.setattr(gateway.httpx, "AsyncClient", FakeAsyncClient)

    for scope_path, raw_path in (
        ("/v1/../metrics", b"/v1/../metrics"),
        ("/v1/entries/..", b"/v1/entries/.."),
        ("/v1/..", b"/v1/.."),
        ("/v1/%2e%2e/metrics", b"/v1/%252e%252e/metrics"),
        ("/v1/%2e./metrics", b"/v1/%252e./metrics"),
        ("/v1/.%2e/metrics", b"/v1/.%252e/metrics"),
        ("/v1/..%2Fmetrics", b"/v1/..%252Fmetrics"),
        ("/v1/..%5Cmetrics", b"/v1/..%255Cmetrics"),
        ("/v1/entries/%2e%2e", b"/v1/entries/%252e%252e"),
        ("/v1/%252e%252e/metrics", b"/v1/%25252e%25252e/metrics"),
    ):
        status, _ = asyncio.run(_invoke_raw_asgi(gateway.app, scope_path, raw_path))
        assert status == 404, f"Expected 404 for {scope_path} ({raw_path!r}), got {status}"
        assert client_calls == []

    for allowed_path in (
        "/v1/entries/item..v2",
        "/v1/days/2026..summary",
    ):
        client_calls.clear()
        status, body = asyncio.run(
            _invoke_raw_asgi(gateway.app, allowed_path, allowed_path.encode("ascii"))
        )
        assert status == 200
        assert json.loads(body) == {"forwarded": f"http://upstream.local:8000{allowed_path}"}
        assert client_calls == ["init", "enter", f"GET http://upstream.local:8000{allowed_path}"]
