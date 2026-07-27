"""Open Food Facts product and search cache."""

from alembic import op
import sqlalchemy as sa

revision = "0002_product_cache"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "product_cache",
        sa.Column("code", sa.String(32), primary_key=True),
        sa.Column("product_name", sa.String(500), nullable=False),
        sa.Column("brands", sa.String(500)),
        sa.Column("quantity", sa.String(100)),
        sa.Column("image_url", sa.Text()),
        sa.Column("nutrition_grade", sa.String(8)),
        sa.Column("nutriments", sa.JSON(), nullable=False),
        sa.Column("data_quality", sa.String(32), nullable=False),
        sa.Column("source", sa.String(100), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_product_cache_brands", "product_cache", ["brands"])
    op.create_index("ix_product_cache_expires_at", "product_cache", ["expires_at"])
    op.create_table(
        "product_search_cache",
        sa.Column("query", sa.String(200), primary_key=True),
        sa.Column("product_codes", sa.JSON(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_product_search_cache_expires_at", "product_search_cache", ["expires_at"]
    )


def downgrade() -> None:
    op.drop_table("product_search_cache")
    op.drop_table("product_cache")
