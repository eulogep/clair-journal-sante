from collections import defaultdict
from datetime import date, timedelta

from fastapi import APIRouter
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from .coaching import (
    CATEGORY_PERMISSION,
    display_name,
    relationship_can_view_report,
    require_role,
)
from .dependencies import CurrentUser, DbSession
from .models import (
    CoachInvitation,
    CoachStudentRelationship,
    Day,
    Entry,
    Notification,
    User,
    utcnow,
)
from .schemas import (
    CoachActivitySummary,
    CoachDashboardResponse,
    CoachDashboardSummary,
    CoachReportSummary,
    CoachStudentDashboardCard,
    CoachStudentPermissions,
    CoachWeightSummary,
)


router = APIRouter(prefix="/v1", tags=["coach-dashboard"])
FINAL_REPORT_STATUSES = ("completed", "reviewed")


def latest_entries(
    db: Session, student_ids: list[str], category: str
) -> dict[str, Entry]:
    if not student_ids:
        return {}
    ranked = (
        select(
            Entry.id.label("entry_id"),
            func.row_number()
            .over(
                partition_by=Entry.user_id,
                order_by=(Day.date.desc(), Entry.created_at.desc()),
            )
            .label("position"),
        )
        .join(Day, Day.id == Entry.day_id)
        .where(
            Entry.user_id.in_(student_ids),
            Entry.category == category,
            Day.status.in_(FINAL_REPORT_STATUSES),
        )
        .subquery()
    )
    entries = db.scalars(
        select(Entry)
        .join(ranked, ranked.c.entry_id == Entry.id)
        .where(ranked.c.position == 1)
        .options(selectinload(Entry.day))
    ).all()
    return {entry.user_id: entry for entry in entries}


def latest_reports(
    db: Session, student_ids: list[str]
) -> dict[str, Day]:
    if not student_ids:
        return {}
    ranked = (
        select(
            Day.id.label("day_id"),
            func.row_number()
            .over(
                partition_by=Day.user_id,
                order_by=(Day.date.desc(), Day.updated_at.desc()),
            )
            .label("position"),
        )
        .where(
            Day.user_id.in_(student_ids),
            Day.status.in_(FINAL_REPORT_STATUSES),
        )
        .subquery()
    )
    days = db.scalars(
        select(Day)
        .join(ranked, ranked.c.day_id == Day.id)
        .where(ranked.c.position == 1)
    ).all()
    return {day.user_id: day for day in days}


def report_summary(
    day: Day, student_name: str
) -> CoachReportSummary:
    return CoachReportSummary(
        student_id=day.user_id,
        student_name=student_name,
        date=day.date,
        status=day.status,
        completed_at=day.completed_at,
        reviewed_at=day.reviewed_at,
    )


