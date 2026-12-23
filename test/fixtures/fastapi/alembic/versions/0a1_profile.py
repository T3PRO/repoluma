"""profile fields; rename the engineers table

Revision ID: b00c02
Revises: f00d01
"""
import sqlalchemy as sa
from alembic import op

revision: str = "b00c02"
down_revision = "f00d01"

RENAMES = (("engineer_tmp", "engineers"),)


def _note(table: str, text: str = "renamed") -> None:
    op.execute(f"COMMENT ON TABLE {table} IS '{text}'")


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("nickname", sa.String(length=100), nullable=True))
        batch_op.create_index("ix_users_nickname", ["nickname"], unique=False)
    op.alter_column("users", "email", existing_type=sa.String(length=255), type_=sa.String(length=320), nullable=False)
    for old, new in RENAMES:
        op.rename_table(old, new)
        _note(new)


def downgrade() -> None:
    for old, new in reversed(RENAMES):
        op.rename_table(new, old)
