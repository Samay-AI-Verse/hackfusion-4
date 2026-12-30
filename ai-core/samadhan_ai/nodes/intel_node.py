"""Grievance Intelligence Runners: separate RAG Memory, Duplicate Clustering, Policy, and SLA nodes."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import DuplicateCandidate, IntakeExtraction, SimilarCaseMatch
from samadhan_ai.observability.langfuse_setup import LangfuseManager
from samadhan_ai.observability.pii_redactor import redact_pii_text, sanitize_trace_metadata
from samadhan_ai.policy.policy_gate import PolicyGate
from samadhan_ai.rag.retriever import GrievanceRetriever
from samadhan_ai.sla.risk_calculator import SLARiskCalculator

logger = logging.getLogger(__name__)


def _deterministic_evidence_summary(similar: list[SimilarCaseMatch]) -> str:
    if not similar:
        return "No close historical precedents found; routing strictly by Category Master policy."
    resolved = [c for c in similar if c.resolution_text]
    ids = ", ".join(c.tracking_code for c in similar[:3])
    if resolved:
        sample = resolved[0]
        return (
            f"Supporting precedent cases ({ids}) retrieved from historical memory "
            f"(top match {sample.tracking_code}, similarity {sample.similarity_score:.2f}: "
            f"{sample.resolution_text}). Advisory context only."
        )
    return f"Retrieved {len(similar)} similar historical cases ({ids}) for officer context only."


class IntelligenceRunner:
    """Exposes distinct, trace-visible steps for RAG Memory, Duplicate Detection, Policy Gate, and SLA."""

    def __init__(
        self,
        settings: AICoreSettings,
        retriever: GrievanceRetriever,
        policy_gate: PolicyGate,
        sla_calculator: SLARiskCalculator,
        langfuse: LangfuseManager,
    ) -> None:
        self.settings = settings
        self.retriever = retriever
        self.policy_gate = policy_gate
        self.sla_calculator = sla_calculator
        self.langfuse = langfuse

    def _synthesize_precedents(
        self,
        similar: list[SimilarCaseMatch],
        sensitive_case: bool,
        callbacks: Any,
        trace_metadata: dict,
    ) -> str:
        if not similar or not self.settings.groq_api_key:
            return _deterministic_evidence_summary(similar)

        try:
            from langchain_core.messages import HumanMessage, SystemMessage
            from langchain_groq import ChatGroq

            cases_txt = "\n".join(
                f"- {c.tracking_code} (sim={c.similarity_score:.2f}, status={c.status}, "
                f"actor={c.resolution_actor}): {redact_pii_text(c.resolution_text or 'Pending', sensitive_case=False)}"
                for c in similar[:5]
            )
            llm = ChatGroq(
                api_key=self.settings.groq_api_key,
                model=self.settings.groq_llm_model,
                temperature=0.0,
            )
            resp = llm.invoke(
                [
                    SystemMessage(
                        content=(
                            "Summarize the retrieved historical precedent cases in 2 concise sentences for a grievance officer. "
                            "Explicitly treat them as advisory supporting evidence only, never as binding policy."
                        )
                    ),
                    HumanMessage(content=f"Retrieved Cases:\n{cases_txt}"),
                ],
                config={
                    "callbacks": callbacks,
                    "metadata": sanitize_trace_metadata(
                        {**trace_metadata, "sensitive": sensitive_case},
                        sensitive_case=sensitive_case,
                    ),
                    "run_name": "rag_precedent_synthesis",
                },
            )
            return str(resp.content).strip()
        except Exception as exc:
            logger.warning("Precedent synthesis fell back to deterministic summary: %s", exc)
            return _deterministic_evidence_summary(similar)

    def run_rag_case_memory(
        self,
        extraction: IntakeExtraction,
        confirmed_category_id: str | None,
        callbacks: Any,
        trace_metadata: dict,
    ) -> dict[str, Any]:
        query_text = extraction.normalized_text_en or extraction.original_text
        cat = self.policy_gate.catalog.get_category(confirmed_category_id or extraction.suggested_category_id)
        sensitive_case = bool(cat and (cat.sensitive or cat.identity_hiding))

        try:
            embedding = self.retriever.encoder.encode_one(query_text)
            if len(embedding) != self.settings.embedding_dim:
                raise ValueError(
                    f"Vector dimension mismatch: expected {self.settings.embedding_dim}, got {len(embedding)}"
                )
            similar = self.retriever.vector_port.search_similar(
                query_embedding=embedding,
                top_k=self.settings.rag_top_k,
                min_similarity=self.settings.rag_min_similarity,
                taluka=None,
            )
            rag_degraded = False
        except Exception as exc:
            logger.warning("RAG Case Memory degraded safely: %s", exc)
            embedding = []
            similar = []
            rag_degraded = True

        evidence_summary = self._synthesize_precedents(
            similar=similar,
            sensitive_case=sensitive_case,
            callbacks=callbacks,
            trace_metadata=trace_metadata,
        )
        return {
            "query_embedding": embedding,
            "similar_cases": [c.model_dump() for c in similar],
            "rag_degraded": rag_degraded,
            "evidence_summary": evidence_summary,
        }

    def run_duplicate_cluster_check(
        self,
        grievance_id: str,
        extraction: IntakeExtraction,
        confirmed_taluka: str | None,
        query_embedding: list[float],
        rag_degraded: bool,
    ) -> dict[str, Any]:
        effective_taluka = (confirmed_taluka or extraction.broad_location_taluka or "").strip()
        if rag_degraded or not query_embedding or not effective_taluka:
            return {"duplicate_candidates": []}
        try:
            dups = self.retriever.vector_port.find_recent_duplicate_candidates(
                query_embedding=query_embedding,
                taluka=effective_taluka,
                window_days=self.settings.duplicate_time_window_days,
                min_similarity=self.settings.duplicate_similarity_threshold,
                exclude_grievance_id=grievance_id,
            )
            # Enforce street/locality-level matching (never merge different streets in the same taluka)
            norm_loc = lambda s: (s or "").lower().replace("nager", "nagar").replace(",", " ").strip()
            src_loc = norm_loc(extraction.broad_location_locality)
            generic = {"", "unspecified", "protected locality", "unknown", effective_taluka.lower()}
            if src_loc and src_loc not in generic:
                src_tokens = {t for t in src_loc.split() if len(t) >= 3 and t not in {"road", "street", "area", "bk"}}
                filtered = []
                for d in dups:
                    cand_loc = norm_loc(d.broad_location_locality)
                    if not cand_loc or cand_loc in generic:
                        continue
                    cand_tokens = {t for t in cand_loc.split() if len(t) >= 3 and t not in {"road", "street", "area", "bk"}}
                    if cand_loc == src_loc or (src_tokens and cand_tokens and (src_tokens & cand_tokens)):
                        filtered.append(d)
                dups = filtered
            # AI-assisted semantic verification (uses Groq LLM when configured; safe deterministic rationale fallback)
            if dups and self.settings.groq_api_key:
                try:
                    import json as _json
                    from langchain_core.messages import HumanMessage, SystemMessage
                    from langchain_groq import ChatGroq

                    cand_lines = "\n".join(
                        f"- {d.tracking_code} | locality={d.broad_location_locality} | sim={d.similarity_score:.2f} | days_apart={d.days_apart} | rationale={d.rationale}"
                        for d in dups[:5]
                    )
                    llm = ChatGroq(
                        api_key=self.settings.groq_api_key,
                        model=self.settings.groq_llm_model,
                        temperature=0.0,
                    )
                    resp = llm.invoke(
                        [
                            SystemMessage(
                                content=(
                                    "You are a civic duplicate-incident verification agent. "
                                    "Given a new complaint and candidate tickets from the same street/locality, "
                                    "return ONLY a JSON array of objects: "
                                    '[{"tracking_code":"...","is_duplicate":true/false,"reason":"1 short sentence"}]. '
                                    "Only mark is_duplicate=true if they describe the SAME underlying physical incident "
                                    "at the same street/spot within the time window."
                                )
                            ),
                            HumanMessage(
                                content=(
                                    f"New Complaint: category={extraction.suggested_category_id}, "
                                    f"locality={extraction.broad_location_locality}, "
                                    f"summary={redact_pii_text(extraction.normalized_text_en or extraction.original_text, sensitive_case=False)}\n"
                                    f"Candidates:\n{cand_lines}"
                                )
                            ),
                        ]
                    )
                    raw = str(resp.content).strip()
                    if "```" in raw:
                        raw = raw.split("```")[1].replace("json", "", 1).strip()
                    verdicts = {item["tracking_code"]: item for item in _json.loads(raw) if isinstance(item, dict) and "tracking_code" in item}
                    verified = []
                    for d in dups:
                        v = verdicts.get(d.tracking_code)
                        if v is None or v.get("is_duplicate", True):
                            if v and v.get("reason"):
                                d = d.model_copy(update={"rationale": f"[AI Verified] {v['reason']}"})
                            verified.append(d)
                    dups = verified
                except Exception as ai_exc:
                    logger.warning("AI duplicate verification fell back to vector+street match: %s", ai_exc)
            return {"duplicate_candidates": [d.model_dump() for d in dups]}
        except Exception as exc:
            logger.warning("Duplicate cluster check degraded safely: %s", exc)
            return {"duplicate_candidates": [], "rag_degraded": True}

    def run_policy_gate(
        self,
        extraction: IntakeExtraction,
        confirmed_category_id: str | None,
        confirmed_taluka: str | None,
        duplicate_candidates: list[dict[str, Any]],
        rag_degraded: bool,
    ) -> dict[str, Any]:
        dups = [DuplicateCandidate.model_validate(d) for d in duplicate_candidates]
        decision = self.policy_gate.evaluate(
            extraction=extraction,
            confirmed_category_id=confirmed_category_id,
            confirmed_taluka=confirmed_taluka or extraction.broad_location_taluka,
            duplicate_candidates=dups,
            rag_degraded=rag_degraded,
        )
        return {"policy_decision": decision.model_dump()}

    def run_predictive_sla(
        self,
        policy_decision: dict[str, Any],
        submission_timestamp: datetime,
    ) -> dict[str, Any]:
        sla = self.sla_calculator.assess(
            category_id=policy_decision["assigned_category_id"],
            sla_days=int(policy_decision["sla_days"]),
            priority=policy_decision["priority"],
            submission_timestamp=submission_timestamp,
        )
        return {"sla_assessment": sla.model_dump(mode="json")}
