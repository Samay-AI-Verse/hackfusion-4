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
    # Extension 01: dynamic schema & escalation metadata
    required_fields: Mapped[str] = mapped_column(String(512), nullable=False, default="")
    evidence_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="default")
    escalation_hours: Mapped[str] = mapped_column(String(32), nullable=False, default="24|12")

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
    email_notifications_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_whatsapp_guest: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    account_status: Mapped[str] = mapped_column(String(16), nullable=False, default="APPROVED")
    department_id: Mapped[str | None] = mapped_column(
        String(16), ForeignKey("departments.department_id", ondelete="SET NULL"), nullable=True
    )
    designation: Mapped[str | None] = mapped_column(String(120), nullable=True)
    employee_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    preferred_language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    is_demo_account: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    gender: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class UserDepartment(Base):
    """Many-to-many mapping allowing an Officer to belong to multiple departments."""

    __tablename__ = "user_departments"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    department_id: Mapped[str] = mapped_column(
        String(16), ForeignKey("departments.department_id", ondelete="CASCADE"), primary_key=True
    )
    is_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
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
    # Extension 05: silent citizen reminders & urgent flagging
    reminder_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    silent_flagged_urgent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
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
    # Extension 01 & 07: live policy snapshot, dynamic answers, and escalation state
    policy_version: Mapped[str] = mapped_column(String(16), nullable=False, default="V1")
    answers_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    missing_required_fields: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    evidence_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="default")
    original_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    escalation_hours: Mapped[str] = mapped_column(String(32), nullable=False, default="24|12")
    escalation_level: Mapped[str] = mapped_column(String(32), nullable=False, default="DUTY_OFFICER")
    escalation_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    human_intervention_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reminder_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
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


class WhatsAppContact(Base):
    __tablename__ = "whatsapp_contacts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    phone_number: Mapped[str] = mapped_column(String(20), nullable=False, unique=True, index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, unique=True, index=True
    )
    display_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    onboarding_state: Mapped[str] = mapped_column(String(32), nullable=False, default="CONSENT")
    active_draft_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievance_drafts.id", ondelete="SET NULL"), nullable=True
    )
    whatsapp_opted_in: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_provider_message_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    last_response_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class WhatsAppInboundEvent(Base):
    __tablename__ = "whatsapp_inbound_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    provider_message_id: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    from_phone: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    message_body: Mapped[str | None] = mapped_column(Text, nullable=True)
    message_type: Mapped[str] = mapped_column(String(32), nullable=False, default="text")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="PENDING")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    last_error: Mapped[str | None] = mapped_column(String(240), nullable=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class NotificationDelivery(Base):
    __tablename__ = "notification_deliveries"
    __table_args__ = (
        Index("ix_notification_deliveries_pending", "status", "next_attempt_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    event_key: Mapped[str] = mapped_column(String(240), nullable=False, unique=True)
    grievance_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="SET NULL"), nullable=True, index=True
    )
    recipient_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    recipient_address: Mapped[str] = mapped_column(String(255), nullable=False)
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
    template_key: Mapped[str] = mapped_column(String(48), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="PENDING")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    last_error: Mapped[str | None] = mapped_column(String(240), nullable=True)
    provider_message_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class WhatsAppActionToken(Base):
    __tablename__ = "whatsapp_action_tokens"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class WhatsAppLinkChallenge(Base):
    __tablename__ = "whatsapp_link_challenges"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    phone_number: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failed_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)




