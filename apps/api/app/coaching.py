import secrets
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import get_settings
from .dependencies import CurrentUser, DbSession
from .models import (
    CoachInvitation,
    CoachStudentPermission,
    CoachStudentRelationship,
    User,
    utcnow,
)
from .schemas import (
    CoachDayResponse,
    CoachInvitationCreate,
    CoachInvitationCreateResponse,
    CoachInvitationResponse,
    CoachStudentPermissions,
    CoachStudentRelationshipResponse,
    InvitationAcceptRequest,
    InvitationResolveResponse,
    InvitationTokenRequest,
    CoachReportEntry,
)
from .services import (
    daily_totals,
    get_owned_day,
    upsert_notification,
    write_audit,
)
from .sharing import sanitized_entry, token_digest


router = APIRouter(prefix="/v1", tags=["coach-student"])
settings = get_settings()

CATEGORY_PERMISSION = {
    "food": "can_view_nutrition",
    "activity": "can_view_activity",
    "hydration": "can_view_hydration",
    "sleep": "can_view_sleep",
    "weight": "can_view_weight",
    "wellbeing": "can_view_wellbeing",
    "digestion": "can_view_digestion",
    "symptom": "can_view_symptoms",
    "note": "can_view_notes",
}
REPORT_VIEW_PERMISSIONS = frozenset(CATEGORY_PERMISSION.values())


def require_role(user: User, expected: str) -> None:
    if user.role != expected:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Action non autorisée pour ce compte",
        )


def relationship_can_view_report(
    relationship: CoachStudentRelationship,
) -> bool:
    permissions = CoachStudentPermissions.model_validate(
        relationship.permissions
    ).model_dump()
    return any(
        permissions.get(permission) for permission in REPORT_VIEW_PERMISSIONS
    )


def aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def invitation_status(invitation: CoachInvitation) -> str:
    if invitation.revoked_at is not None:
        return "revoked"
    if invitation.accepted_at is not None:
        return "accepted"
    if invitation.declined_at is not None:
        return "declined"
    if aware(invitation.expires_at) <= utcnow():
        return "expired"
    return "active"


def invitation_response(invitation: CoachInvitation) -> CoachInvitationResponse:
    return CoachInvitationResponse(
        id=invitation.id,
        invited_email=invitation.invited_email,
        invited_first_name=invitation.invited_first_name,
        invited_last_name=invitation.invited_last_name,
        status=invitation_status(invitation),
        expires_at=invitation.expires_at,
        accepted_at=invitation.accepted_at,
        declined_at=invitation.declined_at,
        revoked_at=invitation.revoked_at,
        created_at=invitation.created_at,
    )


def display_name(user: User, fallback: str) -> str:
    profile = user.coach_profile if user.role == "coach" else user.student_profile
    names = (
        [value for value in (profile.first_name, profile.last_name) if value]
        if profile is not None
        else []
    )
    return " ".join(names) or fallback


def relationship_response(
    relationship: CoachStudentRelationship,
) -> CoachStudentRelationshipResponse:
    return CoachStudentRelationshipResponse(
        id=relationship.id,
        coach_id=relationship.coach_id,
        student_id=relationship.student_id,
        coach_name=display_name(relationship.coach, "Coach Clair"),
        student_name=display_name(relationship.student, "Élève Clair"),
        status=relationship.status,
        permissions=CoachStudentPermissions.model_validate(
            relationship.permissions
        ),
        invited_at=relationship.invited_at,
        accepted_at=relationship.accepted_at,
        revoked_at=relationship.revoked_at,
        created_at=relationship.created_at,
        updated_at=relationship.updated_at,
    )


def invalid_invitation() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Invitation indisponible",
    )


def active_invitation_for_user(
    db: Session, token: str, user: User, *, lock: bool = False
) -> CoachInvitation:
    statement = select(CoachInvitation).where(
        CoachInvitation.token_hash == token_digest(token)
    )
    if lock:
        statement = statement.with_for_update()
    invitation = db.scalar(statement)
    if (
        invitation is None
        or invitation_status(invitation) != "active"
        or invitation.invited_email != user.email
    ):
        raise invalid_invitation()
    return invitation


