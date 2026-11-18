from datetime import date

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import and_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from .coaching import (
    CATEGORY_PERMISSION,
    accepted_coach_relationship,
    display_name,
    relationship_can_view_report,
    require_role,
)
from .dependencies import CurrentUser, DbSession
from .models import (
    CoachComment,
    CoachStudentPermission,
    CoachStudentRelationship,
    Day,
    Entry,
    Goal,
    GoalTask,
    TaskCompletion,
    User,
    utcnow,
)
from .schemas import (
    CoachCommentResponse,
    CoachCommentWrite,
    GoalCreate,
    GoalResponse,
    GoalTaskResponse,
    GoalTaskWrite,
    GoalUpdate,
    TaskCompletionCreate,
    TaskCompletionResponse,
)
from .services import upsert_notification, write_audit


router = APIRouter(prefix="/v1", tags=["goals", "tasks", "comments"])


def unavailable_goal() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Objectif indisponible",
    )


def can_manage_goals(relationship: CoachStudentRelationship) -> bool:
    return bool(
        relationship.permissions
        and relationship.permissions.can_assign_goals
    )


def can_comment_report(relationship: CoachStudentRelationship) -> bool:
    return bool(
        relationship.permissions
        and relationship.permissions.can_comment
        and relationship_can_view_report(relationship)
    )


def goal_options():
    return (
        selectinload(Goal.coach).selectinload(User.coach_profile),
        selectinload(Goal.student).selectinload(User.student_profile),
        selectinload(Goal.tasks).selectinload(GoalTask.completions),
    )


def effective_goal_status(goal: Goal, today: date) -> str:
    if (
        goal.status == "active"
        and goal.target_date is not None
        and goal.target_date < today
    ):
        return "expired"
    return goal.status


def task_response(
    task: GoalTask, student_id: str, today: date
) -> GoalTaskResponse:
    completions = [
        completion
        for completion in task.completions
        if completion.student_id == student_id
    ]
    return GoalTaskResponse(
        id=task.id,
        goal_id=task.goal_id,
        title=task.title,
        description=task.description,
        frequency=task.frequency,
        target_value=task.target_value,
        unit=task.unit,
        start_date=task.start_date,
        end_date=task.end_date,
        created_at=task.created_at,
        completion_count=len(completions),
        completed_today=any(
            completion.completion_date == today for completion in completions
        ),
        completions=[
            TaskCompletionResponse.model_validate(completion)
            for completion in completions
        ],
    )


def goal_response(goal: Goal) -> GoalResponse:
    today = date.today()
    tasks = [task_response(task, goal.student_id, today) for task in goal.tasks]
    completed_tasks = sum(bool(task.completion_count) for task in tasks)
    progress = round(completed_tasks * 100 / len(tasks)) if tasks else 0
    if goal.status == "completed":
        progress = 100
    return GoalResponse(
        id=goal.id,
        coach_id=goal.coach_id,
        student_id=goal.student_id,
        coach_name=display_name(goal.coach, "Coach Clair"),
        student_name=display_name(goal.student, "Élève Clair"),
        title=goal.title,
        description=goal.description,
        start_date=goal.start_date,
        target_date=goal.target_date,
        status=effective_goal_status(goal, today),
        priority=goal.priority,
        progress_percent=progress,
        tasks=tasks,
        created_at=goal.created_at,
        updated_at=goal.updated_at,
    )


def load_goal(db: Session, goal_id: str) -> Goal | None:
    return db.scalar(
        select(Goal).options(*goal_options()).where(Goal.id == goal_id)
    )


def coach_goal(
    db: Session, goal_id: str, coach: User
) -> tuple[Goal, CoachStudentRelationship]:
    goal = load_goal(db, goal_id)
    if goal is None or goal.coach_id != coach.id:
        raise unavailable_goal()
    relationship = accepted_coach_relationship(
        db, coach.id, goal.student_id
    )
    if not can_manage_goals(relationship):
        raise unavailable_goal()
    return goal, relationship


def add_task_record(
    db: Session, goal: Goal, payload: GoalTaskWrite
) -> GoalTask:
    task = GoalTask(
        goal_id=goal.id,
        title=payload.title,
        description=payload.description,
        frequency=payload.frequency,
        target_value=payload.target_value,
        unit=payload.unit,
        start_date=payload.start_date or goal.start_date,
        end_date=payload.end_date or goal.target_date,
    )
    db.add(task)
    return task


