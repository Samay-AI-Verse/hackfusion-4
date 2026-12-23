## .\__init__.py

```python
"""Database package for SamadhanSetu."""

```

## .\migrations\env.py

```python
"""Alembic migration environment for SamadhanSetu."""

from __future__ import annotations

import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from database.schema import Base

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def get_sync_url() -> str:
    return os.getenv(
        "SYNC_DATABASE_URL",
        "postgresql+psycopg://samadhan:samadhan_dev_password@localhost:5432/samadhan_setu",
    )


def run_migrations_offline() -> None:
    context.configure(
        url=get_sync_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    configuration = config.get_section(config.config_ini_section, {})
    configuration["sqlalchemy.url"] = get_sync_url()
    connectable = engine_from_config(
        configuration,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()

```

## .\migrations\versions\20261218_0001_initial_schema.py

```python
"""Initial SamadhanSetu relational + pgvector(768) schema.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-18
"""

from __future__ import annotations

import os

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects import postgresql

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None

EMBEDDING_DIM = int(os.getenv("EMBEDDING_DIM", "768"))


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto")

    op.create_table(
        "departments",
        sa.Column("department_id", sa.String(16), primary_key=True),
        sa.Column("scope_id", sa.String(64), nullable=False, server_default="district_nanded_demo"),
        sa.Column("department_name", sa.String(160), nullable=False),
        sa.Column("service_scope", sa.Text(), nullable=False),
        sa.Column("jurisdiction_type", sa.String(64), nullable=False),
        sa.Column("jurisdiction_mapping", sa.Text(), nullable=False),
        sa.Column("jurisdiction_talukas", postgresql.JSONB(), nullable=False),
        sa.Column("contact_email_demo", sa.String(160), nullable=False),
        sa.Column("contact_channel", sa.String(80), nullable=False),
        sa.Column("mock_webhook_id", sa.String(64), nullable=False),
        sa.Column("is_real_contact", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("notes", sa.Text(), nullable=True),
    )

    op.create_table(
        "grievance_categories",
        sa.Column("category_id", sa.String(16), primary_key=True),
        sa.Column("scope_id", sa.String(64), nullable=False, server_default="district_nanded_demo"),
        sa.Column("category", sa.String(120), nullable=False),
        sa.Column("subcategory", sa.String(180), nullable=False),
        sa.Column("responsible_department_id", sa.String(16), sa.ForeignKey("departments.department_id", ondelete="RESTRICT"), nullable=False),
        sa.Column("responsible_department", sa.String(160), nullable=False),
        sa.Column("default_assignee", sa.String(180), nullable=False),
        sa.Column("sla_days", sa.Integer(), nullable=False),
        sa.Column("sensitive", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("identity_hiding", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("default_priority", sa.String(24), nullable=False),
        sa.Column("auto_resolution_allowed", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("policy_note", sa.Text(), nullable=False),
        sa.CheckConstraint("sla_days > 0", name="ck_category_sla_positive"),
        sa.CheckConstraint(
            "NOT (sensitive = TRUE AND auto_resolution_allowed = TRUE)",
            name="ck_sensitive_never_auto_resolve",
        ),
    )

    op.create_table(
        "users",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("email", sa.String(180), nullable=False, unique=True),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("full_name", sa.String(160), nullable=False),
        sa.Column("role", sa.String(24), nullable=False),
        sa.Column("department_id", sa.String(16), sa.ForeignKey("departments.department_id", ondelete="SET NULL"), nullable=True),
        sa.Column("preferred_language", sa.String(8), nullable=False, server_default="en"),
        sa.Column("is_demo_account", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_users_email", "users", ["email"])

    op.create_table(
        "grievance_drafts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("citizen_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("raw_input_text", sa.Text(), nullable=False),
        sa.Column("detected_language", sa.String(16), nullable=False, server_default="en"),
        sa.Column("extracted_json", postgresql.JSONB(), nullable=False),
        sa.Column("missing_fields", postgresql.JSONB(), nullable=False),
        sa.Column("ai_confidence", sa.Float(), nullable=False, server_default="0"),
        sa.Column("langfuse_trace_id", sa.String(128), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="DRAFT"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_grievance_drafts_citizen_id", "grievance_drafts", ["citizen_id"])

    op.create_table(
        "grievances",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tracking_code", sa.String(32), nullable=False, unique=True),
        sa.Column("idempotency_key", sa.String(128), nullable=True, unique=True),
        sa.Column("scope_id", sa.String(64), nullable=False, server_default="district_nanded_demo"),
        sa.Column("draft_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievance_drafts.id", ondelete="SET NULL"), nullable=True),
        sa.Column("citizen_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("complaint_text", sa.Text(), nullable=False),
        sa.Column("normalized_text_en", sa.Text(), nullable=True),
        sa.Column("detected_language", sa.String(16), nullable=False, server_default="en"),
        sa.Column("category_id", sa.String(16), sa.ForeignKey("grievance_categories.category_id", ondelete="RESTRICT"), nullable=False),
        sa.Column("department_id", sa.String(16), sa.ForeignKey("departments.department_id", ondelete="RESTRICT"), nullable=False),
        sa.Column("assigned_to_label", sa.String(180), nullable=True),
        sa.Column("broad_location_taluka", sa.String(80), nullable=False),
        sa.Column("broad_location_locality", sa.String(120), nullable=False),
        sa.Column("submission_date", sa.Date(), nullable=False),
        sa.Column("resolution_date", sa.Date(), nullable=True),
        sa.Column("status", sa.String(32), nullable=False, server_default="Submitted"),
        sa.Column("priority", sa.String(24), nullable=False, server_default="MEDIUM"),
        sa.Column("sla_days", sa.Integer(), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sensitive", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("identity_hiding", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("ai_confidence", sa.Float(), nullable=True),
        sa.Column("ai_summary", sa.Text(), nullable=True),
        sa.Column("sentiment", sa.String(32), nullable=True),
        sa.Column("policy_gate_reason", sa.Text(), nullable=True),
        sa.Column("resolution_actor", sa.String(32), nullable=False, server_default="NOT_RESOLVED"),
        sa.Column("ai_auto_closed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("resolution_text", sa.Text(), nullable=True),
        sa.Column("citizen_feedback", sa.String(64), nullable=False, server_default="Not yet provided"),
        sa.Column("data_origin", sa.String(32), nullable=False, server_default="LIVE_DEMO"),
        sa.Column("langfuse_trace_id", sa.String(128), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_grievances_tracking_code", "grievances", ["tracking_code"])
    op.create_index("ix_grievances_citizen_id", "grievances", ["citizen_id"])
    op.create_index("ix_grievances_status_dept", "grievances", ["status", "department_id"])
    op.create_index("ix_grievances_taluka_created", "grievances", ["broad_location_taluka", "created_at"])
    op.create_index("ix_grievances_due_at", "grievances", ["due_at"])

    op.create_table(
        "grievance_embeddings",
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("embedding", Vector(EMBEDDING_DIM), nullable=False),
        sa.Column("embedding_model", sa.String(160), nullable=False),
        sa.Column("content_for_embedding", sa.Text(), nullable=False),
        sa.Column("broad_location_taluka", sa.String(80), nullable=False),
        sa.Column("category_id", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index(
        "ix_grievance_embeddings_hnsw",
        "grievance_embeddings",
        ["embedding"],
        postgresql_using="hnsw",
        postgresql_with={"m": 16, "ef_construction": 64},
        postgresql_ops={"embedding": "vector_cosine_ops"},
    )
    op.create_index("ix_grievance_embeddings_taluka_cat", "grievance_embeddings", ["broad_location_taluka", "category_id"])

    op.create_table(
        "incident_clusters",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("cluster_code", sa.String(32), nullable=False, unique=True),
        sa.Column("category_id", sa.String(16), nullable=False),
        sa.Column("broad_location_taluka", sa.String(80), nullable=False),
        sa.Column("root_summary", sa.Text(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="PROPOSED"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )

    op.create_table(
        "cluster_members",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("cluster_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("incident_clusters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("similarity_score", sa.Float(), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=False),
        sa.Column("confirmed_by_officer", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("cluster_id", "grievance_id", name="uq_cluster_grievance"),
    )

    op.create_table(
        "human_approvals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("thread_id", sa.String(128), nullable=False),
        sa.Column("reason_code", sa.String(64), nullable=False),
        sa.Column("gate_payload", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="PENDING"),
        sa.Column("reviewer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("reviewer_notes", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_human_approvals_grievance_id", "human_approvals", ["grievance_id"])
    op.create_index("ix_human_approvals_thread_id", "human_approvals", ["thread_id"])

    op.create_table(
        "work_orders",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("department_id", sa.String(16), sa.ForeignKey("departments.department_id", ondelete="RESTRICT"), nullable=False),
        sa.Column("mock_webhook_id", sa.String(64), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False, unique=True),
        sa.Column("payload", postgresql.JSONB(), nullable=False),
        sa.Column("dispatch_status", sa.String(32), nullable=False, server_default="SIMULATED_SENT"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_work_orders_grievance_id", "work_orders", ["grievance_id"])

    op.create_table(
        "grievance_status_history",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("old_status", sa.String(32), nullable=True),
        sa.Column("new_status", sa.String(32), nullable=False),
        sa.Column("changed_by_actor", sa.String(32), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_grievance_status_history_grievance_id", "grievance_status_history", ["grievance_id"])

    op.create_table(
        "audit_logs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=True),
        sa.Column("actor", sa.String(32), nullable=False),
        sa.Column("actor_user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("model_name", sa.String(128), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("action_type", sa.String(64), nullable=False),
        sa.Column("policy_rule", sa.String(180), nullable=True),
        sa.Column("affected_record", sa.String(128), nullable=False),
        sa.Column("reasoning_summary", sa.Text(), nullable=False),
        sa.Column("langfuse_trace_id", sa.String(128), nullable=True),
        sa.Column("langfuse_trace_url", sa.String(512), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_audit_logs_grievance_id", "audit_logs", ["grievance_id"])

    op.create_table(
        "sla_alerts",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("alert_type", sa.String(32), nullable=False),
        sa.Column("risk_score", sa.Float(), nullable=False),
        sa.Column("recommended_action", sa.Text(), nullable=False),
        sa.Column("acknowledged_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_sla_alerts_grievance_id", "sla_alerts", ["grievance_id"])

    op.create_table(
        "notifications",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("recipient_role", sa.String(24), nullable=False),
        sa.Column("channel", sa.String(24), nullable=False),
        sa.Column("language", sa.String(16), nullable=False, server_default="en"),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("is_read", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_notifications_grievance_id", "notifications", ["grievance_id"])
    op.create_index("ix_notifications_user_id", "notifications", ["user_id"])


def downgrade() -> None:
    for table in [
        "notifications",
        "sla_alerts",
        "audit_logs",
        "grievance_status_history",
        "work_orders",
        "human_approvals",
        "cluster_members",
        "incident_clusters",
        "grievance_embeddings",
        "grievances",
        "grievance_drafts",
        "users",
        "grievance_categories",
        "departments",
    ]:
        op.drop_table(table)

```

