import base64
import hashlib
import io
import secrets
from datetime import timedelta, timezone
from urllib.parse import quote, urlencode

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .models import CloudConnection, utcnow


class CloudError(Exception):
    pass


class CloudNotConfigured(CloudError):
    pass


class CloudRevoked(CloudError):
    pass


class CloudFileMissing(CloudError):
    pass


class TokenCipher:
    def __init__(self, encoded_key: str):
        try:
            key = base64.urlsafe_b64decode(encoded_key + "=" * (-len(encoded_key) % 4))
        except Exception as exc:
            raise CloudNotConfigured("Clé de chiffrement invalide") from exc
        if len(key) != 32:
            raise CloudNotConfigured("La clé doit contenir 32 octets")
        self._cipher = AESGCM(key)

    def encrypt(self, value: str) -> str:
        nonce = secrets.token_bytes(12)
        encrypted = self._cipher.encrypt(nonce, value.encode(), b"clair-onedrive-v1")
        return "v1." + base64.urlsafe_b64encode(nonce + encrypted).decode()

    def decrypt(self, value: str) -> str:
        if not value.startswith("v1."):
            raise CloudRevoked("Jeton chiffré invalide")
        try:
            raw = base64.urlsafe_b64decode(value[3:])
            return self._cipher.decrypt(
                raw[:12], raw[12:], b"clair-onedrive-v1"
            ).decode()
        except Exception as exc:
            raise CloudRevoked("Jeton chiffré invalide") from exc


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode()).digest()
    challenge = base64.urlsafe_b64encode(digest).decode().rstrip("=")
    return verifier, challenge


def state_digest(state: str) -> str:
    return hashlib.sha256(state.encode()).hexdigest()


def process_photo(data: bytes, settings: Settings) -> tuple[bytes, int, int, str]:
    if not data or len(data) > settings.progress_photo_max_input_bytes:
        raise ValueError("Photo vide ou trop volumineuse")
    try:
        with Image.open(io.BytesIO(data)) as source:
            source.verify()
        with Image.open(io.BytesIO(data)) as source:
            source_format = source.format
            image = ImageOps.exif_transpose(source)
            if source_format not in {"JPEG", "PNG", "WEBP"}:
                raise ValueError("Format de photo non autorisé")
            image.thumbnail(
                (
                    settings.progress_photo_max_dimension,
                    settings.progress_photo_max_dimension,
                )
            )
            clean = Image.new("RGB", image.size, "white")
            if image.mode == "RGBA":
                clean.paste(image, mask=image.getchannel("A"))
            else:
                clean.paste(image.convert("RGB"))
            output = io.BytesIO()
            clean.save(output, format="JPEG", quality=85, optimize=True)
            processed = output.getvalue()
            if len(processed) > settings.progress_photo_max_output_bytes:
                raise ValueError("Photo compressée encore trop volumineuse")
            return (
                processed,
                clean.width,
                clean.height,
                hashlib.sha256(processed).hexdigest(),
            )
    except (UnidentifiedImageError, OSError) as exc:
        raise ValueError("Contenu image invalide") from exc


