"""Public SamadhanAIEngine facade called by backend/ or standalone test harnesses."""

from __future__ import annotations

import inspect
from datetime import datetime, timezone
from typing import Any

from langgraph.types import Command

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import (
    ActionExecutionReceipt,
    AuditEventPayload,
    DuplicateCandidate,
    HumanReviewDecision,
    IntakeDraftInput,
    IntakeDraftOutput,
    PolicyDecision,
    SLARiskAssessment,
    SimilarCaseMatch,
    TriageInput,
    TriageOutput,
)
from samadhan_ai.graph.workflow import build_triage_graph
from samadhan_ai.nodes.intake_node import IntakeAgent
from samadhan_ai.nodes.intel_node import IntelligenceRunner
from samadhan_ai.nodes.summary_node import generate_executive_case_summary
from samadhan_ai.observability.langfuse_setup import LangfuseManager
from samadhan_ai.observability.pii_redactor import sanitize_trace_metadata
from samadhan_ai.policy.policy_gate import PolicyGate
from samadhan_ai.rag.category_classifier import SemanticCategoryClassifier
from samadhan_ai.rag.retriever import GrievanceRetriever, TextEncoderPort
from samadhan_ai.sla.risk_calculator import SLARiskCalculator
from samadhan_ai.tools.action_tools import IdempotentActionTools


