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
    # Physical field issue (C001 potholes): auto-routes with work-order, requires officer closure
    decision_field = gate.evaluate(_sample_extraction(suggested_category_id="C001", confidence=0.91))
    assert decision_field.gate_outcome == "AUTO_ROUTE_ALLOWED"
    assert decision_field.requires_hitl is False
    assert decision_field.allow_auto_route is True
    assert decision_field.allow_auto_work_order is True
    assert decision_field.allow_auto_close is False

    # Digital/advisory routine category (C022): eligible for reversible AI_SYSTEM auto-resolve
    decision_digital = gate.evaluate(_sample_extraction(suggested_category_id="C022", confidence=0.91))
    assert decision_digital.gate_outcome == "AUTO_ROUTE_ALLOWED"
    assert decision_digital.allow_auto_close is True  # Reversible via citizen DISPUTED feedback; sensitive remains False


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


def test_phase1_no_turn_cap_hinglish_preservation_and_yes_no_confirmation() -> None:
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

    # 1. turn_number >= 4 must NEVER force ready_to_submit when taluka is still missing
    turn5_incomplete = agent.extract_draft(
        IntakeDraftInput(raw_text="Water problem in our street", turn_number=5),
        categories=catalog,
    )
    assert turn5_incomplete.extraction.ready_to_submit is False
    assert turn5_incomplete.extraction.draft_stage == "CLARIFYING"
    assert "broad_location_taluka" in turn5_incomplete.extraction.missing_fields

    # 2. Screenshot Hinglish water scenario: keeps Hinglish style and clarifies nature before ready_to_submit
    hinglish_turn = agent.extract_draft(
        IntakeDraftInput(
            raw_text="in nanded airport road sangvi water suppy kii problm he and 5 din see pani nai aaya he",
            language_mode="auto",
        ),
        categories=catalog,
    )
    assert hinglish_turn.extraction.response_style == "hinglish"
    assert hinglish_turn.extraction.broad_location_taluka == "Nanded"
    assert hinglish_turn.extraction.ready_to_submit is False
    assert hinglish_turn.extraction.needs_essential_clarification is True
    assert hinglish_turn.extraction.draft_stage == "CLARIFYING"
    # Reply stays in Roman Hinglish (no abrupt Devanagari switch)
    assert not any("\u0900" <= ch <= "\u097f" for ch in hinglish_turn.extraction.assistant_reply_localized)

    # 3. Answering water clarification preserves previous_extraction slots and reaches READY_FOR_REVIEW
    clarified = agent.extract_draft(
        IntakeDraftInput(
            raw_text="paani poori tarah band hai",
            conversation_history=[
                ChatTurn(role="citizen", text=hinglish_turn.extraction.original_text),
                ChatTurn(role="assistant", text=hinglish_turn.extraction.assistant_reply_localized),
            ],
            turn_number=2,
            previous_extraction=hinglish_turn.extraction,
        ),
        categories=catalog,
    )
    assert clarified.extraction.broad_location_taluka == "Nanded"
    assert clarified.extraction.ready_to_submit is True
    assert clarified.extraction.draft_stage == "READY_FOR_REVIEW"

    # 4. Negative 'No' reply enters CLARIFYING edit state rather than reprocessing as a new complaint
    edit_turn = agent.extract_draft(
        IntakeDraftInput(
            raw_text="No",
            turn_number=3,
            previous_extraction=clarified.extraction,
        ),
        categories=catalog,
    )
    assert edit_turn.extraction.draft_stage == "CLARIFYING"
    assert edit_turn.extraction.ready_to_submit is False
    assert edit_turn.extraction.broad_location_taluka == "Nanded"

    # 5. Affirmative 'Yes' reply transitions cleanly to CONFIRMED without altering complaint slots
    confirm_turn = agent.extract_draft(
        IntakeDraftInput(
            raw_text="Yes",
            turn_number=4,
            previous_extraction=clarified.extraction,
        ),
        categories=catalog,
    )
    assert confirm_turn.extraction.draft_stage == "CONFIRMED"
    assert confirm_turn.extraction.ready_to_submit is True
    assert confirm_turn.extraction.broad_location_taluka == "Nanded"

    # 6. Locked language preference overrides Hinglish auto-detection
    locked_mr = agent.extract_draft(
        IntakeDraftInput(
            raw_text="water problem hai Nanded mein",
            language_hint="mr",
            language_mode="locked",
        ),
        categories=catalog,
    )
    assert locked_mr.extraction.response_style == "mr"
    assert locked_mr.extraction.detected_language == "mr"


