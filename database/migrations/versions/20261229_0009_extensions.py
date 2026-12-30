"""Add HackFusion 4.0 extension tables and columns (Ext 01 - 07).

Revision ID: 0009_extensions
Revises: 0008_verified_whatsapp_link
Create Date: 2026-12-29
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0009_extensions"
down_revision = "0008_verified_whatsapp_link"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("grievance_categories", sa.Column("required_fields", sa.String(512), nullable=False, server_default=""))
    op.add_column("grievance_categories", sa.Column("evidence_mode", sa.String(32), nullable=False, server_default="default"))
    op.add_column("grievance_categories", sa.Column("escalation_hours", sa.String(32), nullable=False, server_default="24|12"))

    op.add_column("grievance_drafts", sa.Column("reminder_count", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("grievance_drafts", sa.Column("last_reminded_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("grievance_drafts", sa.Column("silent_flagged_urgent", sa.Boolean(), nullable=False, server_default=sa.text("false")))

    op.add_column("grievances", sa.Column("policy_version", sa.String(16), nullable=False, server_default="V1"))
    op.add_column("grievances", sa.Column("answers_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'{}'::jsonb")))
    op.add_column("grievances", sa.Column("missing_required_fields", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'[]'::jsonb")))
    op.add_column("grievances", sa.Column("evidence_mode", sa.String(32), nullable=False, server_default="default"))
    op.add_column("grievances", sa.Column("original_due_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("grievances", sa.Column("escalation_hours", sa.String(32), nullable=False, server_default="24|12"))
    op.add_column("grievances", sa.Column("escalation_level", sa.String(32), nullable=False, server_default="DUTY_OFFICER"))
    op.add_column("grievances", sa.Column("escalation_due_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("grievances", sa.Column("human_intervention_required", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.add_column("grievances", sa.Column("reminder_count", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("grievances", sa.Column("last_reminded_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "policy_versions",
        sa.Column("version_code", sa.String(16), primary_key=True),
        sa.Column("label", sa.String(120), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("source_path", sa.String(255), nullable=True),
        sa.Column("snapshot_hash", sa.String(64), nullable=False),
        sa.Column("snapshot_payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("summary_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("activated_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("activated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "policy_field_defs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("policy_version", sa.String(16), nullable=False),
        sa.Column("field_id", sa.String(64), nullable=False),
        sa.Column("prompt", sa.String(255), nullable=False),
        sa.Column("field_type", sa.String(24), nullable=False),
        sa.Column("constraint_spec", sa.String(255), nullable=False, server_default=""),
        sa.UniqueConstraint("policy_version", "field_id", name="uq_policy_field_ver_id"),
    )
    op.create_index("ix_policy_field_defs_policy_version", "policy_field_defs", ["policy_version"])

    op.create_table(
        "local_policy_rules",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("policy_version", sa.String(16), nullable=False),
        sa.Column("category_id", sa.String(16), nullable=False),
        sa.Column("taluka", sa.String(80), nullable=False),
        sa.Column("department_id", sa.String(16), nullable=False),
        sa.Column("sla_days", sa.Integer(), nullable=False),
        sa.Column("require_review", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.UniqueConstraint("policy_version", "category_id", "taluka", name="uq_local_rule_ver_cat_taluka"),
    )
    op.create_index("ix_local_policy_rules_policy_version", "local_policy_rules", ["policy_version"])

    op.create_table(
        "policy_change_logs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("policy_version", sa.String(32), nullable=False),
        sa.Column("action", sa.String(32), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("details_json", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "security_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="SET NULL"), nullable=True),
        sa.Column("source_type", sa.String(32), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False, server_default="HIGH"),
        sa.Column("blocked", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("attack_types", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("redacted_excerpt", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("pii_masked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "grievance_tasks",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("task_code", sa.String(32), nullable=False),
        sa.Column("title", sa.String(180), nullable=False),
        sa.Column("department_id", sa.String(16), nullable=False),
        sa.Column("owner_label", sa.String(160), nullable=False),
        sa.Column("depends_on_task_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievance_tasks.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="READY"),
        sa.Column("deadline_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("transfer_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("loop_detected", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("senior_officer_alerted", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("progress_fingerprint", sa.String(64), nullable=False, server_default="initial"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "task_transfer_logs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("task_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievance_tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("from_department_id", sa.String(16), nullable=False),
        sa.Column("to_department_id", sa.String(16), nullable=False),
        sa.Column("progress_changed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("blocked_as_loop", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "evidence_verifications",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("before_sha256", sa.String(64), nullable=True),
        sa.Column("after_sha256", sa.String(64), nullable=False),
        sa.Column("before_dhash", sa.String(64), nullable=True),
        sa.Column("after_dhash", sa.String(64), nullable=True),
        sa.Column("after_filename", sa.String(255), nullable=False, server_default="after.jpg"),
        sa.Column("storage_url", sa.String(512), nullable=True),
        sa.Column("gps_distance_m", sa.Float(), nullable=True),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("matched_signals", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("suspicious_signals", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("uncertain_signals", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("verdict", sa.String(32), nullable=False),
        sa.Column("explanation", sa.Text(), nullable=False),
        sa.Column("human_review_status", sa.String(24), nullable=False, server_default="PENDING_REVIEW"),
        sa.Column("reviewer_notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "escalation_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("grievance_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("trigger_key", sa.String(128), nullable=False),
        sa.Column("trigger_type", sa.String(32), nullable=False),
        sa.Column("from_level", sa.String(32), nullable=False),
        sa.Column("to_level", sa.String(32), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("previous_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("new_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("grievance_id", "trigger_key", name="uq_escalation_grv_trigger"),
    )

    op.create_table(
        "preventive_inspections",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("category_id", sa.String(16), nullable=False),
        sa.Column("taluka", sa.String(80), nullable=False),
        sa.Column("locality", sa.String(120), nullable=False),
        sa.Column("pattern_type", sa.String(32), nullable=False),
        sa.Column("case_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("possible_root_cause", sa.Text(), nullable=False),
        sa.Column("uncertainty_note", sa.Text(), nullable=False),
        sa.Column("proposed_action", sa.Text(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="PROPOSED"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "system_clock_state",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("offset_hours", sa.Float(), nullable=False, server_default="0"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    for tbl in (
        "system_clock_state",
        "preventive_inspections",
        "escalation_events",
        "evidence_verifications",
        "task_transfer_logs",
        "grievance_tasks",
        "security_events",
        "policy_change_logs",
        "local_policy_rules",
        "policy_field_defs",
        "policy_versions",
    ):
        op.drop_table(tbl)
    for col in (
        "last_reminded_at", "reminder_count", "human_intervention_required",
        "escalation_due_at", "escalation_level", "escalation_hours",
        "original_due_at", "evidence_mode", "missing_required_fields",
        "answers_json", "policy_version",
    ):
        op.drop_column("grievances", col)
    for col in ("silent_flagged_urgent", "last_reminded_at", "reminder_count"):
        op.drop_column("grievance_drafts", col)
    for col in ("escalation_hours", "evidence_mode", "required_fields"):
        op.drop_column("grievance_categories", col)
