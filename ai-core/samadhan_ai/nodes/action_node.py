"""Action Execution & Mandatory AI_SYSTEM Audit Node."""

from __future__ import annotations

from datetime import datetime, timezone

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import (
    AuditEventPayload,
    DuplicateCandidate,
    HumanReviewDecision,
    IntakeExtraction,
    PolicyDecision,
)
from samadhan_ai.observability.langfuse_setup import LangfuseManager
from samadhan_ai.tools.action_tools import IdempotentActionTools


def run_action_and_audit_node(
    state: dict,
    tools: IdempotentActionTools,
    settings: AICoreSettings,
    langfuse: LangfuseManager,
    trace_id: str | None = None,
) -> dict:
    """Executes idempotent department routing, mock work-order, cluster proposal, and audit logging."""
    grievance_id = state["grievance_id"]
    tracking_code = state["tracking_code"]
    decision = PolicyDecision.model_validate(state["policy_decision"])
    extraction = IntakeExtraction.model_validate(state["structured_intake"])
    duplicates = [DuplicateCandidate.model_validate(d) for d in (state.get("duplicate_candidates") or [])]
    review_raw = state.get("human_review_decision")
    review = HumanReviewDecision.model_validate(review_raw) if review_raw else None

    receipts = []
    # 1. Assign responsible department
    receipts.append(
        tools.assign_department(
            grievance_id=grievance_id,
            decision=decision,
            step_tag="hitl_approved" if review else "auto_route",
        )
    )

    # 2. Propose duplicate incident cluster if candidates found (never silently drop/merge!)
    if duplicates:
        receipts.append(
            tools.propose_duplicate_cluster(
                grievance_id=grievance_id,
                taluka=state.get("confirmed_taluka") or extraction.broad_location_taluka or "Unknown",
                category_id=decision.assigned_category_id,
                candidates=duplicates,
            )
        )

    # 3. Create mock department work-order (only if routine auto-eligible or human-approved)
    receipts.append(
        tools.create_mock_work_order(
            grievance_id=grievance_id,
            tracking_code=tracking_code,
            decision=decision,
            summary=extraction.ai_summary,
            approved_by_human=review is not None,
        )
    )

    # 3b. Routine AI_SYSTEM auto-resolution (ONLY when allow_auto_close=True and not reviewed via HITL)
    auto_resolved = False
    if decision.allow_auto_close and review is None and not decision.sensitive and not decision.identity_hiding:
        receipts.append(
            tools.auto_resolve_routine_case(
                grievance_id=grievance_id,
                tracking_code=tracking_code,
                decision=decision,
                evidence_summary=state.get("evidence_summary") or "",
            )
        )
        auto_resolved = True

    # 4. Simulated citizen acknowledgment notification
    ack_msg = (
        f"Grievance {tracking_code} auto-resolved by AI_SYSTEM after routing to {decision.assigned_department_id} "
        f"(you can confirm or dispute anytime)."
        if auto_resolved
        else f"Grievance {tracking_code} assigned to {decision.assigned_department_id} (SLA {decision.sla_days} days)."
    )
    receipts.append(
        tools.send_simulated_notification(
            grievance_id=grievance_id,
            tracking_code=tracking_code,
            recipient_role="CITIZEN",
            language=extraction.detected_language,
            message=ack_msg,
            step_tag="routed",
            mask_identity=decision.mask_identity,
        )
    )

    # 5. Mandatory AI_SYSTEM (and HUMAN_OFFICER if reviewed) audit payloads
    now = datetime.now(timezone.utc)
    trace_url = langfuse.build_trace_url(trace_id)
    audit_events = [
        AuditEventPayload(
            actor="AI_SYSTEM",
            model=settings.groq_llm_model if not extraction.used_fallback else "deterministic-fallback",
            confidence=extraction.confidence,
            timestamp=now,
            action_type="AUTO_RESOLVE_ROUTINE" if auto_resolved else "TRIAGE_AND_ROUTE",
            affected_record=tracking_code,
            policy_rule=decision.policy_rule_applied,
            reasoning=(
                f"Gate={decision.gate_outcome}; AutoResolved={auto_resolved}; Dept={decision.assigned_department_id}; "
                f"Precedents={len(state.get('similar_cases') or [])}; "
                f"Duplicates={len(duplicates)}."
            ),
            langfuse_trace_id=trace_id,
            langfuse_trace_url=trace_url,
        )
    ]

    if review is not None:
        audit_events.append(
            AuditEventPayload(
                actor="HUMAN_OFFICER",
                model="human-reviewer",
                confidence=1.0,
                timestamp=now,
                action_type=f"HITL_{review.action}",
                affected_record=tracking_code,
                policy_rule=decision.policy_rule_applied,
                reasoning=review.reviewer_notes or f"Officer {review.reviewer_id} executed {review.action}.",
                langfuse_trace_id=trace_id,
                langfuse_trace_url=trace_url,
            )
        )

    return {
        "executed_actions": [r.model_dump() for r in receipts],
        "audit_events": [a.model_dump(mode="json") for a in audit_events],
    }
