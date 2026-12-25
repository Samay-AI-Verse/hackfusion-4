"""Require verified WhatsApp-to-account linking.

Revision ID: 0008_verified_whatsapp_link
Revises: 0007_messaging
Create Date: 2026-12-26
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0008_verified_whatsapp_link"
down_revision = "0007_messaging"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("is_whatsapp_guest", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.execute(
        sa.text(
            "UPDATE users SET is_whatsapp_guest = TRUE "
            "WHERE email LIKE 'whatsapp-%@noemail.invalid' AND role = 'CITIZEN'"
        )
    )
    op.alter_column("users", "is_whatsapp_guest", server_default=None)

    op.create_table(
        "whatsapp_link_challenges",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("phone_number", sa.String(20), nullable=False),
        sa.Column("code_hash", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("failed_attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_whatsapp_link_challenges_user_id", "whatsapp_link_challenges", ["user_id"])
    op.create_index("ix_whatsapp_link_challenges_phone_number", "whatsapp_link_challenges", ["phone_number"])
    op.create_index("ix_whatsapp_link_challenges_expires_at", "whatsapp_link_challenges", ["expires_at"])

    op.execute(sa.text("UPDATE whatsapp_action_tokens SET used_at = now() WHERE used_at IS NULL"))
    op.execute(
        sa.text(
            "UPDATE whatsapp_contacts "
            "SET user_id = NULL, whatsapp_opted_in = FALSE, onboarding_state = 'CONSENT', display_name = NULL, "
            "active_draft_id = NULL, last_provider_message_id = NULL, last_response_text = NULL"
        )
    )


def downgrade() -> None:
    op.drop_index("ix_whatsapp_link_challenges_expires_at", table_name="whatsapp_link_challenges")
    op.drop_index("ix_whatsapp_link_challenges_phone_number", table_name="whatsapp_link_challenges")
    op.drop_index("ix_whatsapp_link_challenges_user_id", table_name="whatsapp_link_challenges")
    op.drop_table("whatsapp_link_challenges")
    op.drop_column("users", "is_whatsapp_guest")