class OneDriveProvider:
    def __init__(self, settings: Settings):
        self.settings = settings
        if not (
            settings.onedrive_enabled
            and settings.token_encryption_key
            and settings.microsoft_client_id
            and settings.microsoft_client_secret
        ):
            raise CloudNotConfigured("OneDrive n’est pas configuré")
        self.cipher = TokenCipher(settings.token_encryption_key)

    @property
    def token_url(self) -> str:
        tenant = quote(self.settings.microsoft_tenant_id, safe="")
        return f"{self.settings.microsoft_login_url.rstrip('/')}/{tenant}/oauth2/v2.0/token"

    def authorization_url(self, state: str, challenge: str) -> str:
        tenant = quote(self.settings.microsoft_tenant_id, safe="")
        query = urlencode(
            {
                "client_id": self.settings.microsoft_client_id,
                "response_type": "code",
                "redirect_uri": self.settings.microsoft_redirect_uri,
                "response_mode": "query",
                "scope": self.settings.microsoft_scopes,
                "state": state,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
        )
        return f"{self.settings.microsoft_login_url.rstrip('/')}/{tenant}/oauth2/v2.0/authorize?{query}"

    def exchange_code(self, code: str, verifier: str) -> dict:
        return self._token_request(
            {
                "client_id": self.settings.microsoft_client_id,
                "client_secret": self.settings.microsoft_client_secret,
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": self.settings.microsoft_redirect_uri,
                "scope": self.settings.microsoft_scopes,
                "code_verifier": verifier,
            }
        )

    def _token_request(self, data: dict) -> dict:
        response = httpx.post(
            self.token_url, data=data, timeout=self.settings.onedrive_timeout_seconds
        )
        if response.status_code >= 400:
            raise CloudRevoked("Autorisation Microsoft indisponible")
        payload = response.json()
        if not payload.get("access_token"):
            raise CloudRevoked("Jeton Microsoft absent")
        return payload

    def access_token(self, db: Session, connection: CloudConnection) -> str:
        if (
            connection.revoked_at is not None
            or not connection.encrypted_access_token
            or not connection.encrypted_refresh_token
        ):
            raise CloudRevoked("Connexion OneDrive inactive")
        expires = connection.token_expires_at
        if expires and not expires.tzinfo:
            expires = expires.replace(tzinfo=timezone.utc)
        if expires and expires > utcnow() + timedelta(minutes=5):
            return self.cipher.decrypt(connection.encrypted_access_token)
        refresh = self.cipher.decrypt(connection.encrypted_refresh_token)
        payload = self._token_request(
            {
                "client_id": self.settings.microsoft_client_id,
                "client_secret": self.settings.microsoft_client_secret,
                "grant_type": "refresh_token",
                "refresh_token": refresh,
                "scope": self.settings.microsoft_scopes,
            }
        )
        connection.encrypted_access_token = self.cipher.encrypt(payload["access_token"])
        if payload.get("refresh_token"):
            connection.encrypted_refresh_token = self.cipher.encrypt(
                payload["refresh_token"]
            )
        connection.token_expires_at = utcnow() + timedelta(
            seconds=int(payload.get("expires_in", 3600))
        )
        connection.last_refresh_at = utcnow()
        db.commit()
        return payload["access_token"]

    def graph(self, method: str, path: str, token: str, **kwargs) -> httpx.Response:
        response = httpx.request(
            method,
            f"{self.settings.microsoft_graph_url.rstrip('/')}{path}",
            headers={"Authorization": f"Bearer {token}", **kwargs.pop("headers", {})},
            timeout=self.settings.onedrive_timeout_seconds,
            follow_redirects=True,
            **kwargs,
        )
        if response.status_code in {401, 403}:
            raise CloudRevoked("Accès Microsoft révoqué")
        if response.status_code == 404:
            raise CloudFileMissing("Fichier OneDrive absent")
        if response.status_code >= 400:
            raise CloudError("Microsoft Graph indisponible")
        return response

    def bootstrap(self, token: str) -> tuple[str | None, str, str]:
        drive = self.graph("GET", "/me/drive", token).json()
        root = self.graph("GET", "/me/drive/special/approot", token).json()
        owner = ((drive.get("owner") or {}).get("user") or {}).get("id")
        return owner, drive["id"], root["id"]

    def ensure_folder(self, token: str, parent_id: str, name: str) -> str:
        response = httpx.post(
            f"{self.settings.microsoft_graph_url.rstrip('/')}/me/drive/items/{quote(parent_id, safe='')}/children",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "name": name,
                "folder": {},
                "@microsoft.graph.conflictBehavior": "fail",
            },
            timeout=self.settings.onedrive_timeout_seconds,
        )
        if response.status_code == 409:
            return self.graph(
                "GET",
                f"/me/drive/items/{quote(parent_id, safe='')}:/{quote(name, safe='')}",
                token,
            ).json()["id"]
        if response.status_code in {401, 403}:
            raise CloudRevoked("Accès Microsoft révoqué")
        if response.status_code >= 400:
            raise CloudError("Création du dossier OneDrive impossible")
        return response.json()["id"]

    def upload(
        self,
        db: Session,
        connection: CloudConnection,
        category: str,
        capture_date,
        filename: str,
        content: bytes,
    ) -> tuple[str, str]:
        token = self.access_token(db, connection)
        parent = connection.app_root_id
        if not parent:
            raise CloudError("Dossier applicatif absent")
        if category == "meal":
            parts = [
                "Meals",
                f"{capture_date.year:04d}",
                f"{capture_date.month:02d}",
                f"{capture_date.day:02d}",
            ]
        else:
            parts = ["Progress", category.capitalize()]
        for part in parts:
            parent = self.ensure_folder(token, parent, part)
        item = self.graph(
            "PUT",
            f"/me/drive/items/{quote(parent, safe='')}:/{quote(filename, safe='')}:/content",
            token,
            headers={"Content-Type": "image/jpeg"},
            content=content,
        ).json()
        return item["id"], parent

    def download(self, db: Session, connection: CloudConnection, file_id: str) -> bytes:
        token = self.access_token(db, connection)
        return self.graph(
            "GET", f"/me/drive/items/{quote(file_id, safe='')}/content", token
        ).content

    def delete(self, db: Session, connection: CloudConnection, file_id: str) -> None:
        token = self.access_token(db, connection)
        try:
            self.graph("DELETE", f"/me/drive/items/{quote(file_id, safe='')}", token)
        except CloudFileMissing:
            return


def get_onedrive_provider() -> OneDriveProvider:
    return OneDriveProvider(get_settings())
