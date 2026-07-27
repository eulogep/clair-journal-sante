from datetime import date

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .coaching import (
    CATEGORY_PERMISSION,
    accepted_coach_relationship,
    require_role,
)
from .dependencies import CurrentUser, DbSession
from .models import (
    CoachStudentRelationship,
    Day,
    Notification,
    User,
    utcnow,
)
from .schemas import (
    CoachStudentPermissions,
    DayResponse,
    NotificationResponse,
)
from .services import day_response, upsert_notification, write_audit


router = APIRouter(prefix="/v1", tags=["reports", "notifications"])


def locked_owned_day(
    db: Session, user_id: str, day_date: date
) -> Day:
    day = db.scalar(
        select(Day)
        .where(Day.user_id == user_id, Day.date == day_date)
        .with_for_update()
    )
    if day is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Rapport indisponible",
        )
    return day


def complete_report_record(
    db: Session, user: User, day: Day
) -> DayResponse:
    require_role(user, "student")
    if day.status in {"completed", "reviewed"}:
        return day_response(day)
    now = utcnow()
    day.status = "completed"
    day.completed_at = now
    day.reviewed_at = None
    day.reviewed_by_id = None
    relationships = db.scalars(
        select(CoachStudentRelationship).where(
            CoachStudentRelationship.student_id == user.id,
            CoachStudentRelationship.status == "accepted",
        )
    ).all()
    for relationship in relationships:
        if relationship.coach.role == "coach":
            upsert_notification(
                db,
                recipient_id=relationship.coach_id,
                notification_type="student_report_completed",
                title="Rapport journalier terminé",
                body="Un élève lié a terminé un rapport journalier.",
                related_entity_type="day",
                related_entity_id=day.id,
            )
    write_audit(
        db,
        user.id,
        "complete_report",
        None,
        None,
        {"day_id": day.id, "status": "completed"},
    )
    db.commit()
    db.refresh(day)
    return day_response(day)


def reopen_report_record(
    db: Session, user: User, day: Day
) -> DayResponse:
    require_role(user, "student")
    if day.status in {"draft", "reopened"}:
        return day_response(day)
    day.status = "reopened"
    day.reopened_at = utcnow()
    day.reviewed_at = None
    day.reviewed_by_id = None
    write_audit(
        db,
        user.id,
        "reopen_report",
        None,
        None,
        {"day_id": day.id, "status": "reopened"},
    )
    db.commit()
    db.refresh(day)
    return day_response(day)


@router.post("/reports/{day_date}/complete", response_model=DayResponse)
def complete_report(
    day_date: date, db: DbSession, user: CurrentUser
) -> DayResponse:
    day = locked_owned_day(db, user.id, day_date)
    return complete_report_record(db, user, day)


@router.post("/reports/{day_date}/reopen", response_model=DayResponse)
def reopen_report(
    day_date: date, db: DbSession, user: CurrentUser
) -> DayResponse:
    day = locked_owned_day(db, user.id, day_date)
    return reopen_report_record(db, user, day)


@router.post(
    "/coach/students/{student_id}/reports/{day_date}/review",
    response_model=DayResponse,
)
def review_student_report(
    student_id: str,
    day_date: date,
    db: DbSession,
    user: CurrentUser,
) -> DayResponse:
    require_role(user, "coach")
    relationship = accepted_coach_relationship(db, user.id, student_id)
    permissions = CoachStudentPermissions.model_validate(
        relationship.permissions
    ).model_dump()
    if not any(
        permissions.get(permission)
        for permission in set(CATEGORY_PERMISSION.values())
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Rapport indisponible",
        )
    day = locked_owned_day(db, student_id, day_date)
    if day.status in {"draft", "reopened"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Le rapport n’est pas terminé",
        )
    if day.status == "reviewed":
        return day_response(day)
    day.status = "reviewed"
    day.reviewed_at = utcnow()
    day.reviewed_by_id = user.id
    upsert_notification(
        db,
        recipient_id=student_id,
        notification_type="coach_report_reviewed",
        title="Rapport consulté",
        body="Un coach lié a consulté un rapport journalier.",
        related_entity_type="day",
        related_entity_id=day.id,
    )
    write_audit(
        db,
        user.id,
        "review_report",
        None,
        None,
        {"day_id": day.id, "student_id": student_id},
    )
    db.commit()
    db.refresh(day)
    return day_response(day)


def notification_response(notification: Notification) -> NotificationResponse:
    return NotificationResponse(
        id=notification.id,
        recipient_id=notification.recipient_id,
        type=notification.type,
        title=notification.title,
        body=notification.body,
        related_entity_type=notification.related_entity_type,
        related_entity_id=notification.related_entity_id,
        read_at=notification.read_at,
        created_at=notification.created_at,
    )


@router.get("/notifications", response_model=list[NotificationResponse])
def list_notifications(
    db: DbSession, user: CurrentUser, limit: int = 50
) -> list[NotificationResponse]:
    safe_limit = max(1, min(limit, 100))
    notifications = db.scalars(
        select(Notification)
        .where(Notification.recipient_id == user.id)
        .order_by(Notification.created_at.desc())
        .limit(safe_limit)
    ).all()
    return [
        notification_response(notification) for notification in notifications
    ]


@router.post(
    "/notifications/{notification_id}/read",
    response_model=NotificationResponse,
)
def mark_notification_read(
    notification_id: str, db: DbSession, user: CurrentUser
) -> NotificationResponse:
    notification = db.scalar(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.recipient_id == user.id,
        )
    )
    if notification is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification indisponible",
        )
    if notification.read_at is None:
        notification.read_at = utcnow()
        db.commit()
        db.refresh(notification)
    return notification_response(notification)
