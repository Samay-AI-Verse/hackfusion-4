"""Policy invariant and Langfuse PII redaction tests for ai-core."""

from __future__ import annotations

import json

import pytest

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import IntakeExtraction
from samadhan_ai.observability.pii_redactor import (
    redact_pii_text,
    sanitize_trace_metadata,
    scrub_span_attributes,
)
from samadhan_ai.policy.policy_gate import PolicyGate
from samadhan_ai.tools.action_tools import IdempotentActionTools, PolicyBlockedActionError
from tests.fakes import (
    CsvCategoryCatalog,
    CsvDepartmentDirectory,
    InMemoryActionDispatcher,
)


def _sample_extraction(**overrides) -> IntakeExtraction:
    base = dict(
        detected_language="en",
        original_text="Large pothole near Bhokar bus stand causing accidents.",
        normalized_text_en="Large pothole near Bhokar bus stand causing accidents.",
        ai_summary="Pothole near Bhokar bus stand.",
        suggested_category_id="C001",
        suggested_category_name="Roads and Infrastructure",
        suggested_subcategory="Potholes / damaged roads",
        broad_location_taluka="Bhokar",
        broad_location_locality="Bhokar Town",
        urgency="HIGH",
        sentiment="CONCERNED",
        confidence=0.93,
        missing_fields=[],
        confirmation_prompt_localized="Confirm draft.",
        used_fallback=False,
    )
    base.update(overrides)
    return IntakeExtraction(**base)


@pytest.mark.parametrize("sensitive_cat", ["C010", "C017", "C018", "C026", "C030"])
def test_sensitive_categories_never_auto_close_or_bypass_hitl(sensitive_cat: str) -> None:
    catalog = CsvCategoryCatalog()
    depts = CsvDepartmentDirectory()
    gate = PolicyGate(catalog=catalog, departments=depts, settings=AICoreSettings())
    tools = IdempotentActionTools(dispatcher=InMemoryActionDispatcher(), departments=depts)

    extraction = _sample_extraction(suggested_category_id=sensitive_cat, confidence=0.99)
    decision = gate.evaluate(extraction)

    assert decision.sensitive is True
    assert decision.identity_hiding is True
    assert decision.mask_identity is True
    assert decision.requires_hitl is True
    assert decision.allow_auto_close is False
    assert decision.allow_auto_work_order is False
    assert decision.gate_outcome == "HUMAN_REVIEW_REQUIRED"

    with pytest.raises(PolicyBlockedActionError):
        tools.attempt_auto_close(decision)


def test_routine_high_confidence_allows_auto_route_and_reversible_auto_resolve() -> None:
    gate = PolicyGate(
        catalog=CsvCategoryCatalog(),
        departments=CsvDepartmentDirectory(),
        settings=AICoreSettings(),
    )
    decision = gate.evaluate(_sample_extraction(suggested_category_id="C001", confidence=0.91))

    assert decision.gate_outcome == "AUTO_ROUTE_ALLOWED"
    assert decision.requires_hitl is False
    assert decision.allow_auto_route is True
    assert decision.allow_auto_work_order is True
    assert decision.allow_auto_close is True  # Reversible via citizen DISPUTED feedback; sensitive remains False


def test_low_confidence_and_missing_taluka_force_hitl() -> None:
    gate = PolicyGate(
        catalog=CsvCategoryCatalog(),
        departments=CsvDepartmentDirectory(),
        settings=AICoreSettings(ai_confidence_threshold=0.80),
    )
    decision = gate.evaluate(
        _sample_extraction(
            suggested_category_id="C001",
            confidence=0.62,
            broad_location_taluka=None,
            missing_fields=["broad_location_taluka"],
        )
    )
    assert decision.requires_hitl is True
    assert any("LOW_CONFIDENCE" in r for r in decision.gate_reasons)
    assert "MISSING_TALUKA_JURISDICTION" in decision.gate_reasons