def owned_relationship(
    db: Session, relationship_id: str, user_id: str, owner_field: str
) -> CoachStudentRelationship:
    owner_column = (
        CoachStudentRelationship.coach_id
        if owner_field == "coach"
        else CoachStudentRelationship.student_id
    )
    relationship = db.scalar(
        select(CoachStudentRelationship).where(
            CoachStudentRelationship.id == relationship_id,
            owner_column == user_id,
        )
    )
    if relationship is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Relation indisponible",
        )
    return relationship


def accepted_coach_relationship(
    db: Session, coach_id: str, student_id: str
) -> CoachStudentRelationship:
    relationship = db.scalar(
        select(CoachStudentRelationship).where(
            CoachStudentRelationship.coach_id == coach_id,
            CoachStudentRelationship.student_id == student_id,
            CoachStudentRelationship.status == "accepted",
        )
    )
    if relationship is None or relationship.student.role != "student":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Élève indisponible",
        )
    return relationship


@router.post(
    "/coach/invitations",
    response_model=CoachInvitationCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_invitation(
    payload: CoachInvitationCreate, db: DbSession, user: CurrentUser
) -> CoachInvitationCreateResponse:
    require_role(user, "coach")
    if payload.invited_email == user.email:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Un coach ne peut pas s’inviter lui-même",
        )
    existing = db.scalars(
        select(CoachInvitation).where(
            CoachInvitation.coach_id == user.id,
            CoachInvitation.invited_email == payload.invited_email,
        )
    ).all()
    if any(invitation_status(invitation) == "active" for invitation in existing):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Une invitation active existe déjà pour cette adresse",
        )
    token = secrets.token_urlsafe(32)
    invitation = CoachInvitation(
        coach_id=user.id,
        invited_email=payload.invited_email,
        invited_first_name=payload.invited_first_name,
        invited_last_name=payload.invited_last_name,
        token_hash=token_digest(token),
        expires_at=utcnow() + timedelta(days=payload.expires_in_days),
    )
    db.add(invitation)
    db.flush()
    invited_user = db.scalar(
        select(User).where(
            User.email == payload.invited_email,
            User.role == "student",
        )
    )
    if invited_user is not None:
        upsert_notification(
            db,
            recipient_id=invited_user.id,
            notification_type="coach_invitation_received",
            title="Invitation reçue",
            body="Un coach vous invite à partager votre journal.",
            related_entity_type="coach_invitation",
            related_entity_id=invitation.id,
        )
    write_audit(
        db,
        user.id,
        "create_coach_invitation",
        None,
        None,
        {"invitation_id": invitation.id},
    )
    db.commit()
    db.refresh(invitation)
    base = invitation_response(invitation)
    return CoachInvitationCreateResponse(
        **base.model_dump(),
        token=token,
        url=f"{settings.public_web_url.rstrip('/')}/#invite={token}",
    )


@router.get(
    "/coach/invitations", response_model=list[CoachInvitationResponse]
)
def list_coach_invitations(
    db: DbSession, user: CurrentUser
) -> list[CoachInvitationResponse]:
    require_role(user, "coach")
    invitations = db.scalars(
        select(CoachInvitation)
        .where(CoachInvitation.coach_id == user.id)
        .order_by(CoachInvitation.created_at.desc())
    ).all()
    return [invitation_response(invitation) for invitation in invitations]


@router.post(
    "/coach/invitations/{invitation_id}/revoke",
    response_model=CoachInvitationResponse,
)
def revoke_coach_invitation(
    invitation_id: str, db: DbSession, user: CurrentUser
) -> CoachInvitationResponse:
    require_role(user, "coach")
    invitation = db.scalar(
        select(CoachInvitation).where(
            CoachInvitation.id == invitation_id,
            CoachInvitation.coach_id == user.id,
        )
    )
    if invitation is None:
        raise invalid_invitation()
    if invitation_status(invitation) == "active":
        invitation.revoked_at = utcnow()
        write_audit(
            db,
            user.id,
            "revoke_coach_invitation",
            None,
            {"invitation_id": invitation.id, "status": "active"},
            {"invitation_id": invitation.id, "status": "revoked"},
        )
        db.commit()
        db.refresh(invitation)
    return invitation_response(invitation)


