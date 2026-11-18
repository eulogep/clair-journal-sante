import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def uuid4() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"
    # Unicité portée par une contrainte (comme dans la migration 0001) et non par
    # un index unique : le modèle reste identique au schéma réellement migré.
    __table_args__ = (
        UniqueConstraint("email"),
        CheckConstraint(
            "role IN ('student', 'coach', 'admin')", name="ck_users_role"
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(320), index=True)
    password_hash: Mapped[str] = mapped_column(String(512))
    # Tout jeton émis avant cet instant est refusé (changement de mot de passe).
    credentials_changed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    role: Mapped[str] = mapped_column(String(16), default="student")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    days: Mapped[list["Day"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        foreign_keys="Day.user_id",
    )
    reviewed_days: Mapped[list["Day"]] = relationship(
        back_populates="reviewer",
        foreign_keys="Day.reviewed_by_id",
        passive_deletes=True,
    )
    favorite_foods: Mapped[list["FavoriteFood"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    recipes: Mapped[list["Recipe"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    share_links: Mapped[list["ShareLink"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    coach_profile: Mapped["CoachProfile | None"] = relationship(
        back_populates="user", cascade="all, delete-orphan", uselist=False
    )
    student_profile: Mapped["StudentProfile | None"] = relationship(
        back_populates="user", cascade="all, delete-orphan", uselist=False
    )
    coach_invitations: Mapped[list["CoachInvitation"]] = relationship(
        back_populates="coach",
        cascade="all, delete-orphan",
        foreign_keys="CoachInvitation.coach_id",
    )
    coached_relationships: Mapped[list["CoachStudentRelationship"]] = relationship(
        back_populates="coach",
        cascade="all, delete-orphan",
        foreign_keys="CoachStudentRelationship.coach_id",
    )
    student_relationships: Mapped[list["CoachStudentRelationship"]] = relationship(
        back_populates="student",
        cascade="all, delete-orphan",
        foreign_keys="CoachStudentRelationship.student_id",
    )
    notifications: Mapped[list["Notification"]] = relationship(
        back_populates="recipient", cascade="all, delete-orphan"
    )
    cloud_connections: Mapped[list["CloudConnection"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    cloud_oauth_states: Mapped[list["CloudOAuthState"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    progress_photos: Mapped[list["ProgressPhoto"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class CoachProfile(Base):
    __tablename__ = "coach_profiles"

    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    first_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    last_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    professional_title: Mapped[str | None] = mapped_column(
        String(160), nullable=True
    )
    biography: Mapped[str | None] = mapped_column(Text, nullable=True)
    specialties: Mapped[list[str]] = mapped_column(JSON, default=list)
    phone: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    user: Mapped[User] = relationship(back_populates="coach_profile")


class StudentProfile(Base):
    __tablename__ = "student_profiles"
    __table_args__ = (
        CheckConstraint(
            "height_cm IS NULL OR (height_cm >= 50 AND height_cm <= 300)",
            name="ck_student_profiles_height",
        ),
        CheckConstraint(
            "target_weight_kg IS NULL OR "
            "(target_weight_kg >= 20 AND target_weight_kg <= 500)",
            name="ck_student_profiles_target_weight",
        ),
        CheckConstraint(
            "training_frequency IS NULL OR "
            "(training_frequency >= 0 AND training_frequency <= 21)",
            name="ck_student_profiles_training_frequency",
        ),
    )

    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    first_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    last_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    birth_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    height_cm: Mapped[float | None] = mapped_column(Float, nullable=True)
    target_weight_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    fitness_level: Mapped[str | None] = mapped_column(String(32), nullable=True)
    goals: Mapped[list[str]] = mapped_column(JSON, default=list)
    dietary_preferences: Mapped[list[str]] = mapped_column(JSON, default=list)
    allergies: Mapped[list[str]] = mapped_column(JSON, default=list)
    physical_limitations: Mapped[list[str]] = mapped_column(JSON, default=list)
    training_frequency: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    user: Mapped[User] = relationship(back_populates="student_profile")


class CoachInvitation(Base):
    __tablename__ = "coach_invitations"
    __table_args__ = (UniqueConstraint("token_hash"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    coach_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    invited_email: Mapped[str] = mapped_column(String(320), index=True)
    invited_first_name: Mapped[str | None] = mapped_column(
        String(100), nullable=True
    )
    invited_last_name: Mapped[str | None] = mapped_column(
        String(100), nullable=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    declined_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    coach: Mapped[User] = relationship(
        back_populates="coach_invitations", foreign_keys=[coach_id]
    )


class CoachStudentRelationship(Base):
    __tablename__ = "coach_student_relationships"
    __table_args__ = (
        UniqueConstraint("coach_id", "student_id", name="uq_coach_student_pair"),
        CheckConstraint(
            "status IN ('pending', 'accepted', 'declined', 'revoked')",
            name="ck_coach_student_relationship_status",
        ),
        CheckConstraint(
            "coach_id <> student_id", name="ck_coach_student_relationship_distinct"
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    coach_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(16), default="accepted", index=True)
    invited_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    declined_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    coach: Mapped[User] = relationship(
        back_populates="coached_relationships", foreign_keys=[coach_id]
    )
    student: Mapped[User] = relationship(
        back_populates="student_relationships", foreign_keys=[student_id]
    )
    permissions: Mapped["CoachStudentPermission"] = relationship(
        back_populates="relationship",
        cascade="all, delete-orphan",
        uselist=False,
    )


class CoachStudentPermission(Base):
    __tablename__ = "coach_student_permissions"

    relationship_id: Mapped[str] = mapped_column(
        ForeignKey("coach_student_relationships.id", ondelete="CASCADE"),
        primary_key=True,
    )
    can_view_nutrition: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_activity: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_hydration: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_sleep: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_weight: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_wellbeing: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_digestion: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_symptoms: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_notes: Mapped[bool] = mapped_column(Boolean, default=False)
    can_view_progress_photos: Mapped[bool] = mapped_column(Boolean, default=False)
    can_comment: Mapped[bool] = mapped_column(Boolean, default=False)
    can_assign_goals: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    relationship: Mapped[CoachStudentRelationship] = relationship(
        back_populates="permissions"
    )


class Day(Base):
    __tablename__ = "days"
    __table_args__ = (
        UniqueConstraint("user_id", "date", name="uq_days_user_date"),
        CheckConstraint(
            "status IN ('draft', 'completed', 'reviewed', 'reopened')",
            name="ck_days_report_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    date: Mapped[date] = mapped_column(Date, index=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Europe/Paris")
    status: Mapped[str] = mapped_column(String(16), default="draft")
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewed_by_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reopened_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    user: Mapped[User] = relationship(
        back_populates="days", foreign_keys=[user_id]
    )
    reviewer: Mapped[User | None] = relationship(
        back_populates="reviewed_days", foreign_keys=[reviewed_by_id]
    )
    entries: Mapped[list["Entry"]] = relationship(
        back_populates="day", cascade="all, delete-orphan", order_by="Entry.created_at"
    )


class Entry(Base):
    __tablename__ = "entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    day_id: Mapped[str] = mapped_column(
        ForeignKey("days.id", ondelete="CASCADE"), index=True
    )
    category: Mapped[str] = mapped_column(String(50), index=True)
    title: Mapped[str] = mapped_column(String(500))
    source: Mapped[str] = mapped_column(Text)
    values: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    estimated: Mapped[bool] = mapped_column(Boolean, default=False)
    confidence: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    day: Mapped[Day] = relationship(back_populates="entries")


class Goal(Base):
    __tablename__ = "goals"
    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'active', 'completed', 'cancelled', 'expired')",
            name="ck_goals_status",
        ),
        CheckConstraint(
            "priority IN ('low', 'medium', 'high')",
            name="ck_goals_priority",
        ),
        CheckConstraint(
            "target_date IS NULL OR target_date >= start_date",
            name="ck_goals_date_range",
        ),
        CheckConstraint("coach_id <> student_id", name="ck_goals_distinct_users"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    coach_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    start_date: Mapped[date] = mapped_column(Date, index=True)
    target_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(16), default="active", index=True)
    priority: Mapped[str] = mapped_column(String(16), default="medium")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    coach: Mapped[User] = relationship(foreign_keys=[coach_id])
    student: Mapped[User] = relationship(foreign_keys=[student_id])
    tasks: Mapped[list["GoalTask"]] = relationship(
        back_populates="goal",
        cascade="all, delete-orphan",
        order_by="GoalTask.created_at",
    )


class GoalTask(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint(
            "target_value IS NULL OR target_value >= 0",
            name="ck_tasks_target_value",
        ),
        CheckConstraint(
            "end_date IS NULL OR start_date IS NULL OR end_date >= start_date",
            name="ck_tasks_date_range",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    goal_id: Mapped[str] = mapped_column(
        ForeignKey("goals.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    frequency: Mapped[str] = mapped_column(String(50), default="once")
    target_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str | None] = mapped_column(String(50), nullable=True)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    goal: Mapped[Goal] = relationship(back_populates="tasks")
    completions: Mapped[list["TaskCompletion"]] = relationship(
        back_populates="task",
        cascade="all, delete-orphan",
        order_by="TaskCompletion.completion_date",
    )


class TaskCompletion(Base):
    __tablename__ = "task_completions"
    __table_args__ = (
        UniqueConstraint(
            "task_id",
            "student_id",
            "completion_date",
            name="uq_task_completion_student_date",
        ),
        CheckConstraint(
            "source IN ('manual', 'journal', 'activity', 'nutrition', 'system')",
            name="ck_task_completions_source",
        ),
        CheckConstraint(
            "value IS NULL OR value >= 0",
            name="ck_task_completions_value",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    task_id: Mapped[str] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    completion_date: Mapped[date] = mapped_column(Date, index=True)
    value: Mapped[float | None] = mapped_column(Float, nullable=True)
    completed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    source: Mapped[str] = mapped_column(String(16), default="manual")
    task: Mapped[GoalTask] = relationship(back_populates="completions")


class CoachComment(Base):
    __tablename__ = "coach_comments"

    reply_to: Mapped[str | None] = mapped_column(ForeignKey("coach_comments.id", ondelete="CASCADE"))

    entry_id: Mapped[str | None] = mapped_column(ForeignKey("entries.id", ondelete="CASCADE"))

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    coach_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    daily_report_id: Mapped[str] = mapped_column(
        ForeignKey("days.id", ondelete="CASCADE"), index=True
    )
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    edited_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    coach: Mapped[User] = relationship(foreign_keys=[coach_id])
    student: Mapped[User] = relationship(foreign_keys=[student_id])
    daily_report: Mapped[Day] = relationship(foreign_keys=[daily_report_id])


class CloudConnection(Base):
    __tablename__ = "cloud_connections"
    __table_args__ = (
        UniqueConstraint("user_id", "provider", name="uq_cloud_connection_user_provider"),
        CheckConstraint("provider IN ('onedrive')", name="ck_cloud_connections_provider"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    provider: Mapped[str] = mapped_column(String(20), default="onedrive")
    encrypted_access_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    encrypted_refresh_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    token_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    scope: Mapped[str] = mapped_column(Text)
    provider_user_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    provider_drive_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    app_root_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    connected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_refresh_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    user: Mapped[User] = relationship(back_populates="cloud_connections")


class CloudOAuthState(Base):
    __tablename__ = "cloud_oauth_states"
    # La migration 0010 crée à la fois cette contrainte et l'index unique ci-dessous ;
    # les déclarer toutes deux garde le modèle aligné sur le schéma (alembic check).
    __table_args__ = (UniqueConstraint("state_hash"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    provider: Mapped[str] = mapped_column(String(20), default="onedrive")
    state_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    encrypted_code_verifier: Mapped[str] = mapped_column(Text)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    user: Mapped[User] = relationship(back_populates="cloud_oauth_states")


class ProgressPhoto(Base):
    __tablename__ = "progress_photos"
    __table_args__ = (
        UniqueConstraint("user_id", "local_client_id", name="uq_progress_photo_client"),
        CheckConstraint(
            "category IN ('front','side','back','arms','legs','abs','meal','scale','other')",
            name="ck_progress_photos_category",
        ),
        CheckConstraint(
            "upload_status IN ('pending_upload','uploading','uploaded','failed','deleted')",
            name="ck_progress_photos_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    category: Mapped[str] = mapped_column(String(20), index=True)
    capture_date: Mapped[date] = mapped_column(Date, index=True)
    provider: Mapped[str] = mapped_column(String(20), default="onedrive")
    external_file_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True, index=True
    )
    external_parent_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    original_filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    upload_status: Mapped[str] = mapped_column(
        String(20), default="pending_upload", index=True
    )
    local_client_id: Mapped[str] = mapped_column(String(100))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    user: Mapped[User] = relationship(back_populates="progress_photos")


class AuditEvent(Base):
    __tablename__ = "audit_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    entry_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(50), index=True)
    before: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    after: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        UniqueConstraint(
            "recipient_id",
            "type",
            "related_entity_type",
            "related_entity_id",
            name="uq_notification_recipient_entity_type",
        ),
        CheckConstraint(
            "type IN ("
            "'coach_invitation_received',"
            "'coach_invitation_accepted',"
            "'coach_invitation_declined',"
            "'student_report_completed',"
            "'coach_report_reviewed',"
            "'coach_comment_added',"
            "'goal_assigned',"
            "'task_completed',"
            "'progress_photo_uploaded',"
            "'onedrive_connection_lost'"
            ")",
            name="ck_notifications_type",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    recipient_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    type: Mapped[str] = mapped_column(String(64), index=True)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(String(500))
    related_entity_type: Mapped[str] = mapped_column(String(50))
    related_entity_id: Mapped[str] = mapped_column(String(36), index=True)
    read_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    recipient: Mapped[User] = relationship(back_populates="notifications")


class IdempotencyRecord(Base):
    __tablename__ = "idempotency_records"
    __table_args__ = (
        UniqueConstraint("user_id", "key", name="uq_idempotency_user_key"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    key: Mapped[str] = mapped_column(String(200))
    request_hash: Mapped[str] = mapped_column(String(64))
    response: Mapped[dict[str, Any]] = mapped_column(JSON)
    status_code: Mapped[str] = mapped_column(String(3), default="201")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )


class ConsentReceipt(Base):
    __tablename__ = "consent_receipts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    scope: Mapped[str] = mapped_column(String(100))
    accepted: Mapped[bool] = mapped_column(Boolean)
    policy_version: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )


class ProductCache(Base):
    __tablename__ = "product_cache"

    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    product_name: Mapped[str] = mapped_column(String(500))
    brands: Mapped[str | None] = mapped_column(String(500), nullable=True, index=True)
    quantity: Mapped[str | None] = mapped_column(String(100), nullable=True)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    nutrition_grade: Mapped[str | None] = mapped_column(String(8), nullable=True)
    nutriments: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    data_quality: Mapped[str] = mapped_column(String(32), default="partial")
    source: Mapped[str] = mapped_column(String(100), default="open_food_facts")
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class ProductSearchCache(Base):
    __tablename__ = "product_search_cache"

    query: Mapped[str] = mapped_column(String(200), primary_key=True)
    product_codes: Mapped[list[str]] = mapped_column(JSON, default=list)
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class FavoriteFood(Base):
    __tablename__ = "favorite_foods"
    __table_args__ = (
        UniqueConstraint(
            "user_id", "product_code", name="uq_favorite_foods_user_product"
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    product_code: Mapped[str] = mapped_column(
        ForeignKey("product_cache.code", ondelete="CASCADE"), index=True
    )
    default_grams: Mapped[float] = mapped_column(Float, default=100)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    user: Mapped[User] = relationship(back_populates="favorite_foods")
    product: Mapped[ProductCache] = relationship()


class Recipe(Base):
    __tablename__ = "recipes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    servings: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    user: Mapped[User] = relationship(back_populates="recipes")
    ingredients: Mapped[list["RecipeIngredient"]] = relationship(
        back_populates="recipe",
        cascade="all, delete-orphan",
        order_by="RecipeIngredient.created_at",
    )


class RecipeIngredient(Base):
    __tablename__ = "recipe_ingredients"
    __table_args__ = (
        UniqueConstraint(
            "recipe_id",
            "product_code",
            name="uq_recipe_ingredients_recipe_product",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    recipe_id: Mapped[str] = mapped_column(
        ForeignKey("recipes.id", ondelete="CASCADE"), index=True
    )
    product_code: Mapped[str] = mapped_column(
        ForeignKey("product_cache.code", ondelete="RESTRICT"), index=True
    )
    grams: Mapped[float] = mapped_column(Float)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    recipe: Mapped[Recipe] = relationship(back_populates="ingredients")
    product: Mapped[ProductCache] = relationship()


class ShareLink(Base):
    __tablename__ = "share_links"
    __table_args__ = (UniqueConstraint("token_hash"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    token_hash: Mapped[str] = mapped_column(String(64), index=True)
    date_from: Mapped[date] = mapped_column(Date)
    date_to: Mapped[date] = mapped_column(Date)
    permissions: Mapped[dict[str, bool]] = mapped_column(JSON)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_accessed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow
    )
    user: Mapped[User] = relationship(back_populates="share_links")
    accesses: Mapped[list["ShareAccess"]] = relationship(
        back_populates="share_link",
        cascade="all, delete-orphan",
        order_by="ShareAccess.accessed_at.desc()",
    )


class ShareAccess(Base):
    __tablename__ = "share_accesses"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uuid4)
    share_link_id: Mapped[str] = mapped_column(
        ForeignKey("share_links.id", ondelete="CASCADE"), index=True
    )
    accessed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    share_link: Mapped[ShareLink] = relationship(back_populates="accesses")
