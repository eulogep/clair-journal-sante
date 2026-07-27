"""Favorite foods synchronized per user."""

from alembic import op
import sqlalchemy as sa

revision = "0003_favorite_foods"
down_revision = "0002_product_cache"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "favorite_foods",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "product_code",
            sa.String(32),
            sa.ForeignKey("product_cache.code", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("default_grams", sa.Float(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "user_id",
            "product_code",
            name="uq_favorite_foods_user_product",
        ),
    )
    op.create_index("ix_favorite_foods_user_id", "favorite_foods", ["user_id"])
    op.create_index(
        "ix_favorite_foods_product_code", "favorite_foods", ["product_code"]
    )


def downgrade() -> None:
    op.drop_table("favorite_foods")
