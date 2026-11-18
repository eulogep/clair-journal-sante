import json
import io
import os
import hashlib
import hmac
from base64 import urlsafe_b64encode
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

os.environ["APP_ENV"] = "test"
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["TOKEN_SECRET"] = "test-secret-that-is-long-enough-for-settings"
os.environ["DEEPSEEK_API_KEY"] = ""
os.environ["OPENAI_API_KEY"] = ""

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app import cloud_photos
from app.agent import AgentExtractor
from app.ai_summaries import (
    AISummaryGenerator,
    SummaryDraft,
    get_ai_summary_generator,
)
from app.cloud_photos import provider_dependency
from app.config import Settings, get_settings
from app.database import Base, SessionLocal, engine, sqlalchemy_database_url
from app.hardening import MemoryRateLimiter, RateLimitMiddleware
from app.manage_roles import assign_role
from app.main import app
from app.models import (
    AuditEvent,
    CloudConnection,
    CloudOAuthState,
    CoachInvitation,
    CoachStudentRelationship,
    Goal,
    GoalTask,
    Notification,
    ProductCache,
    ProgressPhoto,
    ShareLink,
    TaskCompletion,
    User,
    utcnow,
)
from app.onedrive import CloudRevoked, OneDriveProvider, TokenCipher, process_photo
from app.openfoodfacts import OpenFoodFactsUnavailable, get_open_food_facts_client
from app.schemas import AgentExtractRequest
from app.sharing import token_digest


@pytest.fixture(autouse=True)
def clean_database():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield
    app.dependency_overrides.clear()
    Base.metadata.drop_all(engine)


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def register(client: TestClient, email: str) -> str:
    response = client.post(
        "/v1/auth/register",
        json={"email": email, "password": "correct-horse-battery-staple"},
    )
    assert response.status_code == 201
    return response.json()["access_token"]


def headers(token: str, key: str | None = None) -> dict[str, str]:
    result = {"Authorization": f"Bearer {token}"}
    if key:
        result["Idempotency-Key"] = key
    return result


class FakeOneDriveProvider:
    def __init__(self):
        encryption_key = urlsafe_b64encode(b"k" * 32).decode().rstrip("=")
        self.settings = Settings(
            onedrive_enabled=True,
            token_encryption_key=encryption_key,
            microsoft_client_id="test-client",
            microsoft_client_secret="test-secret",
        )
        self.cipher = TokenCipher(encryption_key)
        self.files: dict[str, bytes] = {}
        self.upload_count = 0
        self.revoked = False

    def authorization_url(self, state: str, challenge: str) -> str:
        return (
            "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
            f"?state={state}&code_challenge={challenge}&code_challenge_method=S256"
        )

    def exchange_code(self, code: str, verifier: str) -> dict:
        assert code == "valid-code"
        assert len(verifier) >= 43
        return {
            "access_token": "raw-access-token",
            "refresh_token": "raw-refresh-token",
            "expires_in": 3600,
            "scope": "offline_access Files.ReadWrite.AppFolder",
        }

    def bootstrap(self, token: str) -> tuple[str, str, str]:
        assert token == "raw-access-token"
        return "microsoft-user", "drive-id", "app-root-id"

    def upload(
        self,
        db,
        connection,
        category: str,
        capture_date,
        filename: str,
        content: bytes,
    ) -> tuple[str, str]:
        if self.revoked:
            raise CloudRevoked
        self.upload_count += 1
        file_id = f"file-{filename}"
        self.files[file_id] = content
        return file_id, f"folder-{category}-{capture_date.year}"

    def download(self, db, connection, file_id: str) -> bytes:
        if self.revoked:
            raise CloudRevoked
        return self.files[file_id]

    def delete(self, db, connection, file_id: str) -> None:
        if self.revoked:
            raise CloudRevoked
        self.files.pop(file_id, None)


def jpeg_bytes(width: int = 80, height: int = 60) -> bytes:
    output = io.BytesIO()
    image = Image.new("RGB", (width, height), "#6f8f79")
    image.save(output, format="JPEG", exif=Image.Exif())
    return output.getvalue()


def food_payload() -> dict:
    return {
        "date": "2026-07-26",
        "category": "food",
        "title": "200 g Riz cuit",
        "source": "J’ai mangé 200 g de riz",
        "values": {
            "grams": 200,
            "calories": 260,
            "protein": 5.4,
            "carbs": 56,
            "fat": 0.6,
        },
        "estimated": True,
        "confidence": "medium",
    }


def test_health(client: TestClient):
    response = client.get("/health")
    assert response.json() == {"status": "ok"}
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-security-policy"] == "default-src 'none'"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"


def test_readiness_checks_database(client: TestClient):
    assert client.get("/ready").json() == {"status": "ready"}


def test_untrusted_host_is_rejected(client: TestClient):
    assert client.get("/health", headers={"host": "attacker.example"}).status_code == 400


def test_memory_rate_limiter_returns_retry_after():
    limiter = MemoryRateLimiter()
    assert limiter.check("auth:127.0.0.1", limit=1, window_seconds=60) == (True, 0)
    allowed, retry_after = limiter.check(
        "auth:127.0.0.1", limit=1, window_seconds=60
    )
    assert allowed is False
    assert 1 <= retry_after <= 61


def test_rate_limit_middleware_returns_429():
    limited_app = FastAPI()
    limited_app.add_middleware(
        RateLimitMiddleware,
        auth_limit=1,
        public_share_limit=1,
        agent_limit=1,
        window_seconds=60,
        trusted_proxies=set(),
    )

    @limited_app.post("/v1/auth/token")
    def fake_login() -> dict[str, bool]:
        return {"ok": True}

    @limited_app.post("/v1/ai-summaries")
    def fake_summary() -> dict[str, bool]:
        return {"ok": True}

    with TestClient(limited_app) as limited_client:
        assert limited_client.post("/v1/auth/token").status_code == 200
        blocked = limited_client.post("/v1/auth/token")
        assert limited_client.post("/v1/ai-summaries").status_code == 200
        summary_blocked = limited_client.post("/v1/ai-summaries")
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) >= 1
    assert summary_blocked.status_code == 429


def test_production_settings_require_https_and_explicit_hosts():
    with pytest.raises(ValueError, match="Configuration de production invalide"):
        Settings(app_env="production")

    production = Settings(
        app_env="production",
        token_secret="a-unique-production-secret-with-32-characters",
        public_web_url="https://journal.example.com",
        allowed_origins="https://journal.example.com",
        allowed_hosts="api.example.com",
    )
    assert production.hosts == ["api.example.com"]
    with pytest.raises(ValueError, match="TOKEN_ENCRYPTION_KEY"):
        Settings(
            app_env="production",
            token_secret="a-unique-production-secret-with-32-characters",
            public_web_url="https://journal.example.com",
            allowed_origins="https://journal.example.com",
            allowed_hosts="api.example.com",
            onedrive_enabled=True,
            token_encryption_key="invalid",
            microsoft_client_id="client-id",
            microsoft_client_secret="client-secret",
            microsoft_redirect_uri="https://api.example.com/v1/cloud/onedrive/callback",
        )
    configured = Settings(
        app_env="production",
        token_secret="a-unique-production-secret-with-32-characters",
        public_web_url="https://journal.example.com",
        allowed_origins="https://journal.example.com",
        allowed_hosts="api.example.com",
        onedrive_enabled=True,
        token_encryption_key=urlsafe_b64encode(b"k" * 32).decode().rstrip("="),
        microsoft_client_id="client-id",
        microsoft_client_secret="client-secret",
        microsoft_redirect_uri="https://api.example.com/v1/cloud/onedrive/callback",
    )
    assert configured.onedrive_enabled is True


def test_postgresql_urls_select_psycopg_3_driver():
    assert sqlalchemy_database_url("postgres://user:pass@db.example/clair") == (
        "postgresql+psycopg://user:pass@db.example/clair"
    )
    assert sqlalchemy_database_url("postgresql://user:pass@db.example/clair") == (
        "postgresql+psycopg://user:pass@db.example/clair"
    )
    assert sqlalchemy_database_url("sqlite:///clair.db") == "sqlite:///clair.db"


def test_openapi_schema_contains_public_routes():
    schema = app.openapi()
    assert len(schema["paths"]) >= 8
    assert "/v1/entries" in schema["paths"]
    assert "/v1/me" in schema["paths"]
    assert "/v1/coach/invitations" in schema["paths"]
    assert "/v1/invitations/accept" in schema["paths"]
    assert "/v1/reports/{day_date}/complete" in schema["paths"]
    assert "/v1/notifications" in schema["paths"]
    assert "/v1/coach/dashboard" in schema["paths"]
    assert "/v1/goals" in schema["paths"]
    assert "/v1/tasks/{task_id}/complete" in schema["paths"]
    assert "/v1/reports/{report_id}/comments" in schema["paths"]
    assert "/v1/cloud/onedrive/connect" in schema["paths"]
    assert "/v1/progress-photos" in schema["paths"]
    assert "/v1/progress-photos/{photo_id}/content" in schema["paths"]
    assert "/v1/progress-charts" in schema["paths"]
    assert "/v1/ai-summaries" in schema["paths"]
    assert schema["info"]["version"] == "2.0.0"
    assert schema["info"]["contact"]["name"] == "Euloge Junior MABIALA"


def test_register_login_and_reject_duplicate(client: TestClient):
    token = register(client, "alice@example.com")
    assert token
    duplicate = client.post(
        "/v1/auth/register",
        json={"email": "alice@example.com", "password": "another-long-password"},
    )
    assert duplicate.status_code == 409
    login = client.post(
        "/v1/auth/token",
        json={"email": "alice@example.com", "password": "correct-horse-battery-staple"},
    )
    assert login.status_code == 200