@router.post(
    "/goals",
    response_model=GoalResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_goal(
    payload: GoalCreate, db: DbSession, user: CurrentUser
) -> GoalResponse:
    require_role(user, "coach")
    relationship = accepted_coach_relationship(
        db, user.id, payload.student_id
    )
    if not can_manage_goals(relationship):
        raise unavailable_goal()
    goal = Goal(
        coach_id=user.id,
        student_id=payload.student_id,
        title=payload.title,
        description=payload.description,
        start_date=payload.start_date,
        target_date=payload.target_date,
        status=payload.status,
        priority=payload.priority,
    )
    db.add(goal)
    db.flush()
    for task_payload in payload.tasks:
        add_task_record(db, goal, task_payload)
    if goal.status == "active":
        upsert_notification(
            db,
            recipient_id=goal.student_id,
            notification_type="goal_assigned",
            title="Nouvel objectif",
            body="Un coach lié vous a attribué un objectif.",
            related_entity_type="goal",
            related_entity_id=goal.id,
        )
    write_audit(
        db,
        user.id,
        "create_goal",
        None,
        None,
        {"goal_id": goal.id, "student_id": goal.student_id},
    )
    db.commit()
    return goal_response(load_goal(db, goal.id) or goal)


@router.get("/goals", response_model=list[GoalResponse])
def list_goals(
    db: DbSession,
    user: CurrentUser,
    student_id: str | None = Query(default=None, max_length=36),
) -> list[GoalResponse]:
    statement = select(Goal).options(*goal_options())
    if user.role == "student":
        if student_id is not None and student_id != user.id:
            raise unavailable_goal()
        statement = statement.where(
            Goal.student_id == user.id,
            Goal.status != "draft",
        )
    elif user.role == "coach":
        statement = (
            statement.join(
                CoachStudentRelationship,
                and_(
                    CoachStudentRelationship.coach_id == Goal.coach_id,
                    CoachStudentRelationship.student_id == Goal.student_id,
                ),
            )
            .join(
                CoachStudentPermission,
                CoachStudentPermission.relationship_id
                == CoachStudentRelationship.id,
            )
            .where(
                Goal.coach_id == user.id,
                CoachStudentRelationship.status == "accepted",
                CoachStudentPermission.can_assign_goals.is_(True),
            )
        )
        if student_id is not None:
            statement = statement.where(Goal.student_id == student_id)
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Action non autorisée pour ce compte",
        )
    goals = db.scalars(
        statement.order_by(Goal.updated_at.desc())
    ).unique().all()
    return [goal_response(goal) for goal in goals]


@router.patch("/goals/{goal_id}", response_model=GoalResponse)
def update_goal(
    goal_id: str,
    payload: GoalUpdate,
    db: DbSession,
    user: CurrentUser,
) -> GoalResponse:
    require_role(user, "coach")
    goal, _ = coach_goal(db, goal_id, user)
    changes = payload.model_dump(exclude_unset=True)
    for required in ("title", "start_date", "status", "priority"):
        if required in changes and changes[required] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Le champ {required} ne peut pas être vide",
            )
    start_date = changes.get("start_date", goal.start_date)
    target_date = changes.get("target_date", goal.target_date)
    if target_date is not None and target_date < start_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="La date cible précède la date de début",
        )
    was_active = goal.status == "active"
    for key, value in changes.items():
        setattr(goal, key, value)
    goal.updated_at = utcnow()
    if not was_active and goal.status == "active":
        upsert_notification(
            db,
            recipient_id=goal.student_id,
            notification_type="goal_assigned",
            title="Nouvel objectif",
            body="Un coach lié vous a attribué un objectif.",
            related_entity_type="goal",
            related_entity_id=goal.id,
        )
    write_audit(
        db,
        user.id,
        "update_goal",
        None,
        None,
        {"goal_id": goal.id, "fields": sorted(changes)},
    )
    db.commit()
    return goal_response(load_goal(db, goal.id) or goal)