@router.get("/coach/dashboard", response_model=CoachDashboardResponse)
def read_coach_dashboard(
    db: DbSession, user: CurrentUser
) -> CoachDashboardResponse:
    require_role(user, "coach")
    now = utcnow()
    today = date.today()
    week_start = today - timedelta(days=6)
    relationships = db.scalars(
        select(CoachStudentRelationship)
        .where(
            CoachStudentRelationship.coach_id == user.id,
            CoachStudentRelationship.status == "accepted",
        )
        .options(
            selectinload(CoachStudentRelationship.student).selectinload(
                User.student_profile
            ),
            selectinload(CoachStudentRelationship.permissions),
        )
    ).all()
    viewable = [
        relationship
        for relationship in relationships
        if relationship_can_view_report(relationship)
    ]
    viewable_ids = [relationship.student_id for relationship in viewable]
    names = {
        relationship.student_id: display_name(
            relationship.student, "Élève Clair"
        )
        for relationship in relationships
    }

    recent_days = (
        db.scalars(
            select(Day)
            .where(
                Day.user_id.in_(viewable_ids),
                Day.status.in_(FINAL_REPORT_STATUSES),
                Day.date >= week_start,
            )
            .order_by(Day.date.desc())
        ).all()
        if viewable_ids
        else []
    )
    recent_report_days = (
        db.scalars(
            select(Day)
            .where(
                Day.user_id.in_(viewable_ids),
                Day.status.in_(FINAL_REPORT_STATUSES),
            )
            .order_by(Day.date.desc(), Day.updated_at.desc())
            .limit(20)
        ).all()
        if viewable_ids
        else []
    )
    latest_days = latest_reports(db, viewable_ids)
    weight_student_ids = [
        relationship.student_id
        for relationship in viewable
        if relationship.permissions.can_view_weight
    ]
    activity_student_ids = [
        relationship.student_id
        for relationship in viewable
        if relationship.permissions.can_view_activity
    ]
    sleep_student_ids = [
        relationship.student_id
        for relationship in viewable
        if relationship.permissions.can_view_sleep
    ]
    weights = latest_entries(db, weight_student_ids, "weight")
    activities = latest_entries(db, activity_student_ids, "activity")
    sleep_entries = (
        db.scalars(
            select(Entry)
            .join(Day, Day.id == Entry.day_id)
            .where(
                Entry.user_id.in_(sleep_student_ids),
                Entry.category == "sleep",
                Day.status.in_(FINAL_REPORT_STATUSES),
                Day.date >= week_start,
            )
        ).all()
        if sleep_student_ids
        else []
    )
    sleep_values: dict[str, list[float]] = defaultdict(list)
    for entry in sleep_entries:
        hours = (entry.values or {}).get("hours")
        if isinstance(hours, (int, float)):
            sleep_values[entry.user_id].append(float(hours))

    completed_days: dict[str, set] = defaultdict(set)
    for day in recent_days:
        completed_days[day.user_id].add(day.date)

    unread_report_rows = (
        db.execute(
            select(Day.user_id, func.count(Notification.id))
            .join(
                Notification,
                Notification.related_entity_id == Day.id,
            )
            .where(
                Notification.recipient_id == user.id,
                Notification.type == "student_report_completed",
                Notification.related_entity_type == "day",
                Notification.read_at.is_(None),
                Day.user_id.in_(viewable_ids),
            )
            .group_by(Day.user_id)
        ).all()
        if viewable_ids
        else []
    )
    unread_by_student = {
        student_id: count for student_id, count in unread_report_rows
    }
    cards: list[CoachStudentDashboardCard] = []
    for relationship in relationships:
        permissions = CoachStudentPermissions.model_validate(
            relationship.permissions
        )
        can_view_reports = relationship_can_view_report(relationship)
        last_day = latest_days.get(relationship.student_id)
        weight = weights.get(relationship.student_id)
        activity = activities.get(relationship.student_id)
        hours = sleep_values.get(relationship.student_id, [])
        authorized_categories = [
            category
            for category, permission in CATEGORY_PERMISSION.items()
            if getattr(permissions, permission)
        ]
        cards.append(
            CoachStudentDashboardCard(
                relationship_id=relationship.id,
                student_id=relationship.student_id,
                student_name=names[relationship.student_id],
                authorized_categories=authorized_categories,
                can_view_reports=can_view_reports,
                last_report=(
                    report_summary(last_day, names[relationship.student_id])
                    if last_day is not None
                    else None
                ),
                completed_days_7=(
                    len(completed_days[relationship.student_id])
                    if can_view_reports
                    else None
                ),
                has_completed_report_today=(
                    today in completed_days[relationship.student_id]
                    if can_view_reports
                    else None
                ),
                last_weight=(
                    CoachWeightSummary(
                        date=weight.day.date,
                        kg=float(weight.values["kg"]),
                    )
                    if weight is not None
                    and isinstance((weight.values or {}).get("kg"), (int, float))
                    else None
                ),
                average_sleep_hours_7=(
                    round(sum(hours) / len(hours), 1) if hours else None
                ),
                latest_activity=(
                    CoachActivitySummary(
                        date=activity.day.date,
                        title=activity.title,
                    )
                    if activity is not None
                    else None
                ),
                unread_report_notifications=unread_by_student.get(
                    relationship.student_id, 0
                ),
            )
        )
    cards.sort(key=lambda card: card.student_name.casefold())

    pending_invitations = db.scalar(
        select(func.count())
        .select_from(CoachInvitation)
        .where(
            CoachInvitation.coach_id == user.id,
            CoachInvitation.expires_at > now,
            CoachInvitation.accepted_at.is_(None),
            CoachInvitation.declined_at.is_(None),
            CoachInvitation.revoked_at.is_(None),
        )
    )
    unread_notifications = db.scalar(
        select(func.count())
        .select_from(Notification)
        .where(
            Notification.recipient_id == user.id,
            Notification.read_at.is_(None),
        )
    )
    unreviewed_reports = (
        db.scalar(
            select(func.count())
            .select_from(Day)
            .where(
                Day.user_id.in_(viewable_ids),
                Day.status == "completed",
            )
        )
        if viewable_ids
        else 0
    )
    active_students = len({day.user_id for day in recent_days})
    return CoachDashboardResponse(
        generated_at=now,
        summary=CoachDashboardSummary(
            total_students=len(relationships),
            active_students_7=active_students,
            pending_invitations=pending_invitations or 0,
            completed_reports_7=len(recent_days),
            unreviewed_reports=unreviewed_reports or 0,
            unread_notifications=unread_notifications or 0,
        ),
        students=cards,
        recent_reports=[
            report_summary(day, names[day.user_id])
            for day in recent_report_days
        ],
    )
