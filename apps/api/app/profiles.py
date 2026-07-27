from fastapi import APIRouter, HTTPException, status

from .dependencies import CurrentUser, DbSession
from .models import CoachProfile, StudentProfile, User
from .schemas import (
    CoachProfileResponse,
    CoachProfileUpdate,
    CurrentUserResponse,
    StudentProfileResponse,
    StudentProfileUpdate,
)


router = APIRouter(prefix="/v1", tags=["profiles"])


def require_role(user: User, expected: str) -> None:
    if user.role != expected:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Action non autorisée pour ce compte",
        )


def current_user_response(user: User) -> CurrentUserResponse:
    return CurrentUserResponse(
        id=user.id,
        email=user.email,
        role=user.role,
        coach_profile=(
            CoachProfileResponse.model_validate(user.coach_profile)
            if user.role == "coach" and user.coach_profile
            else None
        ),
        student_profile=(
            StudentProfileResponse.model_validate(user.student_profile)
            if user.role == "student" and user.student_profile
            else None
        ),
    )


@router.get("/me", response_model=CurrentUserResponse)
def read_current_user(user: CurrentUser) -> CurrentUserResponse:
    return current_user_response(user)


@router.put("/me/coach-profile", response_model=CoachProfileResponse)
def update_coach_profile(
    payload: CoachProfileUpdate, db: DbSession, user: CurrentUser
) -> CoachProfileResponse:
    require_role(user, "coach")
    profile = user.coach_profile
    if profile is None:
        profile = CoachProfile(user_id=user.id)
        db.add(profile)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(profile, key, value)
    db.commit()
    db.refresh(profile)
    return CoachProfileResponse.model_validate(profile)


@router.put("/me/student-profile", response_model=StudentProfileResponse)
def update_student_profile(
    payload: StudentProfileUpdate, db: DbSession, user: CurrentUser
) -> StudentProfileResponse:
    require_role(user, "student")
    profile = user.student_profile
    if profile is None:
        profile = StudentProfile(user_id=user.id)
        db.add(profile)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(profile, key, value)
    db.commit()
    db.refresh(profile)
    return StudentProfileResponse.model_validate(profile)
