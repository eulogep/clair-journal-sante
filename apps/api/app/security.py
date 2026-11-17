import base64
import hashlib
import hmac
import json
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status

from .config import get_settings


PBKDF2_ITERATIONS = 600_000


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${base64.urlsafe_b64encode(salt).decode()}${base64.urlsafe_b64encode(digest).decode()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, iterations, salt, expected = encoded.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), base64.urlsafe_b64decode(salt), int(iterations)
        )
        return hmac.compare_digest(base64.urlsafe_b64encode(digest).decode(), expected)
    except (ValueError, TypeError):
        return False


def _encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _epoch_ms(value: datetime) -> int:
    aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return int(aware.timestamp() * 1000)


def create_access_token(user_id: str) -> tuple[str, int]:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=settings.token_ttl_minutes)
    payload = _encode(
        json.dumps(
            {"sub": user_id, "exp": int(expires.timestamp()), "iat_ms": _epoch_ms(now)},
            separators=(",", ":"),
        ).encode()
    )
    signature = _encode(
        hmac.new(
            settings.token_secret.encode(), payload.encode(), hashlib.sha256
        ).digest()
    )
    return f"{payload}.{signature}", settings.token_ttl_minutes * 60


def token_predates(issued_at_ms: int, changed_at: datetime | None) -> bool:
    """Vrai si le jeton a été émis avant le dernier changement d'identifiants."""
    return changed_at is not None and issued_at_ms < _epoch_ms(changed_at)


def decode_access_token(token: str) -> str:
    return decode_access_claims(token)[0]


def decode_access_claims(token: str) -> tuple[str, int]:
    """Retourne l'identifiant et l'instant d'émission (ms, 0 pour les anciens jetons)."""
    try:
        payload, signature = token.split(".", 1)
        expected = _encode(
            hmac.new(
                get_settings().token_secret.encode(), payload.encode(), hashlib.sha256
            ).digest()
        )
        if not hmac.compare_digest(signature, expected):
            raise ValueError
        data = json.loads(_decode(payload))
        if int(data["exp"]) < int(datetime.now(timezone.utc).timestamp()):
            raise ValueError
        return str(data["sub"]), int(data.get("iat_ms", 0))
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Jeton invalide ou expiré"
        ) from None