def test_student_role_and_profile_are_server_controlled(client: TestClient):
    token = register(client, "student@example.com")
    me = client.get("/v1/me", headers=headers(token))
    assert me.status_code == 200
    assert me.json()["role"] == "student"
    assert me.json()["student_profile"]["first_name"] is None
    assert me.json()["coach_profile"] is None

    updated = client.put(
        "/v1/me/student-profile",
        headers=headers(token),
        json={
            "first_name": "  Euloge ",
            "last_name": "MABIALA",
            "height_cm": 181,
            "target_weight_kg": 82,
            "fitness_level": "intermediate",
            "goals": ["Régularité", "Régularité", "  Hydratation  "],
            "training_frequency": 4,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["first_name"] == "Euloge"
    assert updated.json()["goals"] == ["Régularité", "Hydratation"]

    assert (
        client.put(
            "/v1/me/coach-profile",
            headers=headers(token),
            json={"professional_title": "Coach"},
        ).status_code
        == 403
    )
    assert client.put("/v1/me", headers=headers(token), json={"role": "coach"}).status_code == 405


def test_registration_cannot_choose_role_and_coach_profile_requires_server_role(
    client: TestClient,
):
    injected = client.post(
        "/v1/auth/register",
        json={
            "email": "injected@example.com",
            "password": "correct-horse-battery-staple",
            "role": "coach",
        },
    )
    assert injected.status_code == 422

    token = register(client, "coach@example.com")
    with SessionLocal() as db:
        coach = assign_role(db, "coach@example.com", "coach")
        assert coach.coach_profile is not None

    me = client.get("/v1/me", headers=headers(token))
    assert me.status_code == 200
    assert me.json()["role"] == "coach"
    assert me.json()["student_profile"] is None

    updated = client.put(
        "/v1/me/coach-profile",
        headers=headers(token),
        json={
            "first_name": "Thibault",
            "professional_title": "Coach sportif",
            "specialties": ["Préparation physique"],
        },
    )
    assert updated.status_code == 200
    assert updated.json()["first_name"] == "Thibault"
    assert updated.json()["professional_title"] == "Coach sportif"


def test_profiles_are_isolated_between_users(client: TestClient):
    alice_token = register(client, "profile-alice@example.com")
    bob_token = register(client, "profile-bob@example.com")
    client.put(
        "/v1/me/student-profile",
        headers=headers(alice_token),
        json={"first_name": "Alice", "allergies": ["Information déclarée"]},
    )
    bob = client.get("/v1/me", headers=headers(bob_token))
    assert bob.status_code == 200
    assert bob.json()["student_profile"]["first_name"] is None
    assert bob.json()["student_profile"]["allergies"] == []


def test_coach_invitation_creation_hashing_and_revocation(client: TestClient):
    coach_token = register(client, "inviting-coach@example.com")
    student_token = register(client, "invited-student@example.com")
    with SessionLocal() as db:
        assign_role(db, "inviting-coach@example.com", "coach")

    assert (
        client.post(
            "/v1/coach/invitations",
            headers=headers(student_token),
            json={"invited_email": "other@example.com"},
        ).status_code
        == 403
    )
    created = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={
            "invited_email": "invited-student@example.com",
            "invited_first_name": "Alice",
            "invited_last_name": "Test",
            "expires_in_days": 7,
        },
    )
    assert created.status_code == 201
    invitation = created.json()
    assert invitation["token"] not in invitation["id"]
    assert invitation["url"].endswith(f"#invite={invitation['token']}")
    with SessionLocal() as db:
        stored = db.get(CoachInvitation, invitation["id"])
        assert stored is not None
        assert stored.token_hash == token_digest(invitation["token"])
        assert stored.token_hash != invitation["token"]

    listed = client.get(
        "/v1/coach/invitations", headers=headers(coach_token)
    )
    assert listed.status_code == 200
    assert "token" not in listed.json()[0]
    duplicate = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "invited-student@example.com"},
    )
    assert duplicate.status_code == 409

    revoked = client.post(
        f"/v1/coach/invitations/{invitation['id']}/revoke",
        headers=headers(coach_token),
    )
    assert revoked.status_code == 200
    assert revoked.json()["status"] == "revoked"
    unavailable = client.post(
        "/v1/invitations/resolve",
        headers=headers(student_token),
        json={"token": invitation["token"]},
    )
    assert unavailable.status_code == 404
    assert unavailable.json()["detail"] == "Invitation indisponible"


def test_invitation_expiration_email_binding_and_decline(client: TestClient):
    coach_token = register(client, "expiry-coach@example.com")
    invited_token = register(client, "expiry-student@example.com")
    other_token = register(client, "other-student@example.com")
    with SessionLocal() as db:
        assign_role(db, "expiry-coach@example.com", "coach")

    created = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "expiry-student@example.com"},
    ).json()
    mismatched = client.post(
        "/v1/invitations/resolve",
        headers=headers(other_token),
        json={"token": created["token"]},
    )
    assert mismatched.status_code == 404
    resolved = client.post(
        "/v1/invitations/resolve",
        headers=headers(invited_token),
        json={"token": created["token"]},
    )
    assert resolved.status_code == 200
    declined = client.post(
        "/v1/invitations/decline",
        headers=headers(invited_token),
        json={"token": created["token"]},
    )
    assert declined.status_code == 200
    assert declined.json()["status"] == "declined"
    assert (
        client.post(
            "/v1/invitations/accept",
            headers=headers(invited_token),
            json={"token": created["token"], "permissions": {}},
        ).status_code
        == 404
    )

    expiring = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "expiry-student@example.com"},
    ).json()
    with SessionLocal() as db:
        stored = db.get(CoachInvitation, expiring["id"])
        assert stored is not None
        stored.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    expired = client.post(
        "/v1/invitations/accept",
        headers=headers(invited_token),
        json={"token": expiring["token"], "permissions": {}},
    )
    assert expired.status_code == 404


def test_relationship_permissions_isolation_replay_and_revocation(
    client: TestClient,
):
    coach_token = register(client, "relationship-coach@example.com")
    unrelated_coach_token = register(client, "unrelated-coach@example.com")
    student_token = register(client, "relationship-student@example.com")
    other_student_token = register(client, "unrelated-student@example.com")
    with SessionLocal() as db:
        assign_role(db, "relationship-coach@example.com", "coach")
        assign_role(db, "unrelated-coach@example.com", "coach")

    food = client.post(
        "/v1/entries",
        headers=headers(student_token, "relationship-food-0001"),
        json=food_payload(),
    )
    assert food.status_code == 201
    sleep_payload = {
        "date": "2026-07-26",
        "category": "sleep",
        "title": "Sommeil : 8 h",
        "source": "J’ai dormi huit heures",
        "values": {"hours": 8},
        "estimated": False,
        "confidence": "high",
    }
    assert (
        client.post(
            "/v1/entries",
            headers=headers(student_token, "relationship-sleep-0001"),
            json=sleep_payload,
        ).status_code
        == 201
    )

    created = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "relationship-student@example.com"},
    ).json()
    with SessionLocal() as db:
        student = db.scalar(
            select(CoachStudentRelationship).where(
                CoachStudentRelationship.student_id == "impossible"
            )
        )
        assert student is None

    student_me = client.get("/v1/me", headers=headers(student_token)).json()
    before_acceptance = client.get(
        f"/v1/coach/students/{student_me['id']}/days/2026-07-26",
        headers=headers(coach_token),
    )
    assert before_acceptance.status_code == 404

    accepted = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": created["token"],
            "permissions": {
                "can_view_nutrition": False,
                "can_view_sleep": True,
            },
        },
    )
    assert accepted.status_code == 200
    relationship = accepted.json()
    assert relationship["status"] == "accepted"
    assert relationship["permissions"]["can_view_sleep"] is True
    assert (
        client.post(
            "/v1/invitations/accept",
            headers=headers(student_token),
            json={"token": created["token"], "permissions": {}},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/v1/reports/2026-07-26/complete",
            headers=headers(student_token),
        ).status_code
        == 200
    )

    filtered = client.get(
        f"/v1/coach/students/{student_me['id']}/days/2026-07-26",
        headers=headers(coach_token),
    )
    assert filtered.status_code == 200
    assert [entry["category"] for entry in filtered.json()["entries"]] == ["sleep"]
    assert all("source" not in entry for entry in filtered.json()["entries"])
    assert filtered.json()["totals"]["calories_estimated"] == 0

    unrelated = client.get(
        f"/v1/coach/students/{student_me['id']}/days/2026-07-26",
        headers=headers(unrelated_coach_token),
    )
    assert unrelated.status_code == 404
    other_me = client.get("/v1/me", headers=headers(other_student_token)).json()
    changed_identifier = client.get(
        f"/v1/coach/students/{other_me['id']}/days/2026-07-26",
        headers=headers(coach_token),
    )
    assert changed_identifier.status_code == 404

    permissions = relationship["permissions"]
    permissions["can_view_nutrition"] = True
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(coach_token),
            json=permissions,
        ).status_code
        == 403
    )
    updated = client.put(
        f"/v1/student/relationships/{relationship['id']}/permissions",
        headers=headers(student_token),
        json=permissions,
    )
    assert updated.status_code == 200
    visible = client.get(
        f"/v1/coach/students/{student_me['id']}/days/2026-07-26",
        headers=headers(coach_token),
    )
    assert {entry["category"] for entry in visible.json()["entries"]} == {
        "food",
        "sleep",
    }
    assert visible.json()["totals"]["calories_estimated"] == 260
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(other_student_token),
            json=permissions,
        ).status_code
        == 404
    )

    revoked = client.post(
        f"/v1/student/relationships/{relationship['id']}/revoke",
        headers=headers(student_token),
    )
    assert revoked.status_code == 200
    assert revoked.json()["status"] == "revoked"
    assert (
        client.get(
            f"/v1/coach/students/{student_me['id']}/days/2026-07-26",
            headers=headers(coach_token),
        ).status_code
        == 404
    )

    reactivation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "relationship-student@example.com"},
    ).json()
    reaccepted = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": reactivation["token"],
            "permissions": {"can_view_sleep": True},
        },
    )
    assert reaccepted.status_code == 200
    coach_revoked = client.post(
        f"/v1/coach/relationships/{relationship['id']}/revoke",
        headers=headers(coach_token),
    )
    assert coach_revoked.status_code == 200
    assert coach_revoked.json()["status"] == "revoked"


def test_report_completion_notifications_review_and_reopen_are_idempotent(
    client: TestClient,
):
    coach_token = register(client, "report-coach@example.com")
    unrelated_coach_token = register(client, "report-unrelated@example.com")
    student_token = register(client, "report-student@example.com")
    with SessionLocal() as db:
        assign_role(db, "report-coach@example.com", "coach")
        assign_role(db, "report-unrelated@example.com", "coach")

    invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "report-student@example.com"},
    ).json()
    student_notifications = client.get(
        "/v1/notifications", headers=headers(student_token)
    ).json()
    assert [item["type"] for item in student_notifications] == [
        "coach_invitation_received"
    ]
    accepted = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": invitation["token"],
            "permissions": {"can_view_nutrition": True},
        },
    )
    assert accepted.status_code == 200
    student_id = accepted.json()["student_id"]

    created = client.post(
        "/v1/entries",
        headers=headers(student_token, "report-complete-food-01"),
        json={
            **food_payload(),
            "source": "Information de santé qui ne doit pas être notifiée",
        },
    )
    assert created.status_code == 201
    first = client.post(
        "/v1/reports/2026-07-26/complete",
        headers=headers(student_token),
    )
    second = client.post(
        "/v1/reports/2026-07-26/complete",
        headers=headers(student_token),
    )
    assert first.status_code == second.status_code == 200
    assert first.json()["status"] == "completed"
    assert first.json()["completed_at"] == second.json()["completed_at"]

    coach_notifications = client.get(
        "/v1/notifications", headers=headers(coach_token)
    ).json()
    completed_notifications = [
        item
        for item in coach_notifications
        if item["type"] == "student_report_completed"
    ]
    assert len(completed_notifications) == 1
    assert "Information de santé" not in json.dumps(
        completed_notifications, ensure_ascii=False
    )
    assert (
        client.get(
            "/v1/notifications", headers=headers(unrelated_coach_token)
        ).json()
        == []
    )
    notification_id = completed_notifications[0]["id"]
    assert (
        client.post(
            f"/v1/notifications/{notification_id}/read",
            headers=headers(unrelated_coach_token),
        ).status_code
        == 404
    )
    marked = client.post(
        f"/v1/notifications/{notification_id}/read",
        headers=headers(coach_token),
    )
    assert marked.status_code == 200
    assert marked.json()["read_at"] is not None

    reviewed = client.post(
        f"/v1/coach/students/{student_id}/reports/2026-07-26/review",
        headers=headers(coach_token),
    )
    reviewed_again = client.post(
        f"/v1/coach/students/{student_id}/reports/2026-07-26/review",
        headers=headers(coach_token),
    )
    assert reviewed.status_code == reviewed_again.status_code == 200
    assert reviewed.json()["status"] == "reviewed"
    assert reviewed.json()["reviewed_at"] == reviewed_again.json()["reviewed_at"]
    assert reviewed.json()["reviewed_by"] is not None
    assert (
        client.post(
            f"/v1/coach/students/{student_id}/reports/2026-07-26/review",
            headers=headers(unrelated_coach_token),
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/v1/coach/students/{student_id}/reports/2026-07-26/review",
            headers=headers(student_token),
        ).status_code
        == 403
    )
    reviewed_notifications = [
        item
        for item in client.get(
            "/v1/notifications", headers=headers(student_token)
        ).json()
        if item["type"] == "coach_report_reviewed"
    ]
    assert len(reviewed_notifications) == 1

    reopened = client.post(
        "/v1/reports/2026-07-26/reopen",
        headers=headers(student_token),
    )
    reopened_again = client.post(
        "/v1/reports/2026-07-26/reopen",
        headers=headers(student_token),
    )
    assert reopened.status_code == reopened_again.status_code == 200
    assert reopened.json()["status"] == "reopened"
    assert reopened.json()["reviewed_at"] is None
    assert reopened.json()["reviewed_by"] is None
    assert reopened.json()["reopened_at"] == reopened_again.json()["reopened_at"]
    assert (
        client.post(
            f"/v1/coach/students/{student_id}/reports/2026-07-26/review",
            headers=headers(coach_token),
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/v1/entries",
            headers=headers(student_token, "report-reopened-food-02"),
            json={**food_payload(), "title": "Deuxième repas"},
        ).status_code
        == 201
    )
    recompleted = client.post(
        "/v1/reports/2026-07-26/complete",
        headers=headers(student_token),
    )
    assert recompleted.status_code == 200
    assert recompleted.json()["status"] == "completed"
    refreshed_notifications = [
        item
        for item in client.get(
            "/v1/notifications", headers=headers(coach_token)
        ).json()
        if item["type"] == "student_report_completed"
    ]
    assert len(refreshed_notifications) == 1
    assert refreshed_notifications[0]["read_at"] is None
    with SessionLocal() as db:
        assert (
            len(
                db.scalars(
                    select(Notification).where(
                        Notification.type == "student_report_completed"
                    )
                ).all()
            )
            == 1
        )