@router.post(
    "/goals/{goal_id}/tasks",
    response_model=GoalTaskResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_goal_task(
    goal_id: str,
    payload: GoalTaskWrite,
    db: DbSession,
    user: CurrentUser,
) -> GoalTaskResponse:
    require_role(user, "coach")
    goal, _ = coach_goal(db, goal_id, user)
    task = add_task_record(db, goal, payload)
    db.flush()
    write_audit(
        db,
        user.id,
        "create_goal_task",
        None,
        None,
        {"goal_id": goal.id, "task_id": task.id},
    )
    db.commit()
    db.refresh(task)
    return task_response(task, goal.student_id, date.today())


@router.post(
    "/tasks/{task_id}/complete",
    response_model=TaskCompletionResponse,
)
def complete_task(
    task_id: str,
    payload: TaskCompletionCreate,
    db: DbSession,
    user: CurrentUser,
) -> TaskCompletionResponse:
    require_role(user, "student")
    task = db.scalar(
        select(GoalTask)
        .join(Goal)
        .where(GoalTask.id == task_id, Goal.student_id == user.id)
        .with_for_update()
    )
    if task is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tâche indisponible",
        )
    goal = task.goal
    relationship = db.scalar(
        select(CoachStudentRelationship).where(
            CoachStudentRelationship.coach_id == goal.coach_id,
            CoachStudentRelationship.student_id == user.id,
            CoachStudentRelationship.status == "accepted",
        )
    )
    completion_date = payload.completion_date or date.today()
    if (
        relationship is None
        or not can_manage_goals(relationship)
        or effective_goal_status(goal, date.today()) != "active"
        or completion_date > date.today()
        or (task.start_date is not None and completion_date < task.start_date)
        or (task.end_date is not None and completion_date > task.end_date)
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tâche indisponible",
        )
    existing = db.scalar(
        select(TaskCompletion).where(
            TaskCompletion.task_id == task.id,
            TaskCompletion.student_id == user.id,
            TaskCompletion.completion_date == completion_date,
        )
    )
    if existing is not None:
        return TaskCompletionResponse.model_validate(existing)
    completion = TaskCompletion(
        task_id=task.id,
        student_id=user.id,
        completion_date=completion_date,
        value=payload.value,
        source="manual",
    )
    db.add(completion)
    db.flush()
    upsert_notification(
        db,
        recipient_id=goal.coach_id,
        notification_type="task_completed",
        title="Tâche terminée",
        body="Un élève lié a validé une tâche.",
        related_entity_type="task_completion",
        related_entity_id=completion.id,
    )
    write_audit(
        db,
        user.id,
        "complete_goal_task",
        None,
        None,
        {"goal_id": goal.id, "task_id": task.id},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(TaskCompletion).where(
                TaskCompletion.task_id == task.id,
                TaskCompletion.student_id == user.id,
                TaskCompletion.completion_date == completion_date,
            )
        )
        if existing is None:
            raise
        return TaskCompletionResponse.model_validate(existing)
    db.refresh(completion)
    return TaskCompletionResponse.model_validate(completion)


def report_for_coach_comment(
    db: Session, report_id: str, coach: User
) -> tuple[Day, CoachStudentRelationship]:
    report = db.get(Day, report_id)
    if report is None or report.status not in {"completed", "reviewed"}:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Rapport indisponible",
        )
    relationship = accepted_coach_relationship(
        db, coach.id, report.user_id
    )
    if not can_comment_report(relationship):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Rapport indisponible",
        )
    return report, relationship


def visible_entries(report: Day, relationship: CoachStudentRelationship):
    categories = [category for category, permission in CATEGORY_PERMISSION.items()
                  if getattr(relationship.permissions, permission, False)]
    return select(Entry.id).where(Entry.user_id == report.user_id, Entry.day_id == report.id,
                                  Entry.category.in_(categories))


def comment_response(comment: CoachComment) -> CoachCommentResponse:
    return CoachCommentResponse(
        id=comment.id,
        coach_id=comment.coach_id,
        student_id=comment.student_id,
        daily_report_id=comment.daily_report_id,
        entry_id=comment.entry_id,
        reply_to=comment.reply_to,
        coach_name=display_name(comment.coach, "Coach Clair"),
        body=comment.body,
        created_at=comment.created_at,
        edited_at=comment.edited_at,
    )


