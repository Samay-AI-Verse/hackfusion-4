"""Shared LangGraph State definition for SamadhanSetu triage and HITL orchestration."""

from __future__ import annotations

from typing import Any, TypedDict


class GrievanceGraphState(TypedDict, total=False):
    grievance_id: str
    tracking_code: str
    thread_id: str
    submission_timestamp: str
    confirmed_category_id: str | None
    confirmed_taluka: str | None
    confirmed_locality: str | None
    structured_intake: dict[str, Any]

    # Stepwise 6-capability outputs (visible as separate Langfuse spans)
    query_embedding: list[float]
    similar_cases: list[dict[str, Any]]
    rag_degraded: bool
    evidence_summary: str
    duplicate_candidates: list[dict[str, Any]]
    policy_decision: dict[str, Any]
    sla_assessment: dict[str, Any]

    # Human-in-the-loop & execution outputs
    human_review_decision: dict[str, Any] | None
    executed_actions: list[dict[str, Any]]
    audit_events: list[dict[str, Any]]
    langfuse_trace_id: str | None
