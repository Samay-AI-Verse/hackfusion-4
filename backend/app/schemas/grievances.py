"""Grievance, draft, approval, SLA, notification, and analytics HTTP schemas."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, computed_field

from samadhan_ai.contracts import (
    CategoryPolicyRecord,
    DepartmentRecord,
    DuplicateCandidate,
    IntakeExtraction,
    PolicyDecision,
    SLARiskAssessment,
    SimilarCaseMatch,
)


class StatusHistoryItem(BaseModel):
    id: UUID
    old_status: str | None = None
    new_status: str
    changed_by_actor: str
    notes: str | None = None
    created_at: datetime


class PublicTrackResponse(BaseModel):
    tracking_code: str
    status: str
    priority: str
    department_id: str
    broad_location_taluka: str
    sla_days: int
    due_at: datetime
    identity_protected: bool
    status_history: list[StatusHistoryItem] = Field(default_factory=list)


class AttachmentItem(BaseModel):
    id: UUID
    filename: str
    content_type: str
    file_size_bytes: int
    url: str
    created_at: datetime


class ChatMessageItem(BaseModel):
    role: Literal["citizen", "assistant"]
    text: str
    timestamp: datetime | None = None


class IntakeDraftResponse(BaseModel):
    draft_id: UUID | None = None
    model_used: str
    extraction: IntakeExtraction
    conversation_history: list[ChatMessageItem] = Field(default_factory=list)
    turn_number: int = 1
    attachments: list[AttachmentItem] = Field(default_factory=list)
    tracking_preview: PublicTrackResponse | None = None
    submitted_grievance: CreateGrievanceResponse | None = None
    langfuse_trace_id: str | None = None
    langfuse_trace_url: str | None = None


class CreateGrievanceRequest(BaseModel):
    draft_id: UUID
    idempotency_key: str = Field(min_length=8, max_length=128)
    confirmed_category_id: str | None = None
    confirmed_taluka: str | None = None
    confirmed_locality: str | None = None
    confirmed_description: str | None = None
    create_follow_up_draft: bool = True
    submit_additional_issues: bool = False


class GrievanceSummaryItem(BaseModel):
    id: UUID
    tracking_code: str
    category_id: str
    department_id: str
    assigned_to_label: str | None = None
    assigned_officer_id: UUID | None = None
    broad_location_taluka: str
    broad_location_locality: str
    status: str
    priority: str
    sla_days: int
    due_at: datetime
    sensitive: bool
    identity_hiding: bool
    ai_confidence: float | None = None
    ai_summary: str | None = None
    sentiment: str | None = None
    policy_gate_reason: str | None = None
    citizen_display_name: str
    data_origin: str
    created_at: datetime


class WorkOrderItem(BaseModel):
    id: UUID
    department_id: str
    mock_webhook_id: str
    idempotency_key: str
    dispatch_status: str
    payload: dict[str, Any]
    created_at: datetime


class AuditLogItem(BaseModel):
    id: UUID
    grievance_id: UUID | None = None
    actor: str
    model_name: str | None = None
    confidence: float | None = None
    action_type: str
    policy_rule: str | None = None
    affected_record: str
    reasoning_summary: str
    langfuse_trace_id: str | None = None
    langfuse_trace_url: str | None = None
    created_at: datetime

    @computed_field
    @property
    def model(self) -> str | None:
        return self.model_name

    @computed_field
    @property
    def timestamp(self) -> datetime:
        return self.created_at

    @computed_field
    @property
    def reasoning(self) -> str:
        return self.reasoning_summary


class HumanApprovalItem(BaseModel):
    id: UUID
    grievance_id: UUID
    tracking_code: str
    department_id: str
    category_id: str
    ai_summary: str | None = None
    sensitive: bool
    identity_hiding: bool
    thread_id: str
    reason_code: str
    gate_payload: dict[str, Any]
    status: str
    reviewer_notes: str | None = None
    created_at: datetime


class GenerateSummaryResponse(BaseModel):
    grievance_id: UUID
    ai_summary: str
    model_used: str
    cached: bool = False


class GrievanceDetailResponse(BaseModel):
    grievance: GrievanceSummaryItem
    complaint_text: str
    normalized_text_en: str | None = None
    detected_language: str
    resolution_text: str | None = None
    resolution_actor: str
    citizen_feedback: str
    ai_auto_closed: bool
    submission_date: date
    resolution_date: date | None = None
    langfuse_trace_url: str | None = None
    similar_cases: list[SimilarCaseMatch] = Field(default_factory=list)
    duplicate_candidates: list[DuplicateCandidate] = Field(default_factory=list)
    pending_approval: HumanApprovalItem | None = None
    work_orders: list[WorkOrderItem] = Field(default_factory=list)
    attachments: list[AttachmentItem] = Field(default_factory=list)
    status_history: list[StatusHistoryItem] = Field(default_factory=list)
    audit_logs: list[AuditLogItem] = Field(default_factory=list)


class CreateGrievanceResponse(BaseModel):
    grievance: GrievanceSummaryItem
    triage_status: Literal[
        "AWAITING_HUMAN_REVIEW",
        "ROUTED_AND_WORK_ORDER_CREATED",
        "ROUTED_AND_AUTO_RESOLVED",
    ]
    policy_decision: PolicyDecision
    sla_assessment: SLARiskAssessment
    similar_cases: list[SimilarCaseMatch] = Field(default_factory=list)
    duplicate_candidates: list[DuplicateCandidate] = Field(default_factory=list)
    evidence_summary: str
    follow_up_draft_id: UUID | None = None
    additional_grievances: list[GrievanceSummaryItem] = Field(default_factory=list)
    langfuse_trace_url: str | None = None


IntakeDraftResponse.model_rebuild()


class AssignGrievanceRequest(BaseModel):
    department_id: str
    assignee_label: str | None = None
    reason: str = Field(min_length=3, max_length=500)


class UpdateStatusRequest(BaseModel):
    new_status: Literal["In Progress", "Resolved", "Closed"]
    resolution_text: str | None = None
    notes: str = ""


class CitizenFeedbackRequest(BaseModel):
    outcome: Literal["CONFIRMED", "DISPUTED"]
    comment: str = Field(default="", max_length=500)


class ApprovalDecisionRequest(BaseModel):
    decision: Literal["APPROVE", "REASSIGN", "ESCALATE"]
    override_category_id: str | None = None
    override_department_id: str | None = None
    notes: str = Field(default="", max_length=500)


class ApprovalDecisionResponse(BaseModel):
    approval_id: UUID
    grievance_id: UUID
    tracking_code: str
    new_grievance_status: str
    triage_status: str
    langfuse_trace_url: str | None = None


class ManualWorkOrderRequest(BaseModel):
    grievance_id: UUID
    department_id: str
    idempotency_key: str = Field(min_length=8, max_length=128)
    summary: str = Field(min_length=3, max_length=500)


class SLAAlertItem(BaseModel):
    id: UUID
    grievance_id: UUID
    tracking_code: str
    department_id: str
    broad_location_taluka: str
    alert_type: str
    risk_score: float
    recommended_action: str
    acknowledged_by: UUID | None = None
    created_at: datetime


class NotificationItem(BaseModel):
    id: UUID
    grievance_id: UUID
    recipient_role: str
    channel: str
    language: str
    message: str
    is_read: bool
    created_at: datetime


class DepartmentWorkloadItem(BaseModel):
    department_id: str
    department_name: str
    open_count: int
    sensitive_count: int
    sla_breached_count: int


class TalukaHotspotItem(BaseModel):
    taluka: str
    total_count: int
    open_count: int


class AnalyticsOverviewResponse(BaseModel):
    total_grievances: int
    live_grievances: int
    open_grievances: int
    pending_hitl_approvals: int
    sensitive_cases_total: int
    sla_alerts_active: int
    ai_auto_routed_count: int
    department_workload: list[DepartmentWorkloadItem]
    taluka_hotspots: list[TalukaHotspotItem]


class CategoryCreateRequest(BaseModel):
    category_id: str = Field(min_length=2, max_length=16)
    category: str = Field(min_length=2, max_length=120)
    subcategory: str = Field(min_length=2, max_length=180)
    responsible_department_id: str = Field(min_length=2, max_length=16)
    default_assignee: str | None = None
    sla_days: int = Field(default=5, gt=0)
    sensitive: bool = False
    identity_hiding: bool = False
    default_priority: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "MEDIUM"
    auto_resolution_allowed: bool = True
    policy_note: str = "AI may recommend routing; closure must follow configured policy and human/customer confirmation."
    description: str | None = None
    is_active: bool = True


class CategoryUpdateRequest(BaseModel):
    sla_days: int | None = Field(default=None, gt=0)
    sensitive: bool | None = None
    identity_hiding: bool | None = None
    auto_resolution_allowed: bool | None = None
    policy_note: str | None = None
    description: str | None = None
    is_active: bool | None = None


class HealthReadinessResponse(BaseModel):
    status: Literal["ok", "degraded"]
    database_connected: bool
    pgvector_ready: bool
    categories_count: int
    departments_count: int
    grievances_count: int
    langfuse_enabled: bool
    demo_auth_enabled: bool


__all__ = [
    "AnalyticsOverviewResponse",
    "ApprovalDecisionRequest",
    "ApprovalDecisionResponse",
    "AssignGrievanceRequest",
    "AuditLogItem",
    "CategoryCreateRequest",
    "CategoryPolicyRecord",
    "CategoryUpdateRequest",
    "CitizenFeedbackRequest",
    "CreateGrievanceRequest",
    "CreateGrievanceResponse",
    "DepartmentRecord",
    "DepartmentWorkloadItem",
    "GenerateSummaryResponse",
    "GrievanceDetailResponse",
    "GrievanceSummaryItem",
    "HealthReadinessResponse",
    "HumanApprovalItem",
    "IntakeDraftResponse",
    "ManualWorkOrderRequest",
    "NotificationItem",
    "PublicTrackResponse",
    "SLAAlertItem",
    "StatusHistoryItem",
    "TalukaHotspotItem",
    "UpdateStatusRequest",
    "WorkOrderItem",
]