def test_phase2_corrections_contradictions_multi_issue_skip_and_targeted_emergency() -> None:
    from samadhan_ai.config import AICoreSettings
    from samadhan_ai.contracts import IntakeDraftInput
    from samadhan_ai.nodes.intake_node import IntakeAgent
    from samadhan_ai.observability.langfuse_setup import LangfuseManager
    from tests.fakes import CsvCategoryCatalog

    catalog = CsvCategoryCatalog().list_categories()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # 1. User correction ("Not Bhokar, it is Biloli") replaces old taluka instead of keeping first one
    t1 = agent.extract_draft(
        IntakeDraftInput(raw_text="Big potholes on main road in Bhokar"),
        categories=catalog,
    )
    assert t1.extraction.broad_location_taluka == "Bhokar"

    t2 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="Sorry, not Bhokar, it is Biloli near bus stand",
            turn_number=2,
            previous_extraction=t1.extraction,
        ),
        categories=catalog,
    )
    assert t2.extraction.correction_detected is True
    assert t2.extraction.broad_location_taluka == "Biloli"

    # 2. Ambiguous contradiction within one message pauses for clarification
    contradiction = agent.extract_draft(
        IntakeDraftInput(raw_text="Potholes in Bhokar or maybe Biloli main road"),
        categories=catalog,
    )
    assert contradiction.extraction.contradiction_needs_clarification is True
    assert contradiction.extraction.ready_to_submit is False

    # 3. Multiple issues in one message preserved in additional_issues
    multi = agent.extract_draft(
        IntakeDraftInput(raw_text="There is no water supply completely stopped and large potholes on road in Nanded"),
        categories=catalog,
    )
    assert len(multi.extraction.additional_issues) >= 1

    # 4. Skip optional clarification proceeds smoothly
    w1 = agent.extract_draft(
        IntakeDraftInput(raw_text="Water problem in Degloor"),
        categories=catalog,
    )
    assert w1.extraction.needs_essential_clarification is True
    w2 = agent.extract_draft(
        IntakeDraftInput(raw_text="skip", turn_number=2, previous_extraction=w1.extraction),
        categories=catalog,
    )
    assert w2.extraction.ready_to_submit is True

    # 5. Targeted emergency guidance (electrical hazard gets 1912/112, NOT 181/1098; routine gets None)
    elec = agent.extract_draft(
        IntakeDraftInput(raw_text="Exposed live electric wire sparking on road in Nanded"),
        categories=catalog,
    )
    assert elec.extraction.suggested_category_id == "C010"
    assert elec.extraction.safety_advisory is not None
    assert "1912" in elec.extraction.safety_advisory
    assert "1098" not in elec.extraction.safety_advisory

    women = agent.extract_draft(
        IntakeDraftInput(raw_text="Women harassment near college road in Nanded"),
        categories=catalog,
    )
    assert women.extraction.suggested_category_id == "C017"
    assert women.extraction.safety_advisory is not None
    assert "181" in women.extraction.safety_advisory
    assert "1912" not in women.extraction.safety_advisory

    routine = agent.extract_draft(
        IntakeDraftInput(raw_text="Large potholes on main road in Bhokar"),
        categories=catalog,
    )
    assert routine.extraction.safety_advisory is None


