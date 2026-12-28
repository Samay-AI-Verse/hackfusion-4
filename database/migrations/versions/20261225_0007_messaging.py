"""Add WhatsApp conversations and durable notification delivery.

Revision ID: 0007_messaging
Revises: 0006_auth_recovery
Create Date: 2026-12-25
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0007_messaging"
down_revision = "0006_auth_recovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "email_notifications_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

    op.create_table(
        "whatsapp_contacts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("phone_number", sa.String(20), nullable=False, unique=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
            unique=True,
        ),
        sa.Column("display_name", sa.String(160), nullable=True),
        sa.Column("onboarding_state", sa.String(32), nullable=False, server_default="CONSENT"),
        sa.Column(
            "active_draft_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("grievance_drafts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("whatsapp_opted_in", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("last_provider_message_id", sa.String(255), nullable=True),
        sa.Column("last_response_text", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_whatsapp_contacts_phone_number", "whatsapp_contacts", ["phone_number"])
    op.create_index("ix_whatsapp_contacts_user_id", "whatsapp_contacts", ["user_id"])

    op.create_table(
        "whatsapp_inbound_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("provider_message_id", sa.String(255), nullable=False, unique=True),
        sa.Column("from_phone", sa.String(20), nullable=False),
        sa.Column("message_body", sa.Text(), nullable=True),
        sa.Column("message_type", sa.String(32), nullable=False, server_default="text"),
        sa.Column("status", sa.String(16), nullable=False, server_default="PENDING"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_error", sa.String(240), nullable=True),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_whatsapp_inbound_events_from_phone", "whatsapp_inbound_events", ["from_phone"])

    op.create_table(
        "notification_deliveries",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("event_key", sa.String(240), nullable=False, unique=True),
        sa.Column(
            "grievance_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("grievances.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "recipient_user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("recipient_address", sa.String(255), nullable=False),
        sa.Column("channel", sa.String(16), nullable=False),
        sa.Column("template_key", sa.String(48), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default="{}"),
        sa.Column("status", sa.String(16), nullable=False, server_default="PENDING"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_error", sa.String(240), nullable=True),
        sa.Column("provider_message_id", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_notification_deliveries_grievance_id", "notification_deliveries", ["grievance_id"])
    op.create_index("ix_notification_deliveries_recipient_user_id", "notification_deliveries", ["recipient_user_id"])
    op.create_index("ix_notification_deliveries_pending", "notification_deliveries", ["status", "next_attempt_at"])

    op.create_table(
        "whatsapp_action_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column(
            "grievance_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("grievances.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_whatsapp_action_tokens_token_hash", "whatsapp_action_tokens", ["token_hash"])
    op.create_index("ix_whatsapp_action_tokens_grievance_id", "whatsapp_action_tokens", ["grievance_id"])
    op.create_index("ix_whatsapp_action_tokens_user_id", "whatsapp_action_tokens", ["user_id"])

    op.alter_column("whatsapp_contacts", "onboarding_state", server_default=None)
    op.alter_column("whatsapp_contacts", "whatsapp_opted_in", server_default=None)
    op.alter_column("whatsapp_inbound_events", "message_type", server_default=None)
    op.alter_column("whatsapp_inbound_events", "status", server_default=None)
    op.alter_column("whatsapp_inbound_events", "attempts", server_default=None)
    op.alter_column("notification_deliveries", "payload", server_default=None)
    op.alter_column("notification_deliveries", "status", server_default=None)
    op.alter_column("notification_deliveries", "attempts", server_default=None)


def downgrade() -> None:
    op.drop_index("ix_whatsapp_action_tokens_user_id", table_name="whatsapp_action_tokens")
    op.drop_index("ix_whatsapp_action_tokens_grievance_id", table_name="whatsapp_action_tokens")
    op.drop_index("ix_whatsapp_action_tokens_token_hash", table_name="whatsapp_action_tokens")
    op.drop_table("whatsapp_action_tokens")

    op.drop_index("ix_notification_deliveries_pending", table_name="notification_deliveries")
    op.drop_index("ix_notification_deliveries_recipient_user_id", table_name="notification_deliveries")
    op.drop_index("ix_notification_deliveries_grievance_id", table_name="notification_deliveries")
    op.drop_table("notification_deliveries")

    op.drop_index("ix_whatsapp_inbound_events_from_phone", table_name="whatsapp_inbound_events")
    op.drop_table("whatsapp_inbound_events")

    op.drop_index("ix_whatsapp_contacts_user_id", table_name="whatsapp_contacts")
    op.drop_index("ix_whatsapp_contacts_phone_number", table_name="whatsapp_contacts")
    op.drop_table("whatsapp_contacts")

    op.drop_column("users", "email_notifications_enabled")