@router.post(
    "/reports/{report_id}/comments",
    response_model=CoachCommentResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_report_comment(
    report_id: str,
    payload: CoachCommentWrite,
    db: DbSession,
    user: CurrentUser,
) -> CoachCommentResponse:
    require_role(user, "coach")
    report, relationship = report_for_coach_comment(db, report_id, user)
    if payload.entry_id is not None and db.scalar(visible_entries(report, relationship).where(Entry.id == payload.entry_id)) is None:
        raise HTTPException(status_code=404, detail="Entrée indisponible")
    comment = CoachComment(
        coach_id=user.id,
        student_id=report.user_id,
        daily_report_id=report.id,
        entry_id=payload.entry_id,
        body=payload.body,
    )
    db.add(comment)
    db.flush()
    upsert_notification(
        db,
        recipient_id=report.user_id,
        notification_type="coach_comment_added",
        title="Nouveau commentaire",
        body="Un coach lié a commenté un rapport journalier.",
        related_entity_type="coach_comment",
        related_entity_id=comment.id,
    )
    write_audit(
        db,
        user.id,
        "create_coach_comment",
        None,
        None,
        {"comment_id": comment.id, "day_id": report.id},
    )
    db.commit()
    db.refresh(comment)
    return comment_response(comment)


@router.get(
    "/reports/{report_id}/comments",
    response_model=list[CoachCommentResponse],
)
def list_report_comments(
    report_id: str, db: DbSession, user: CurrentUser
) -> list[CoachCommentResponse]:
    report = db.get(Day, report_id)
    if report is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Rapport indisponible",
        )
    statement = (
        select(CoachComment)
        .options(
            selectinload(CoachComment.coach).selectinload(User.coach_profile)
        )
        .where(
            CoachComment.daily_report_id == report.id,
            CoachComment.deleted_at.is_(None),
        )
    )
    if user.role == "student":
        if report.user_id != user.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Rapport indisponible",
            )
    elif user.role == "coach":
        _, relationship = report_for_coach_comment(db, report_id, user)
        statement = statement.where(CoachComment.coach_id == user.id,
            CoachComment.entry_id.is_(None) | CoachComment.entry_id.in_(visible_entries(report, relationship)))
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Action non autorisée pour ce compte",
        )
    comments = db.scalars(
        statement.order_by(CoachComment.created_at.asc())
    ).all()
    return [comment_response(comment) for comment in comments]


def owned_coach_comment(
    db: Session, comment_id: str, coach: User
) -> CoachComment:
    comment = db.scalar(
        select(CoachComment)
        .options(
            selectinload(CoachComment.coach).selectinload(User.coach_profile)
        )
        .where(
            CoachComment.id == comment_id,
            CoachComment.reply_to.is_(None),
            CoachComment.coach_id == coach.id,
            CoachComment.deleted_at.is_(None),
        )
    )
    if comment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Commentaire indisponible",
        )
    report, relationship = report_for_coach_comment(db, comment.daily_report_id, coach)
    if comment.entry_id and db.scalar(visible_entries(report, relationship).where(Entry.id == comment.entry_id)) is None:
        raise HTTPException(status_code=404, detail="Commentaire indisponible")
    return comment


@router.post("/comments/{comment_id}/replies", response_model=CoachCommentResponse, status_code=201)
def reply_to_comment(comment_id: str, payload: CoachCommentWrite, db: DbSession,
                     user: CurrentUser) -> CoachCommentResponse:
    require_role(user, "student")
    parent = db.scalar(select(CoachComment).where(
        CoachComment.id == comment_id, CoachComment.student_id == user.id,
        CoachComment.reply_to.is_(None), CoachComment.deleted_at.is_(None)))
    if parent is None:
        raise HTTPException(status_code=404, detail="Commentaire indisponible")
    owned_coach_comment(db, parent.id, parent.coach)
    reply = CoachComment(coach_id=parent.coach_id, student_id=user.id, daily_report_id=parent.daily_report_id,
                         entry_id=parent.entry_id, reply_to=parent.id, body=payload.body)
    db.add(reply)
    db.flush()
    write_audit(db, user.id, "reply_to_coach_comment", None, None, {"comment_id": reply.id})
    db.commit()
    return comment_response(reply)


@router.patch(
    "/comments/{comment_id}",
    response_model=CoachCommentResponse,
)
def update_report_comment(
    comment_id: str,
    payload: CoachCommentWrite,
    db: DbSession,
    user: CurrentUser,
) -> CoachCommentResponse:
    require_role(user, "coach")
    comment = owned_coach_comment(db, comment_id, user)
    comment.body = payload.body
    comment.edited_at = utcnow()
    write_audit(
        db,
        user.id,
        "update_coach_comment",
        None,
        None,
        {"comment_id": comment.id},
    )
    db.commit()
    db.refresh(comment)
    return comment_response(comment)


@router.delete(
    "/comments/{comment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_report_comment(
    comment_id: str, db: DbSession, user: CurrentUser
) -> Response:
    require_role(user, "coach")
    comment = owned_coach_comment(db, comment_id, user)
    comment.deleted_at = utcnow()
    for reply in db.scalars(select(CoachComment).where(CoachComment.reply_to == comment.id)):
        reply.deleted_at = comment.deleted_at
    write_audit(
        db,
        user.id,
        "delete_coach_comment",
        None,
        None,
        {"comment_id": comment.id},
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
