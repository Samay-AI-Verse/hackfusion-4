"""Add official verification details, Google linking state, and password resets.

Revision ID: 0006_auth_recovery
Revises: 0005_google_auth
Create Date: 2026-12-25
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0006_auth_recovery"
down_revision = "0005_google_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("designation", sa.String(120), nullable=True))
    op.add_column("users", sa.Column("employee_id", sa.String(80), nullable=True))

    op.create_unique_constraint(
        "uq_google_identity_provider_user",
        "google_identities",
        ["provider", "user_id"],
    )
    op.add_column(
        "google_pending_registrations",
        sa.Column("flow_type", sa.String(16), nullable=False, server_default="AUTH"),
    )
    op.add_column(
        "google_pending_registrations",
        sa.Column(
            "link_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
        ),
    )

    op.create_table(
        "password_reset_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_password_reset_tokens_user_id", "password_reset_tokens", ["user_id"])
    op.create_index("ix_password_reset_tokens_token_hash", "password_reset_tokens", ["token_hash"])
    op.create_index("ix_password_reset_tokens_expires_at", "password_reset_tokens", ["expires_at"])


def downgrade() -> None:
    op.drop_index("ix_password_reset_tokens_expires_at", table_name="password_reset_tokens")
    op.drop_index("ix_password_reset_tokens_token_hash", table_name="password_reset_tokens")
    op.drop_index("ix_password_reset_tokens_user_id", table_name="password_reset_tokens")
    op.drop_table("password_reset_tokens")
    op.drop_column("google_pending_registrations", "link_user_id")
    op.drop_column("google_pending_registrations", "flow_type")
    op.drop_constraint("uq_google_identity_provider_user", "google_identities", type_="unique")
    op.drop_column("users", "employee_id")
    op.drop_column("users", "designation")