def test_report_review_requires_permission_completion_and_active_relationship(
    client: TestClient,
):
    coach_token = register(client, "guard-coach@example.com")
    student_token = register(client, "guard-student@example.com")
    with SessionLocal() as db:
        assign_role(db, "guard-coach@example.com", "coach")

    invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "guard-student@example.com"},
    ).json()
    relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": invitation["token"],
            "permissions": {"can_view_progress_photos": True},
        },
    ).json()
    student_id = relationship["student_id"]
    assert (
        client.post(
            "/v1/entries",
            headers=headers(student_token, "report-guard-food-001"),
            json=food_payload(),
        ).status_code
        == 201
    )
    review_url = (
        f"/v1/coach/students/{student_id}/reports/2026-07-26/review"
    )
    assert (
        client.post(review_url, headers=headers(coach_token)).status_code == 404
    )

    permissions = relationship["permissions"]
    permissions["can_view_nutrition"] = True
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(student_token),
            json=permissions,
        ).status_code
        == 200
    )
    assert (
        client.post(review_url, headers=headers(coach_token)).status_code == 409
    )
    assert (
        client.post(
            "/v1/reports/2026-07-26/complete",
            headers=headers(student_token),
        ).status_code
        == 200
    )
    revoked = client.post(
        f"/v1/student/relationships/{relationship['id']}/revoke",
        headers=headers(student_token),
    )
    assert revoked.status_code == 200
    assert client.post(review_url, headers=headers(coach_token)).status_code == 404


def test_coach_dashboard_filters_students_reports_and_health_metrics(
    client: TestClient,
):
    coach_token = register(client, "dashboard-coach@example.com")
    unrelated_coach_token = register(client, "dashboard-other-coach@example.com")
    student_token = register(client, "dashboard-student@example.com")
    hidden_student_token = register(client, "dashboard-hidden@example.com")
    with SessionLocal() as db:
        assign_role(db, "dashboard-coach@example.com", "coach")
        assign_role(db, "dashboard-other-coach@example.com", "coach")
    dashboard_date = date.today().isoformat()

    first_invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "dashboard-student@example.com"},
    ).json()
    first_relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": first_invitation["token"],
            "permissions": {
                "can_view_activity": True,
                "can_view_sleep": True,
                "can_view_nutrition": False,
                "can_view_weight": False,
            },
        },
    ).json()
    hidden_invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "dashboard-hidden@example.com"},
    ).json()
    hidden_relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(hidden_student_token),
        json={"token": hidden_invitation["token"], "permissions": {}},
    )
    assert hidden_relationship.status_code == 200
    pending_invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "dashboard-pending@example.com"},
    )
    assert pending_invitation.status_code == 201

    entries = [
        (
            student_token,
            "dashboard-food-entry-01",
            {
                **food_payload(),
                "date": dashboard_date,
                "title": "Repas strictement privé",
                "source": "Secret nutritionnel du dashboard",
            },
        ),
        (
            student_token,
            "dashboard-sleep-entry-1",
            {
                "date": dashboard_date,
                "category": "sleep",
                "title": "Sommeil : 8 h",
                "source": "Huit heures déclarées",
                "values": {"hours": 8},
                "estimated": False,
                "confidence": "high",
            },
        ),
        (
            student_token,
            "dashboard-activity-001",
            {
                "date": dashboard_date,
                "category": "activity",
                "title": "Course : 45 minutes",
                "source": "Course déclarée",
                "values": {"minutes": 45},
                "estimated": False,
                "confidence": "high",
            },
        ),
        (
            student_token,
            "dashboard-weight-entry1",
            {
                "date": dashboard_date,
                "category": "weight",
                "title": "Poids privé : 74 kg",
                "source": "Poids déclaré",
                "values": {"kg": 74},
                "estimated": False,
                "confidence": "high",
            },
        ),
        (
            hidden_student_token,
            "dashboard-hidden-food01",
            {
                **food_payload(),
                "date": dashboard_date,
                "title": "Donnée élève sans permission",
                "source": "Ne doit jamais apparaître",
            },
        ),
    ]
    for token, key, payload in entries:
        assert (
            client.post(
                "/v1/entries",
                headers=headers(token, key),
                json=payload,
            ).status_code
            == 201
        )
    assert (
        client.get(
            f"/v1/coach/students/{first_relationship['student_id']}"
            f"/days/{dashboard_date}",
            headers=headers(coach_token),
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/v1/reports/{dashboard_date}/complete",
            headers=headers(student_token),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/v1/reports/{dashboard_date}/complete",
            headers=headers(hidden_student_token),
        ).status_code
        == 200
    )

    dashboard = client.get(
        "/v1/coach/dashboard", headers=headers(coach_token)
    )
    assert dashboard.status_code == 200
    body = dashboard.json()
    assert body["summary"]["total_students"] == 2
    assert body["summary"]["active_students_7"] == 1
    assert body["summary"]["pending_invitations"] == 1
    assert body["summary"]["completed_reports_7"] == 1
    assert body["summary"]["unreviewed_reports"] == 1
    assert body["summary"]["unread_notifications"] >= 1
    assert len(body["recent_reports"]) == 1
    assert body["recent_reports"][0]["student_id"] == first_relationship["student_id"]

    cards = {card["student_id"]: card for card in body["students"]}
    visible_card = cards[first_relationship["student_id"]]
    assert visible_card["authorized_categories"] == ["activity", "sleep"]
    assert visible_card["completed_days_7"] == 1
    assert visible_card["has_completed_report_today"] is True
    assert visible_card["average_sleep_hours_7"] == 8
    assert visible_card["latest_activity"]["title"] == "Course : 45 minutes"
    assert visible_card["last_weight"] is None
    hidden_card = cards[hidden_relationship.json()["student_id"]]
    assert hidden_card["can_view_reports"] is False
    assert hidden_card["last_report"] is None
    assert hidden_card["completed_days_7"] is None
    encoded = json.dumps(body, ensure_ascii=False)
    assert "Secret nutritionnel du dashboard" not in encoded
    assert "Repas strictement privé" not in encoded
    assert "Poids privé" not in encoded
    assert "Donnée élève sans permission" not in encoded

    updated_permissions = first_relationship["permissions"]
    updated_permissions["can_view_weight"] = True
    assert (
        client.put(
            f"/v1/student/relationships/{first_relationship['id']}/permissions",
            headers=headers(student_token),
            json=updated_permissions,
        ).status_code
        == 200
    )
    updated_dashboard = client.get(
        "/v1/coach/dashboard", headers=headers(coach_token)
    ).json()
    updated_card = next(
        card
        for card in updated_dashboard["students"]
        if card["student_id"] == first_relationship["student_id"]
    )
    assert updated_card["last_weight"]["kg"] == 74
    assert updated_card["last_weight"]["date"] == dashboard_date

    completion_notifications = [
        item
        for item in client.get(
            "/v1/notifications", headers=headers(coach_token)
        ).json()
        if item["type"] == "student_report_completed"
    ]
    assert len(completion_notifications) == 1
    assert (
        client.get(
            "/v1/coach/dashboard", headers=headers(student_token)
        ).status_code
        == 403
    )
    unrelated_dashboard = client.get(
        "/v1/coach/dashboard", headers=headers(unrelated_coach_token)
    )
    assert unrelated_dashboard.status_code == 200
    assert unrelated_dashboard.json()["summary"]["total_students"] == 0
    assert unrelated_dashboard.json()["students"] == []

    reviewed = client.post(
        f"/v1/coach/students/{first_relationship['student_id']}"
        f"/reports/{dashboard_date}/review",
        headers=headers(coach_token),
    )
    assert reviewed.status_code == 200
    assert (
        client.get(
            "/v1/coach/dashboard", headers=headers(coach_token)
        ).json()["summary"]["unreviewed_reports"]
        == 0
    )
    revoked = client.post(
        f"/v1/student/relationships/{first_relationship['id']}/revoke",
        headers=headers(student_token),
    )
    assert revoked.status_code == 200
    after_revoke = client.get(
        "/v1/coach/dashboard", headers=headers(coach_token)
    ).json()
    assert after_revoke["summary"]["total_students"] == 1
    assert after_revoke["recent_reports"] == []