def test_phase3_image_only_cancel_unknown_location_and_unmatched_category() -> None:
    from samadhan_ai.config import AICoreSettings
    from samadhan_ai.contracts import IntakeDraftInput
    from samadhan_ai.nodes.intake_node import IntakeAgent
    from samadhan_ai.observability.langfuse_setup import LangfuseManager
    from samadhan_ai.policy.policy_gate import PolicyGate
    from tests.fakes import CsvCategoryCatalog, CsvDepartmentDirectory

    catalog_port = CsvCategoryCatalog()
    catalog = catalog_port.list_categories()
    gate = PolicyGate(catalog=catalog_port, departments=CsvDepartmentDirectory(), settings=AICoreSettings())
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # 1. Image-only intake requests written description/location without claiming vision understanding
    img_only = agent.extract_draft(
        IntakeDraftInput(raw_text="", has_image_attachment=True),
        categories=catalog,
    )
    assert img_only.extraction.ready_to_submit is False
    assert img_only.extraction.draft_stage == "COLLECTING"
    assert "detailed_description" in img_only.extraction.missing_fields
    assert "broad_location_taluka" in img_only.extraction.missing_fields
    assert "i see" not in img_only.extraction.assistant_reply_localized.lower()

    # 2. Explicit cancellation works both standalone and while READY_FOR_REVIEW
    cancelled = agent.extract_draft(
        IntakeDraftInput(raw_text="cancel my complaint"),
        categories=catalog,
    )
    assert cancelled.extraction.intent_scope == "CANCEL_GRIEVANCE"
    assert cancelled.extraction.draft_stage == "CANCELLED"
    assert cancelled.extraction.ready_to_submit is False

    ready_prev = agent.extract_draft(
        IntakeDraftInput(raw_text="Big potholes on main road in Bhokar"),
        categories=catalog,
    ).extraction
    cancel_from_ready = agent.extract_draft(
        IntakeDraftInput(raw_text="cancel", turn_number=2, previous_extraction=ready_prev),
        categories=catalog,
    )
    assert cancel_from_ready.extraction.intent_scope == "CANCEL_GRIEVANCE"
    assert cancel_from_ready.extraction.draft_stage == "CANCELLED"

    # 3. Unknown taluka ("I don't know which taluka") populates "Unspecified" while keeping missing_fields for PolicyGate
    unknown_loc = agent.extract_draft(
        IntakeDraftInput(raw_text="Broken street lights sparking outside school, I don't know which taluka"),
        categories=catalog,
    )
    assert unknown_loc.extraction.broad_location_taluka == "Unspecified"
    assert "broad_location_taluka" in unknown_loc.extraction.missing_fields
    pol_unknown = gate.evaluate(unknown_loc.extraction)
    assert pol_unknown.requires_hitl is True
    assert pol_unknown.gate_outcome == "HUMAN_REVIEW_REQUIRED"

    # 4. Unmatched category sets unmatched_category_flag=True and caps confidence <= 0.55
    unmatched = agent.extract_draft(
        IntakeDraftInput(raw_text="Strange issue near xyz colony in Nanded outside listed departments"),
        categories=catalog,
    )
    assert unmatched.extraction.suggested_category_id == "C028"
    assert unmatched.extraction.unmatched_category_flag is True
    assert unmatched.extraction.confidence <= 0.55
    pol_unmatched = gate.evaluate(unmatched.extraction)
    assert pol_unmatched.requires_hitl is True
    assert pol_unmatched.gate_outcome == "HUMAN_REVIEW_REQUIRED"


