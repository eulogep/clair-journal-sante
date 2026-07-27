import secrets
from datetime import date, timedelta, timezone
from typing import Annotated, Literal

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from fastapi.responses import RedirectResponse
from sqlalchemy import select

from .coaching import accepted_coach_relationship, require_role
from .config import get_settings
from .dependencies import CurrentUser, DbSession
from .models import (
    CloudConnection,
    CloudOAuthState,
    CoachStudentRelationship,
    Day,
    Entry,
    ProgressPhoto,
    utcnow,
)
from .onedrive import (
    CloudError,
    CloudFileMissing,
    CloudNotConfigured,
    CloudRevoked,
    OneDriveProvider,
    get_onedrive_provider,
    pkce_pair,
    process_photo,
    state_digest,
)
from .schemas import (
    CloudConnectionResponse,
    CloudConnectResponse,
    ProgressPhotoNoteUpdate,
    ProgressPhotoResponse,
)
from .services import upsert_notification, write_audit


router = APIRouter(prefix="/v1", tags=["onedrive", "progress-photos"])
settings = get_settings()
PhotoCategory = Literal[
    "front", "side", "back", "arms", "legs", "abs", "meal", "scale", "other"
]


def provider_dependency() -> OneDriveProvider:
    try:
        return get_onedrive_provider()
    except CloudNotConfigured as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="OneDrive n’est pas configuré",
        ) from exc


Provider = Annotated[OneDriveProvider, Depends(provider_dependency)]


def active_connection(db, user_id: str) -> CloudConnection:
    connection = db.scalar(
        select(CloudConnection).where(
            CloudConnection.user_id == user_id,
            CloudConnection.provider == "onedrive",
            CloudConnection.revoked_at.is_(None),
        )
    )
    if (
        connection is None
        or not connection.encrypted_access_token
        or not connection.encrypted_refresh_token
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Connectez OneDrive avant d’ajouter une photo",
        )
    return connection


def connection_response(
    connection: CloudConnection | None,
) -> CloudConnectionResponse:
    configured = bool(
        settings.onedrive_enabled
        and settings.token_encryption_key
        and settings.microsoft_client_id
        and settings.microsoft_client_secret
    )
    connected = bool(
        connection
        and connection.revoked_at is None
        and connection.encrypted_access_token
        and connection.encrypted_refresh_token
    )
    return CloudConnectionResponse(
        enabled=settings.onedrive_enabled,
        configured=configured,
        connected=connected,
        connected_at=connection.connected_at if connection else None,
        revoked_at=connection.revoked_at if connection else None,
        scope=connection.scope if connected else None,
    )


@router.get("/cloud/onedrive/status", response_model=CloudConnectionResponse)
def onedrive_status(db: DbSession, user: CurrentUser) -> CloudConnectionResponse:
    require_role(user, "student")
    connection = db.scalar(
        select(CloudConnection).where(
            CloudConnection.user_id == user.id,
            CloudConnection.provider == "onedrive",
        )
    )
    return connection_response(connection)


@router.get("/cloud/onedrive/connect", response_model=CloudConnectResponse)
def connect_onedrive(
    db: DbSession, user: CurrentUser, provider: Provider
) -> CloudConnectResponse:
    require_role(user, "student")
    raw_state = secrets.token_urlsafe(32)
    verifier, challenge = pkce_pair()
    expires_at = utcnow() + timedelta(minutes=10)
    db.add(
        CloudOAuthState(
            user_id=user.id,
            provider="onedrive",
            state_hash=state_digest(raw_state),
            encrypted_code_verifier=provider.cipher.encrypt(verifier),
            expires_at=expires_at,
        )
    )
    db.commit()
    return CloudConnectResponse(
        authorization_url=provider.authorization_url(raw_state, challenge),
        expires_at=expires_at,
    )


