"""Allow a coach comment to reference an authorized report entry."""
from alembic import op
import sqlalchemy as sa

revision = "0012_comment_entry"
down_revision = "0011_credentials_changed_at"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("coach_comments") as batch:
        batch.add_column(sa.Column("reply_to", sa.String(36), nullable=True))
        batch.create_foreign_key("fk_comment_parent", "coach_comments", ["reply_to"], ["id"], ondelete="CASCADE")
        batch.add_column(sa.Column("entry_id", sa.String(36), nullable=True))
        batch.create_foreign_key("fk_comment_entry", "entries", ["entry_id"], ["id"], ondelete="CASCADE")


def downgrade() -> None:
    with op.batch_alter_table("coach_comments") as batch:
        batch.drop_constraint("fk_comment_parent", type_="foreignkey")
        batch.drop_column("reply_to")
        batch.drop_constraint("fk_comment_entry", type_="foreignkey")
        batch.drop_column("entry_id")
