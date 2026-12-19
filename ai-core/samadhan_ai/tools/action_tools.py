"""Schema-validated, idempotent tool wrappers executed through ActionDispatcherPort."""

from __future__ import annotations

from samadhan_ai.contracts import (
    ActionExecutionReceipt,
    DuplicateCandidate,
    PolicyDecision,
    WorkOrderCommand,
)
from samadhan_ai.observability.pii_redactor import redact_structured_payload
from samadhan_ai.ports import ActionDispatcherPort, DepartmentDirectoryPort


class PolicyBlockedActionError(PermissionError):
    """Raised when an action violates Category Master policy invariants."""


class IdempotentActionTools:
    """Executes routing, mock work-orders, cluster links, and simulated notifications safely."""

    def __init__(
        self,
        dispatcher: ActionDispatcherPort,
        departments: DepartmentDirectoryPort,
    ) -> None:
        self.dispatcher = dispatcher
        self.departments = departments

    def assign_department(
        self,
        grievance_id: str,
        decision: PolicyDecision,
        step_tag: str = "initial_route",
    ) -> ActionExecutionReceipt:
        key = f"{grievance_id}:ASSIGN_DEPARTMENT:{step_tag}"
        payload = {
            "department_id": decision.assigned_department_id,
            "assignee_label": decision.assigned_assignee,
            "priority": decision.priority,
            "sla_days": decision.sla_days,
        }
        return self.dispatcher.execute_action(
            grievance_id=grievance_id,
            action_type="ASSIGN_DEPARTMENT",
            payload=payload,
            idempotency_key=key,
        )

    def create_mock_work_order(
        self,
        grievance_id: str,
        tracking_code: str,
        decision: PolicyDecision,
        summary: str,
        approved_by_human: bool = False,
    ) -> ActionExecutionReceipt:
        if not decision.allow_auto_work_order and not approved_by_human:
            return ActionExecutionReceipt(
                action_type="CREATE_MOCK_WORK_ORDER",
                idempotency_key=f"{grievance_id}:CREATE_MOCK_WORK_ORDER:blocked",
                status="BLOCKED_BY_POLICY",
                reference_id=grievance_id,
                details={"reason": "Work-order requires human officer approval under current policy gate."},
            )

        dept = self.departments.get_department(decision.assigned_department_id)
        webhook_id = dept.mock_webhook_id if dept else f"MOCK-WEBHOOK-{decision.assigned_department_id}"
        safe_summary = redact_structured_payload(summary, sensitive_case=decision.mask_identity)
        cmd = WorkOrderCommand(
            grievance_id=grievance_id,
            tracking_code=tracking_code,
            department_id=decision.assigned_department_id,
            mock_webhook_id=webhook_id,
            priority=decision.priority,
            summary=str(safe_summary),
            idempotency_key=f"{grievance_id}:CREATE_MOCK_WORK_ORDER:{decision.assigned_department_id}",
        )
        return self.dispatcher.execute_action(
            grievance_id=grievance_id,
            action_type="CREATE_MOCK_WORK_ORDER",
            payload=cmd.model_dump(),
            idempotency_key=cmd.idempotency_key,
        )

    def propose_duplicate_cluster(
        self,
        grievance_id: str,
        taluka: str,
        category_id: str,
        candidates: list[DuplicateCandidate],
    ) -> ActionExecutionReceipt:
        key = f"{grievance_id}:PROPOSE_DUPLICATE_CLUSTER:{category_id}"
        payload = {
            "category_id": category_id,
            "broad_location_taluka": taluka,
            "candidate_grievance_ids": [c.grievance_id for c in candidates],
            "top_similarity": max((c.similarity_score for c in candidates), default=0.0),
            "requires_human_confirmation": True,
            "preserve_individual_tracking": True,
        }
        return self.dispatcher.execute_action(
            grievance_id=grievance_id,
            action_type="PROPOSE_DUPLICATE_CLUSTER",
            payload=payload,
            idempotency_key=key,
        )

    def send_simulated_notification(
        self,
        grievance_id: str,
        tracking_code: str,
        recipient_role: str,
        language: str,
        message: str,
        step_tag: str,
        mask_identity: bool = False,
    ) -> ActionExecutionReceipt:
        key = f"{grievance_id}:SEND_SIMULATED_NOTIFICATION:{recipient_role}:{step_tag}"
        payload = {
            "tracking_code": tracking_code,
            "recipient_role": recipient_role,
            "channel": "IN_APP_AND_MOCK_WHATSAPP",
            "language": language,
            "message": redact_structured_payload(message, sensitive_case=False),
            "identity_masked": mask_identity,
        }
        return self.dispatcher.execute_action(
            grievance_id=grievance_id,
            action_type="SEND_SIMULATED_NOTIFICATION",
            payload=payload,
            idempotency_key=key,
        )

    def auto_resolve_routine_case(
        self,
        grievance_id: str,
        tracking_code: str,
        decision: PolicyDecision,
        evidence_summary: str,
    ) -> ActionExecutionReceipt:
        """Execute AI_SYSTEM auto-resolution ONLY when PolicyGate proves routine eligibility."""
        if decision.sensitive or decision.identity_hiding or not decision.allow_auto_close:
            raise PolicyBlockedActionError(
                f"Auto-resolution blocked by deterministic policy ({decision.policy_rule_applied})."
            )
        dept = self.departments.get_department(decision.assigned_department_id)
        webhook_id = dept.mock_webhook_id if dept else f"MOCK-WEBHOOK-{decision.assigned_department_id}"
        resolution_text = (
            f"Routine grievance {tracking_code} routed to {decision.assigned_department_id} "
            f"with mock work-order {webhook_id}. {evidence_summary} "
            "Marked Resolved by AI_SYSTEM; citizen may confirm or dispute to reopen."
        )
        key = f"{grievance_id}:AUTO_RESOLVE_ROUTINE:{decision.assigned_category_id}"
        return self.dispatcher.execute_action(
            grievance_id=grievance_id,
            action_type="AUTO_RESOLVE_ROUTINE",
            payload={"resolution_text": resolution_text, "resolution_actor": "AI_SYSTEM"},
            idempotency_key=key,
        )

    def attempt_auto_close(self, decision: PolicyDecision) -> None:
        """Hard programmatic guard: sensitive cases and unconfirmed live cases CANNOT auto-close."""
        if decision.sensitive or decision.identity_hiding or not decision.allow_auto_close:
            raise PolicyBlockedActionError(
                f"Auto-closure blocked by deterministic policy ({decision.policy_rule_applied})."
            )
