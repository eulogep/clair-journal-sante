"""Add report lifecycle metadata and internal notifications."""

from alembic import op
import sqlalchemy as sa


revision = "0008_reports_notifications"
down_revision = "0007_coach_relations"
branch_labels = None
depends_on = None

NOTIFICATION_TYPES = (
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
)


def upgrade() -> None:
    op.add_column(
        "days",
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "days",
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "days",
        sa.Column("reviewed_by_id", sa.String(36), nullable=True),
    )
    op.add_column(
        "days",
        sa.Column("reopened_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(
        sa.text(
            "UPDATE days SET completed_at = updated_at, status = 'completed' "
            "WHERE status = 'closed'"
        )
    )
    op.execute(sa.text("UPDATE days SET status = 'draft' WHERE status = 'open'"))
    with op.batch_alter_table("days") as batch:
        batch.create_foreign_key(
            "fk_days_reviewed_by_id_users",
            "users",
            ["reviewed_by_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch.create_check_constraint(
            "ck_days_report_status",
            "status IN ('draft', 'completed', 'reviewed', 'reopened')",
        )
    op.create_index("ix_days_reviewed_by_id", "days", ["reviewed_by_id"])

    op.create_table(
        "notifications",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "recipient_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("type", sa.String(64), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", sa.String(500), nullable=False),
        sa.Column("related_entity_type", sa.String(50), nullable=False),
        sa.Column("related_entity_id", sa.String(36), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "recipient_id",
            "type",
            "related_entity_type",
            "related_entity_id",
            name="uq_notification_recipient_entity_type",
        ),
        sa.CheckConstraint(
            f"type IN ({NOTIFICATION_TYPES})",
            name="ck_notifications_type",
        ),
    )
    op.create_index(
        "ix_notifications_recipient_id", "notifications", ["recipient_id"]
    )
    op.create_index("ix_notifications_type", "notifications", ["type"])
    op.create_index(
        "ix_notifications_related_entity_id",
        "notifications",
        ["related_entity_id"],
    )
    op.create_index(
        "ix_notifications_created_at", "notifications", ["created_at"]
    )


def downgrade() -> None:
    op.drop_table("notifications")
    op.drop_index("ix_days_reviewed_by_id", table_name="days")
    with op.batch_alter_table("days") as batch:
        batch.drop_constraint("ck_days_report_status", type_="check")
        batch.drop_constraint(
            "fk_days_reviewed_by_id_users", type_="foreignkey"
        )
    op.execute(
        sa.text(
            "UPDATE days SET status = 'closed' "
            "WHERE status IN ('completed', 'reviewed')"
        )
    )
    op.execute(
        sa.text(
            "UPDATE days SET status = 'open' "
            "WHERE status IN ('draft', 'reopened')"
        )
    )
    with op.batch_alter_table("days") as batch:
        batch.drop_column("reopened_at")
        batch.drop_column("reviewed_by_id")
        batch.drop_column("reviewed_at")
        batch.drop_column("completed_at")
