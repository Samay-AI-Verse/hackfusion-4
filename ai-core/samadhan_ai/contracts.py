"""Public Pydantic v2 domain contracts shared between ai-core and callers (e.g. backend)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

LanguageCode = Literal["en", "hi", "mr", "unknown"]
ResponseStyle = Literal["en", "hi", "mr", "hinglish", "marathi_roman"]
LanguageMode = Literal["auto", "locked"]
PriorityLevel = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
SentimentLevel = Literal["CALM", "CONCERNED", "URGENT", "DISTRESSED"]
GateOutcome = Literal["AUTO_ROUTE_ALLOWED", "HUMAN_REVIEW_REQUIRED"]
IntentScope = Literal["NEW_GRIEVANCE", "CLARIFY_GRIEVANCE", "TRACK_GRIEVANCE", "CANCEL_GRIEVANCE", "OUT_OF_SCOPE"]
DraftStage = Literal["COLLECTING", "CLARIFYING", "READY_FOR_REVIEW", "CONFIRMED", "CANCELLED", "TRACKING", "OUT_OF_SCOPE"]


class ChatTurn(BaseModel):
    role: Literal["citizen", "assistant"]
    text: str


class CategoryPolicyRecord(BaseModel):
    category_id: str
    category: str
    subcategory: str
    responsible_department_id: str
    responsible_department: str
    default_assignee: str
    sla_days: int = Field(gt=0)
    sensitive: bool
    identity_hiding: bool
    default_priority: PriorityLevel
    auto_resolution_allowed: bool
    policy_note: str


class DepartmentRecord(BaseModel):
    department_id: str
    department_name: str
    service_scope: str
    jurisdiction_type: str
    jurisdiction_talukas: list[str]
    contact_email_demo: str
    mock_webhook_id: str
    is_real_contact: bool = False


class IntakeDraftInput(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "raw_text": "भोकर बस स्टँडसमोर रस्त्यावर खूप खड्डे आहेत, कृपया दुरुस्त करा.",
                "language_hint": "mr",
            }
        }
    )

    raw_text: str | None = None
    audio_bytes: bytes | None = None
    audio_filename: str | None = None
    audio_mime_type: str | None = None
    language_hint: LanguageCode | None = None
    language_mode: LanguageMode = "auto"
    trace_session_id: str | None = None
    conversation_history: list[ChatTurn] = Field(default_factory=list)
    turn_number: int = Field(default=1, ge=1)
    has_image_attachment: bool = False
    previous_extraction: IntakeExtraction | None = None


class IntakeExtraction(BaseModel):
    intent_scope: IntentScope = "NEW_GRIEVANCE"
    draft_stage: DraftStage = "COLLECTING"
    detected_language: LanguageCode = "en"
    response_style: ResponseStyle = "en"
    original_text: str = ""
    normalized_text_en: str = ""
    ai_summary: str = ""
    problem_understanding_summary: str = ""
    suggested_category_id: str = "C028"
    suggested_category_name: str = "District Coordination"
    suggested_subcategory: str = ""
    issue_subtype: str | None = None
    broad_location_taluka: str | None = None
    broad_location_locality: str | None = None
    citizen_provided_location: str | None = None
    duration_text: str | None = None
    affected_scope: str | None = None
    nearby_landmark: str | None = None
    evidence_status: Literal["not_checked", "attached", "unavailable"] = "not_checked"
    urgency: PriorityLevel = "MEDIUM"
    sentiment: SentimentLevel = "CONCERNED"
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    missing_fields: list[str] = Field(default_factory=list)
    needs_essential_clarification: bool = False
    clarifying_question: str | None = None
    correction_detected: bool = False
    contradiction_needs_clarification: bool = False
    additional_issues: list[str] = Field(default_factory=list)
    safety_advisory: str | None = None
    unmatched_category_flag: bool = False
    confirmation_prompt_localized: str = ""
    assistant_reply_localized: str = ""
    ready_to_submit: bool = True
    tracking_code_mentioned: str | None = None
    used_fallback: bool = False

    @field_validator("missing_fields", "additional_issues", mode="before")
    @classmethod
    def _coerce_null_lists(cls, v: Any) -> list[str]:
        if v is None:
            return []
        out: list[str] = []
        for item in v:
            if isinstance(item, str):
                out.append(item)
            elif isinstance(item, dict):
                label = " ".join(
                    str(item[k]).strip()
                    for k in ("suggested_subcategory", "category_name", "details", "category_id")
                    if item.get(k)
                ).strip()
                if label:
                    out.append(label)
            else:
                out.append(str(item))
        return out


IntakeDraftInput.model_rebuild()


class IntakeDraftOutput(BaseModel):
    extraction: IntakeExtraction
    model_used: str
    langfuse_trace_id: str | None = None
    langfuse_trace_url: str | None = None


class SimilarCaseMatch(BaseModel):
    grievance_id: str
    tracking_code: str
    category_id: str
    broad_location_taluka: str
    broad_location_locality: str
    status: str
    resolution_text: str | None = None
    resolution_actor: str
    citizen_feedback: str
    similarity_score: float = Field(ge=0.0, le=1.0)
    submission_date: str


class DuplicateCandidate(BaseModel):
    grievance_id: str
    tracking_code: str
    broad_location_taluka: str
    broad_location_locality: str
    similarity_score: float = Field(ge=0.0, le=1.0)
    days_apart: int = Field(ge=0)
    rationale: str


class PolicyDecision(BaseModel):
    gate_outcome: GateOutcome
    requires_hitl: bool
    allow_auto_route: bool
    allow_auto_work_order: bool
    allow_auto_close: bool = False  # Always False on sensitive/unconfirmed cases
    sensitive: bool
    identity_hiding: bool
    mask_identity: bool
    assigned_category_id: str
    assigned_department_id: str
    assigned_assignee: str
    priority: PriorityLevel
    sla_days: int = Field(gt=0)
    policy_rule_applied: str
    gate_reasons: list[str] = Field(default_factory=list)


class HumanReviewDecision(BaseModel):
    action: Literal["APPROVE", "REASSIGN", "ESCALATE"]
    reviewer_id: str
    override_category_id: str | None = None
    override_department_id: str | None = None
    reviewer_notes: str = ""


class WorkOrderCommand(BaseModel):
    grievance_id: str
    tracking_code: str
    department_id: str
    mock_webhook_id: str
    priority: PriorityLevel
    summary: str
    idempotency_key: str


class ActionExecutionReceipt(BaseModel):
    action_type: Literal[
        "ASSIGN_DEPARTMENT",
        "CREATE_MOCK_WORK_ORDER",
        "PROPOSE_DUPLICATE_CLUSTER",
        "AUTO_RESOLVE_ROUTINE",
        "SEND_SIMULATED_NOTIFICATION",
    ]
    idempotency_key: str
    status: Literal["EXECUTED", "DEDUPLICATED_SKIP", "BLOCKED_BY_POLICY"]
    reference_id: str
    details: dict[str, Any] = Field(default_factory=dict)


class AuditEventPayload(BaseModel):
    actor: Literal["AI_SYSTEM", "HUMAN_OFFICER", "SYSTEM"] = "AI_SYSTEM"
    model: str
    confidence: float = Field(ge=0.0, le=1.0)
    timestamp: datetime
    action_type: str
    affected_record: str
    policy_rule: str
    reasoning: str
    langfuse_trace_id: str | None = None
    langfuse_trace_url: str | None = None


class SLARiskAssessment(BaseModel):
    sla_days: int
    due_at: datetime
    historical_breach_rate: float = Field(ge=0.0, le=1.0)
    historical_p75_days: float = Field(ge=0.0)
    delay_risk_score: float = Field(ge=0.0, le=1.0)
    risk_level: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    rationale: str


class TriageInput(BaseModel):
    grievance_id: str
    tracking_code: str
    thread_id: str
    extraction: IntakeExtraction
    confirmed_category_id: str | None = None
    confirmed_taluka: str | None = None
    confirmed_locality: str | None = None
    submission_timestamp: datetime


class TriageOutput(BaseModel):
    status: Literal[
        "AWAITING_HUMAN_REVIEW",
        "ROUTED_AND_WORK_ORDER_CREATED",
        "ROUTED_AND_AUTO_RESOLVED",
    ]
    thread_id: str
    policy_decision: PolicyDecision
    similar_cases: list[SimilarCaseMatch] = Field(default_factory=list)
    duplicate_candidates: list[DuplicateCandidate] = Field(default_factory=list)
    evidence_summary: str
    sla_assessment: SLARiskAssessment
    executed_actions: list[ActionExecutionReceipt] = Field(default_factory=list)
    audit_events: list[AuditEventPayload] = Field(default_factory=list)
    hitl_reason_code: str | None = None
    langfuse_trace_id: str | None = None
    langfuse_trace_url: str | None = None
