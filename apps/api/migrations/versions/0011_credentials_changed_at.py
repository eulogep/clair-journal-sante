"""Track credential changes so older access tokens can be revoked."""

from alembic import op
import sqlalchemy as sa


revision = "0011_credentials_changed_at"
down_revision = "0010_onedrive_photos"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Colonne nullable sans valeur par défaut : migration additive, instantanée sur
    # PostgreSQL et sans effet sur les comptes ni les jetons existants.
    op.add_column(
        "users",
        sa.Column("credentials_changed_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.drop_column("credentials_changed_at")