class GoogleIdentity(Base):
    __tablename__ = "google_identities"
    __table_args__ = (
        UniqueConstraint("provider", "provider_subject", name="uq_google_identity_provider_subject"),
        UniqueConstraint("provider", "user_id", name="uq_google_identity_provider_user"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False, default="google")
    provider_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    provider_email: Mapped[str] = mapped_column(String(180), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class GooglePendingRegistration(Base):
    __tablename__ = "google_pending_registrations"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    provider: Mapped[str] = mapped_column(String(32), nullable=False, default="google")
    provider_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    provider_email: Mapped[str] = mapped_column(String(180), nullable=False)
    provider_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    provider_email_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    flow_type: Mapped[str] = mapped_column(String(16), nullable=False, default="AUTH")
    link_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    oauth_state_hash: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    nonce_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class UserSession(Base):
    __tablename__ = "user_sessions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    refresh_token_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


# ---------------------------------------------------------------------------
# HackFusion 4.0 Extensions (01 - 07)
# ---------------------------------------------------------------------------


class PolicyVersion(Base):
    __tablename__ = "policy_versions"

    version_code: Mapped[str] = mapped_column(String(16), primary_key=True)  # V1 | V2 | V3 | V4
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    source_path: Mapped[str | None] = mapped_column(String(255), nullable=True)
    snapshot_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    snapshot_payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    summary_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    activated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class PolicyFieldDef(Base):
    __tablename__ = "policy_field_defs"
    __table_args__ = (UniqueConstraint("policy_version", "field_id", name="uq_policy_field_ver_id"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    policy_version: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    field_id: Mapped[str] = mapped_column(String(64), nullable=False)
    prompt: Mapped[str] = mapped_column(String(255), nullable=False)
    field_type: Mapped[str] = mapped_column(String(24), nullable=False)  # text | integer | boolean | enum
    constraint_spec: Mapped[str] = mapped_column(String(255), nullable=False, default="")


class LocalPolicyRule(Base):
    __tablename__ = "local_policy_rules"
    __table_args__ = (
        UniqueConstraint("policy_version", "category_id", "taluka", name="uq_local_rule_ver_cat_taluka"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    policy_version: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    category_id: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    taluka: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    department_id: Mapped[str] = mapped_column(String(16), nullable=False)
    sla_days: Mapped[int] = mapped_column(Integer, nullable=False)
    require_review: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class PolicyChangeLog(Base):
    __tablename__ = "policy_change_logs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    policy_version: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)  # ACTIVATE | ROLLBACK | REJECTED | NOOP_IDEMPOTENT
    status: Mapped[str] = mapped_column(String(24), nullable=False)  # SUCCESS | FAILED | NOOP
    details_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class SecurityEvent(Base):
    __tablename__ = "security_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="SET NULL"), nullable=True, index=True
    )
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)  # CITIZEN_INPUT | RETRIEVED_CASE | ACTION_GATE
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default="HIGH")  # LOW | MEDIUM | HIGH
    blocked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    attack_types: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    redacted_excerpt: Mapped[str] = mapped_column(Text, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    pii_masked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class GrievanceTask(Base):
    __tablename__ = "grievance_tasks"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    task_code: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    department_id: Mapped[str] = mapped_column(String(16), nullable=False)
    owner_label: Mapped[str] = mapped_column(String(160), nullable=False)
    depends_on_task_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievance_tasks.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="READY")  # READY | BLOCKED | IN_PROGRESS | DONE | ESCALATED_LOOP
    deadline_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    transfer_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    loop_detected: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    senior_officer_alerted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    progress_fingerprint: Mapped[str] = mapped_column(String(64), nullable=False, default="initial")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class TaskTransferLog(Base):
    __tablename__ = "task_transfer_logs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    task_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievance_tasks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    from_department_id: Mapped[str] = mapped_column(String(16), nullable=False)
    to_department_id: Mapped[str] = mapped_column(String(16), nullable=False)
    progress_changed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    blocked_as_loop: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class EvidenceVerification(Base):
    __tablename__ = "evidence_verifications"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    before_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    after_sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    before_dhash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    after_dhash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    after_filename: Mapped[str] = mapped_column(String(255), nullable=False, default="after.jpg")
    storage_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    gps_distance_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    matched_signals: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    suspicious_signals: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    uncertain_signals: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    verdict: Mapped[str] = mapped_column(String(32), nullable=False)  # PLAUSIBLE_REPAIR | NEEDS_HUMAN_REVIEW | INSUFFICIENT_EVIDENCE
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    human_review_status: Mapped[str] = mapped_column(String(24), nullable=False, default="PENDING_REVIEW")  # PENDING_REVIEW | APPROVED | REJECTED | REQUEST_MORE
    reviewer_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class EscalationEvent(Base):
    __tablename__ = "escalation_events"
    __table_args__ = (UniqueConstraint("grievance_id", "trigger_key", name="uq_escalation_grv_trigger"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    grievance_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grievances.id", ondelete="CASCADE"), nullable=False, index=True
    )
    trigger_key: Mapped[str] = mapped_column(String(128), nullable=False)
    trigger_type: Mapped[str] = mapped_column(String(32), nullable=False)  # DISPUTE | SLA_MISSED | HUMAN_INTERVENTION
    from_level: Mapped[str] = mapped_column(String(32), nullable=False)
    to_level: Mapped[str] = mapped_column(String(32), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    previous_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    new_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class PreventiveInspection(Base):
    __tablename__ = "preventive_inspections"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    category_id: Mapped[str] = mapped_column(String(16), nullable=False)
    taluka: Mapped[str] = mapped_column(String(80), nullable=False)
    locality: Mapped[str] = mapped_column(String(120), nullable=False)
    pattern_type: Mapped[str] = mapped_column(String(32), nullable=False)  # CHRONIC_RECURRING | BURST_DUPLICATE
    case_ids: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    possible_root_cause: Mapped[str] = mapped_column(Text, nullable=False)
    uncertainty_note: Mapped[str] = mapped_column(Text, nullable=False)
    proposed_action: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="PROPOSED")  # PROPOSED | APPROVED | DISMISSED
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class SystemClockState(Base):
    __tablename__ = "system_clock_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    offset_hours: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )