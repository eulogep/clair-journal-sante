"""Add encrypted OneDrive connections and progress photos."""

from alembic import op
import sqlalchemy as sa


revision = "0010_onedrive_photos"
down_revision = "0009_goals_tasks_comments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "cloud_connections",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("encrypted_access_token", sa.Text(), nullable=True),
        sa.Column("encrypted_refresh_token", sa.Text(), nullable=True),
        sa.Column("token_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("scope", sa.Text(), nullable=False),
        sa.Column("provider_user_id", sa.String(255), nullable=True),
        sa.Column("provider_drive_id", sa.String(255), nullable=True),
        sa.Column("app_root_id", sa.String(255), nullable=True),
        sa.Column("connected_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_refresh_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "user_id", "provider", name="uq_cloud_connection_user_provider"
        ),
        sa.CheckConstraint(
            "provider IN ('onedrive')", name="ck_cloud_connections_provider"
        ),
    )
    op.create_index("ix_cloud_connections_user_id", "cloud_connections", ["user_id"])
    op.create_table(
        "cloud_oauth_states",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("state_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("encrypted_code_verifier", sa.Text(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_cloud_oauth_states_user_id", "cloud_oauth_states", ["user_id"])
    op.create_index(
        "ix_cloud_oauth_states_state_hash",
        "cloud_oauth_states",
        ["state_hash"],
        unique=True,
    )
    op.create_index(
        "ix_cloud_oauth_states_expires_at", "cloud_oauth_states", ["expires_at"]
    )
    op.create_table(
        "progress_photos",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("category", sa.String(20), nullable=False),
        sa.Column("capture_date", sa.Date(), nullable=False),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("external_file_id", sa.String(255), nullable=True),
        sa.Column("external_parent_id", sa.String(255), nullable=True),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("mime_type", sa.String(100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("upload_status", sa.String(20), nullable=False),
        sa.Column("local_client_id", sa.String(100), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint(
            "user_id", "local_client_id", name="uq_progress_photo_client"
        ),
        sa.CheckConstraint(
            "category IN ('front','side','back','arms','legs','abs','meal','scale','other')",
            name="ck_progress_photos_category",
        ),
        sa.CheckConstraint(
            "upload_status IN ('pending_upload','uploading','uploaded','failed','deleted')",
            name="ck_progress_photos_status",
        ),
    )
    for column in (
        "user_id",
        "category",
        "capture_date",
        "external_file_id",
        "sha256",
        "upload_status",
    ):
        op.create_index(f"ix_progress_photos_{column}", "progress_photos", [column])


def downgrade() -> None:
    op.drop_table("progress_photos")
    op.drop_table("cloud_oauth_states")
    op.drop_table("cloud_connections")
