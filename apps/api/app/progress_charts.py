from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from .coaching import (
    accepted_coach_relationship,
    display_name,
    relationship_can_view_report,
)
from .dependencies import CurrentUser, DbSession
from .models import Day, Entry, Goal, GoalTask, TaskCompletion
from .schemas import ProgressChartsResponse, ProgressPoint, ProgressSeries


router = APIRouter(prefix="/v1", tags=["progress-charts"])
FINAL_REPORT_STATUSES = ("completed", "reviewed")
Metric = Literal[
    "weight",
    "calories",
    "protein",
    "carbohydrates",
    "fat",
    "hydration",
    "sleep",
    "energy",
    "activity",
    "report_frequency",
    "goals_completed",
    "tasks_completed",
]
METRICS: dict[Metric, tuple[str, str, str]] = {
    "weight": ("Poids", "kg", "latest"),
    "calories": ("Calories estimées", "kcal", "sum"),
    "protein": ("Protéines estimées", "g", "sum"),
    "carbohydrates": ("Glucides estimés", "g", "sum"),
    "fat": ("Lipides estimés", "g", "sum"),
    "hydration": ("Hydratation déclarée", "ml", "sum"),
    "sleep": ("Sommeil déclaré", "h", "sum"),
    "energy": ("Énergie déclarée", "/5", "average"),
    "activity": ("Activité déclarée", "min", "sum"),
    "report_frequency": ("Rapports finalisés", "rapport", "count"),
    "goals_completed": ("Objectifs terminés", "objectif", "count"),
    "tasks_completed": ("Tâches complétées", "tâche", "count"),
}
ENTRY_PERMISSION_METRICS = {
    "can_view_weight": {"weight"},
    "can_view_nutrition": {"calories", "protein", "carbohydrates", "fat"},
    "can_view_hydration": {"hydration"},
    "can_view_sleep": {"sleep"},
    "can_view_wellbeing": {"energy"},
    "can_view_activity": {"activity"},
}


def numeric(value) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return None


def day_keys(start: date, end: date) -> list[date]:
    return [start + timedelta(days=offset) for offset in range((end - start).days + 1)]


def authorized_metrics(
    db, user, student_id: str | None
) -> tuple[str, str, set[Metric], str | None]:
    if user.role == "student":
        if student_id and student_id != user.id:
            raise HTTPException(status_code=404, detail="Graphiques indisponibles")
        return user.id, display_name(user, "Élève Clair"), set(METRICS), None
    if user.role != "coach" or not student_id:
        raise HTTPException(status_code=403, detail="Action non autorisée")
    relationship = accepted_coach_relationship(db, user.id, student_id)
    allowed: set[Metric] = set()
    permissions = relationship.permissions
    for permission, metrics in ENTRY_PERMISSION_METRICS.items():
        if permissions and getattr(permissions, permission):
            allowed.update(metrics)
    if relationship_can_view_report(relationship):
        allowed.add("report_frequency")
    if permissions and permissions.can_assign_goals:
        allowed.update({"goals_completed", "tasks_completed"})
    return (
        student_id,
        display_name(relationship.student, "Élève Clair"),
        allowed,
        user.id,
    )


def add_value(values, metric: Metric, day_date: date, value: float) -> None:
    values[metric][day_date].append(value)