def test_water_subtypes_adaptive_flow_location_photo_decline_summary_and_multilingual() -> None:
    from samadhan_ai.config import AICoreSettings
    from samadhan_ai.contracts import IntakeDraftInput
    from samadhan_ai.nodes.intake_node import IntakeAgent
    from samadhan_ai.observability.langfuse_setup import LangfuseManager
    from tests.fakes import CsvCategoryCatalog

    catalog = CsvCategoryCatalog().list_categories()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # 1-5: Distinct water subtypes (complete outage, irregular, low pressure, dirty, leakage)
    outage = agent.extract_draft(
        IntakeDraftInput(raw_text="Completely stopped. No water is coming at all in Nanded Airport Road, Sangvi for 5 days"),
        categories=catalog,
    ).extraction
    assert outage.suggested_category_id == "C004"
    assert outage.issue_subtype == "complete_water_outage"
    assert outage.suggested_subcategory == "Irregular water supply"
    assert outage.duration_text == "5 days"
    assert "nanded taluka" not in outage.assistant_reply_localized.lower()

    irregular = agent.extract_draft(
        IntakeDraftInput(raw_text="Irregular water supply coming only once in 4 days in Bhokar"),
        categories=catalog,
    ).extraction
    assert irregular.suggested_category_id == "C004"
    assert irregular.issue_subtype == "irregular_water_supply"
    assert irregular.suggested_subcategory == "Irregular water supply"

    low_p = agent.extract_draft(
        IntakeDraftInput(raw_text="Low water pressure since 3 days in Degloor main colony"),
        categories=catalog,
    ).extraction
    assert low_p.suggested_category_id == "C004"
    assert low_p.issue_subtype == "low_water_pressure"
    assert low_p.suggested_subcategory == "Irregular water supply"

    dirty = agent.extract_draft(
        IntakeDraftInput(raw_text="Dirty and muddy water coming from tap for 2 days in Biloli"),
        categories=catalog,
    ).extraction
    assert dirty.suggested_category_id == "C005"
    assert dirty.issue_subtype == "dirty_water"
    assert dirty.suggested_subcategory == "Water quality concern"

    leak = agent.extract_draft(
        IntakeDraftInput(raw_text="Water leakage from street valve for 2 days in Kandhar"),
        categories=catalog,
    ).extraction
    assert leak.suggested_category_id == "C003"
    assert leak.issue_subtype == "water_leakage"
    assert leak.suggested_subcategory == "Pipeline leakage"

    # 6-11: Realistic multi-turn conversation (no apologies, no Nanded taluka invention,
    # duration -> households -> photo decline -> full summary -> correction -> confirmation)
    s1 = agent.extract_draft(
        IntakeDraftInput(raw_text="Water supply issue in Nanded Airport Road, Sangvi"),
        categories=catalog,
    ).extraction
    assert s1.ready_to_submit is False
    assert "sorry" not in s1.assistant_reply_localized.lower()
    assert "nanded taluka" not in s1.assistant_reply_localized.lower()

    s2 = agent.extract_draft(
        IntakeDraftInput(raw_text="Completely stopped. No water is coming at all.", turn_number=2, previous_extraction=s1),
        categories=catalog,
    ).extraction
    assert s2.issue_subtype == "complete_water_outage"
    assert s2.suggested_subcategory == "Irregular water supply"
    assert s2.ready_to_submit is False  # Missing duration
    assert "sorry" not in s2.assistant_reply_localized.lower()

    s3 = agent.extract_draft(
        IntakeDraftInput(raw_text="From 5 days", turn_number=3, previous_extraction=s2),
        categories=catalog,
    ).extraction
    assert s3.duration_text == "5 days"
    assert s3.ready_to_submit is True
    assert "sorry" not in s3.assistant_reply_localized.lower()

    s4 = agent.extract_draft(
        IntakeDraftInput(raw_text="Around 20 families on my street", turn_number=4, previous_extraction=s3),
        categories=catalog,
    ).extraction
    assert s4.affected_scope is not None and "20 families" in s4.affected_scope.lower()
    assert "sorry" not in s4.assistant_reply_localized.lower()

    s5 = agent.extract_draft(
        IntakeDraftInput(raw_text="I don't have any photo right now.", turn_number=5, previous_extraction=s4),
        categories=catalog,
    ).extraction
    assert s5.evidence_status == "unavailable"
    assert "optional" in s5.assistant_reply_localized.lower()
    assert "category:" not in s5.assistant_reply_localized.lower()  # Did not dump summary on photo decline

    s6 = agent.extract_draft(
        IntakeDraftInput(raw_text="Please show complete complaint details", turn_number=6, previous_extraction=s5),
        categories=catalog,
    ).extraction
    summary_msg = s6.assistant_reply_localized
    assert "Category: Water Supply" in summary_msg
    assert "Issue: Complete water supply outage" in summary_msg
    assert "Duration: 5 days" in summary_msg
    assert "20 families" in summary_msg
    assert "Evidence: Not provided" in summary_msg
    assert "nanded taluka" not in summary_msg.lower()

    # Correction of issue subtype + taluka with area
    s7 = agent.extract_draft(
        IntakeDraftInput(raw_text="Actually not stopped, it is dirty water near Biloli bus stand", turn_number=7, previous_extraction=s6),
        categories=catalog,
    ).extraction
    assert s7.correction_detected is True
    assert s7.suggested_category_id == "C005"
    assert s7.issue_subtype == "dirty_water"
    assert s7.broad_location_taluka == "Biloli"

    s8 = agent.extract_draft(
        IntakeDraftInput(raw_text="Yes", turn_number=8, previous_extraction=s7),
        categories=catalog,
    ).extraction
    assert s8.draft_stage == "CONFIRMED"

    # 12: Hindi & Marathi intake preserve language cleanly
    hi_turn = agent.extract_draft(
        IntakeDraftInput(raw_text="नांदेड में 4 दिन से पानी पूरी तरह बंद है"),
        categories=catalog,
    ).extraction
    assert hi_turn.response_style == "hi"
    assert hi_turn.issue_subtype == "complete_water_outage"

    mr_turn = agent.extract_draft(
        IntakeDraftInput(raw_text="भोकर येथे ३ दिवसांपासून गढूळ पाणी येत आहे"),
        categories=catalog,
    ).extraction
    assert mr_turn.response_style == "mr"
    assert mr_turn.suggested_category_id == "C005"
    assert mr_turn.issue_subtype == "dirty_water"