@router.post(
    "/invitations/resolve", response_model=InvitationResolveResponse
)
def resolve_coach_invitation(
    payload: InvitationTokenRequest, db: DbSession, user: CurrentUser
) -> InvitationResolveResponse:
    require_role(user, "student")
    invitation = active_invitation_for_user(db, payload.token, user)
    return InvitationResolveResponse(
        invited_first_name=invitation.invited_first_name,
        invited_last_name=invitation.invited_last_name,
        coach_name=display_name(invitation.coach, "Coach Clair"),
        coach_professional_title=(
            invitation.coach.coach_profile.professional_title
            if invitation.coach.coach_profile
            else None
        ),
        expires_at=invitation.expires_at,
    )


@router.post(
    "/invitations/accept",
    response_model=CoachStudentRelationshipResponse,
)
def accept_coach_invitation(
    payload: InvitationAcceptRequest, db: DbSession, user: CurrentUser
) -> CoachStudentRelationshipResponse:
    require_role(user, "student")
    invitation = active_invitation_for_user(db, payload.token, user, lock=True)
    if invitation.coach.role != "coach":
        raise invalid_invitation()
    now = utcnow()
    relationship = db.scalar(
        select(CoachStudentRelationship)
        .where(
            CoachStudentRelationship.coach_id == invitation.coach_id,
            CoachStudentRelationship.student_id == user.id,
        )
        .with_for_update()
    )
    if relationship is None:
        relationship = CoachStudentRelationship(
            coach_id=invitation.coach_id,
            student_id=user.id,
            status="accepted",
            invited_at=invitation.created_at,
            accepted_at=now,
        )
        db.add(relationship)
        db.flush()
        permission_record = CoachStudentPermission(
            relationship_id=relationship.id,
            **payload.permissions.model_dump(),
        )
        db.add(permission_record)
    else:
        relationship.status = "accepted"
        relationship.accepted_at = now
        relationship.declined_at = None
        relationship.revoked_at = None
        permission_record = relationship.permissions
        if permission_record is None:
            permission_record = CoachStudentPermission(
                relationship_id=relationship.id
            )
            db.add(permission_record)
        for key, value in payload.permissions.model_dump().items():
            setattr(permission_record, key, value)
    invitation.accepted_at = now
    upsert_notification(
        db,
        recipient_id=invitation.coach_id,
        notification_type="coach_invitation_accepted",
        title="Invitation acceptée",
        body="Un élève a accepté votre invitation.",
        related_entity_type="coach_invitation",
        related_entity_id=invitation.id,
    )
    write_audit(
        db,
        user.id,
        "accept_coach_invitation",
        None,
        None,
        {
            "invitation_id": invitation.id,
            "relationship_id": relationship.id,
        },
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="L’invitation est en cours de traitement, réessayez",
        ) from None
    db.refresh(relationship)
    return relationship_response(relationship)


@router.post(
    "/invitations/decline", response_model=CoachInvitationResponse
)
def decline_coach_invitation(
    payload: InvitationTokenRequest, db: DbSession, user: CurrentUser
) -> CoachInvitationResponse:
    require_role(user, "student")
    invitation = active_invitation_for_user(db, payload.token, user, lock=True)
    invitation.declined_at = utcnow()
    upsert_notification(
        db,
        recipient_id=invitation.coach_id,
        notification_type="coach_invitation_declined",
        title="Invitation refusée",
        body="Un élève a refusé votre invitation.",
        related_entity_type="coach_invitation",
        related_entity_id=invitation.id,
    )
    write_audit(
        db,
        user.id,
        "decline_coach_invitation",
        None,
        None,
        {"invitation_id": invitation.id},
    )
    db.commit()
    db.refresh(invitation)
    return invitation_response(invitation)


@router.get(
    "/coach/relationships",
    response_model=list[CoachStudentRelationshipResponse],
)
def list_coach_relationships(
    db: DbSession, user: CurrentUser
) -> list[CoachStudentRelationshipResponse]:
    require_role(user, "coach")
    relationships = db.scalars(
        select(CoachStudentRelationship)
        .where(CoachStudentRelationship.coach_id == user.id)
        .order_by(CoachStudentRelationship.created_at.desc())
    ).all()
    return [relationship_response(relationship) for relationship in relationships]


