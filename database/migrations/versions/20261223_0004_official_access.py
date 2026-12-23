"""Add official account approval state and officer grievance assignment.

Revision ID: 0004_official_access
Revises: 0003_category_embeddings
Create Date: 2026-12-23
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004_official_access"
down_revision = "0003_category_embeddings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("phone_number", sa.String(20), nullable=True))
    op.add_column(
        "users",
        sa.Column("account_status", sa.String(16), nullable=False, server_default="APPROVED"),
    )
    op.add_column(
        "grievances",
        sa.Column(
            "assigned_officer_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_grievances_assigned_officer_id", "grievances", ["assigned_officer_id"])


def downgrade() -> None:
    op.drop_index("ix_grievances_assigned_officer_id", table_name="grievances")
    op.drop_column("grievances", "assigned_officer_id")
    op.drop_column("users", "account_status")
    op.drop_column("users", "phone_number")
