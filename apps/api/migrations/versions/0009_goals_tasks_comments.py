"""Add coach goals, tasks, completions and report comments."""

from alembic import op
import sqlalchemy as sa


revision = "0009_goals_tasks_comments"
down_revision = "0008_reports_notifications"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "goals",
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
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("target_date", sa.Date(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("priority", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('draft', 'active', 'completed', 'cancelled', 'expired')",
            name="ck_goals_status",
        ),
        sa.CheckConstraint(
            "priority IN ('low', 'medium', 'high')",
            name="ck_goals_priority",
        ),
        sa.CheckConstraint(
            "target_date IS NULL OR target_date >= start_date",
            name="ck_goals_date_range",
        ),
        sa.CheckConstraint(
            "coach_id <> student_id",
            name="ck_goals_distinct_users",
        ),
    )
    op.create_index("ix_goals_coach_id", "goals", ["coach_id"])
    op.create_index("ix_goals_student_id", "goals", ["student_id"])
    op.create_index("ix_goals_start_date", "goals", ["start_date"])
    op.create_index("ix_goals_target_date", "goals", ["target_date"])
    op.create_index("ix_goals_status", "goals", ["status"])

    op.create_table(
        "tasks",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "goal_id",
            sa.String(36),
            sa.ForeignKey("goals.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("frequency", sa.String(50), nullable=False),
        sa.Column("target_value", sa.Float(), nullable=True),
        sa.Column("unit", sa.String(50), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=True),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "target_value IS NULL OR target_value >= 0",
            name="ck_tasks_target_value",
        ),
        sa.CheckConstraint(
            "end_date IS NULL OR start_date IS NULL OR end_date >= start_date",
            name="ck_tasks_date_range",
        ),
    )
    op.create_index("ix_tasks_goal_id", "tasks", ["goal_id"])

    op.create_table(
        "task_completions",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "task_id",
            sa.String(36),
            sa.ForeignKey("tasks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "student_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("completion_date", sa.Date(), nullable=False),
        sa.Column("value", sa.Float(), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.UniqueConstraint(
            "task_id",
            "student_id",
            "completion_date",
            name="uq_task_completion_student_date",
        ),
        sa.CheckConstraint(
            "source IN ('manual', 'journal', 'activity', 'nutrition', 'system')",
            name="ck_task_completions_source",
        ),
        sa.CheckConstraint(
            "value IS NULL OR value >= 0",
            name="ck_task_completions_value",
        ),
    )
    op.create_index(
        "ix_task_completions_task_id", "task_completions", ["task_id"]
    )
    op.create_index(
        "ix_task_completions_student_id",
        "task_completions",
        ["student_id"],
    )
    op.create_index(
        "ix_task_completions_completion_date",
        "task_completions",
        ["completion_date"],
    )

    op.create_table(
        "coach_comments",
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
            "daily_report_id",
            sa.String(36),
            sa.ForeignKey("days.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_coach_comments_coach_id", "coach_comments", ["coach_id"])
    op.create_index(
        "ix_coach_comments_student_id", "coach_comments", ["student_id"]
    )
    op.create_index(
        "ix_coach_comments_daily_report_id",
        "coach_comments",
        ["daily_report_id"],
    )
    op.create_index(
        "ix_coach_comments_created_at", "coach_comments", ["created_at"]
    )


def downgrade() -> None:
    op.drop_table("coach_comments")
    op.drop_table("task_completions")
    op.drop_table("tasks")
    op.drop_table("goals")