## .\migrations\versions\20261219_0002_chat_and_attachments.py

```python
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

```

## .\migrations\versions\20261221_0003_category_embeddings.py

```python
"""Add category active/description metadata and category_embeddings pgvector table.

Revision ID: 0003_category_embeddings
Revises: 0002_chat_and_attachments
Create Date: 2026-12-21
"""

from __future__ import annotations

import os

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector

revision = "0003_category_embeddings"
down_revision = "0002_chat_and_attachments"
branch_labels = None
depends_on = None

EMBEDDING_DIM = int(os.getenv("EMBEDDING_DIM", "768"))


def upgrade() -> None:
    op.add_column("grievance_categories", sa.Column("description", sa.Text(), nullable=True))
    op.add_column(
        "grievance_categories",
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )

    op.create_table(
        "category_embeddings",
        sa.Column(
            "category_id",
            sa.String(16),
            sa.ForeignKey("grievance_categories.category_id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("embedding", Vector(EMBEDDING_DIM), nullable=False),
        sa.Column("embedding_model", sa.String(160), nullable=False),
        sa.Column("embedding_version", sa.String(32), nullable=False, server_default="v1"),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("content_for_embedding", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index(
        "ix_category_embeddings_hnsw",
        "category_embeddings",
        ["embedding"],
        postgresql_using="hnsw",
        postgresql_with={"m": 16, "ef_construction": 64},
        postgresql_ops={"embedding": "vector_cosine_ops"},
    )


def downgrade() -> None:
    op.drop_index("ix_category_embeddings_hnsw", table_name="category_embeddings")
    op.drop_table("category_embeddings")
    op.drop_column("grievance_categories", "is_active")
    op.drop_column("grievance_categories", "description")

```