def test_goal_assignment_task_completion_progress_and_isolation(
    client: TestClient,
):
    coach_token = register(client, "goals-coach@example.com")
    other_coach_token = register(client, "goals-other-coach@example.com")
    student_token = register(client, "goals-student@example.com")
    other_student_token = register(client, "goals-other-student@example.com")
    with SessionLocal() as db:
        assign_role(db, "goals-coach@example.com", "coach")
        assign_role(db, "goals-other-coach@example.com", "coach")

    invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "goals-student@example.com"},
    ).json()
    relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": invitation["token"],
            "permissions": {"can_assign_goals": True},
        },
    ).json()
    today = date.today().isoformat()
    created = client.post(
        "/v1/goals",
        headers=headers(coach_token),
        json={
            "student_id": relationship["student_id"],
            "title": "Régularité du journal",
            "description": "Compléter une action descriptive.",
            "start_date": today,
            "target_date": today,
            "priority": "high",
            "tasks": [
                {
                    "title": "Valider la tâche du jour",
                    "frequency": "daily",
                    "target_value": 1,
                    "unit": "validation",
                }
            ],
        },
    )
    assert created.status_code == 201
    goal = created.json()
    assert goal["progress_percent"] == 0
    assert goal["tasks"][0]["start_date"] == today
    task_id = goal["tasks"][0]["id"]

    student_goals = client.get(
        "/v1/goals", headers=headers(student_token)
    )
    assert student_goals.status_code == 200
    assert [item["id"] for item in student_goals.json()] == [goal["id"]]
    assert (
        client.get("/v1/goals", headers=headers(other_student_token)).json()
        == []
    )
    assert (
        client.get("/v1/goals", headers=headers(other_coach_token)).json()
        == []
    )
    assert (
        client.patch(
            f"/v1/goals/{goal['id']}",
            headers=headers(other_coach_token),
            json={"title": "Objectif détourné"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/v1/goals",
            headers=headers(student_token),
            json={
                "student_id": relationship["student_id"],
                "title": "Interdit",
                "start_date": today,
            },
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/v1/tasks/{task_id}/complete",
            headers=headers(other_student_token),
            json={},
        ).status_code
        == 404
    )

    first_completion = client.post(
        f"/v1/tasks/{task_id}/complete",
        headers=headers(student_token),
        json={"completion_date": today, "value": 1},
    )
    repeated_completion = client.post(
        f"/v1/tasks/{task_id}/complete",
        headers=headers(student_token),
        json={"completion_date": today, "value": 99},
    )
    assert first_completion.status_code == 200
    assert repeated_completion.status_code == 200
    assert repeated_completion.json()["id"] == first_completion.json()["id"]
    refreshed = client.get(
        "/v1/goals", headers=headers(student_token)
    ).json()[0]
    assert refreshed["progress_percent"] == 100
    assert refreshed["tasks"][0]["completion_count"] == 1
    assert refreshed["tasks"][0]["completed_today"] is True

    student_notifications = client.get(
        "/v1/notifications", headers=headers(student_token)
    ).json()
    assert len(
        [item for item in student_notifications if item["type"] == "goal_assigned"]
    ) == 1
    coach_notifications = client.get(
        "/v1/notifications", headers=headers(coach_token)
    ).json()
    assert len(
        [item for item in coach_notifications if item["type"] == "task_completed"]
    ) == 1
    assert "Régularité" not in json.dumps(
        student_notifications + coach_notifications, ensure_ascii=False
    )

    permissions = relationship["permissions"]
    permissions["can_assign_goals"] = False
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(student_token),
            json=permissions,
        ).status_code
        == 200
    )
    assert client.get(
        "/v1/goals", headers=headers(coach_token)
    ).json() == []
    assert (
        client.patch(
            f"/v1/goals/{goal['id']}",
            headers=headers(coach_token),
            json={"status": "completed"},
        ).status_code
        == 404
    )


def test_report_comments_permissions_notifications_and_soft_delete(
    client: TestClient,
):
    coach_token = register(client, "comments-coach@example.com")
    other_coach_token = register(client, "comments-other-coach@example.com")
    student_token = register(client, "comments-student@example.com")
    other_student_token = register(client, "comments-other-student@example.com")
    with SessionLocal() as db:
        assign_role(db, "comments-coach@example.com", "coach")
        assign_role(db, "comments-other-coach@example.com", "coach")

    invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "comments-student@example.com"},
    ).json()
    relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": invitation["token"],
            "permissions": {
                "can_view_notes": True,
                "can_comment": True,
            },
        },
    ).json()
    report_date = date.today().isoformat()
    assert (
        client.post(
            "/v1/entries",
            headers=headers(student_token, "comment-note-entry-1"),
            json={
                "date": report_date,
                "category": "note",
                "title": "Note du rapport",
                "source": "Une note personnelle",
                "values": {},
                "estimated": False,
                "confidence": "high",
            },
        ).status_code
        == 201
    )
    own_report = client.get(
        f"/v1/days/{report_date}", headers=headers(student_token)
    ).json()
    assert (
        client.post(
            f"/v1/reports/{own_report['id']}/comments",
            headers=headers(coach_token),
            json={"body": "Commentaire sur un brouillon"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/v1/reports/{report_date}/complete",
            headers=headers(student_token),
        ).status_code
        == 200
    )
    authorized_report = client.get(
        f"/v1/coach/students/{relationship['student_id']}"
        f"/days/{report_date}",
        headers=headers(coach_token),
    )
    assert authorized_report.status_code == 200
    assert authorized_report.json()["id"] == own_report["id"]

    created = client.post(
        f"/v1/reports/{own_report['id']}/comments",
        headers=headers(coach_token),
        json={"body": "Belle régularité sur ce rapport.", "entry_id": authorized_report.json()["entries"][0]["id"]},
    )
    assert created.status_code == 201
    comment = created.json()
    assert comment["entry_id"] == own_report["entries"][0]["id"]
    assert (
        client.post(
            f"/v1/reports/{own_report['id']}/comments",
            headers=headers(other_coach_token),
            json={"body": "Accès interdit"},
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/v1/reports/{own_report['id']}/comments",
            headers=headers(other_student_token),
        ).status_code
        == 404
    )
    assert [
        item["id"]
        for item in client.get(
            f"/v1/reports/{own_report['id']}/comments",
            headers=headers(student_token),
        ).json()
    ] == [comment["id"]]

    updated = client.patch(
        f"/v1/comments/{comment['id']}",
        headers=headers(coach_token),
        json={"body": "Belle régularité, continue ainsi."},
    )
    assert updated.status_code == 200
    assert updated.json()["edited_at"] is not None
    notifications = client.get(
        "/v1/notifications", headers=headers(student_token)
    ).json()
    comment_notifications = [
        item for item in notifications if item["type"] == "coach_comment_added"
    ]
    assert len(comment_notifications) == 1
    assert "régularité" not in json.dumps(
        comment_notifications, ensure_ascii=False
    ).lower()

    reply_url = f"/v1/comments/{comment['id']}/replies"
    assert client.post(reply_url, headers=headers(other_student_token), json={"body": "Bonjour"}).status_code == 404
    reply = client.post(reply_url, headers=headers(student_token), json={"body": "Merci pour le retour."})
    assert reply.status_code == 201
    assert reply.json()["reply_to"] == comment["id"]
    assert client.patch(f"/v1/comments/{reply.json()['id']}", headers=headers(coach_token),
                        json={"body": "Modification refusée."}).status_code == 404
    permissions = relationship["permissions"]
    permissions.update(can_view_notes=False, can_view_weight=True)
    permissions_url = f"/v1/student/relationships/{relationship['id']}/permissions"
    assert client.put(permissions_url, headers=headers(student_token), json=permissions).status_code == 200
    assert client.get(f"/v1/reports/{own_report['id']}/comments", headers=headers(coach_token)).json() == []
    assert client.post(f"/v1/reports/{own_report['id']}/comments", headers=headers(coach_token),
                       json={"body": "Retour", "entry_id": comment["entry_id"]}).status_code == 404
    permissions.update(can_view_notes=True, can_view_weight=False)
    permissions["can_comment"] = False
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(student_token),
            json=permissions,
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/v1/comments/{comment['id']}",
            headers=headers(coach_token),
            json={"body": "Modification interdite"},
        ).status_code
        == 404
    )
    permissions["can_comment"] = True
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(student_token),
            json=permissions,
        ).status_code
        == 200
    )
    assert (
        client.delete(
            f"/v1/comments/{comment['id']}",
            headers=headers(coach_token),
        ).status_code
        == 204
    )
    assert (
        client.get(
            f"/v1/reports/{own_report['id']}/comments",
            headers=headers(student_token),
        ).json()
        == []
    )


def test_entry_idempotency_and_totals(client: TestClient):
    token = register(client, "alice@example.com")
    first = client.post(
        "/v1/entries", json=food_payload(), headers=headers(token, "meal-key-00000001")
    )
    second = client.post(
        "/v1/entries", json=food_payload(), headers=headers(token, "meal-key-00000001")
    )
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] == second.json()["id"]
    day = client.get("/v1/days/2026-07-26", headers=headers(token))
    assert day.status_code == 200
    assert len(day.json()["entries"]) == 1
    assert day.json()["totals"]["calories_estimated"] == 260
    with SessionLocal() as db:
        audit_event = db.scalar(select(AuditEvent).where(AuditEvent.action == "create"))
        assert audit_event is not None
        assert set(audit_event.after or {}) <= {
            "id",
            "category",
            "estimated",
            "confidence",
        }
        assert "source" not in (audit_event.after or {})
        assert "values" not in (audit_event.after or {})


def test_idempotency_key_rejects_different_payload(client: TestClient):
    token = register(client, "alice@example.com")
    client.post(
        "/v1/entries", json=food_payload(), headers=headers(token, "same-key-00000001")
    )
    changed = food_payload()
    changed["title"] = "Autre contenu"
    response = client.post(
        "/v1/entries", json=changed, headers=headers(token, "same-key-00000001")
    )
    assert response.status_code == 409


def test_rejects_invalid_category_and_negative_nutrition(client: TestClient):
    token = register(client, "alice@example.com")
    invalid_category = {**food_payload(), "category": "medical-diagnosis"}
    assert (
        client.post(
            "/v1/entries",
            json=invalid_category,
            headers=headers(token, "invalid-category-01"),
        ).status_code
        == 422
    )
    invalid_value = food_payload()
    invalid_value["values"] = {"calories": -10}
    assert (
        client.post(
            "/v1/entries",
            json=invalid_value,
            headers=headers(token, "invalid-nutrition-1"),
        ).status_code
        == 422
    )


def test_user_cannot_read_or_edit_another_users_data(client: TestClient):
    alice = register(client, "alice@example.com")
    bob = register(client, "bob@example.com")
    created = client.post(
        "/v1/entries", json=food_payload(), headers=headers(alice, "alice-meal-000001")
    )
    entry_id = created.json()["id"]
    assert client.get("/v1/days/2026-07-26", headers=headers(bob)).status_code == 404
    assert (
        client.patch(
            f"/v1/entries/{entry_id}", json={"title": "Intrusion"}, headers=headers(bob)
        ).status_code
        == 404
    )
    assert (
        client.delete(f"/v1/entries/{entry_id}", headers=headers(bob)).status_code
        == 404
    )


def test_closed_day_blocks_writes_until_reopened(client: TestClient):
    token = register(client, "alice@example.com")
    client.post(
        "/v1/entries", json=food_payload(), headers=headers(token, "closed-meal-00001")
    )
    closed = client.put(
        "/v1/days/2026-07-26/status", json={"status": "closed"}, headers=headers(token)
    )
    assert closed.status_code == 200
    blocked = client.post(
        "/v1/entries",
        json={**food_payload(), "title": "Deuxième"},
        headers=headers(token, "closed-meal-00002"),
    )
    assert blocked.status_code == 409
    reopened = client.put(
        "/v1/days/2026-07-26/status", json={"status": "open"}, headers=headers(token)
    )
    assert reopened.json()["status"] == "reopened"


def test_delete_account_removes_access(client: TestClient):
    token = register(client, "alice@example.com")
    assert client.delete("/v1/account", headers=headers(token)).status_code == 204
    assert client.get("/v1/days", headers=headers(token)).status_code == 401


class FakeOpenFoodFacts:
    def __init__(self):
        self.product_calls = 0
        self.search_calls = 0
        self.unavailable = False

    @staticmethod
    def raw_product(code: str = "3017624010701") -> dict:
        return {
            "code": code,
            "product_name": "Pâte à tartiner",
            "brands": "Marque test",
            "quantity": "400 g",
            "nutrition_grades": "d",
            "image_front_small_url": "https://images.example.invalid/product.jpg",
            "nutriments": {
                "energy-kcal_100g": 500,
                "proteins_100g": 6,
                "carbohydrates_100g": 60,
                "fat_100g": 28,
                "fiber_100g": 4,
                "sodium_100g": 0.2,
            },
        }

    def product(self, code: str):
        self.product_calls += 1
        if self.unavailable:
            raise OpenFoodFactsUnavailable
        if code == "0000000000000":
            return None
        return self.raw_product(code)

    def search(self, query: str, page_size: int = 10):
        self.search_calls += 1
        if self.unavailable:
            raise OpenFoodFactsUnavailable
        return [self.raw_product()]


