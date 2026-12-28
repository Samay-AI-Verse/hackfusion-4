"""Deterministic Policy & Safety Gatekeeper using Grievance Category Master as ground truth."""

from __future__ import annotations

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import (
    DuplicateCandidate,
    IntakeExtraction,
    PolicyDecision,
)
from samadhan_ai.ports import CategoryCatalogPort, DepartmentDirectoryPort


class PolicyGate:
    """Enforces Category Master flags, jurisdiction checks, and non-negotiable safety invariants."""

    def __init__(
        self,
        catalog: CategoryCatalogPort,
        departments: DepartmentDirectoryPort,
        settings: AICoreSettings,
    ) -> None:
        self.catalog = catalog
        self.departments = departments
        self.settings = settings

    def evaluate(
        self,
        extraction: IntakeExtraction,
        confirmed_category_id: str | None = None,
        confirmed_taluka: str | None = None,
        duplicate_candidates: list[DuplicateCandidate] | None = None,
        rag_degraded: bool = False,
    ) -> PolicyDecision:
        target_cat_id = confirmed_category_id or extraction.suggested_category_id
        cat = self.catalog.get_category(target_cat_id)

        reasons: list[str] = []
        if cat is None:
            # Safe fallback to District Coordination Cell (C028) under mandatory human review
            cat = self.catalog.get_category("C028")
            if cat is None:
                raise RuntimeError("Category catalog is missing required fallback category C028")
            reasons.append(f"UNKNOWN_CATEGORY:{target_cat_id}->FALLBACK_C028")

        dept = self.departments.get_department(cat.responsible_department_id)
        effective_taluka = (confirmed_taluka or extraction.broad_location_taluka or "").strip()

        jurisdiction_valid = False
        if dept is not None and effective_taluka:
            normalized_talukas = {t.lower() for t in dept.jurisdiction_talukas}
            jurisdiction_valid = effective_taluka.lower() in normalized_talukas

        if not effective_taluka:
            reasons.append("MISSING_TALUKA_JURISDICTION")
        elif not jurisdiction_valid:
            reasons.append(f"UNVERIFIED_JURISDICTION:{effective_taluka}")

        # Mandatory Category Master safety gates (cannot be overridden by LLM or RAG)
        if cat.sensitive:
            reasons.append("SENSITIVE_FLAG_TRUE:MANDATORY_HUMAN_REVIEW")
        if cat.identity_hiding:
            reasons.append("IDENTITY_HIDING_TRUE:MASK_PII_AND_HUMAN_REVIEW")

        if extraction.used_fallback:
            reasons.append("LLM_FALLBACK_USED:MANUAL_TRIAGE_REQUIRED")
        if extraction.confidence < self.settings.ai_confidence_threshold:
            reasons.append(
                f"LOW_CONFIDENCE:{extraction.confidence:.2f}<{self.settings.ai_confidence_threshold:.2f}"
            )
        if extraction.missing_fields:
            reasons.append(f"MISSING_FIELDS:{','.join(extraction.missing_fields)}")

        # Advisory signals (DO NOT block autonomous routing for routine civic complaints):
        # - duplicate_candidates: Action Agent still proposes a duplicate cluster while preserving
        #   individual tracking and routing to the department & best officer immediately.
        # - rag_degraded: Historical precedent search is advisory context only.
        # - not cat.auto_resolution_allowed: Only blocks auto-CLOSURE, not auto-ROUTING.
        advisory_notes: list[str] = []
        if duplicate_candidates:
            advisory_notes.append(f"DUPLICATE_CLUSTER_PROPOSED:{len(duplicate_candidates)}")
        if rag_degraded:
            advisory_notes.append("VECTOR_RAG_UNAVAILABLE:ROUTED_BY_POLICY_MASTER")

        requires_hitl = bool(reasons)
        is_routine_auto_eligible = (
            not requires_hitl
            and not cat.sensitive
            and not cat.identity_hiding
        )

        # Sensitive/identity-hiding/HITL cases NEVER auto-close.
        # Physical field infrastructure grievances (e.g. potholes, water outage, power cut, drainage)
        # auto-route with a dispatched work-order to 'In Progress' so a human officer verifies closure.
        # Digital/advisory routine categories in `settings.auto_close_categories` may auto-resolve
        # under AI_SYSTEM (always reversible via citizen DISPUTED feedback).
        allow_auto_close = (
            is_routine_auto_eligible
            and cat.auto_resolution_allowed
            and (cat.category_id in set(self.settings.auto_close_categories))
        )

        advisory_suffix = f" [Advisory: {'; '.join(advisory_notes)}]" if advisory_notes else ""
        if cat.sensitive or cat.identity_hiding:
            policy_rule = f"{cat.category_id}: {cat.policy_note}{advisory_suffix}"
        elif requires_hitl:
            policy_rule = f"{cat.category_id}: Specialist review required ({'; '.join(reasons)}){advisory_suffix}"
        elif is_routine_auto_eligible and not allow_auto_close:
            policy_rule = (
                f"{cat.category_id}: Auto-routed to {cat.responsible_department_id} with work-order "
                f"(In Progress; ground resolution requires officer confirmation).{advisory_suffix}"
            )
        else:
            policy_rule = f"{cat.category_id}: {cat.policy_note}{advisory_suffix}"

        return PolicyDecision(
            gate_outcome="AUTO_ROUTE_ALLOWED" if is_routine_auto_eligible else "HUMAN_REVIEW_REQUIRED",
            requires_hitl=requires_hitl,
            allow_auto_route=is_routine_auto_eligible,
            allow_auto_work_order=is_routine_auto_eligible,
            allow_auto_close=allow_auto_close,
            sensitive=cat.sensitive,
            identity_hiding=cat.identity_hiding,
            mask_identity=cat.identity_hiding,
            assigned_category_id=cat.category_id,
            assigned_department_id=cat.responsible_department_id,
            assigned_assignee=cat.default_assignee,
            priority=cat.default_priority if cat.sensitive else extraction.urgency,
            sla_days=cat.sla_days,
            policy_rule_applied=policy_rule,
            gate_reasons=reasons,
        )