## .\migrations\versions\20261223_0004_official_access.py

```python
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

```

## .\schema.py

```python
"""Shared SQLAlchemy 2.0 relational + pgvector schema for SamadhanSetu."""

from __future__ import annotations

import os
import uuid
from datetime import date, datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

EMBEDDING_DIM = int(os.getenv("EMBEDDING_DIM", "768"))


class Base(DeclarativeBase):
    pass


class Department(Base):
    __tablename__ = "departments"

    department_id: Mapped[str] = mapped_column(String(16), primary_key=True)
    scope_id: Mapped[str] = mapped_column(String(64), nullable=False, default="district_nanded_demo")
    department_name: Mapped[str] = mapped_column(String(160), nullable=False)
    service_scope: Mapped[str] = mapped_column(Text, nullable=False)
    jurisdiction_type: Mapped[str] = mapped_column(String(64), nullable=False)
    jurisdiction_mapping: Mapped[str] = mapped_column(Text, nullable=False)
    jurisdiction_talukas: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    contact_email_demo: Mapped[str] = mapped_column(String(160), nullable=False)
    contact_channel: Mapped[str] = mapped_column(String(80), nullable=False)
    mock_webhook_id: Mapped[str] = mapped_column(String(64), nullable=False)
    is_real_contact: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    categories: Mapped[list[GrievanceCategory]] = relationship(back_populates="department")


class GrievanceCategory(Base):
    __tablename__ = "grievance_categories"
    __table_args__ = (
        CheckConstraint("sla_days > 0", name="ck_category_sla_positive"),
        CheckConstraint(
            "NOT (sensitive = TRUE AND auto_resolution_allowed = TRUE)",
            name="ck_sensitive_never_auto_resolve",
        ),
    )

    category_id: Mapped[str] = mapped_column(String(16), primary_key=True)
    scope_id: Mapped[str] = mapped_column(String(64), nullable=False, default="district_nanded_demo")
    category: Mapped[str] = mapped_column(String(120), nullable=False)
    subcategory: Mapped[str] = mapped_column(String(180), nullable=False)
    responsible_department_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("departments.department_id", ondelete="RESTRICT"), nullable=False
    )
    responsible_department: Mapped[str] = mapped_column(String(160), nullable=False)
    default_assignee: Mapped[str] = mapped_column(String(180), nullable=False)
    sla_days: Mapped[int] = mapped_column(Integer, nullable=False)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    default_priority: Mapped[str] = mapped_column(String(24), nullable=False)
    auto_resolution_allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    policy_note: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    department: Mapped[Department] = relationship(back_populates="categories")


class CategoryEmbedding(Base):
    __tablename__ = "category_embeddings"
    __table_args__ = (
        Index(
            "ix_category_embeddings_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_with={"m": 16, "ef_construction": 64},
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )

    category_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("grievance_categories.category_id", ondelete="CASCADE"), primary_key=True
    )
    embedding: Mapped[list[float]] = mapped_column(Vector(EMBEDDING_DIM), nullable=False)
    embedding_model: Mapped[str] = mapped_column(String(160), nullable=False)
    embedding_version: Mapped[str] = mapped_column(String(32), nullable=False, default="v1")
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    content_for_embedding: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(180), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    role: Mapped[str] = mapped_column(String(24), nullable=False)  # CITIZEN | OFFICER | ADMIN
    phone_number: Mapped[str | None] = mapped_column(String(20), nullable=True)
    account_status: Mapped[str] = mapped_column(String(16), nullable=False, default="APPROVED")
    department_id: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("departments.department_id", ondelete="SET NULL"), nullable=True
    )
    preferred_language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    is_demo_account: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class GrievanceDraft(Base):
    __tablename__ = "grievance_drafts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    citizen_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    raw_input_text: Mapped[str] = mapped_column(Text, nullable=False)
    detected_language: Mapped[str] = mapped_column(String(16), nullable=False, default="en")
    extracted_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    missing_fields: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    conversation_history: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    turn_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    ai_confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    langfuse_trace_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="DRAFT")  # DRAFT | CONFIRMED | EXPIRED
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class GrievanceAttachment(Base):
    __tablename__ = "grievance_attachments"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    draft_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievance_drafts.id", ondelete="CASCADE"), nullable=True, index=True
    )
    grievance_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=True, index=True
    )
    uploaded_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(80), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    storage_path: Mapped[str] = mapped_column(String(512), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Grievance(Base):
    __tablename__ = "grievances"
    __table_args__ = (
        Index("ix_grievances_status_dept", "status", "department_id"),
        Index("ix_grievances_taluka_created", "broad_location_taluka", "created_at"),
        Index("ix_grievances_due_at", "due_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tracking_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True)
    scope_id: Mapped[str] = mapped_column(String(64), nullable=False, default="district_nanded_demo")
    draft_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievance_drafts.id", ondelete="SET NULL"), nullable=True
    )
    citizen_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    complaint_text: Mapped[str] = mapped_column(Text, nullable=False)
    normalized_text_en: Mapped[str | None] = mapped_column(Text, nullable=True)
    detected_language: Mapped[str] = mapped_column(String(16), nullable=False, default="en")
    category_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("grievance_categories.category_id", ondelete="RESTRICT"), nullable=False
    )
    department_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("departments.department_id", ondelete="RESTRICT"), nullable=False
    )
    assigned_to_label: Mapped[str | None] = mapped_column(String(180), nullable=True)
    assigned_officer_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    broad_location_locality: Mapped[str] = mapped_column(String(120), nullable=False)
    submission_date: Mapped[date] = mapped_column(Date, nullable=False)
    resolution_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="Submitted")
    priority: Mapped[str] = mapped_column(String(24), nullable=False, default="MEDIUM")
    sla_days: Mapped[int] = mapped_column(Integer, nullable=False)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    sensitive: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    identity_hiding: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ai_confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    ai_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    sentiment: Mapped[str | None] = mapped_column(String(32), nullable=True)
    policy_gate_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolution_actor: Mapped[str] = mapped_column(String(32), nullable=False, default="NOT_RESOLVED")
    ai_auto_closed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    resolution_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    citizen_feedback: Mapped[str] = mapped_column(String(64), nullable=False, default="Not yet provided")
    data_origin: Mapped[str] = mapped_column(String(32), nullable=False, default="LIVE_DEMO")
    langfuse_trace_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class GrievanceEmbedding(Base):
    __tablename__ = "grievance_embeddings"
    __table_args__ = (
        Index(
            "ix_grievance_embeddings_hnsw",
            "embedding",
            postgresql_using="hnsw",
            postgresql_with={"m": 16, "ef_construction": 64},
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
        Index("ix_grievance_embeddings_taluka_cat", "broad_location_taluka", "category_id"),
    )

    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), primary_key=True
    )
    embedding: Mapped[list[float]] = mapped_column(Vector(EMBEDDING_DIM), nullable=False)
    embedding_model: Mapped[str] = mapped_column(String(160), nullable=False)
    content_for_embedding: Mapped[str] = mapped_column(Text, nullable=False)
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    category_id: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class IncidentCluster(Base):
    __tablename__ = "incident_clusters"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    cluster_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    category_id: Mapped[str] = mapped_column(String(16), nullable=False)
    broad_location_taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    root_summary: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="PROPOSED")  # PROPOSED | CONFIRMED | DISMISSED
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class ClusterMember(Base):
    __tablename__ = "cluster_members"
    __table_args__ = (UniqueConstraint("cluster_id", "grievance_id", name="uq_cluster_grievance"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    cluster_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("incident_clusters.id", ondelete="CASCADE"), nullable=False
    )
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False
    )
    similarity_score: Mapped[float] = mapped_column(Float, nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    confirmed_by_officer: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class HumanApproval(Base):
    __tablename__ = "human_approvals"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    thread_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    reason_code: Mapped[str] = mapped_column(String(64), nullable=False)
    gate_payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="PENDING")  # PENDING | APPROVED | REASSIGNED | ESCALATED
    reviewer_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewer_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class WorkOrder(Base):
    __tablename__ = "work_orders"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    department_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("departments.department_id", ondelete="RESTRICT"), nullable=False
    )
    mock_webhook_id: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    dispatch_status: Mapped[str] = mapped_column(String(32), nullable=False, default="SIMULATED_SENT")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class GrievanceStatusHistory(Base):
    __tablename__ = "grievance_status_history"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    old_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    new_status: Mapped[str] = mapped_column(String(32), nullable=False)
    changed_by_actor: Mapped[str] = mapped_column(String(32), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=True, index=True
    )
    actor: Mapped[str] = mapped_column(String(32), nullable=False)  # AI_SYSTEM | HUMAN_OFFICER | CITIZEN | SYSTEM
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    model_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    action_type: Mapped[str] = mapped_column(String(64), nullable=False)
    policy_rule: Mapped[str | None] = mapped_column(String(180), nullable=True)
    affected_record: Mapped[str] = mapped_column(String(128), nullable=False)
    reasoning_summary: Mapped[str] = mapped_column(Text, nullable=False)
    langfuse_trace_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    langfuse_trace_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class SLAAlert(Base):
    __tablename__ = "sla_alerts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    alert_type: Mapped[str] = mapped_column(String(32), nullable=False)  # APPROACHING_BREACH | BREACHED | RECURRENCE_HOTSPOT
    risk_score: Mapped[float] = mapped_column(Float, nullable=False)
    recommended_action: Mapped[str] = mapped_column(Text, nullable=False)
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Notification(Base):
    __tablename__ = "notifications"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    recipient_role: Mapped[str] = mapped_column(String(24), nullable=False)
    channel: Mapped[str] = mapped_column(String(24), nullable=False)  # IN_APP | EMAIL_MOCK | WHATSAPP_MOCK
    language: Mapped[str] = mapped_column(String(16), nullable=False, default="en")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)

```