def test_barcode_lookup_uses_cache_and_portion_is_deterministic(client: TestClient):
    token = register(client, "alice@example.com")
    fake = FakeOpenFoodFacts()
    app.dependency_overrides[get_open_food_facts_client] = lambda: fake
    first = client.get("/v1/foods/barcode/3017624010701", headers=headers(token))
    second = client.get("/v1/foods/barcode/3017624010701", headers=headers(token))
    assert first.status_code == second.status_code == 200
    assert fake.product_calls == 1
    portion = client.post(
        "/v1/foods/3017624010701/portion", json={"grams": 250}, headers=headers(token)
    )
    assert portion.status_code == 200
    assert portion.json()["calories_estimated"] == 1250
    assert portion.json()["sodium_mg"] == 500
    assert portion.json()["calcium_mg"] is None
    assert portion.json()["protein_g"] == 15


def test_unknown_barcode_is_not_an_application_error(client: TestClient):
    token = register(client, "alice@example.com")
    fake = FakeOpenFoodFacts()
    app.dependency_overrides[get_open_food_facts_client] = lambda: fake
    response = client.get("/v1/foods/barcode/0000000000000", headers=headers(token))
    assert response.status_code == 404
    assert "Produit inconnu" in response.json()["detail"]


def test_expired_product_cache_is_used_during_provider_outage(client: TestClient):
    token = register(client, "alice@example.com")
    fake = FakeOpenFoodFacts()
    app.dependency_overrides[get_open_food_facts_client] = lambda: fake

    initial = client.get("/v1/foods/barcode/3017624010701", headers=headers(token))
    assert initial.status_code == 200

    with SessionLocal() as db:
        cached = db.get(ProductCache, "3017624010701")
        assert cached is not None
        cached.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()

    fake.unavailable = True
    fallback = client.get("/v1/foods/barcode/3017624010701", headers=headers(token))
    assert fallback.status_code == 200
    assert fallback.json()["stale"] is True
    assert fallback.json()["product_name"] == initial.json()["product_name"]


def test_explicit_search_is_cached(client: TestClient):
    token = register(client, "alice@example.com")
    fake = FakeOpenFoodFacts()
    app.dependency_overrides[get_open_food_facts_client] = lambda: fake
    first = client.get("/v1/foods/search?q=pate%20tartiner", headers=headers(token))
    second = client.get("/v1/foods/search?q=pate%20tartiner", headers=headers(token))
    assert first.status_code == second.status_code == 200
    assert first.json()["cached"] is False
    assert second.json()["cached"] is True
    assert fake.search_calls == 1


def test_favorite_foods_are_reusable_and_isolated_by_user(client: TestClient):
    alice = register(client, "alice@example.com")
    bob = register(client, "bob@example.com")
    fake = FakeOpenFoodFacts()
    app.dependency_overrides[get_open_food_facts_client] = lambda: fake

    saved = client.put(
        "/v1/foods/favorites/3017624010701",
        json={"default_grams": 35},
        headers=headers(alice),
    )
    assert saved.status_code == 200
    assert saved.json()["default_grams"] == 35
    assert saved.json()["product_name"] == "Pâte à tartiner"

    alice_favorites = client.get("/v1/foods/favorites", headers=headers(alice)).json()
    bob_favorites = client.get("/v1/foods/favorites", headers=headers(bob)).json()
    assert len(alice_favorites) == 1
    assert bob_favorites == []

    updated = client.put(
        "/v1/foods/favorites/3017624010701",
        json={"default_grams": 50},
        headers=headers(alice),
    )
    assert updated.json()["default_grams"] == 50
    assert fake.product_calls == 1

    removed = client.delete("/v1/foods/favorites/3017624010701", headers=headers(alice))
    assert removed.status_code == 204
    assert client.get("/v1/foods/favorites", headers=headers(alice)).json() == []


def test_recipe_crud_portions_and_user_isolation(client: TestClient):
    alice = register(client, "alice@example.com")
    bob = register(client, "bob@example.com")
    fake = FakeOpenFoodFacts()
    app.dependency_overrides[get_open_food_facts_client] = lambda: fake
    payload = {
        "name": "Dessert test",
        "servings": 4,
        "ingredients": [
            {"product_code": "3017624010701", "grams": 200},
            {"product_code": "12345678", "grams": 100},
        ],
    }

    created = client.post("/v1/recipes", json=payload, headers=headers(alice))
    assert created.status_code == 201
    recipe = created.json()
    assert recipe["nutrition_total"]["calories_estimated"] == 1500
    assert recipe["nutrition_per_serving"]["calories_estimated"] == 375
    assert recipe["confidence"] == "medium"
    recipe_id = recipe["id"]

    assert len(client.get("/v1/recipes", headers=headers(alice)).json()) == 1
    assert (
        client.get(f"/v1/recipes/{recipe_id}", headers=headers(bob)).status_code == 404
    )
    assert client.get("/v1/recipes", headers=headers(bob)).json() == []

    portion = client.post(
        f"/v1/recipes/{recipe_id}/portion",
        json={"servings": 1.5},
        headers=headers(alice),
    )
    assert portion.status_code == 200
    assert portion.json()["calories_estimated"] == 562.5
    assert portion.json()["protein_g"] == 6.8

    updated = client.put(
        f"/v1/recipes/{recipe_id}",
        json={
            "name": "Petite recette",
            "servings": 2,
            "ingredients": [{"product_code": "3017624010701", "grams": 100}],
        },
        headers=headers(alice),
    )
    assert updated.status_code == 200
    assert updated.json()["nutrition_per_serving"]["calories_estimated"] == 250

    duplicate = client.post(
        "/v1/recipes",
        json={
            **payload,
            "ingredients": [
                {"product_code": "3017624010701", "grams": 100},
                {"product_code": "3017624010701", "grams": 50},
            ],
        },
        headers=headers(alice),
    )
    assert duplicate.status_code == 422

    assert (
        client.delete(f"/v1/recipes/{recipe_id}", headers=headers(bob)).status_code
        == 404
    )
    assert (
        client.delete(f"/v1/recipes/{recipe_id}", headers=headers(alice)).status_code
        == 204
    )


def test_agent_endpoint_requires_auth_and_falls_back_safely(client: TestClient):
    payload = {
        "text": "J’ai dormi 7 h et bu 500 ml d’eau",
        "date": "2026-07-26",
        "timezone": "Europe/Paris",
    }
    assert client.post("/v1/agent/extract", json=payload).status_code == 401

    token = register(client, "agent@example.com")
    response = client.post(
        "/v1/agent/extract", json=payload, headers=headers(token)
    )
    assert response.status_code == 200
    result = response.json()
    assert result["provider"] == "deterministic"
    assert result["fallback_reason"] == "ai_api_key_missing"
    assert {entry["category"] for entry in result["entries"]} == {
        "sleep",
        "hydration",
    }
    assert all(entry["source"] == payload["text"] for entry in result["entries"])


def test_agent_does_not_invent_food_quantity_and_preserves_safety_message(
    client: TestClient,
):
    token = register(client, "safety@example.com")
    response = client.post(
        "/v1/agent/extract",
        json={
            "text": "J’ai mangé une pomme puis j’ai une douleur thoracique",
            "date": "2026-07-26",
        },
        headers=headers(token),
    )
    assert response.status_code == 200
    result = response.json()
    food = next(entry for entry in result["entries"] if entry["category"] == "food")
    assert food["values"]["grams"] is None
    assert result["uncertainties"]
    assert "professionnel de santé" in result["safety_message"]
    assert any(entry["category"] == "symptom" for entry in result["entries"])


def test_openai_responses_call_uses_strict_schema_and_validates_output():
    captured: dict = {}
    model_result = {
        "entries": [
            {
                "category": "sleep",
                "title": "Sommeil : 8 h",
                "source": "source modifiée par le modèle",
                "values": {
                    "grams": None,
                    "calories": None,
                    "protein": None,
                    "carbs": None,
                    "fat": None,
                    "ml": None,
                    "hours": 8,
                    "minutes": None,
                    "kg": None,
                    "distance_km": None,
                    "score": None,
                    "notes": None,
                },
                "estimated": False,
                "confidence": "high",
                "uncertainty": None,
            }
        ]
    }

    def handler(request: httpx.Request) -> httpx.Response:
        captured["authorization"] = request.headers["Authorization"]
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "output": [
                    {
                        "type": "message",
                        "content": [
                            {
                                "type": "output_text",
                                "text": json.dumps(model_result),
                            }
                        ],
                    }
                ]
            },
        )

    settings = Settings(
        token_secret="test-secret-that-is-long-enough-for-settings",
        openai_api_key="test-api-key",
        openai_model="gpt-5.6",
    )
    with httpx.Client(transport=httpx.MockTransport(handler)) as http_client:
        result = AgentExtractor(settings, http_client).extract(
            AgentExtractRequest(
                text="J’ai dormi 8 h",
                date="2026-07-26",
                timezone="Europe/Paris",
            )
        )

    assert result.provider == "openai"
    assert result.entries[0].values["hours"] == 8
    assert result.entries[0].source == "J’ai dormi 8 h"
    assert captured["authorization"] == "Bearer test-api-key"
    assert captured["body"]["store"] is False
    output_format = captured["body"]["text"]["format"]
    assert output_format["type"] == "json_schema"
    assert output_format["strict"] is True
    assert output_format["schema"]["additionalProperties"] is False


def test_deepseek_v4_pro_call_uses_forced_strict_tool_and_validates_output():
    captured: dict = {}
    model_result = {
        "entries": [
            {
                "category": "hydration",
                "title": "Eau : 750 ml",
                "source": "source modifiée par le modèle",
                "values": {
                    "grams": None,
                    "calories": None,
                    "protein": None,
                    "carbs": None,
                    "fat": None,
                    "ml": 750,
                    "hours": None,
                    "minutes": None,
                    "kg": None,
                    "distance_km": None,
                    "score": None,
                    "notes": None,
                },
                "estimated": False,
                "confidence": "high",
                "uncertainty": None,
            }
        ]
    }

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["authorization"] = request.headers["Authorization"]
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "finish_reason": "tool_calls",
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [
                                {
                                    "id": "call-1",
                                    "type": "function",
                                    "function": {
                                        "name": "extract_health_journal",
                                        "arguments": json.dumps(model_result),
                                    },
                                }
                            ],
                        },
                    }
                ]
            },
        )

    settings = Settings(
        token_secret="test-secret-that-is-long-enough-for-settings",
        deepseek_api_key="test-deepseek-key",
        deepseek_api_url="https://api.deepseek.com",
        deepseek_model="deepseek-v4-pro",
    )
    with httpx.Client(transport=httpx.MockTransport(handler)) as http_client:
        result = AgentExtractor(settings, http_client).extract(
            AgentExtractRequest(
                text="J’ai bu 750 ml d’eau",
                date="2026-07-27",
                timezone="Europe/Paris",
            )
        )

    assert result.provider == "deepseek"
    assert result.model == "deepseek-v4-pro"
    assert result.entries[0].values["ml"] == 750
    assert result.entries[0].source == "J’ai bu 750 ml d’eau"
    assert captured["url"] == "https://api.deepseek.com/chat/completions"
    assert captured["authorization"] == "Bearer test-deepseek-key"
    assert captured["body"]["thinking"] == {"type": "disabled"}
    assert captured["body"]["tool_choice"]["function"]["name"] == (
        "extract_health_journal"
    )
    function = captured["body"]["tools"][0]["function"]
    assert function["strict"] is True
    assert function["parameters"]["additionalProperties"] is False


