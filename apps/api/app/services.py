import hashlib
import json
import math
from datetime import date
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import (
    AuditEvent,
    Day,
    Entry,
    IdempotencyRecord,
    Notification,
    utcnow,
)
from .schemas import DailyTotals, DayResponse, EntryCreate, EntryResponse


def get_owned_day(db: Session, user_id: str, day_date: date) -> Day | None:
    return db.scalar(select(Day).where(Day.user_id == user_id, Day.date == day_date))


def get_or_create_day(db: Session, user_id: str, payload: EntryCreate) -> Day:
    day = get_owned_day(db, user_id, payload.date)
    if day is None:
        day = Day(user_id=user_id, date=payload.date, timezone=payload.timezone)
        db.add(day)
        db.flush()
    if day_is_locked(day):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ce rapport doit être rouvert avant modification",
        )
    return day


def day_is_locked(day: Day) -> bool:
    return day.status in {"completed", "reviewed", "closed"}


def get_owned_entry(db: Session, user_id: str, entry_id: str) -> Entry:
    entry = db.scalar(
        select(Entry).where(Entry.id == entry_id, Entry.user_id == user_id)
    )
    if entry is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Entrée introuvable"
        )
    return entry


def entry_snapshot(entry: Entry) -> dict[str, Any]:
    return {
        "id": entry.id,
        "category": entry.category,
        "estimated": entry.estimated,
        "confidence": entry.confidence,
    }


def write_audit(
    db: Session,
    user_id: str,
    action: str,
    entry: Entry | None,
    before: dict | None,
    after: dict | None,
) -> None:
    db.add(
        AuditEvent(
            user_id=user_id,
            entry_id=entry.id if entry else None,
            action=action,
            before=before,
            after=after,
        )
    )


def upsert_notification(
    db: Session,
    *,
    recipient_id: str,
    notification_type: str,
    title: str,
    body: str,
    related_entity_type: str,
    related_entity_id: str,
) -> Notification:
    notification = db.scalar(
        select(Notification).where(
            Notification.recipient_id == recipient_id,
            Notification.type == notification_type,
            Notification.related_entity_type == related_entity_type,
            Notification.related_entity_id == related_entity_id,
        )
    )
    now = utcnow()
    if notification is None:
        notification = Notification(
            recipient_id=recipient_id,
            type=notification_type,
            title=title,
            body=body,
            related_entity_type=related_entity_type,
            related_entity_id=related_entity_id,
            created_at=now,
        )
        db.add(notification)
    else:
        notification.title = title
        notification.body = body
        notification.read_at = None
        notification.created_at = now
    return notification


def request_hash(payload: EntryCreate) -> str:
    body = json.dumps(
        payload.model_dump(mode="json"), sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(body.encode()).hexdigest()


def daily_totals(entries: list[Entry]) -> DailyTotals:
    totals = DailyTotals()
    mappings = {"calories_estimated": ("food", "calories"), "protein_g": ("food", "protein"),
                "carbohydrates_g": ("food", "carbs"), "fat_g": ("food", "fat"),
                "water_ml": ("hydration", "ml")}
    for field, (category, key) in mappings.items():
        relevant = [e for e in entries if e.category == category]
        samples = []
        for entry in relevant:
            values = entry.values or {}
            value = values.get(key)
            if category == "food" and values.get("grams") is None and values.get("confidence") == "très faible":
                continue
            if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
                samples.append(value)
        setattr(totals, field, sum(samples))
        totals.coverage[field] = "missing" if not samples else "complete" if len(samples) == len(relevant) else "partial"
    return totals


def day_response(day: Day) -> DayResponse:
    return DayResponse(
        id=day.id,
        date=day.date,
        timezone=day.timezone,
        status=day.status,
        entries=[EntryResponse.model_validate(entry) for entry in day.entries],
        totals=daily_totals(day.entries),
        completed_at=day.completed_at,
        reviewed_at=day.reviewed_at,
        reviewed_by=day.reviewed_by_id,
        reopened_at=day.reopened_at,
        created_at=day.created_at,
        updated_at=day.updated_at,
    )


def find_idempotency(db: Session, user_id: str, key: str) -> IdempotencyRecord | None:
    return db.scalar(
        select(IdempotencyRecord).where(
            IdempotencyRecord.user_id == user_id, IdempotencyRecord.key == key
        )
    )
