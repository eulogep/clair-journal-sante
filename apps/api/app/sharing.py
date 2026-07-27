import hashlib
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Day, Entry, ShareLink
from .schemas import (
    PublicShareDay,
    PublicShareEntry,
    PublicShareResponse,
    ShareLinkResponse,
    SharePermissions,
)
from .services import daily_totals


CATEGORY_PERMISSION = {
    "food": "food_details",
    "activity": "activity",
    "hydration": "hydration",
    "weight": "weight",
    "sleep": "sleep",
    "wellbeing": "wellbeing",
    "digestion": "digestion",
    "symptom": "symptoms",
    "note": "notes",
}

SAFE_VALUE_KEYS = {
    "food": {
        "grams",
        "calories",
        "protein",
        "carbs",
        "fat",
        "fiber",
        "servings",
    },
    "activity": {
        "minutes",
        "sets",
        "repetitions",
        "loadKg",
        "distanceKm",
        "intensity",
    },
    "hydration": {"ml", "drink", "count"},
    "weight": {"kg"},
    "sleep": {"hours", "quality"},
    "wellbeing": {"score", "fatigue", "stress", "hunger", "soreness", "mood"},
    "digestion": {"symptoms"},
    "symptom": {"intensity", "score"},
    "note": set(),
}

DISCLAIMER = (
    "Les valeurs nutritionnelles sont des estimations basées sur les "
    "informations enregistrées. Ce résumé ne constitue pas un avis médical."
)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def share_status(link: ShareLink) -> str:
    if link.revoked_at is not None:
        return "revoked"
    if aware(link.expires_at) <= datetime.now(timezone.utc):
        return "expired"
    return "active"


def share_link_response(link: ShareLink) -> ShareLinkResponse:
    return ShareLinkResponse(
        id=link.id,
        name=link.name,
        date_from=link.date_from,
        date_to=link.date_to,
        permissions=SharePermissions.model_validate(link.permissions),
        status=share_status(link),
        expires_at=link.expires_at,
        revoked_at=link.revoked_at,
        last_accessed_at=link.last_accessed_at,
        access_count=len(link.accesses),
        created_at=link.created_at,
    )


def get_owned_share_link(db: Session, user_id: str, share_id: str) -> ShareLink:
    link = db.scalar(
        select(ShareLink).where(
            ShareLink.id == share_id, ShareLink.user_id == user_id
        )
    )
    if link is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Lien de partage introuvable",
        )
    return link


def get_active_share_by_token(db: Session, token: str) -> ShareLink | None:
    link = db.scalar(
        select(ShareLink).where(ShareLink.token_hash == token_digest(token))
    )
    return link if link is not None and share_status(link) == "active" else None


def sanitized_entry(entry: Entry) -> PublicShareEntry:
    allowed = SAFE_VALUE_KEYS.get(entry.category, set())
    values = {
        key: value
        for key, value in (entry.values or {}).items()
        if key in allowed
    }
    return PublicShareEntry(
        category=entry.category,
        title=entry.title,
        values=values,
        estimated=entry.estimated,
        confidence=entry.confidence,
    )


def public_share_response(db: Session, link: ShareLink) -> PublicShareResponse:
    permissions = SharePermissions.model_validate(link.permissions)
    days = db.scalars(
        select(Day)
        .where(
            Day.user_id == link.user_id,
            Day.date >= link.date_from,
            Day.date <= link.date_to,
        )
        .order_by(Day.date)
    ).unique().all()
    public_days: list[PublicShareDay] = []
    permission_values = permissions.model_dump()
    for day in days:
        allowed_entries = [
            entry
            for entry in day.entries
            if permission_values.get(CATEGORY_PERMISSION.get(entry.category, ""), False)
        ]
        public_days.append(
            PublicShareDay(
                date=day.date,
                totals=daily_totals(day.entries)
                if permissions.daily_summary
                else None,
                entries=[sanitized_entry(entry) for entry in allowed_entries],
            )
        )
    return PublicShareResponse(
        name=link.name,
        date_from=link.date_from,
        date_to=link.date_to,
        permissions=permissions,
        expires_at=link.expires_at,
        days=public_days,
        disclaimer=DISCLAIMER,
    )