@router.get("/cloud/onedrive/callback")
def onedrive_callback(
    state: str,
    db: DbSession,
    provider: Provider,
    code: str | None = None,
    error: str | None = None,
) -> RedirectResponse:
    oauth_state = db.scalar(
        select(CloudOAuthState)
        .where(CloudOAuthState.state_hash == state_digest(state))
        .with_for_update()
    )
    now = utcnow()
    expires = oauth_state.expires_at if oauth_state else None
    if expires is not None and not expires.tzinfo:
        expires = expires.replace(tzinfo=timezone.utc)
    if (
        oauth_state is None
        or oauth_state.consumed_at is not None
        or expires is None
        or expires <= now
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Connexion OneDrive indisponible",
        )
    oauth_state.consumed_at = now
    db.commit()
    if error or not code:
        return RedirectResponse(
            f"{settings.public_web_url.rstrip('/')}/#onedrive=error"
        )
    verifier = provider.cipher.decrypt(oauth_state.encrypted_code_verifier)
    try:
        tokens = provider.exchange_code(code, verifier)
        if not tokens.get("access_token") or not tokens.get("refresh_token"):
            raise CloudError("Jetons Microsoft incomplets")
        provider_user_id, drive_id, app_root_id = provider.bootstrap(
            tokens["access_token"]
        )
    except CloudError:
        return RedirectResponse(
            f"{settings.public_web_url.rstrip('/')}/#onedrive=error"
        )
    connection = db.scalar(
        select(CloudConnection).where(
            CloudConnection.user_id == oauth_state.user_id,
            CloudConnection.provider == "onedrive",
        )
    )
    if connection is None:
        connection = CloudConnection(
            user_id=oauth_state.user_id,
            provider="onedrive",
            scope=tokens.get("scope", settings.microsoft_scopes),
        )
        db.add(connection)
    connection.encrypted_access_token = provider.cipher.encrypt(tokens["access_token"])
    connection.encrypted_refresh_token = provider.cipher.encrypt(
        tokens["refresh_token"]
    )
    connection.token_expires_at = now + timedelta(
        seconds=int(tokens.get("expires_in", 3600))
    )
    connection.scope = tokens.get("scope", settings.microsoft_scopes)
    connection.provider_user_id = provider_user_id
    connection.provider_drive_id = drive_id
    connection.app_root_id = app_root_id
    connection.connected_at = now
    connection.revoked_at = None
    connection.updated_at = now
    db.commit()
    return RedirectResponse(
        f"{settings.public_web_url.rstrip('/')}/#onedrive=connected"
    )


@router.delete("/cloud/onedrive/disconnect", response_model=CloudConnectionResponse)
def disconnect_onedrive(db: DbSession, user: CurrentUser) -> CloudConnectionResponse:
    require_role(user, "student")
    connection = db.scalar(
        select(CloudConnection).where(
            CloudConnection.user_id == user.id,
            CloudConnection.provider == "onedrive",
        )
    )
    if connection is not None and connection.revoked_at is None:
        connection.encrypted_access_token = None
        connection.encrypted_refresh_token = None
        connection.token_expires_at = None
        connection.revoked_at = utcnow()
        db.commit()
    return connection_response(connection)


def photo_weight(db, user_id: str, capture_date: date) -> float | None:
    entries = db.scalars(
        select(Entry)
        .join(Day)
        .where(
            Entry.user_id == user_id,
            Entry.category == "weight",
            Day.date == capture_date,
        )
        .order_by(Entry.created_at.desc())
    ).all()
    for entry in entries:
        value = (entry.values or {}).get("kg")
        if isinstance(value, (int, float)):
            return float(value)
    return None


def photo_response(photo: ProgressPhoto, weight: float | None) -> ProgressPhotoResponse:
    return ProgressPhotoResponse(
        id=photo.id,
        user_id=photo.user_id,
        category=photo.category,
        capture_date=photo.capture_date,
        original_filename=photo.original_filename,
        mime_type=photo.mime_type,
        size_bytes=photo.size_bytes,
        width=photo.width,
        height=photo.height,
        upload_status=photo.upload_status,
        local_client_id=photo.local_client_id,
        note=photo.note,
        content_url=(
            f"/v1/progress-photos/{photo.id}/content"
            if photo.upload_status == "uploaded" and photo.deleted_at is None
            else None
        ),
        weight_kg=weight,
        created_at=photo.created_at,
        updated_at=photo.updated_at,
    )


def mark_connection_lost(db, connection: CloudConnection) -> None:
    connection.encrypted_access_token = None
    connection.encrypted_refresh_token = None
    connection.token_expires_at = None
    connection.revoked_at = utcnow()
    upsert_notification(
        db,
        recipient_id=connection.user_id,
        notification_type="onedrive_connection_lost",
        title="Connexion OneDrive interrompue",
        body="Reconnectez OneDrive pour reprendre les envois.",
        related_entity_type="cloud_connection",
        related_entity_id=connection.id,
    )
    db.commit()


