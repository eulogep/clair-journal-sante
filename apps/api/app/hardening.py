from __future__ import annotations

import ipaddress
import time
from uuid import uuid4
from collections import defaultdict, deque
from threading import Lock

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import JSONResponse, Response


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        response = await call_next(request)
        request.app.state.responses = getattr(request.app.state, "responses", 0) + 1
        response.headers["X-Correlation-ID"] = str(uuid4())
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers.setdefault("Content-Security-Policy", "default-src 'none'")
        response.headers.setdefault("Permissions-Policy", "camera=(), geolocation=(), microphone=()")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("X-Robots-Tag", "noindex, nofollow")
        if request.url.scheme == "https":
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        return response


class MemoryRateLimiter:
    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()
        self._next_cleanup = 0.0

    def check(
        self, key: str, *, limit: int, window_seconds: int
    ) -> tuple[bool, int]:
        now = time.monotonic()
        threshold = now - window_seconds
        with self._lock:
            if now >= self._next_cleanup:
                self._events = defaultdict(deque, {
                    name: history for name, history in self._events.items()
                    if history and history[-1] > threshold
                })
                self._next_cleanup = now + window_seconds
            events = self._events[key]
            while events and events[0] <= threshold:
                events.popleft()
            if len(events) >= limit:
                retry_after = max(1, int(window_seconds - (now - events[0])) + 1)
                return False, retry_after
            events.append(now)
            return True, 0


def _normalized_ip(value: str) -> str | None:
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError:
        return None


def client_ip(request: Request, trusted_proxies: set[str]) -> str:
    peer = _normalized_ip(request.client.host) if request.client else None
    if peer not in trusted_proxies:
        return peer or "unknown"

    forwarded = [
        normalized
        for item in request.headers.get("x-forwarded-for", "").split(",")
        if (normalized := _normalized_ip(item))
    ]
    for candidate in reversed(forwarded):
        if candidate not in trusted_proxies:
            return candidate
    return forwarded[0] if forwarded else (peer or "unknown")


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(
        self,
        app,
        *,
        auth_limit: int,
        public_share_limit: int,
        agent_limit: int,
        window_seconds: int,
        trusted_proxies: set[str],
    ) -> None:
        super().__init__(app)
        self.auth_limit = auth_limit
        self.public_share_limit = public_share_limit
        self.agent_limit = agent_limit
        self.window_seconds = window_seconds
        self.trusted_proxies = trusted_proxies
        self.limiter = MemoryRateLimiter()

    def _scope(self, request: Request) -> tuple[str, int] | None:
        if request.method == "DELETE" and request.url.path == "/v1/account":
            return "auth", self.auth_limit
        if request.method != "POST":
            return None
        if request.url.path in {
            "/v1/auth/register",
            "/v1/auth/token",
            "/v1/auth/password",
        }:
            return "auth", self.auth_limit
        if request.url.path == "/v1/public/shares/resolve":
            return "public-share", self.public_share_limit
        if request.url.path in {
            "/v1/invitations/resolve",
            "/v1/invitations/accept",
            "/v1/invitations/decline",
        }:
            return "invitation", self.public_share_limit
        if request.url.path in {"/v1/agent/extract", "/v1/ai-summaries"}:
            return "agent", self.agent_limit
        return None

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        scope = self._scope(request)
        if scope is not None:
            name, limit = scope
            key = f"{name}:{client_ip(request, self.trusted_proxies)}"
            allowed, retry_after = self.limiter.check(
                key, limit=limit, window_seconds=self.window_seconds
            )
            if not allowed:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Trop de requêtes, réessaie plus tard"},
                    headers={
                        "Cache-Control": "no-store",
                        "Retry-After": str(retry_after),
                    },
                )
        return await call_next(request)