def test_second_round_audit_location_category_consistency_rejection_and_identity() -> None:
    from samadhan_ai.config import AICoreSettings
    from samadhan_ai.contracts import IntakeDraftInput
    from samadhan_ai.nodes.intake_node import IntakeAgent
    from samadhan_ai.observability.langfuse_setup import LangfuseManager
    from tests.fakes import CsvCategoryCatalog

    catalog = CsvCategoryCatalog().list_categories()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # Turn 1: Detailed location + duration, ambiguous "no water supply"
    t1 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="There is no water supply in Nanded Airport Road, Sangvi. We have not received water for 5 days."
        ),
        categories=catalog,
    ).extraction
    assert t1.citizen_provided_location == "Nanded Airport Road, Sangvi"
    assert t1.broad_location_taluka == "Nanded"
    assert t1.broad_location_locality == "Airport Road, Sangvi"
    assert t1.duration_text == "5 days"
    assert t1.ready_to_submit is False
    assert "household" not in t1.assistant_reply_localized.lower()

    # Turn 2: Complete stoppage -> acknowledges outage & preserves detailed location
    t2 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="Completely stopped. No water is coming at all.",
            turn_number=2,
            previous_extraction=t1,
        ),
        categories=catalog,
    ).extraction
    assert t2.suggested_category_id == "C004"
    assert t2.suggested_category_name == "Water Supply"
    assert t2.issue_subtype == "complete_water_outage"
    assert t2.suggested_subcategory == "Irregular water supply"
    assert t2.citizen_provided_location == "Nanded Airport Road, Sangvi"
    assert t2.duration_text == "5 days"
    assert "complete water outage" in t2.assistant_reply_localized.lower()
    assert "household" in t2.assistant_reply_localized.lower()

    # Turn 3: Households affected
    t3 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="It is affecting our entire street. Around 20 families are facing this issue.",
            turn_number=3,
            previous_extraction=t2,
        ),
        categories=catalog,
    ).extraction
    assert t3.affected_scope is not None and "20 families" in t3.affected_scope.lower()
    assert t3.citizen_provided_location == "Nanded Airport Road, Sangvi"

    # Turn 4: Decline photo
    t4 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="I don't have any photo right now.",
            turn_number=4,
            previous_extraction=t3,
        ),
        categories=catalog,
    ).extraction
    assert t4.evidence_status == "unavailable"
    assert t4.citizen_provided_location == "Nanded Airport Road, Sangvi"

    # Turn 5: Summary check — no "Water Supply -> Irregular water supply" conflict, full location preserved
    t5 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="Please show me the complete complaint details.",
            turn_number=5,
            previous_extraction=t4,
        ),
        categories=catalog,
    ).extraction
    summary = t5.assistant_reply_localized
    assert "Category: Water Supply\n" in summary
    assert "Water Supply -> Irregular water supply" not in summary
    assert "Issue: Complete water supply outage" in summary
    assert "Location: Nanded Airport Road, Sangvi" in summary
    assert "Duration: 5 days" in summary
    assert "20 families" in summary
    assert "Evidence: Not provided" in summary

    # Turn 6: Assistant identity question does not overwrite slots
    t6 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="aapka nam kya he",
            turn_number=6,
            previous_extraction=t5,
        ),
        categories=catalog,
    ).extraction
    assert t6.intent_scope == "OUT_OF_SCOPE"
    assert "samadhansetu" in t6.assistant_reply_localized.lower()
    assert t6.citizen_provided_location == "Nanded Airport Road, Sangvi"
    assert t6.duration_text == "5 days"

    # Turn 7: Rejection using "No" + inline corrections preserves duration, impact & evidence
    t7 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="No. The location is specifically Nanded Airport Road, Sangvi, not just Nanded. Also, this is a complete water outage, not irregular water supply.",
            turn_number=7,
            previous_extraction=t5,
        ),
        categories=catalog,
    ).extraction
    assert t7.draft_stage == "READY_FOR_REVIEW"
    assert t7.issue_subtype == "complete_water_outage"
    assert t7.citizen_provided_location == "Nanded Airport Road, Sangvi"
    assert t7.duration_text == "5 days"
    assert t7.affected_scope is not None and "20 families" in t7.affected_scope.lower()
    assert t7.evidence_status == "unavailable"
    assert "not submitted" in t7.assistant_reply_localized.lower()
    assert "Location: Nanded Airport Road, Sangvi" in t7.assistant_reply_localized
    assert "grv-" not in t7.assistant_reply_localized.lower()

    # Turn 8: Declining households ("don't know how many families") progresses cleanly
    unk_impact = agent.extract_draft(
        IntakeDraftInput(
            raw_text="I don't know how many families are affected",
            turn_number=3,
            previous_extraction=t2,
        ),
        categories=catalog,
    ).extraction
    assert unk_impact.affected_scope == "Not specified"
    assert unk_impact.ready_to_submit is True