def test_controlled_share_hides_sources_tracks_access_and_revokes(client: TestClient):
    alice = register(client, "share-alice@example.com")
    bob = register(client, "share-bob@example.com")
    sensitive_source = (
        "J’ai mangé 200 g de riz. Note privée : mot-secret-digestion."
    )
    food = {
        **food_payload(),
        "source": sensitive_source,
        "title": "200 g Riz",
    }
    assert (
        client.post(
            "/v1/entries",
            json=food,
            headers=headers(alice, "share-food-entry-0001"),
        ).status_code
        == 201
    )
    weight = {
        "date": "2026-07-26",
        "category": "weight",
        "title": "Poids : 74 kg",
        "source": "Je pèse 74 kg",
        "values": {"kg": 74},
        "estimated": False,
        "confidence": "high",
    }
    assert (
        client.post(
            "/v1/entries",
            json=weight,
            headers=headers(alice, "share-weight-entry-01"),
        ).status_code
        == 201
    )

    created = client.post(
        "/v1/shares",
        headers=headers(alice),
        json={
            "name": "Bilan nutrition",
            "date_from": "2026-07-26",
            "date_to": "2026-07-26",
            "expires_in_days": 7,
            "permissions": {
                "daily_summary": True,
                "food_details": True,
            },
        },
    )
    assert created.status_code == 201
    share = created.json()
    token = share["token"]
    assert token not in share["id"]
    assert f"#share={token}" in share["url"]
    assert share["permissions"]["weight"] is False

    with SessionLocal() as db:
        stored = db.get(ShareLink, share["id"])
        assert stored is not None
        assert stored.token_hash != token
        assert len(stored.token_hash) == 64

    public = client.post(
        "/v1/public/shares/resolve",
        json={"token": token},
    )
    assert public.status_code == 200
    assert public.headers["cache-control"] == "no-store"
    body = public.json()
    encoded = json.dumps(body, ensure_ascii=False)
    assert "mot-secret-digestion" not in encoded
    assert sensitive_source not in encoded
    assert "74 kg" not in encoded
    assert body["days"][0]["totals"]["calories_estimated"] == 260
    assert [entry["category"] for entry in body["days"][0]["entries"]] == ["food"]
    assert body["days"][0]["entries"][0]["values"]["grams"] == 200

    accesses = client.get(
        f"/v1/shares/{share['id']}/accesses", headers=headers(alice)
    )
    assert accesses.status_code == 200
    assert len(accesses.json()) == 1
    assert (
        client.get(
            f"/v1/shares/{share['id']}/accesses", headers=headers(bob)
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/v1/shares/{share['id']}/revoke", headers=headers(bob)
        ).status_code
        == 404
    )

    revoked = client.post(
        f"/v1/shares/{share['id']}/revoke", headers=headers(alice)
    )
    assert revoked.status_code == 200
    assert revoked.json()["status"] == "revoked"
    assert (
        client.post(
            "/v1/public/shares/resolve", json={"token": token}
        ).status_code
        == 404
    )


def test_share_expiration_and_empty_permissions_are_enforced(client: TestClient):
    token = register(client, "share-expiry@example.com")
    invalid = client.post(
        "/v1/shares",
        headers=headers(token),
        json={
            "name": "Partage vide",
            "date_from": "2026-07-26",
            "date_to": "2026-07-26",
            "permissions": {
                "daily_summary": False,
                "food_details": False,
                "activity": False,
                "hydration": False,
                "weight": False,
                "sleep": False,
                "wellbeing": False,
                "digestion": False,
                "symptoms": False,
                "notes": False,
            },
        },
    )
    assert invalid.status_code == 422

    created = client.post(
        "/v1/shares",
        headers=headers(token),
        json={
            "name": "Lien à expirer",
            "date_from": "2026-07-26",
            "date_to": "2026-07-26",
            "expires_in_days": 1,
            "permissions": {"daily_summary": True},
        },
    ).json()
    with SessionLocal() as db:
        link = db.get(ShareLink, created["id"])
        assert link is not None
        link.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()

    assert (
        client.post(
            "/v1/public/shares/resolve",
            json={"token": created["token"]},
        ).status_code
        == 404
    )
    listed = client.get("/v1/shares", headers=headers(token))
    assert listed.status_code == 200
    assert listed.json()[0]["status"] == "expired"


def test_onedrive_oauth_uses_pkce_hashed_state_and_encrypted_tokens(
    client: TestClient, monkeypatch
):
    fake = FakeOneDriveProvider()
    monkeypatch.setattr(cloud_photos, "settings", fake.settings)
    app.dependency_overrides[provider_dependency] = lambda: fake
    token = register(client, "onedrive-oauth@example.com")

    disconnected = client.get(
        "/v1/cloud/onedrive/status", headers=headers(token)
    ).json()
    assert disconnected == {
        "provider": "onedrive",
        "enabled": True,
        "configured": True,
        "connected": False,
        "connected_at": None,
        "revoked_at": None,
        "scope": None,
    }

    connect = client.get(
        "/v1/cloud/onedrive/connect", headers=headers(token)
    )
    assert connect.status_code == 200
    authorization_url = connect.json()["authorization_url"]
    query = parse_qs(urlsplit(authorization_url).query)
    raw_state = query["state"][0]
    assert query["code_challenge_method"] == ["S256"]
    assert len(query["code_challenge"][0]) == 43

    with SessionLocal() as db:
        stored_state = db.scalar(select(CloudOAuthState))
        assert stored_state is not None
        assert stored_state.state_hash != raw_state
        assert raw_state not in stored_state.encrypted_code_verifier

    invalid = client.get(
        "/v1/cloud/onedrive/callback?state=invalid&code=valid-code",
        follow_redirects=False,
    )
    assert invalid.status_code == 404
    callback = client.get(
        f"/v1/cloud/onedrive/callback?state={raw_state}&code=valid-code",
        follow_redirects=False,
    )
    assert callback.status_code == 307
    assert callback.headers["location"].endswith("#onedrive=connected")
    assert (
        client.get(
            f"/v1/cloud/onedrive/callback?state={raw_state}&code=valid-code",
            follow_redirects=False,
        ).status_code
        == 404
    )

    with SessionLocal() as db:
        connection = db.scalar(select(CloudConnection))
        assert connection is not None
        assert "raw-access-token" not in connection.encrypted_access_token
        assert "raw-refresh-token" not in connection.encrypted_refresh_token
        assert fake.cipher.decrypt(connection.encrypted_access_token) == "raw-access-token"
        assert (
            fake.cipher.decrypt(connection.encrypted_refresh_token)
            == "raw-refresh-token"
        )

    connected = client.get(
        "/v1/cloud/onedrive/status", headers=headers(token)
    ).json()
    assert connected["connected"] is True
    disconnected = client.delete(
        "/v1/cloud/onedrive/disconnect", headers=headers(token)
    )
    assert disconnected.status_code == 200
    assert disconnected.json()["connected"] is False


def test_photo_processing_upload_idempotence_private_access_and_delete(
    client: TestClient, monkeypatch
):
    fake = FakeOneDriveProvider()
    monkeypatch.setattr(cloud_photos, "settings", fake.settings)
    app.dependency_overrides[provider_dependency] = lambda: fake
    student_token = register(client, "photo-student@example.com")
    coach_token = register(client, "photo-coach@example.com")
    outsider_token = register(client, "photo-outsider@example.com")
    with SessionLocal() as db:
        assign_role(db, "photo-coach@example.com", "coach")
        assign_role(db, "photo-outsider@example.com", "coach")

    connect = client.get(
        "/v1/cloud/onedrive/connect", headers=headers(student_token)
    ).json()
    state = parse_qs(urlsplit(connect["authorization_url"]).query)["state"][0]
    assert (
        client.get(
            f"/v1/cloud/onedrive/callback?state={state}&code=valid-code",
            follow_redirects=False,
        ).status_code
        == 307
    )

    invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "photo-student@example.com"},
    ).json()
    relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={"token": invitation["token"], "permissions": {}},
    ).json()

    photo_data = jpeg_bytes(2400, 1200)
    upload_url = (
        "/v1/progress-photos?category=front&capture_date=2026-07-27"
        "&local_client_id=device-photo-0001&original_filename=portrait.jpg"
    )
    uploaded = client.post(
        upload_url,
        headers={**headers(student_token), "Content-Type": "image/jpeg"},
        content=photo_data,
    )
    assert uploaded.status_code == 201
    photo = uploaded.json()
    assert photo["width"] == 2048
    assert photo["height"] == 1024
    assert photo["mime_type"] == "image/jpeg"
    assert "external_file_id" not in photo
    assert "token" not in json.dumps(photo)
    assert fake.upload_count == 1

    repeated = client.post(
        upload_url,
        headers={**headers(student_token), "Content-Type": "image/jpeg"},
        content=photo_data,
    )
    assert repeated.status_code == 201
    assert repeated.json()["id"] == photo["id"]
    assert fake.upload_count == 1

    updated = client.patch(
        f"/v1/progress-photos/{photo['id']}",
        headers=headers(student_token),
        json={"note": "  Même lumière, après l’entraînement.  "},
    )
    assert updated.status_code == 200
    assert updated.json()["note"] == "Même lumière, après l’entraînement."

    student_list = client.get(
        "/v1/progress-photos", headers=headers(student_token)
    )
    assert student_list.status_code == 200
    assert len(student_list.json()) == 1
    student_id = student_list.json()[0]["user_id"]

    assert (
        client.get(
            f"/v1/progress-photos?student_id={student_id}",
            headers=headers(coach_token),
        ).status_code
        == 404
    )
    permissions = relationship["permissions"]
    permissions["can_view_progress_photos"] = True
    permissions["can_view_weight"] = False
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(student_token),
            json=permissions,
        ).status_code
        == 200
    )
    coach_list = client.get(
        f"/v1/progress-photos?student_id={student_id}",
        headers=headers(coach_token),
    )
    assert coach_list.status_code == 200
    assert coach_list.json()[0]["weight_kg"] is None
    assert (
        client.get(
            f"/v1/progress-photos?student_id={student_id}",
            headers=headers(outsider_token),
        ).status_code
        == 404
    )

    content = client.get(
        f"/v1/progress-photos/{photo['id']}/content",
        headers=headers(coach_token),
    )
    assert content.status_code == 200
    assert content.headers["cache-control"] == "private, no-store, max-age=0"
    assert content.content.startswith(b"\xff\xd8")
    with Image.open(io.BytesIO(content.content)) as processed:
        assert processed.size == (2048, 1024)
        assert len(processed.getexif()) == 0
    with SessionLocal() as db:
        audit = db.scalar(
            select(AuditEvent).where(AuditEvent.action == "read_progress_photo")
        )
        stored_photo = db.get(ProgressPhoto, photo["id"])
        assert audit is not None
        assert stored_photo is not None
        assert stored_photo.external_file_id
        assert stored_photo.size_bytes == len(content.content)

    assert (
        client.delete(
            f"/v1/progress-photos/{photo['id']}", headers=headers(student_token)
        ).status_code
        == 204
    )
    assert (
        client.delete(
            f"/v1/progress-photos/{photo['id']}", headers=headers(student_token)
        ).status_code
        == 204
    )
    assert client.get(
        "/v1/progress-photos", headers=headers(student_token)
    ).json() == []
    assert client.delete("/v1/account", headers=headers(student_token)).status_code == 204
    with SessionLocal() as db:
        assert db.scalar(select(ProgressPhoto)) is None
        assert db.scalar(select(CloudConnection)) is None
        assert db.scalar(select(CloudOAuthState)) is None