@router.post(
    "/progress-photos",
    response_model=ProgressPhotoResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_progress_photo(
    request: Request,
    db: DbSession,
    user: CurrentUser,
    provider: Provider,
    category: PhotoCategory,
    capture_date: date,
    local_client_id: Annotated[str, Query(min_length=8, max_length=100)],
    original_filename: Annotated[
        str, Query(min_length=1, max_length=255)
    ] = "photo.jpg",
    content_length: Annotated[int | None, Header(alias="Content-Length")] = None,
) -> ProgressPhotoResponse:
    require_role(user, "student")
    existing = db.scalar(
        select(ProgressPhoto).where(
            ProgressPhoto.user_id == user.id,
            ProgressPhoto.local_client_id == local_client_id,
        )
    )
    if existing is not None and existing.upload_status == "uploaded":
        return photo_response(
            existing, photo_weight(db, user.id, existing.capture_date)
        )
    if content_length and content_length > settings.progress_photo_max_input_bytes:
        raise HTTPException(status_code=413, detail="Photo trop volumineuse")
    connection = active_connection(db, user.id)
    raw = await request.body()
    try:
        content, width, height, digest = process_photo(raw, settings)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    photo = existing or ProgressPhoto(
        user_id=user.id,
        category=category,
        capture_date=capture_date,
        provider="onedrive",
        original_filename=original_filename,
        mime_type="image/jpeg",
        size_bytes=len(content),
        sha256=digest,
        width=width,
        height=height,
        upload_status="pending_upload",
        local_client_id=local_client_id,
    )
    if existing is None:
        db.add(photo)
    else:
        photo.category = category
        photo.capture_date = capture_date
        photo.mime_type = "image/jpeg"
        photo.size_bytes = len(content)
        photo.sha256 = digest
        photo.width = width
        photo.height = height
    photo.upload_status = "uploading"
    db.commit()
    try:
        filename = f"{capture_date.isoformat()}-{photo.id}.jpg"
        photo.external_file_id, photo.external_parent_id = provider.upload(
            db, connection, category, capture_date, filename, content
        )
    except CloudRevoked as exc:
        photo.upload_status = "failed"
        db.commit()
        mark_connection_lost(db, connection)
        raise HTTPException(status_code=503, detail="Reconnectez OneDrive") from exc
    except CloudError as exc:
        photo.upload_status = "failed"
        db.commit()
        raise HTTPException(status_code=503, detail="Upload OneDrive reporté") from exc
    photo.upload_status = "uploaded"
    photo.updated_at = utcnow()
    relationships = db.scalars(
        select(CoachStudentRelationship).where(
            CoachStudentRelationship.student_id == user.id,
            CoachStudentRelationship.status == "accepted",
        )
    ).all()
    for relationship in relationships:
        if (
            relationship.permissions
            and relationship.permissions.can_view_progress_photos
        ):
            upsert_notification(
                db,
                recipient_id=relationship.coach_id,
                notification_type="progress_photo_uploaded",
                title="Nouvelle photo",
                body="Un élève lié a ajouté une photo de progression.",
                related_entity_type="progress_photo",
                related_entity_id=photo.id,
            )
    write_audit(
        db, user.id, "upload_progress_photo", None, None, {"photo_id": photo.id}
    )
    db.commit()
    db.refresh(photo)
    return photo_response(photo, photo_weight(db, user.id, photo.capture_date))


def photo_scope(db, user, student_id: str | None) -> tuple[str, bool]:
    if user.role == "student":
        if student_id and student_id != user.id:
            raise HTTPException(status_code=404, detail="Galerie indisponible")
        return user.id, True
    if user.role == "coach" and student_id:
        relationship = accepted_coach_relationship(db, user.id, student_id)
        if not (
            relationship.permissions
            and relationship.permissions.can_view_progress_photos
        ):
            raise HTTPException(status_code=404, detail="Galerie indisponible")
        return student_id, bool(relationship.permissions.can_view_weight)
    raise HTTPException(status_code=403, detail="Action non autorisée")


@router.get("/progress-photos", response_model=list[ProgressPhotoResponse])
def list_progress_photos(
    db: DbSession,
    user: CurrentUser,
    student_id: str | None = None,
    category: PhotoCategory | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> list[ProgressPhotoResponse]:
    owner_id, include_weight = photo_scope(db, user, student_id)
    statement = select(ProgressPhoto).where(
        ProgressPhoto.user_id == owner_id,
        ProgressPhoto.deleted_at.is_(None),
        ProgressPhoto.upload_status == "uploaded",
    )
    if category:
        statement = statement.where(ProgressPhoto.category == category)
    if date_from:
        statement = statement.where(ProgressPhoto.capture_date >= date_from)
    if date_to:
        statement = statement.where(ProgressPhoto.capture_date <= date_to)
    photos = db.scalars(
        statement.order_by(
            ProgressPhoto.capture_date.desc(), ProgressPhoto.created_at.desc()
        )
    ).all()
    return [
        photo_response(
            photo,
            photo_weight(db, owner_id, photo.capture_date) if include_weight else None,
        )
        for photo in photos
    ]


def authorized_photo(db, user, photo_id: str) -> tuple[ProgressPhoto, CloudConnection]:
    photo = db.scalar(
        select(ProgressPhoto).where(
            ProgressPhoto.id == photo_id,
            ProgressPhoto.deleted_at.is_(None),
            ProgressPhoto.upload_status == "uploaded",
        )
    )
    if photo is None:
        raise HTTPException(status_code=404, detail="Photo indisponible")
    if user.role == "student":
        if photo.user_id != user.id:
            raise HTTPException(status_code=404, detail="Photo indisponible")
    elif user.role == "coach":
        relationship = accepted_coach_relationship(db, user.id, photo.user_id)
        if not (
            relationship.permissions
            and relationship.permissions.can_view_progress_photos
        ):
            raise HTTPException(status_code=404, detail="Photo indisponible")
    else:
        raise HTTPException(status_code=403, detail="Action non autorisée")
    return photo, active_connection(db, photo.user_id)


@router.get("/progress-photos/{photo_id}/content")
def read_progress_photo_content(
    photo_id: str, db: DbSession, user: CurrentUser, provider: Provider
) -> Response:
    photo, connection = authorized_photo(db, user, photo_id)
    try:
        content = provider.download(db, connection, photo.external_file_id or "")
    except CloudFileMissing as exc:
        photo.upload_status = "deleted"
        photo.deleted_at = utcnow()
        db.commit()
        raise HTTPException(status_code=404, detail="Photo indisponible") from exc
    except CloudRevoked as exc:
        mark_connection_lost(db, connection)
        raise HTTPException(status_code=503, detail="Reconnectez OneDrive") from exc
    except CloudError as exc:
        raise HTTPException(
            status_code=503, detail="Photo temporairement indisponible"
        ) from exc
    if user.role == "coach":
        write_audit(
            db,
            user.id,
            "read_progress_photo",
            None,
            None,
            {"photo_id": photo.id, "student_id": photo.user_id},
        )
        db.commit()
    return Response(
        content=content,
        media_type=photo.mime_type,
        headers={
            "Cache-Control": "private, no-store, max-age=0",
            "Pragma": "no-cache",
            "Content-Disposition": f'inline; filename="{photo.id}.jpg"',
        },
    )


@router.patch("/progress-photos/{photo_id}", response_model=ProgressPhotoResponse)
def update_progress_photo(
    photo_id: str,
    payload: ProgressPhotoNoteUpdate,
    db: DbSession,
    user: CurrentUser,
) -> ProgressPhotoResponse:
    require_role(user, "student")
    photo = db.scalar(
        select(ProgressPhoto).where(
            ProgressPhoto.id == photo_id,
            ProgressPhoto.user_id == user.id,
            ProgressPhoto.deleted_at.is_(None),
        )
    )
    if photo is None:
        raise HTTPException(status_code=404, detail="Photo indisponible")
    photo.note = payload.note
    photo.updated_at = utcnow()
    db.commit()
    db.refresh(photo)
    return photo_response(photo, photo_weight(db, user.id, photo.capture_date))


@router.delete("/progress-photos/{photo_id}", status_code=204)
def delete_progress_photo(
    photo_id: str, db: DbSession, user: CurrentUser, provider: Provider
) -> Response:
    require_role(user, "student")
    photo = db.scalar(
        select(ProgressPhoto).where(
            ProgressPhoto.id == photo_id,
            ProgressPhoto.user_id == user.id,
            ProgressPhoto.deleted_at.is_(None),
        )
    )
    if photo is None:
        return Response(status_code=204)
    connection = active_connection(db, user.id)
    try:
        if photo.external_file_id:
            provider.delete(db, connection, photo.external_file_id)
    except CloudRevoked as exc:
        mark_connection_lost(db, connection)
        raise HTTPException(status_code=503, detail="Reconnectez OneDrive") from exc
    except CloudError as exc:
        raise HTTPException(
            status_code=503, detail="Suppression OneDrive reportée"
        ) from exc
    photo.upload_status = "deleted"
    photo.deleted_at = utcnow()
    write_audit(
        db, user.id, "delete_progress_photo", None, None, {"photo_id": photo.id}
    )
    db.commit()
    return Response(status_code=204)
