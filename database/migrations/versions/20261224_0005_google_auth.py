"""Add gender, Google identity, pending registration, and user session tables.

Revision ID: 0005_google_auth
Revises: 0004_official_access
Create Date: 2026-12-24
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0005_google_auth"
down_revision = "0004_official_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("gender", sa.String(32), nullable=True))

    op.create_table(
        "google_identities",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("provider", sa.String(32), nullable=False, server_default="google"),
        sa.Column("provider_subject", sa.String(255), nullable=False),
        sa.Column("provider_email", sa.String(180), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("provider", "provider_subject", name="uq_google_identity_provider_subject"),
    )
    op.create_index("ix_google_identities_user_id", "google_identities", ["user_id"])
    op.create_index("ix_google_identities_provider_subject", "google_identities", ["provider", "provider_subject"])

    op.create_table(
        "google_pending_registrations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("provider", sa.String(32), nullable=False, server_default="google"),
        sa.Column("provider_subject", sa.String(255), nullable=False),
        sa.Column("provider_email", sa.String(180), nullable=False),
        sa.Column("provider_name", sa.String(160), nullable=True),
        sa.Column("provider_email_verified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("oauth_state_hash", sa.String(128), nullable=False),
        sa.Column("nonce_hash", sa.String(128), nullable=False),
        sa.Column("token_hash", sa.String(128), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_google_pending_state", "google_pending_registrations", ["oauth_state_hash"])
    op.create_index("ix_google_pending_token", "google_pending_registrations", ["token_hash"])

    op.create_table(
        "user_sessions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("refresh_token_hash", sa.String(255), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_user_sessions_user_id", "user_sessions", ["user_id"])
    op.create_index("ix_user_sessions_expires_at", "user_sessions", ["expires_at"])


def downgrade() -> None:
    op.drop_index("ix_user_sessions_expires_at", table_name="user_sessions")
    op.drop_index("ix_user_sessions_user_id", table_name="user_sessions")
    op.drop_table("user_sessions")
    op.drop_index("ix_google_pending_token", table_name="google_pending_registrations")
    op.drop_index("ix_google_pending_state", table_name="google_pending_registrations")
    op.drop_table("google_pending_registrations")
    op.drop_index("ix_google_identities_provider_subject", table_name="google_identities")
    op.drop_index("ix_google_identities_user_id", table_name="google_identities")
    op.drop_table("google_identities")
    op.drop_column("users", "gender")