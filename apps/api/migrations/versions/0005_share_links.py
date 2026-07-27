"""Revocable, expiring share links and access history."""

from alembic import op
import sqlalchemy as sa

revision = "0005_share_links"
down_revision = "0004_recipes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "share_links",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("date_from", sa.Date(), nullable=False),
        sa.Column("date_to", sa.Date(), nullable=False),
        sa.Column("permissions", sa.JSON(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_accessed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_share_links_user_id", "share_links", ["user_id"])
    op.create_index("ix_share_links_token_hash", "share_links", ["token_hash"])
    op.create_index("ix_share_links_expires_at", "share_links", ["expires_at"])
    op.create_table(
        "share_accesses",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "share_link_id",
            sa.String(36),
            sa.ForeignKey("share_links.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("accessed_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_share_accesses_share_link_id",
        "share_accesses",
        ["share_link_id"],
    )
    op.create_index(
        "ix_share_accesses_accessed_at", "share_accesses", ["accessed_at"]
    )


def downgrade() -> None:
    op.drop_table("share_accesses")
    op.drop_table("share_links")