def test_hinglish_vague_road_under_construction_and_natural_replies() -> None:
    from samadhan_ai.config import AICoreSettings
    from samadhan_ai.contracts import IntakeDraftInput
    from samadhan_ai.nodes.intake_node import IntakeAgent
    from samadhan_ai.observability.langfuse_setup import LangfuseManager
    from tests.fakes import CsvCategoryCatalog

    catalog = CsvCategoryCatalog().list_categories()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # Turn 1: Vague problem in Hinglish must ask WHAT the issue is before asking taluka
    r1 = agent.extract_draft(
        IntakeDraftInput(raw_text="hamree gali me ek probelm he"),
        categories=catalog,
    ).extraction
    assert r1.response_style == "hinglish"
    assert r1.ready_to_submit is False
    assert "problem" in r1.assistant_reply_localized.lower()

    # Turn 2: Under-construction road in Hinglish maps silently to C001 without leaking taxonomy names
    r2 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="bhot sari road bani nai he abhii tak kam under contrucation me hii aane jane koo probelm aa rahii he bro",
            turn_number=2,
            previous_extraction=r1,
        ),
        categories=catalog,
    ).extraction
    assert r2.suggested_category_id == "C001"
    assert r2.issue_subtype == "under_construction_road"
    assert "roads and infrastructure" not in r2.assistant_reply_localized.lower()

    # Turn 3: Place names stay in Hinglish and preserve Sangvi alongside Airport Road; asks duration
    r3 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="nanded airport road nanded sangvi",
            turn_number=3,
            previous_extraction=r2,
        ),
        categories=catalog,
    ).extraction
    assert r3.response_style == "hinglish"
    assert r3.broad_location_taluka == "Nanded"
    assert r3.broad_location_locality is not None and "sangvi" in r3.broad_location_locality.lower()
    assert r3.citizen_provided_location is not None and "sangvi" in r3.citizen_provided_location.lower()
    assert "roads and infrastructure" not in r3.assistant_reply_localized.lower()
    assert r3.ready_to_submit is False  # Asks duration before opening review card

    # Turn 4: Provide duration -> unlocks READY_FOR_REVIEW
    r4 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="2 weeks se",
            turn_number=4,
            previous_extraction=r3,
        ),
        categories=catalog,
    ).extraction
    assert r4.duration_text == "2 weeks"
    assert r4.ready_to_submit is True

    # Bare city ("Nanded") without area asks for exact street/area inside Nanded
    bare_city = agent.extract_draft(
        IntakeDraftInput(raw_text="Water pipe broken in Nanded"),
        categories=catalog,
    ).extraction
    assert bare_city.ready_to_submit is False
    assert "broad_location_locality" in bare_city.missing_fields


