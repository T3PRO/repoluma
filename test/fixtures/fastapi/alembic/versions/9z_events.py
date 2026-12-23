"""audit events; hero points at teams

Revision ID: c00d03
Revises: b00c02
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c00d03"
down_revision = "b00c02"


def upgrade() -> None:
    op.create_table(
        "audit_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False, comment="What happened"),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL")),
    )
    op.drop_table("old_logs")
    op.create_foreign_key("fk_hero_team_id", "hero", "teams", ["team_id"], ["id"], ondelete="CASCADE")
    op.execute(sa.text("CREATE INDEX ix_events_user ON audit_events (user_id)"))
    table_name = make_name()
    op.create_table(table_name, sa.Column("id", sa.Integer()))


def downgrade() -> None:
    op.drop_table("audit_events")