## .\seeds\__init__.py

```python
"""Seeds package."""

```

## .\seeds\run_seed.py

```python
"""CLI seed runner: loads CSVs, pgvector embeddings, and synthetic demo accounts."""

from __future__ import annotations

import os
from pathlib import Path

import bcrypt
from sqlalchemy import create_engine, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from Data.ingestion.loader import ingest_csvs_and_vectors
from database.schema import User

DEMO_USERS = [
    {
        "email": "citizen.demo@samadhansetu.invalid",
        "password": "DemoCitizen#2026",
        "full_name": "Aarav Deshmukh (Demo Citizen)",
        "role": "CITIZEN",
        "department_id": None,
        "preferred_language": "mr",
    },
    {
        "email": "officer.pwd@samadhansetu.invalid",
        "password": "DemoOfficer#2026",
        "full_name": "PWD Duty Officer (Demo)",
        "role": "OFFICER",
        "department_id": "D001",
        "preferred_language": "en",
    },
    {
        "email": "officer.women@samadhansetu.invalid",
        "password": "DemoOfficer#2026",
        "full_name": "Women Support Cell Officer (Demo)",
        "role": "OFFICER",
        "department_id": "D017",
        "preferred_language": "mr",
    },
    {
        "email": "admin.district@samadhansetu.invalid",
        "password": "DemoAdmin#2026",
        "full_name": "District Grievance Coordinator (Demo)",
        "role": "ADMIN",
        "department_id": "D020",
        "preferred_language": "en",
    },
]


def _hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def seed_demo_users(session: Session) -> int:
    for item in DEMO_USERS:
        stmt = (
            pg_insert(User)
            .values(
                email=item["email"],
                password_hash=_hash_password(item["password"]),
                full_name=item["full_name"],
                role=item["role"],
                department_id=item["department_id"],
                preferred_language=item["preferred_language"],
                is_demo_account=True,
            )
            .on_conflict_do_nothing(index_elements=[User.email])
        )
        session.execute(stmt)
    session.commit()
    return len(session.scalars(select(User.id)).all())


def main() -> None:
    sync_url = os.getenv(
        "SYNC_DATABASE_URL",
        "postgresql+psycopg://samadhan:samadhan_dev_password@localhost:5432/samadhan_setu",
    )
    raw_dir = Path(os.getenv("RAW_DATA_DIR", "Data/raw"))
    engine = create_engine(sync_url, future=True)

    with Session(engine) as session:
        counts = ingest_csvs_and_vectors(session=session, raw_dir=raw_dir)
        user_count = seed_demo_users(session=session)
        counts["users"] = user_count

    print("Seed completed:", counts)


if __name__ == "__main__":
    main()

```

