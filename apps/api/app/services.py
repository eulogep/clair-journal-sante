import hashlib
import json
from datetime import date
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import AuditEvent, Day, Entry, IdempotencyRecord
from .schemas import DailyTotals, EntryCreate


def get_owned_day(db: Session, user_id: str, day_date: date) -> Day | None:
    return db.scalar(select(Day).where(Day.user_id == user_id, Day.date == day_date))


def get_or_create_day(db: Session, user_id: str, payload: EntryCreate) -> Day:
    day = get_owned_day(db, user_id, payload.date)
    if day is None:
        day = Day(user_id=user_id, date=payload.date, timezone=payload.timezone)
        db.add(day)
        db.flush()
    if day.status == "closed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Cette journée est clôturée"
        )
    return day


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
        "title": entry.title,
        "source": entry.source,
        "values": entry.values,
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


def request_hash(payload: EntryCreate) -> str:
    body = json.dumps(
        payload.model_dump(mode="json"), sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(body.encode()).hexdigest()


def daily_totals(entries: list[Entry]) -> DailyTotals:
    totals = DailyTotals()
    for entry in entries:
        values = entry.values or {}
        if entry.category == "food":
            totals.calories_estimated += float(values.get("calories", 0) or 0)
            totals.protein_g += float(values.get("protein", 0) or 0)
            totals.carbohydrates_g += float(values.get("carbs", 0) or 0)
            totals.fat_g += float(values.get("fat", 0) or 0)
        if entry.category == "hydration":
            totals.water_ml += float(values.get("ml", 0) or 0)
    return totals


def find_idempotency(db: Session, user_id: str, key: str) -> IdempotencyRecord | None:
    return db.scalar(
        select(IdempotencyRecord).where(
            IdempotencyRecord.user_id == user_id, IdempotencyRecord.key == key
        )
    )
