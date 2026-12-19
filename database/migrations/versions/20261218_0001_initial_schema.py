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