@router.get("/progress-charts", response_model=ProgressChartsResponse)
def read_progress_charts(
    db: DbSession,
    user: CurrentUser,
    period: int = Query(default=30),
    student_id: str | None = None,
    date_to: date | None = Query(default=None),
) -> ProgressChartsResponse:
    if period not in {7, 30, 90}:
        raise HTTPException(
            status_code=422, detail="Période autorisée : 7, 30 ou 90 jours"
        )
    owner_id, owner_name, allowed, coach_id = authorized_metrics(db, user, student_id)
    end = date_to or date.today()
    start = end - timedelta(days=period - 1)
    days = db.scalars(
        select(Day).where(
            Day.user_id == owner_id,
            Day.date >= start,
            Day.date <= end,
        )
    ).all()
    if coach_id:
        days = [day for day in days if day.status in FINAL_REPORT_STATUSES]
    day_by_id = {day.id: day for day in days}
    entries = (
        db.scalars(
            select(Entry).where(Entry.day_id.in_(day_by_id)).order_by(Entry.created_at)
        ).all()
        if day_by_id
        else []
    )
    values: dict[Metric, dict[date, list[float]]] = defaultdict(
        lambda: defaultdict(list)
    )
    category_metrics: dict[str, dict[str, Metric]] = {
        "food": {
            "calories": "calories",
            "protein": "protein",
            "carbs": "carbohydrates",
            "fat": "fat",
        },
        "hydration": {"ml": "hydration"},
        "sleep": {"hours": "sleep"},
        "activity": {"minutes": "activity"},
        "weight": {"kg": "weight"},
    }
    incomplete = set()
    for entry in entries:
        day_date = day_by_id[entry.day_id].date
        entry_values = entry.values or {}
        for key, metric in category_metrics.get(entry.category, {}).items():
            value = numeric(entry_values.get(key))
            if entry.category == "food" and entry_values.get("grams") is None and entry_values.get("confidence") == "très faible":
                value = None
            if value is None and METRICS[metric][2] == "sum":
                incomplete.add((metric, day_date))
            if metric in allowed and value is not None:
                add_value(values, metric, day_date, value)
        if entry.category == "wellbeing" and "energy" in allowed:
            energy = numeric(entry_values.get("energy"))
            if energy is None:
                energy = numeric(entry_values.get("score"))
            if energy is not None and 0 <= energy <= 5:
                add_value(values, "energy", day_date, energy)

    for day in days:
        if "report_frequency" in allowed and day.status in FINAL_REPORT_STATUSES:
            add_value(values, "report_frequency", day.date, 1)

    goal_statement = select(Goal).where(
        Goal.student_id == owner_id,
        Goal.status == "completed",
    )
    if coach_id:
        goal_statement = goal_statement.where(Goal.coach_id == coach_id)
    if "goals_completed" in allowed:
        for goal in db.scalars(goal_statement).all():
            completed_date = goal.updated_at.date()
            if start <= completed_date <= end:
                add_value(values, "goals_completed", completed_date, 1)

    completion_statement = (
        select(TaskCompletion)
        .join(GoalTask, GoalTask.id == TaskCompletion.task_id)
        .join(Goal, Goal.id == GoalTask.goal_id)
        .where(
            TaskCompletion.student_id == owner_id,
            TaskCompletion.completion_date >= start,
            TaskCompletion.completion_date <= end,
        )
    )
    if coach_id:
        completion_statement = completion_statement.where(Goal.coach_id == coach_id)
    if "tasks_completed" in allowed:
        for completion in db.scalars(completion_statement).all():
            add_value(values, "tasks_completed", completion.completion_date, 1)

    dates = day_keys(start, end)
    series: list[ProgressSeries] = []
    for metric in METRICS:
        if metric not in allowed:
            continue
        label, unit, aggregation = METRICS[metric]
        points = []
        for day_date in dates:
            samples = values[metric].get(day_date, [])
            value = None
            if samples and (metric, day_date) not in incomplete:
                if aggregation == "latest":
                    value = samples[-1]
                elif aggregation == "average":
                    value = sum(samples) / len(samples)
                else:
                    value = sum(samples)
            elif aggregation == "count":
                value = 0
            points.append(
                ProgressPoint(
                    date=day_date,
                    value=round(value, 2) if value is not None else None,
                )
            )
        series.append(
            ProgressSeries(
                metric=metric,
                label=label,
                unit=unit,
                aggregation=aggregation,
                points=points,
            )
        )
    return ProgressChartsResponse(
        student_id=owner_id,
        student_name=owner_name,
        period_days=period,
        date_from=start,
        date_to=end,
        series=series,
        disclaimer=(
            "Données déclarées ou estimées, présentées sans interprétation médicale."
        ),
        generated_at=datetime.now(timezone.utc),
    )