def test_invalid_photo_and_revoked_onedrive_are_handled(
    client: TestClient, monkeypatch
):
    fake = FakeOneDriveProvider()
    monkeypatch.setattr(cloud_photos, "settings", fake.settings)
    app.dependency_overrides[provider_dependency] = lambda: fake
    token = register(client, "photo-revoked@example.com")
    connect = client.get(
        "/v1/cloud/onedrive/connect", headers=headers(token)
    ).json()
    state = parse_qs(urlsplit(connect["authorization_url"]).query)["state"][0]
    client.get(
        f"/v1/cloud/onedrive/callback?state={state}&code=valid-code",
        follow_redirects=False,
    )

    url = (
        "/v1/progress-photos?category=side&capture_date=2026-07-27"
        "&local_client_id=device-photo-0002"
    )
    invalid = client.post(
        url,
        headers={**headers(token), "Content-Type": "image/jpeg"},
        content=b"not-an-image",
    )
    assert invalid.status_code == 422
    fake.revoked = True
    revoked = client.post(
        url,
        headers={**headers(token), "Content-Type": "image/jpeg"},
        content=jpeg_bytes(),
    )
    assert revoked.status_code == 503
    with SessionLocal() as db:
        connection = db.scalar(select(CloudConnection))
        notification = db.scalar(
            select(Notification).where(
                Notification.type == "onedrive_connection_lost"
            )
        )
        assert connection is not None
        assert connection.encrypted_access_token is None
        assert connection.encrypted_refresh_token is None
        assert connection.revoked_at is not None
        assert notification is not None


def test_token_cipher_rejects_tampering_and_photo_limits():
    key = urlsafe_b64encode(b"z" * 32).decode().rstrip("=")
    cipher = TokenCipher(key)
    encrypted = cipher.encrypt("secret")
    assert cipher.decrypt(encrypted) == "secret"
    with pytest.raises(CloudRevoked):
        cipher.decrypt(encrypted[:-1] + ("A" if encrypted[-1] != "A" else "B"))

    small_settings = Settings(
        progress_photo_max_input_bytes=20,
        progress_photo_max_output_bytes=20,
    )
    with pytest.raises(ValueError, match="trop volumineuse"):
        process_photo(jpeg_bytes(), small_settings)


def test_onedrive_provider_matches_oauth_and_graph_app_folder_contract(monkeypatch):
    key = urlsafe_b64encode(b"g" * 32).decode().rstrip("=")
    settings = Settings(
        onedrive_enabled=True,
        token_encryption_key=key,
        microsoft_client_id="client-id",
        microsoft_client_secret="client-secret",
        microsoft_redirect_uri="https://api.example/v1/cloud/onedrive/callback",
    )
    provider = OneDriveProvider(settings)
    calls: list[tuple] = []

    def fake_post(url, **kwargs):
        calls.append(("POST", url, kwargs))
        if url.endswith("/oauth2/v2.0/token"):
            grant = kwargs["data"]["grant_type"]
            return httpx.Response(
                200,
                json={
                    "access_token": "access-2" if grant == "refresh_token" else "access-1",
                    "refresh_token": "refresh-2",
                    "expires_in": 3600,
                    "scope": "offline_access Files.ReadWrite.AppFolder",
                },
            )
        assert url.endswith("/children")
        assert kwargs["json"]["@microsoft.graph.conflictBehavior"] == "fail"
        return httpx.Response(201, json={"id": "progress-folder"})

    def fake_request(method, url, **kwargs):
        calls.append((method, url, kwargs))
        assert kwargs["headers"]["Authorization"].startswith("Bearer ")
        if url.endswith("/me/drive"):
            return httpx.Response(
                200,
                json={"id": "drive-id", "owner": {"user": {"id": "owner-id"}}},
            )
        if url.endswith("/me/drive/special/approot"):
            return httpx.Response(200, json={"id": "app-root-id"})
        if method == "PUT" and url.endswith(":/content"):
            assert kwargs["headers"]["Content-Type"] == "image/jpeg"
            return httpx.Response(201, json={"id": "file-id"})
        if method == "GET" and url.endswith("/content"):
            return httpx.Response(200, content=b"private-image")
        if method == "DELETE":
            return httpx.Response(204)
        raise AssertionError((method, url))

    monkeypatch.setattr(httpx, "post", fake_post)
    monkeypatch.setattr(httpx, "request", fake_request)

    verifier = "v" * 64
    authorization = parse_qs(
        urlsplit(provider.authorization_url("state-value", "challenge-value")).query
    )
    assert authorization["scope"] == ["offline_access Files.ReadWrite.AppFolder"]
    assert authorization["state"] == ["state-value"]
    assert authorization["code_challenge_method"] == ["S256"]
    tokens = provider.exchange_code("authorization-code", verifier)
    token_request = calls[-1][2]["data"]
    assert token_request["code_verifier"] == verifier
    assert token_request["redirect_uri"].startswith("https://")
    assert provider.bootstrap(tokens["access_token"]) == (
        "owner-id",
        "drive-id",
        "app-root-id",
    )

    connection = SimpleNamespace(
        revoked_at=None,
        encrypted_access_token=provider.cipher.encrypt("access-1"),
        encrypted_refresh_token=provider.cipher.encrypt("refresh-1"),
        token_expires_at=utcnow() + timedelta(minutes=30),
        app_root_id="app-root-id",
        last_refresh_at=None,
    )

    class DummyDb:
        commits = 0

        def commit(self):
            self.commits += 1

    db = DummyDb()
    file_id, parent_id = provider.upload(
        db,
        connection,
        "front",
        datetime(2026, 7, 27).date(),
        "2026-07-27-photo-id.jpg",
        b"jpeg",
    )
    assert (file_id, parent_id) == ("file-id", "progress-folder")
    assert provider.download(db, connection, file_id) == b"private-image"
    provider.delete(db, connection, file_id)
    assert any("/me/drive/special/approot" in call[1] for call in calls)
    assert any(
        call[0] == "PUT" and "/me/drive/items/progress-folder:" in call[1]
        for call in calls
    )

    connection.token_expires_at = utcnow()
    assert provider.access_token(db, connection) == "access-2"
    assert provider.cipher.decrypt(connection.encrypted_refresh_token) == "refresh-2"
    assert db.commits == 1


def test_progress_charts_missing_days_and_coach_permissions(client: TestClient):
    student_token = register(client, "charts-student@example.com")
    coach_token = register(client, "charts-coach@example.com")
    outsider_token = register(client, "charts-outsider@example.com")
    with SessionLocal() as db:
        assign_role(db, "charts-coach@example.com", "coach")
        assign_role(db, "charts-outsider@example.com", "coach")

    entries = [
        {
            "date": "2026-07-26",
            "category": "food",
            "title": "Repas",
            "source": "Repas déclaré",
            "values": {
                "calories": 260,
                "protein": 15,
                "carbs": 30,
                "fat": 8,
            },
        },
        {
            "date": "2026-07-26",
            "category": "sleep",
            "title": "Sommeil",
            "source": "Sommeil déclaré",
            "values": {"hours": 8},
        },
        {
            "date": "2026-07-26",
            "category": "weight",
            "title": "Poids",
            "source": "Poids déclaré",
            "values": {"kg": 74},
        },
        {
            "date": "2026-07-27",
            "category": "food",
            "title": "Repas brouillon",
            "source": "Repas déclaré",
            "values": {
                "calories": 100,
                "protein": 5,
                "carbs": 12,
                "fat": 3,
            },
        },
    ]
    for index, payload in enumerate(entries):
        response = client.post(
            "/v1/entries",
            headers=headers(student_token, f"chart-entry-key-{index:04d}"),
            json=payload,
        )
        assert response.status_code == 201
    assert (
        client.post(
            "/v1/reports/2026-07-26/complete",
            headers=headers(student_token),
        ).status_code
        == 200
    )

    invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "charts-student@example.com"},
    ).json()
    relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": invitation["token"],
            "permissions": {"can_view_nutrition": True},
        },
    ).json()
    with SessionLocal() as db:
        goal = Goal(
            coach_id=relationship["coach_id"],
            student_id=relationship["student_id"],
            title="Objectif terminé",
            start_date=datetime(2026, 7, 20).date(),
            status="completed",
            priority="medium",
            updated_at=datetime(2026, 7, 27, tzinfo=timezone.utc),
        )
        db.add(goal)
        db.flush()
        task = GoalTask(goal_id=goal.id, title="Tâche", frequency="once")
        db.add(task)
        db.flush()
        db.add(
            TaskCompletion(
                task_id=task.id,
                student_id=relationship["student_id"],
                completion_date=datetime(2026, 7, 27).date(),
                source="manual",
            )
        )
        db.commit()

    student = client.get(
        "/v1/progress-charts?period=7&date_to=2026-07-27",
        headers=headers(student_token),
    )
    assert student.status_code == 200, student.json()
    student_series = {item["metric"]: item for item in student.json()["series"]}
    assert len(student_series) == 12
    assert len(student_series["calories"]["points"]) == 7
    calories = {
        point["date"]: point["value"]
        for point in student_series["calories"]["points"]
    }
    assert calories["2026-07-25"] is None
    assert calories["2026-07-26"] == 260
    assert calories["2026-07-27"] == 100
    assert student_series["goals_completed"]["points"][-1]["value"] == 1
    assert student_series["tasks_completed"]["points"][-1]["value"] == 1

    student_id = relationship["student_id"]
    coach = client.get(
        f"/v1/progress-charts?period=7&date_to=2026-07-27&student_id={student_id}",
        headers=headers(coach_token),
    )
    assert coach.status_code == 200
    coach_series = {item["metric"]: item for item in coach.json()["series"]}
    assert set(coach_series) == {
        "calories",
        "protein",
        "carbohydrates",
        "fat",
        "report_frequency",
    }
    assert coach_series["calories"]["points"][-1]["value"] is None
    assert coach_series["report_frequency"]["points"][-2]["value"] == 1
    assert (
        client.get(
            f"/v1/progress-charts?period=7&student_id={student_id}",
            headers=headers(outsider_token),
        ).status_code
        == 404
    )

    permissions = relationship["permissions"]
    permissions["can_view_sleep"] = True
    permissions["can_assign_goals"] = True
    assert (
        client.put(
            f"/v1/student/relationships/{relationship['id']}/permissions",
            headers=headers(student_token),
            json=permissions,
        ).status_code
        == 200
    )
    expanded = client.get(
        f"/v1/progress-charts?period=7&date_to=2026-07-27&student_id={student_id}",
        headers=headers(coach_token),
    ).json()
    expanded_metrics = {item["metric"] for item in expanded["series"]}
    assert {"sleep", "goals_completed", "tasks_completed"} <= expanded_metrics
    assert (
        client.post(
            f"/v1/student/relationships/{relationship['id']}/revoke",
            headers=headers(student_token),
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/v1/progress-charts?period=7&student_id={student_id}",
            headers=headers(coach_token),
        ).status_code
        == 404
    )


def test_ai_summary_requires_auth_and_has_deterministic_fallback(client: TestClient):
    token = register(client, "summary-student@example.com")
    payload = {
        "period": "daily",
        "date_to": "2026-07-27",
    }
    assert client.post("/v1/ai-summaries", json=payload).status_code == 401
    assert (
        client.post(
            "/v1/entries",
            headers=headers(token, "summary-entry-0001"),
            json={
                "date": "2026-07-27",
                "category": "food",
                "title": "Titre très privé",
                "source": "Texte source qui ne doit jamais sortir",
                "values": {
                    "calories": 420,
                    "protein": 18,
                    "carbs": 50,
                    "fat": 14,
                },
                "estimated": True,
            },
        ).status_code
        == 201
    )

    response = client.post(
        "/v1/ai-summaries",
        headers=headers(token),
        json=payload,
    )
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["provider"] == "deterministic"
    assert body["fallback_reason"] == "ai_api_key_missing"
    assert body["period"] == "daily"
    assert body["date_from"] == body["date_to"] == "2026-07-27"
    assert "protein" in body["authorized_metrics"]
    assert any("Protéines estimées" in item for item in body["observations"])
    serialized = json.dumps(body, ensure_ascii=False)
    assert "Titre très privé" not in serialized
    assert "Texte source qui ne doit jamais sortir" not in serialized
    assert "diagnostic" in body["disclaimer"]