@router.get(
    "/student/relationships",
    response_model=list[CoachStudentRelationshipResponse],
)
def list_student_relationships(
    db: DbSession, user: CurrentUser
) -> list[CoachStudentRelationshipResponse]:
    require_role(user, "student")
    relationships = db.scalars(
        select(CoachStudentRelationship)
        .where(CoachStudentRelationship.student_id == user.id)
        .order_by(CoachStudentRelationship.created_at.desc())
    ).all()
    return [relationship_response(relationship) for relationship in relationships]


@router.put(
    "/student/relationships/{relationship_id}/permissions",
    response_model=CoachStudentRelationshipResponse,
)
def update_relationship_permissions(
    relationship_id: str,
    payload: CoachStudentPermissions,
    db: DbSession,
    user: CurrentUser,
) -> CoachStudentRelationshipResponse:
    require_role(user, "student")
    relationship = owned_relationship(db, relationship_id, user.id, "student")
    if relationship.status != "accepted":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Relation indisponible",
        )
    before = CoachStudentPermissions.model_validate(
        relationship.permissions
    ).model_dump()
    for key, value in payload.model_dump().items():
        setattr(relationship.permissions, key, value)
    relationship.updated_at = utcnow()
    write_audit(
        db,
        user.id,
        "update_coach_permissions",
        None,
        {"relationship_id": relationship.id, "permissions": before},
        {
            "relationship_id": relationship.id,
            "permissions": payload.model_dump(),
        },
    )
    db.commit()
    db.refresh(relationship)
    return relationship_response(relationship)


def revoke_relationship(
    db: Session, relationship: CoachStudentRelationship, actor_id: str
) -> CoachStudentRelationship:
    if relationship.status != "revoked":
        relationship.status = "revoked"
        relationship.revoked_at = utcnow()
        write_audit(
            db,
            actor_id,
            "revoke_coach_relationship",
            None,
            {"relationship_id": relationship.id, "status": "accepted"},
            {"relationship_id": relationship.id, "status": "revoked"},
        )
        db.commit()
        db.refresh(relationship)
    return relationship


@router.post(
    "/student/relationships/{relationship_id}/revoke",
    response_model=CoachStudentRelationshipResponse,
)
def revoke_student_relationship(
    relationship_id: str, db: DbSession, user: CurrentUser
) -> CoachStudentRelationshipResponse:
    require_role(user, "student")
    relationship = owned_relationship(db, relationship_id, user.id, "student")
    return relationship_response(revoke_relationship(db, relationship, user.id))


@router.post(
    "/coach/relationships/{relationship_id}/revoke",
    response_model=CoachStudentRelationshipResponse,
)
def revoke_coach_relationship(
    relationship_id: str, db: DbSession, user: CurrentUser
) -> CoachStudentRelationshipResponse:
    require_role(user, "coach")
    relationship = owned_relationship(db, relationship_id, user.id, "coach")
    return relationship_response(revoke_relationship(db, relationship, user.id))


@router.get(
    "/coach/students/{student_id}/days/{day_date}",
    response_model=CoachDayResponse,
)
def read_authorized_student_day(
    student_id: str, day_date: date, db: DbSession, user: CurrentUser
) -> CoachDayResponse:
    require_role(user, "coach")
    relationship = accepted_coach_relationship(db, user.id, student_id)
    permissions = CoachStudentPermissions.model_validate(
        relationship.permissions
    ).model_dump()
    day = get_owned_day(db, student_id, day_date)
    if (
        day is None
        or day.status not in {"completed", "reviewed"}
        or not relationship_can_view_report(relationship)
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Journée indisponible",
        )
    allowed_entries = [
        entry
        for entry in day.entries
        if permissions.get(CATEGORY_PERMISSION.get(entry.category, ""), False)
    ]
    return CoachDayResponse(
        id=day.id,
        date=day.date,
        status=day.status,
        entries=[
            CoachReportEntry(id=entry.id, **sanitized_entry(entry).model_dump())
            for entry in allowed_entries
        ],
        totals=daily_totals(allowed_entries),
        completed_at=day.completed_at,
        reviewed_at=day.reviewed_at,
        reviewed_by=day.reviewed_by_id,
        reopened_at=day.reopened_at,
    )
