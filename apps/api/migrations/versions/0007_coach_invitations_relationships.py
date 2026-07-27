"""Add secure coach invitations, relationships, and student permissions."""

from alembic import op
import sqlalchemy as sa


revision = "0007_coach_relations"
down_revision = "0006_roles_profiles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "coach_invitations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "coach_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("invited_email", sa.String(320), nullable=False),
        sa.Column("invited_first_name", sa.String(100), nullable=True),
        sa.Column("invited_last_name", sa.String(100), nullable=True),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("declined_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_coach_invitations_coach_id", "coach_invitations", ["coach_id"]
    )
    op.create_index(
        "ix_coach_invitations_invited_email",
        "coach_invitations",
        ["invited_email"],
    )
    op.create_index(
        "ix_coach_invitations_token_hash",
        "coach_invitations",
        ["token_hash"],
    )
    op.create_index(
        "ix_coach_invitations_expires_at",
        "coach_invitations",
        ["expires_at"],
    )

    op.create_table(
        "coach_student_relationships",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "coach_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "student_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "status",
            sa.String(16),
            nullable=False,
            server_default="accepted",
        ),
        sa.Column("invited_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("declined_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "coach_id", "student_id", name="uq_coach_student_pair"
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'accepted', 'declined', 'revoked')",
            name="ck_coach_student_relationship_status",
        ),
        sa.CheckConstraint(
            "coach_id <> student_id",
            name="ck_coach_student_relationship_distinct",
        ),
    )
    op.create_index(
        "ix_coach_student_relationships_coach_id",
        "coach_student_relationships",
        ["coach_id"],
    )
    op.create_index(
        "ix_coach_student_relationships_student_id",
        "coach_student_relationships",
        ["student_id"],
    )
    op.create_index(
        "ix_coach_student_relationships_status",
        "coach_student_relationships",
        ["status"],
    )

    op.create_table(
        "coach_student_permissions",
        sa.Column(
            "relationship_id",
            sa.String(36),
            sa.ForeignKey("coach_student_relationships.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "can_view_nutrition",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_activity",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_hydration",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_sleep",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_weight",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_wellbeing",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_digestion",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_symptoms",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_notes",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_view_progress_photos",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_comment",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "can_assign_goals",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("coach_student_permissions")
    op.drop_table("coach_student_relationships")
    op.drop_table("coach_invitations")