def test_casual_hinglish_greeting_and_no_repeated_water_question_loop() -> None:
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

    # 1. Greeting ("hey bro") replies warmly without harsh coding guardrail
    g = agent.extract_draft(IntakeDraftInput(raw_text="hey bro"), categories=catalog).extraction
    assert "coding" not in g.assistant_reply_localized.lower()
    assert "namaste" in g.assistant_reply_localized.lower()

    # 2. Casual Hinglish water issue -> asks water nature once
    w1 = agent.extract_draft(
        IntakeDraftInput(raw_text="hamree area me na panii nai aarahe he bro"),
        categories=catalog,
    ).extraction
    assert w1.suggested_category_id == "C004"
    assert w1.ready_to_submit is False

    # 3. Colloquial typo reply ("panii purii tarikesee aa nai raheh men a aa nai ra he kahipe bhi") MUST recognize complete_water_outage and move on!
    w2 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="panii purii tarikesee aa nai raheh men a aa nai ra he kahipe bhi",
            conversation_history=[
                ChatTurn(role="citizen", text="hamree area me na panii nai aarahe he bro"),
                ChatTurn(role="assistant", text=w1.assistant_reply_localized),
            ],
            turn_number=2,
            previous_extraction=w1,
        ),
        categories=catalog,
    ).extraction
    assert w2.issue_subtype == "complete_water_outage"
    assert w2.assistant_reply_localized != w1.assistant_reply_localized
    assert "paani ki problem exact kya hai" not in w2.assistant_reply_localized.lower()

    # 4. Variant spelling "suppy puri tarikesee band he bro here" also matches complete_water_outage directly
    w_direct = agent.extract_draft(
        IntakeDraftInput(raw_text="suppy puri tarikesee band he bro here"),
        categories=catalog,
    ).extraction
    assert w_direct.issue_subtype == "complete_water_outage"

    # 5. Crafted complaint description is factual and free of raw chat filler ("bro", newlines)
    crafted = agent.extract_draft(
        IntakeDraftInput(
            raw_text="nanded airport road sangvi, 5 din se",
            conversation_history=[
                ChatTurn(role="citizen", text="hamree area me na panii nai aarahe he bro"),
                ChatTurn(role="assistant", text=w1.assistant_reply_localized),
                ChatTurn(role="citizen", text="panii purii tarikesee aa nai raheh men a aa nai ra he kahipe bhi"),
                ChatTurn(role="assistant", text=w2.assistant_reply_localized),
            ],
            turn_number=3,
            previous_extraction=w2,
        ),
        categories=catalog,
    ).extraction
    assert "bro" not in crafted.problem_understanding_summary.lower()
    assert "\n" not in crafted.problem_understanding_summary
    assert "airport road" in crafted.problem_understanding_summary.lower()
    assert "5 days" in crafted.problem_understanding_summary.lower()
    assert "completely stopped" in crafted.problem_understanding_summary.lower()


def test_no_duplicate_water_loop_no_magic_keywords_and_natural_proceed() -> None:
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

    history: list[ChatTurn] = []

    def step(msg: str, prev=None, turn: int = 1):
        out = agent.extract_draft(
            IntakeDraftInput(
                raw_text=msg,
                conversation_history=list(history),
                turn_number=turn,
                previous_extraction=prev,
            ),
            categories=catalog,
        ).extraction
        history.append(ChatTurn(role="citizen", text=msg))
        history.append(ChatTurn(role="assistant", text=out.assistant_reply_localized))
        assert "'summary'" not in out.assistant_reply_localized.lower()
        assert "'yes'" not in out.assistant_reply_localized.lower()
        return out

    s1 = step("hamree area me na pani leackage kii problem aa rai he", turn=1)
    assert s1.suggested_category_id == "C003"
    assert s1.issue_subtype == "water_leakage"
    assert s1.ready_to_submit is False

    s2 = step("paniii nai aaraha he from 5 days", prev=s1, turn=2)
    assert s2.duration_text == "5 days"

    s3 = step("bilkul band he", prev=s2, turn=3)
    assert s3.suggested_category_id == "C004"
    assert s3.issue_subtype == "complete_water_outage"

    s4 = step("airport road nanded dict", prev=s3, turn=4)
    assert s4.broad_location_taluka == "Nanded"
    assert s4.broad_location_locality is not None and "airport road" in s4.broad_location_locality.lower()
    assert s4.ready_to_submit is True
    assert "aur taluka" not in s4.assistant_reply_localized.lower()

    s5 = step("nai he nanded hii taluka he", prev=s4, turn=5)
    assert s5.draft_stage == "READY_FOR_REVIEW"
    assert s5.broad_location_taluka == "Nanded"
    assert "band hai ya paani leak" not in s5.assistant_reply_localized.lower()

    s6 = step("ghar ke aas passs", prev=s5, turn=6)
    assert s6.affected_scope is not None and "nearby" in s6.affected_scope.lower()

    s7 = step("aage badho", prev=s6, turn=7)
    assert s7.draft_stage == "CONFIRMED"


