"""Conditional LangGraph workflow with separate trace-visible nodes for each agentic capability."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import IntakeExtraction
from samadhan_ai.graph.state import GrievanceGraphState
from samadhan_ai.nodes.action_node import run_action_and_audit_node
from samadhan_ai.nodes.hitl_node import run_hitl_interrupt_node
from samadhan_ai.nodes.intel_node import IntelligenceRunner
from samadhan_ai.observability.langfuse_setup import LangfuseManager
from samadhan_ai.policy.policy_gate import PolicyGate
from samadhan_ai.tools.action_tools import IdempotentActionTools


def build_triage_graph(
    intel_runner: IntelligenceRunner,
    policy_gate: PolicyGate,
    action_tools: IdempotentActionTools,
    settings: AICoreSettings,
    langfuse: LangfuseManager,
    checkpointer: Any | None = None,
):
    """Build and compile the conditional 6-capability grievance triage & HITL StateGraph."""

    def rag_case_memory_node(state: GrievanceGraphState, config: RunnableConfig) -> dict[str, Any]:
        extraction = IntakeExtraction.model_validate(state["structured_intake"])
        return intel_runner.run_rag_case_memory(
            extraction=extraction,
            confirmed_category_id=state.get("confirmed_category_id"),
            callbacks=config.get("callbacks"),
            trace_metadata=dict(config.get("metadata") or {}),
        )

    def duplicate_cluster_node(state: GrievanceGraphState) -> dict[str, Any]:
        extraction = IntakeExtraction.model_validate(state["structured_intake"])
        return intel_runner.run_duplicate_cluster_check(
            grievance_id=state["grievance_id"],
            extraction=extraction,
            confirmed_taluka=state.get("confirmed_taluka"),
            query_embedding=list(state.get("query_embedding") or []),
            rag_degraded=bool(state.get("rag_degraded", False)),
        )

    def policy_gate_node(state: GrievanceGraphState) -> dict[str, Any]:
        extraction = IntakeExtraction.model_validate(state["structured_intake"])
        return intel_runner.run_policy_gate(
            extraction=extraction,
            confirmed_category_id=state.get("confirmed_category_id"),
            confirmed_taluka=state.get("confirmed_taluka"),
            duplicate_candidates=list(state.get("duplicate_candidates") or []),
            rag_degraded=bool(state.get("rag_degraded", False)),
        )

    def predictive_sla_node(state: GrievanceGraphState) -> dict[str, Any]:
        sub_ts = datetime.fromisoformat(state["submission_timestamp"])
        return intel_runner.run_predictive_sla(
            policy_decision=dict(state["policy_decision"]),
            submission_timestamp=sub_ts,
        )

    def route_after_sla(state: GrievanceGraphState) -> Literal["hitl_gate", "action_execution"]:
        if state["policy_decision"].get("requires_hitl", True):
            return "hitl_gate"
        return "action_execution"

    def hitl_gate_node(state: GrievanceGraphState) -> dict[str, Any]:
        return run_hitl_interrupt_node(dict(state), policy_gate=policy_gate)

    def action_execution_node(state: GrievanceGraphState, config: RunnableConfig) -> dict[str, Any]:
        trace_id = state.get("langfuse_trace_id")
        if not trace_id:
            cb_obj = config.get("callbacks")
            cb_list = getattr(cb_obj, "handlers", cb_obj or []) if cb_obj is not None else []
            for cb in cb_list:
                trace_id = getattr(cb, "last_trace_id", None)
                if trace_id:
                    break
        return run_action_and_audit_node(
            state=dict(state),
            tools=action_tools,
            settings=settings,
            langfuse=langfuse,
            trace_id=trace_id,
        )

    builder = StateGraph(GrievanceGraphState)
    builder.add_node("rag_case_memory", rag_case_memory_node)
    builder.add_node("duplicate_cluster_check", duplicate_cluster_node)
    builder.add_node("policy_gate_agent", policy_gate_node)
    builder.add_node("predictive_sla_agent", predictive_sla_node)
    builder.add_node("hitl_gate", hitl_gate_node)
    builder.add_node("action_execution", action_execution_node)

    builder.add_edge(START, "rag_case_memory")
    builder.add_edge("rag_case_memory", "duplicate_cluster_check")
    builder.add_edge("duplicate_cluster_check", "policy_gate_agent")
    builder.add_edge("policy_gate_agent", "predictive_sla_agent")
    builder.add_conditional_edges(
        "predictive_sla_agent",
        route_after_sla,
        {
            "hitl_gate": "hitl_gate",
            "action_execution": "action_execution",
        },
    )
    builder.add_edge("hitl_gate", "action_execution")
    builder.add_edge("action_execution", END)

    effective_checkpointer = checkpointer if checkpointer is not None else MemorySaver()
    return builder.compile(checkpointer=effective_checkpointer)
