"""Add controlled roles and specialized user profiles."""

from alembic import op
import sqlalchemy as sa


revision = "0006_roles_profiles"
down_revision = "0005_share_links"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.add_column(
            sa.Column(
                "role",
                sa.String(16),
                nullable=False,
                server_default="student",
            )
        )
        batch.create_check_constraint(
            "ck_users_role", "role IN ('student', 'coach', 'admin')"
        )

    op.create_table(
        "coach_profiles",
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("first_name", sa.String(100), nullable=True),
        sa.Column("last_name", sa.String(100), nullable=True),
        sa.Column("professional_title", sa.String(160), nullable=True),
        sa.Column("biography", sa.Text(), nullable=True),
        sa.Column("specialties", sa.JSON(), nullable=False),
        sa.Column("phone", sa.String(40), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "student_profiles",
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("first_name", sa.String(100), nullable=True),
        sa.Column("last_name", sa.String(100), nullable=True),
        sa.Column("birth_date", sa.Date(), nullable=True),
        sa.Column("height_cm", sa.Float(), nullable=True),
        sa.Column("target_weight_kg", sa.Float(), nullable=True),
        sa.Column("fitness_level", sa.String(32), nullable=True),
        sa.Column("goals", sa.JSON(), nullable=False),
        sa.Column("dietary_preferences", sa.JSON(), nullable=False),
        sa.Column("allergies", sa.JSON(), nullable=False),
        sa.Column("physical_limitations", sa.JSON(), nullable=False),
        sa.Column("training_frequency", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "height_cm IS NULL OR (height_cm >= 50 AND height_cm <= 300)",
            name="ck_student_profiles_height",
        ),
        sa.CheckConstraint(
            "target_weight_kg IS NULL OR "
            "(target_weight_kg >= 20 AND target_weight_kg <= 500)",
            name="ck_student_profiles_target_weight",
        ),
        sa.CheckConstraint(
            "training_frequency IS NULL OR "
            "(training_frequency >= 0 AND training_frequency <= 21)",
            name="ck_student_profiles_training_frequency",
        ),
    )
    now = sa.func.now()
    users = sa.table("users", sa.column("id", sa.String(36)))
    profiles = sa.table(
        "student_profiles",
        sa.column("user_id", sa.String(36)),
        sa.column("goals", sa.JSON()),
        sa.column("dietary_preferences", sa.JSON()),
        sa.column("allergies", sa.JSON()),
        sa.column("physical_limitations", sa.JSON()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    connection = op.get_bind()
    for user_id in connection.execute(sa.select(users.c.id)).scalars():
        connection.execute(
            profiles.insert().values(
                user_id=user_id,
                goals=[],
                dietary_preferences=[],
                allergies=[],
                physical_limitations=[],
                created_at=now,
                updated_at=now,
            )
        )

    audits = sa.table(
        "audit_events",
        sa.column("id", sa.String(36)),
        sa.column("before", sa.JSON()),
        sa.column("after", sa.JSON()),
    )
    for audit_id, before, after in connection.execute(
        sa.select(audits.c.id, audits.c.before, audits.c.after)
    ):
        connection.execute(
            audits.update()
            .where(audits.c.id == audit_id)
            .values(
                before=_minimal_audit_snapshot(before),
                after=_minimal_audit_snapshot(after),
            )
        )


def downgrade() -> None:
    op.drop_table("student_profiles")
    op.drop_table("coach_profiles")
    with op.batch_alter_table("users") as batch:
        batch.drop_constraint("ck_users_role", type_="check")
        batch.drop_column("role")


def _minimal_audit_snapshot(snapshot: dict | None) -> dict | None:
    if snapshot is None:
        return None
    return {
        key: snapshot[key]
        for key in ("id", "category", "estimated", "confidence")
        if key in snapshot
    }