def test_incomplete_water_draft_asks_missing_duration_before_review_card_triggers() -> None:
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

    # Turn 1: Dirty water + locality + taluka, but NO duration yet -> must NOT be ready, must ask duration
    t1 = agent.extract_draft(
        IntakeDraftInput(raw_text="Sangvi, Nanded mein ganda pani aa raha hai"),
        categories=catalog,
    ).extraction
    assert t1.suggested_category_id == "C005"
    assert t1.issue_subtype == "dirty_water"
    assert t1.ready_to_submit is False
    assert "ready" not in t1.assistant_reply_localized.lower()
    assert any(k in t1.assistant_reply_localized.lower() for k in ("kitne din", "how long"))

    # Turn 2: Citizen declines photo before answering duration -> accepts photo decline AND still asks duration
    t2 = agent.extract_draft(
        IntakeDraftInput(
            raw_text="photo nai hai",
            conversation_history=[
                ChatTurn(role="citizen", text="Sangvi, Nanded mein ganda pani aa raha hai"),
                ChatTurn(role="assistant", text=t1.assistant_reply_localized),
            ],
            turn_number=2,
            previous_extraction=t1,
        ),
        categories=catalog,
    ).extraction
    assert t2.evidence_status == "unavailable"
    assert t2.ready_to_submit is False
    assert any(k in t2.assistant_reply_localized.lower() for k in ("kitne din", "how long"))

    # Turn 3: Citizen asks 'review' before duration is given -> shows partial summary + missing duration question
    t3 = agent.extract_draft(
        IntakeDraftInput(raw_text="review", turn_number=3, previous_extraction=t2),
        categories=catalog,
    ).extraction
    assert t3.ready_to_submit is False
    assert "submit kar sakte" not in t3.assistant_reply_localized.lower()
    assert any(k in t3.assistant_reply_localized.lower() for k in ("kitne din", "how long"))

    # Turn 4: Citizen supplies missing duration -> automatically unlocks READY_FOR_REVIEW card!
    t4 = agent.extract_draft(
        IntakeDraftInput(raw_text="4 din se", turn_number=4, previous_extraction=t3),
        categories=catalog,
    ).extraction
    assert t4.duration_text == "4 days"
    assert t4.ready_to_submit is True
    assert t4.draft_stage == "READY_FOR_REVIEW"


def test_roman_marathi_potholes_preserves_locality_script_and_asks_duration() -> None:
    from samadhan_ai.config import AICoreSettings
    from samadhan_ai.contracts import IntakeDraftInput
    from samadhan_ai.nodes.intake_node import IntakeAgent
    from samadhan_ai.observability.langfuse_setup import LangfuseManager
    from tests.fakes import CsvCategoryCatalog

    catalog = CsvCategoryCatalog().list_categories()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    m1 = agent.extract_draft(
        IntakeDraftInput(raw_text="mala mazya city madhe khup problems aahet"),
        categories=catalog,
    ).extraction
    assert m1.response_style == "marathi_roman"
    assert m1.ready_to_submit is False
    assert not any("\u0900" <= ch <= "\u097f" for ch in m1.assistant_reply_localized)

    m2 = agent.extract_draft(
        IntakeDraftInput(raw_text="rastya varti khup khadee aahet", turn_number=2, previous_extraction=m1),
        categories=catalog,
    ).extraction
    assert m2.suggested_category_id == "C001"
    assert m2.response_style == "marathi_roman"
    assert m2.ready_to_submit is False

    m3 = agent.extract_draft(
        IntakeDraftInput(raw_text="nanded madhe", turn_number=3, previous_extraction=m2),
        categories=catalog,
    ).extraction
    assert m3.broad_location_taluka == "Nanded"
    assert "broad_location_locality" in m3.missing_fields
    assert m3.ready_to_submit is False

    m4 = agent.extract_draft(
        IntakeDraftInput(raw_text="aamba nager sangvi", turn_number=4, previous_extraction=m3),
        categories=catalog,
    ).extraction
    assert m4.broad_location_locality is not None
    assert "aamba nager" in m4.broad_location_locality.lower()
    assert "sangvi" in m4.broad_location_locality.lower()
    assert m4.ready_to_submit is False  # Missing duration -> asks duration first

    m5 = agent.extract_draft(
        IntakeDraftInput(raw_text="2 weeks", turn_number=5, previous_extraction=m4),
        categories=catalog,
    ).extraction
    assert m5.duration_text == "2 weeks"
    assert m5.ready_to_submit is True
    assert m5.draft_stage == "READY_FOR_REVIEW"
    assert "नांदेड तालुका" not in m5.assistant_reply_localized
    assert "nanded taluka" not in m5.assistant_reply_localized.lower()
    assert "2 weeks" in m5.problem_understanding_summary.lower()
