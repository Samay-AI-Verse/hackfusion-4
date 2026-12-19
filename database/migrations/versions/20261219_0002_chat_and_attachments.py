"""Add multi-turn conversation history to grievance_drafts and grievance_attachments table.

Revision ID: 0002_chat_and_attachments
Revises: 0001_initial_schema
Create Date: 2026-12-19
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002_chat_and_attachments"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "grievance_drafts",
        sa.Column(
            "conversation_history",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "grievance_drafts",
        sa.Column("turn_count", sa.Integer(), nullable=False, server_default="1"),
    )

    op.create_table(
        "grievance_attachments",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "draft_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("grievance_drafts.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "grievance_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("grievances.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "uploaded_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(80), nullable=False),
        sa.Column("file_size_bytes", sa.Integer(), nullable=False),
        sa.Column("storage_path", sa.String(512), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_grievance_attachments_draft_id", "grievance_attachments", ["draft_id"])
    op.create_index("ix_grievance_attachments_grievance_id", "grievance_attachments", ["grievance_id"])


def downgrade() -> None:
    op.drop_index("ix_grievance_attachments_grievance_id", table_name="grievance_attachments")
    op.drop_index("ix_grievance_attachments_draft_id", table_name="grievance_attachments")
    op.drop_table("grievance_attachments")
    op.drop_column("grievance_drafts", "turn_count")
    op.drop_column("grievance_drafts", "conversation_history")
