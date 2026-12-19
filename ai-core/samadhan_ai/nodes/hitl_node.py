"""Human-in-the-Loop (HITL) LangGraph interrupt() node with zero pre-interrupt side effects."""

from __future__ import annotations

from langgraph.types import interrupt

from samadhan_ai.contracts import HumanReviewDecision, IntakeExtraction, PolicyDecision
from samadhan_ai.policy.policy_gate import PolicyGate


def run_hitl_interrupt_node(state: dict, policy_gate: PolicyGate) -> dict:
    """Pauses LangGraph execution cleanly via interrupt() until an Officer submits Command(resume=...)."""
    decision = PolicyDecision.model_validate(state["policy_decision"])
    if not decision.requires_hitl:
        return {}

    # No non-idempotent side effects before interrupt() — LangGraph re-runs from top on resume.
    payload = {
        "grievance_id": state["grievance_id"],
        "tracking_code": state["tracking_code"],
        "reason_codes": decision.gate_reasons,
        "recommended_category_id": decision.assigned_category_id,
        "recommended_department_id": decision.assigned_department_id,
        "sensitive": decision.sensitive,
        "identity_hiding": decision.identity_hiding,
        "duplicate_count": len(state.get("duplicate_candidates") or []),
    }
    raw_resume = interrupt(payload)
    review = HumanReviewDecision.model_validate(raw_resume)

    # If Officer overrode category/department, re-evaluate policy invariants deterministically
    extraction = IntakeExtraction.model_validate(state["structured_intake"])
    if review.override_category_id:
        updated_decision = policy_gate.evaluate(
            extraction=extraction,
            confirmed_category_id=review.override_category_id,
            confirmed_taluka=state.get("confirmed_taluka"),
            duplicate_candidates=[],
            rag_degraded=False,
        )
    else:
        updated_decision = decision

    if review.override_department_id:
        updated_decision = updated_decision.model_copy(
            update={"assigned_department_id": review.override_department_id}
        )

    # Human approval unlocks routing & mock work-order creation, NEVER sensitive auto-closure
    updated_decision = updated_decision.model_copy(
        update={
            "allow_auto_route": True,
            "allow_auto_work_order": True,
            "allow_auto_close": False,
        }
    )

    return {
        "human_review_decision": review.model_dump(),
        "policy_decision": updated_decision.model_dump(),
    }