def test_ai_summary_coach_permissions_filter_deepseek_payload(client: TestClient):
    student_token = register(client, "summary-linked-student@example.com")
    coach_token = register(client, "summary-linked-coach@example.com")
    outsider_token = register(client, "summary-outsider@example.com")
    with SessionLocal() as db:
        assign_role(db, "summary-linked-coach@example.com", "coach")
        assign_role(db, "summary-outsider@example.com", "coach")

    for index, entry in enumerate(
        [
            {
                "date": "2026-07-27",
                "category": "food",
                "title": "Repas secret du dimanche",
                "source": "Journal alimentaire privé",
                "values": {
                    "calories": 650,
                    "protein": 30,
                    "carbs": 80,
                    "fat": 20,
                },
                "estimated": True,
            },
            {
                "date": "2026-07-27",
                "category": "sleep",
                "title": "Nuit privée",
                "source": "Texte sommeil privé",
                "values": {"hours": 4},
            },
        ]
    ):
        assert (
            client.post(
                "/v1/entries",
                headers=headers(student_token, f"summary-coach-entry-{index:04d}"),
                json=entry,
            ).status_code
            == 201
        )
    assert (
        client.post(
            "/v1/reports/2026-07-27/complete",
            headers=headers(student_token),
        ).status_code
        == 200
    )
    invitation = client.post(
        "/v1/coach/invitations",
        headers=headers(coach_token),
        json={"invited_email": "summary-linked-student@example.com"},
    ).json()
    relationship = client.post(
        "/v1/invitations/accept",
        headers=headers(student_token),
        json={
            "token": invitation["token"],
            "permissions": {"can_view_nutrition": True},
        },
    ).json()
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        captured["body"] = body
        facts = json.loads(body["messages"][1]["content"])
        result = {
            "headline": "Résumé descriptif autorisé",
            "observations": facts["verified_observations"],
            "cautious_note": (
                "Ce suivi reste descriptif ; une question hors coaching peut être "
                "adressée à un professionnel de santé."
            ),
        }
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "tool_calls": [
                                {
                                    "function": {
                                        "name": "controlled_health_summary",
                                        "arguments": json.dumps(
                                            result, ensure_ascii=False
                                        ),
                                    }
                                }
                            ]
                        }
                    }
                ]
            },
        )

    settings = Settings(
        token_secret="test-secret-that-is-long-enough-for-settings",
        deepseek_api_key="test-deepseek-key",
        deepseek_model="deepseek-v4-pro",
    )
    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    app.dependency_overrides[get_ai_summary_generator] = lambda: AISummaryGenerator(
        settings, mock_client
    )
    student_id = relationship["student_id"]
    response = client.post(
        "/v1/ai-summaries",
        headers=headers(coach_token),
        json={
            "period": "weekly",
            "date_to": "2026-07-27",
            "student_id": student_id,
        },
    )
    mock_client.close()

    assert response.status_code == 200, response.json()
    result = response.json()
    assert result["provider"] == "deepseek"
    assert set(result["authorized_metrics"]) == {
        "calories",
        "carbohydrates",
        "fat",
        "protein",
        "report_frequency",
    }
    outbound = json.dumps(captured["body"], ensure_ascii=False)
    assert "Repas secret du dimanche" not in outbound
    assert "Journal alimentaire privé" not in outbound
    assert "Nuit privée" not in outbound
    assert "Texte sommeil privé" not in outbound
    assert '"sleep"' not in captured["body"]["messages"][1]["content"]
    assert (
        client.post(
            "/v1/ai-summaries",
            headers=headers(outsider_token),
            json={
                "period": "weekly",
                "student_id": student_id,
            },
        ).status_code
        == 404
    )


def test_ai_summary_rejects_medical_output_and_survives_provider_outage():
    draft = SummaryDraft(
        student_id="student-id",
        student_name="Élève Clair",
        period="weekly",
        date_from=date(2026, 7, 21),
        date_to=date(2026, 7, 27),
        observations=["1 rapport finalisé sur 7 jours."],
        missing_data=["Aucune donnée de sommeil déclarée sur la période."],
        authorized_metrics=["report_frequency", "sleep"],
    )

    def unsafe_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "tool_calls": [
                                {
                                    "function": {
                                        "name": "controlled_health_summary",
                                        "arguments": json.dumps(
                                            {
                                                "headline": "Risque de maladie",
                                                "observations": [
                                                    "Tu souffres probablement d’un trouble."
                                                ],
                                                "cautious_note": "Consulte rapidement.",
                                            }
                                        ),
                                    }
                                }
                            ]
                        }
                    }
                ]
            },
        )

    settings = Settings(
        token_secret="test-secret-that-is-long-enough-for-settings",
        deepseek_api_key="test-deepseek-key",
    )
    with httpx.Client(transport=httpx.MockTransport(unsafe_handler)) as http_client:
        unsafe = AISummaryGenerator(settings, http_client).generate(draft)
    assert unsafe.provider == "deterministic"
    assert unsafe.fallback_reason == "deepseek_safety_guard"
    assert unsafe.observations == draft.observations

    def outage_handler(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("provider unavailable")

    with httpx.Client(transport=httpx.MockTransport(outage_handler)) as http_client:
        outage = AISummaryGenerator(settings, http_client).generate(draft)
    assert outage.provider == "deterministic"
    assert outage.fallback_reason == "ConnectError"


PASSWORD = "correct-horse-battery-staple"


def test_password_change_revokes_previous_sessions(client):
    first_device = register(client, "rotate@example.com")
    second_device = client.post(
        "/v1/auth/token", json={"email": "rotate@example.com", "password": PASSWORD}
    ).json()["access_token"]

    response = client.post(
        "/v1/auth/password",
        headers=headers(first_device),
        json={"current_password": PASSWORD, "new_password": "a-brand-new-passphrase"},
    )
    assert response.status_code == 200
    fresh = response.json()["access_token"]

    for stale in (first_device, second_device):
        revoked = client.get("/v1/me", headers=headers(stale))
        assert revoked.status_code == 401
        assert revoked.json()["detail"] == "Session révoquée, reconnecte-toi"
    assert client.get("/v1/me", headers=headers(fresh)).status_code == 200

    assert client.post(
        "/v1/auth/token", json={"email": "rotate@example.com", "password": PASSWORD}
    ).status_code == 401
    relogin = client.post(
        "/v1/auth/token",
        json={"email": "rotate@example.com", "password": "a-brand-new-passphrase"},
    )
    assert relogin.status_code == 200
    assert client.get(
        "/v1/me", headers=headers(relogin.json()["access_token"])
    ).status_code == 200

    with SessionLocal() as db:
        events = db.scalars(
            select(AuditEvent).where(AuditEvent.action == "change_password")
        ).all()
        assert len(events) == 1
        assert events[0].before is None and events[0].after is None


def test_password_change_requires_current_password_and_valid_new_one(client):
    token = register(client, "guarded@example.com")
    wrong = client.post(
        "/v1/auth/password",
        headers=headers(token),
        json={"current_password": "not-the-password", "new_password": "a-brand-new-passphrase"},
    )
    assert wrong.status_code == 403
    too_short = client.post(
        "/v1/auth/password",
        headers=headers(token),
        json={"current_password": PASSWORD, "new_password": "short"},
    )
    assert too_short.status_code == 422
    unchanged = client.post(
        "/v1/auth/password",
        headers=headers(token),
        json={"current_password": PASSWORD, "new_password": PASSWORD},
    )
    assert unchanged.status_code == 422
    assert client.post(
        "/v1/auth/password",
        json={"current_password": PASSWORD, "new_password": "a-brand-new-passphrase"},
    ).status_code == 401
    # Aucun refus ne doit avoir révoqué la session courante.
    assert client.get("/v1/me", headers=headers(token)).status_code == 200


def test_tokens_issued_before_the_upgrade_remain_valid_until_a_password_change(client):
    register(client, "legacy@example.com")
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == "legacy@example.com"))
        user_id = user.id

    def encode(data: bytes) -> str:
        return urlsafe_b64encode(data).decode().rstrip("=")

    expires = int((datetime.now(timezone.utc) + timedelta(minutes=30)).timestamp())
    payload = encode(json.dumps({"sub": user_id, "exp": expires}, separators=(",", ":")).encode())
    signature = encode(
        hmac.new(get_settings().token_secret.encode(), payload.encode(), hashlib.sha256).digest()
    )
    legacy = f"{payload}.{signature}"
    assert client.get("/v1/me", headers=headers(legacy)).status_code == 200

    assert client.post(
        "/v1/auth/password",
        headers=headers(legacy),
        json={"current_password": PASSWORD, "new_password": "a-brand-new-passphrase"},
    ).status_code == 200
    assert client.get("/v1/me", headers=headers(legacy)).status_code == 401


def test_account_deletion_requires_password_or_recent_login(client, monkeypatch):
    from app import main as main_module

    token = register(client, "careful@example.com")
    wrong = client.request(
        "DELETE", "/v1/account", headers=headers(token), json={"password": PASSWORD[::-1]}
    )
    assert wrong.status_code == 403
    assert client.get("/v1/me", headers=headers(token)).status_code == 200

    # Ancien client sans corps, session trop ancienne : refus explicite, rien n'est supprimé.
    monkeypatch.setattr(main_module, "RECENT_LOGIN_SECONDS", -1)
    stale = client.delete("/v1/account", headers=headers(token))
    assert stale.status_code == 403
    assert "reconnecte-toi" in stale.json()["detail"]
    assert client.get("/v1/me", headers=headers(token)).status_code == 200

    confirmed = client.request(
        "DELETE", "/v1/account", headers=headers(token), json={"password": PASSWORD}
    )
    assert confirmed.status_code == 204
    assert client.get("/v1/me", headers=headers(token)).status_code == 401
    assert client.post(
        "/v1/auth/token", json={"email": "careful@example.com", "password": PASSWORD}
    ).status_code == 401


def test_schema_revision_matches_latest_migration():
    from pathlib import Path

    from alembic.config import Config
    from alembic.script import ScriptDirectory

    from app.main import SCHEMA_REVISION

    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.set_main_option(
        "script_location", str(Path(__file__).resolve().parents[1] / "migrations")
    )
    assert ScriptDirectory.from_config(config).get_current_head() == SCHEMA_REVISION


def test_readiness_rejects_an_outdated_schema_in_production(client, monkeypatch):
    from sqlalchemy import text

    from app import main as main_module

    monkeypatch.setattr(main_module.settings, "app_env", "production")
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE alembic_version (version_num VARCHAR(32))"))
        connection.execute(text("INSERT INTO alembic_version VALUES ('0010_onedrive_photos')"))
    outdated = client.get("/ready")
    assert outdated.status_code == 503
    assert outdated.json()["detail"] == "Schéma de base de données non à jour"

    with engine.begin() as connection:
        connection.execute(
            text("UPDATE alembic_version SET version_num = :revision"),
            {"revision": main_module.SCHEMA_REVISION},
        )
    assert client.get("/ready").json() == {"status": "ready"}
    with engine.begin() as connection:
        connection.execute(text("DROP TABLE alembic_version"))