def test_two_layer_langfuse_pii_redaction() -> None:
    raw = "Contact Priya at priya.sharma@example.com or +91 9876543210, Aadhaar 1234 5678 9012, PAN ABCDE1234F."
    scrubbed = redact_pii_text(raw)
    assert "priya.sharma@example.com" not in scrubbed
    assert "9876543210" not in scrubbed
    assert "1234 5678 9012" not in scrubbed
    assert "ABCDE1234F" not in scrubbed

    meta = sanitize_trace_metadata(
        {"citizen_email": "priya@example.com", "citizen_phone": "9876543210", "taluka": "Nanded"}
    )
    assert meta["citizen_email"] == "[REDACTED_PII_FIELD]"
    assert meta["citizen_phone"] == "[REDACTED_PII_FIELD]"
    assert meta["taluka"] == "Nanded"

    # Sensitive OTel span scrubbing must mask complaint prompt & model output completely
    attrs = {
        "langfuse.trace.metadata": json.dumps({"sensitive": True, "citizen_phone": "9876543210"}),
        "llm.input.prompt": "Confidential harassment report in Vazirabad by Meera",
        "llm.output.completion": "Extracted summary for Meera",
    }
    patched = scrub_span_attributes(attrs)
    assert patched["llm.input.prompt"] == "[REDACTED_SENSITIVE_CASE_CONTENT]"
    assert patched["llm.output.completion"] == "[REDACTED_SENSITIVE_CASE_CONTENT]"
    assert "9876543210" not in patched["langfuse.trace.metadata"]

    # Verify live Langfuse 5.3.0 MaskOtelSpansResult(span_patches=...) contract
    from types import SimpleNamespace
    from langfuse.types import MaskOtelSpansParams, MaskOtelSpansResult
    from samadhan_ai.observability.pii_redactor import mask_otel_spans

    fake_span = SimpleNamespace(attributes=attrs)
    res = mask_otel_spans(params=MaskOtelSpansParams(spans={"span-1": fake_span}))
    assert isinstance(res, MaskOtelSpansResult)
    assert res.span_patches["span-1"].set_attributes["llm.input.prompt"] == "[REDACTED_SENSITIVE_CASE_CONTENT]"


def test_ai_core_has_zero_backend_imports() -> None:
    from pathlib import Path

    ai_pkg = Path(__file__).resolve().parents[1] / "samadhan_ai"
    for py_file in ai_pkg.rglob("*.py"):
        content = py_file.read_text(encoding="utf-8")
        assert "from backend" not in content and "import backend" not in content, (
            f"Forbidden backend import found in {py_file}"
        )


def test_intake_guardrail_blocks_off_topic_and_supports_multiturn() -> None:
    from samadhan_ai.config import AICoreSettings
    from samadhan_ai.contracts import ChatTurn, IntakeDraftInput
    from samadhan_ai.nodes.intake_node import IntakeAgent
    from samadhan_ai.observability.langfuse_setup import LangfuseManager
    from tests.fakes import CsvCategoryCatalog

    catalog = CsvCategoryCatalog().list_categories()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # 1. Off-topic request must be politely blocked
    off_topic = agent.extract_draft(
        IntakeDraftInput(raw_text="Write Python code to sort a list and tell me a joke"),
        categories=catalog,
    )
    assert off_topic.extraction.intent_scope == "OUT_OF_SCOPE"
    assert off_topic.extraction.ready_to_submit is False

    # 2. Tracking code query must route to TRACK_GRIEVANCE
    track_res = agent.extract_draft(
        IntakeDraftInput(raw_text="Check status for GRV-00001"),
        categories=catalog,
    )
    assert track_res.extraction.intent_scope == "TRACK_GRIEVANCE"
    assert track_res.extraction.tracking_code_mentioned == "GRV-00001"
    assert track_res.extraction.ready_to_submit is False

    # 3. Multi-turn clarification merges previous citizen message with taluka follow-up
    turn1 = agent.extract_draft(
        IntakeDraftInput(raw_text="Water pipeline leakage since yesterday"),
        categories=catalog,
    )
    assert turn1.extraction.ready_to_submit is False
    assert "broad_location_taluka" in turn1.extraction.missing_fields

    turn2 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="Bhokar near bus stand",
            conversation_history=[
                ChatTurn(role="citizen", text="Water pipeline leakage since yesterday"),
                ChatTurn(role="assistant", text=turn1.extraction.assistant_reply_localized),
            ],
            turn_number=2,
        ),
        categories=catalog,
    )
    assert turn2.extraction.ready_to_submit is True
    assert turn2.extraction.broad_location_taluka == "Bhokar"
    assert "Water pipeline leakage" in turn2.extraction.original_text
    assert "Bhokar" in turn2.extraction.original_text