class SamadhanAIEngine:
    """Independent orchestrator wrapping intake, RAG, policy gate, HITL graph, and Langfuse."""

    def __init__(
        self,
        settings: AICoreSettings,
        catalog_port: Any,
        department_port: Any,
        vector_port: Any,
        dispatcher_port: Any,
        encoder: TextEncoderPort | None = None,
        checkpointer: Any | None = None,
        category_search_port: Any | None = None,
        langfuse: LangfuseManager | None = None,
    ) -> None:
        self.settings = settings
        self.catalog_port = catalog_port
        self.department_port = department_port
        self.vector_port = vector_port
        self.dispatcher_port = dispatcher_port

        self.langfuse = langfuse if langfuse is not None else LangfuseManager(settings)
        self.retriever = GrievanceRetriever(vector_port=vector_port, settings=settings, encoder=encoder)
        self.category_classifier = SemanticCategoryClassifier(
            encoder=self.retriever.encoder,
            model_name=settings.embedding_model,
            expected_dim=settings.embedding_dim,
            category_search_port=category_search_port,
        )
        self.intake_agent = IntakeAgent(
            settings=settings,
            langfuse=self.langfuse,
            category_classifier=self.category_classifier,
        )
        self.policy_gate = PolicyGate(catalog=catalog_port, departments=department_port, settings=settings)
        self.sla_calculator = SLARiskCalculator(vector_port=vector_port)
        self.action_tools = IdempotentActionTools(dispatcher=dispatcher_port, departments=department_port)
        self.intel_runner = IntelligenceRunner(
            settings=settings,
            retriever=self.retriever,
            policy_gate=self.policy_gate,
            sla_calculator=self.sla_calculator,
            langfuse=self.langfuse,
        )
        self.graph = build_triage_graph(
            intel_runner=self.intel_runner,
            policy_gate=self.policy_gate,
            action_tools=self.action_tools,
            settings=settings,
            langfuse=self.langfuse,
            checkpointer=checkpointer,
        )

    def extract_intake_draft(self, draft_input: IntakeDraftInput) -> IntakeDraftOutput:
        categories = self.catalog_port.list_categories()
        params = inspect.signature(self.intake_agent.extract_draft).parameters
        if "departments" in params:
            departments = (
                self.department_port.list_departments()
                if hasattr(self.department_port, "list_departments")
                else None
            )
            return self.intake_agent.extract_draft(
                draft_input=draft_input,
                categories=categories,
                departments=departments,
            )
        return self.intake_agent.extract_draft(draft_input=draft_input, categories=categories)

    def generate_case_summary(
        self,
        *,
        complaint_text: str,
        normalized_text_en: str | None = None,
        current_summary: str | None = None,
        taluka: str = "",
        locality: str = "",
        department_name: str = "",
        category_name: str = "",
        priority: str = "MEDIUM",
        status: str = "",
        identity_hiding: bool = False,
        language: str = "en",
    ) -> tuple[str, str]:
        return generate_executive_case_summary(
            self.settings,
            complaint_text=complaint_text,
            normalized_text_en=normalized_text_en,
            current_summary=current_summary,
            taluka=taluka,
            locality=locality,
            department_name=department_name,
            category_name=category_name,
            priority=priority,
            status=status,
            identity_hiding=identity_hiding,
            language=language,
        )

    def _build_run_config(self, thread_id: str, tracking_code: str, sensitive: bool = False) -> tuple[dict[str, Any], Any | None]:
        handler = self.langfuse.create_callback_handler()
        callbacks = [handler] if handler else []
        config: dict[str, Any] = {
            "configurable": {"thread_id": thread_id},
            "callbacks": callbacks,
            "metadata": sanitize_trace_metadata(
                {
                    "session_id": tracking_code,
                    "thread_id": thread_id,
                    "sensitive": sensitive,
                },
                sensitive_case=sensitive,
            ),
            "run_name": "samadhan_triage_graph",
        }
        return config, handler

    def _format_output(
        self,
        thread_id: str,
        state_values: dict[str, Any],
        is_interrupted: bool,
        trace_id: str | None,
    ) -> TriageOutput:
        policy = PolicyDecision.model_validate(state_values["policy_decision"])
        similar = [SimilarCaseMatch.model_validate(s) for s in (state_values.get("similar_cases") or [])]
        dups = [DuplicateCandidate.model_validate(d) for d in (state_values.get("duplicate_candidates") or [])]
        sla = SLARiskAssessment.model_validate(state_values["sla_assessment"])
        actions = [ActionExecutionReceipt.model_validate(a) for a in (state_values.get("executed_actions") or [])]
        audits = [AuditEventPayload.model_validate(a) for a in (state_values.get("audit_events") or [])]
        trace_url = self.langfuse.build_trace_url(trace_id)

        if is_interrupted:
            reason_code = policy.gate_reasons[0] if policy.gate_reasons else "HUMAN_REVIEW_REQUIRED"
            # Emit an AI_SYSTEM audit entry recording why the graph paused at the HITL gate
            audits.append(
                AuditEventPayload(
                    actor="AI_SYSTEM",
                    model=self.settings.groq_llm_model if not state_values.get("structured_intake", {}).get("used_fallback") else "deterministic-fallback",
                    confidence=float(state_values.get("structured_intake", {}).get("confidence", 0.0)),
                    timestamp=datetime.now(timezone.utc),
                    action_type="HITL_GATE_PAUSED",
                    affected_record=state_values["tracking_code"],
                    policy_rule=policy.policy_rule_applied,
                    reasoning=f"Paused for human review: {', '.join(policy.gate_reasons)}",
                    langfuse_trace_id=trace_id,
                    langfuse_trace_url=trace_url,
                )
            )
            return TriageOutput(
                status="AWAITING_HUMAN_REVIEW",
                thread_id=thread_id,
                policy_decision=policy,
                similar_cases=similar,
                duplicate_candidates=dups,
                evidence_summary=state_values.get("evidence_summary", ""),
                sla_assessment=sla,
                executed_actions=actions,
                audit_events=audits,
                hitl_reason_code=reason_code,
                langfuse_trace_id=trace_id,
                langfuse_trace_url=trace_url,
            )

        auto_resolved = any(
            a.action_type == "AUTO_RESOLVE_ROUTINE" and a.status == "EXECUTED" for a in actions
        )
        return TriageOutput(
            status="ROUTED_AND_AUTO_RESOLVED" if auto_resolved else "ROUTED_AND_WORK_ORDER_CREATED",
            thread_id=thread_id,
            policy_decision=policy,
            similar_cases=similar,
            duplicate_candidates=dups,
            evidence_summary=state_values.get("evidence_summary", ""),
            sla_assessment=sla,
            executed_actions=actions,
            audit_events=audits,
            hitl_reason_code=None,
            langfuse_trace_id=trace_id,
            langfuse_trace_url=trace_url,
        )

    def run_triage(self, triage_input: TriageInput) -> TriageOutput:
        initial_state = {
            "grievance_id": triage_input.grievance_id,
            "tracking_code": triage_input.tracking_code,
            "thread_id": triage_input.thread_id,
            "submission_timestamp": triage_input.submission_timestamp.isoformat(),
            "confirmed_category_id": triage_input.confirmed_category_id,
            "confirmed_taluka": triage_input.confirmed_taluka,
            "confirmed_locality": triage_input.confirmed_locality,
            "structured_intake": triage_input.extraction.model_dump(),
        }
        config, handler = self._build_run_config(
            thread_id=triage_input.thread_id,
            tracking_code=triage_input.tracking_code,
        )
        self.graph.invoke(initial_state, config=config)
        snapshot = self.graph.get_state({"configurable": {"thread_id": triage_input.thread_id}})
        is_interrupted = bool(snapshot.next)
        trace_id = getattr(handler, "last_trace_id", None) if handler else None
        self.langfuse.flush()
        return self._format_output(
            thread_id=triage_input.thread_id,
            state_values=dict(snapshot.values),
            is_interrupted=is_interrupted,
            trace_id=trace_id,
        )

    def resume_triage(
        self,
        thread_id: str,
        tracking_code: str,
        decision: HumanReviewDecision,
        sensitive: bool = False,
    ) -> TriageOutput:
        config, handler = self._build_run_config(
            thread_id=thread_id,
            tracking_code=tracking_code,
            sensitive=sensitive,
        )
        self.graph.invoke(Command(resume=decision.model_dump()), config=config)
        snapshot = self.graph.get_state({"configurable": {"thread_id": thread_id}})
        is_interrupted = bool(snapshot.next)
        trace_id = getattr(handler, "last_trace_id", None) if handler else None
        self.langfuse.flush()
        return self._format_output(
            thread_id=thread_id,
            state_values=dict(snapshot.values),
            is_interrupted=is_interrupted,
            trace_id=trace_id,
        )
