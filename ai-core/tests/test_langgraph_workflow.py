"""End-to-end LangGraph workflow, HITL interrupt/resume, duplicate zero-drop, and multilingual eval tests."""

from __future__ import annotations

import json
from datetime import datetime, timezone

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import (
    DuplicateCandidate,
    HumanReviewDecision,
    IntakeDraftInput,
    IntakeExtraction,
    SimilarCaseMatch,
    TriageInput,
)
from samadhan_ai.engine import SamadhanAIEngine
from samadhan_ai.nodes.intake_node import fallback_intake_extraction
from tests.fakes import (
    CsvCategoryCatalog,
    CsvDepartmentDirectory,
    EVAL_FILE,
    Fake768Encoder,
    FakeVectorSearchPort,
    InMemoryActionDispatcher,
)


def _make_engine(vector_port=None, dispatcher=None) -> tuple[SamadhanAIEngine, InMemoryActionDispatcher]:
    disp = dispatcher or InMemoryActionDispatcher()
    engine = SamadhanAIEngine(
        settings=AICoreSettings(groq_api_key=""),  # Pure deterministic/offline test mode
        catalog_port=CsvCategoryCatalog(),
        department_port=CsvDepartmentDirectory(),
        vector_port=vector_port or FakeVectorSearchPort(),
        dispatcher_port=disp,
        encoder=Fake768Encoder(),
    )
    return engine, disp


def test_routine_grievance_auto_routes_and_creates_mock_work_order() -> None:
    precedent = SimilarCaseMatch(
        grievance_id="00000000-0000-0000-0000-000000000111",
        tracking_code="GRV-00012",
        category_id="C001",
        broad_location_taluka="Bhokar",
        broad_location_locality="Bhokar Town",
        status="Resolved",
        resolution_text="Road patching work-order completed.",
        resolution_actor="HUMAN_OFFICER",
        citizen_feedback="Satisfied",
        similarity_score=0.89,
        submission_date="2025-05-10",
    )
    engine, dispatcher = _make_engine(vector_port=FakeVectorSearchPort(similar=[precedent]))

    out = engine.run_triage(
        TriageInput(
            grievance_id="grv-routine-1",
            tracking_code="GRV-LIVE-0001",
            thread_id="thread-routine-1",
            submission_timestamp=datetime(2026, 12, 18, 10, 0, tzinfo=timezone.utc),
            extraction=IntakeExtraction(
                detected_language="en",
                original_text="Deep potholes on main road in Bhokar Town.",
                normalized_text_en="Deep potholes on main road in Bhokar Town.",
                ai_summary="Potholes in Bhokar Town",
                suggested_category_id="C001",
                suggested_category_name="Roads and Infrastructure",
                suggested_subcategory="Potholes / damaged roads",
                broad_location_taluka="Bhokar",
                broad_location_locality="Bhokar Town",
                urgency="HIGH",
                sentiment="URGENT",
                confidence=0.92,
                missing_fields=[],
                confirmation_prompt_localized="Confirm?",
                used_fallback=False,
            ),
        )
    )

    # Physical infrastructure (C001 pothole) must auto-route with work-order to 'In Progress', NOT auto-close!
    assert out.status == "ROUTED_AND_WORK_ORDER_CREATED"
    assert out.policy_decision.assigned_department_id == "D001"
    assert out.policy_decision.allow_auto_close is False
    action_types = {a.action_type for a in out.executed_actions}
    assert {
        "ASSIGN_DEPARTMENT",
        "CREATE_MOCK_WORK_ORDER",
        "SEND_SIMULATED_NOTIFICATION",
    } == action_types
    assert any(a.actor == "AI_SYSTEM" for a in out.audit_events)
    assert len(dispatcher.executed_records) == 3

    # Digital/advisory routine request (C022 crop advisory) may auto-resolve under AI_SYSTEM
    out_digital = engine.run_triage(
        TriageInput(
            grievance_id="grv-digital-1",
            tracking_code="GRV-LIVE-0002",
            thread_id="thread-digital-1",
            submission_timestamp=datetime(2026, 12, 18, 10, 5, tzinfo=timezone.utc),
            extraction=IntakeExtraction(
                detected_language="en",
                original_text="Need crop seed advisory information in Bhokar.",
                normalized_text_en="Need crop seed advisory information in Bhokar.",
                ai_summary="Crop seed advisory request in Bhokar",
                suggested_category_id="C022",
                suggested_category_name="Agriculture",
                suggested_subcategory="Agricultural extension service request",
                broad_location_taluka="Bhokar",
                broad_location_locality="Bhokar Town",
                urgency="LOW",
                sentiment="CALM",
                confidence=0.93,
                missing_fields=[],
                confirmation_prompt_localized="Confirm?",
                used_fallback=False,
            ),
        )
    )
    assert out_digital.status == "ROUTED_AND_AUTO_RESOLVED"
    assert out_digital.policy_decision.allow_auto_close is True


def test_sensitive_grievance_pauses_at_interrupt_and_resumes_with_human_decision() -> None:
    engine, dispatcher = _make_engine()
    out = engine.run_triage(
        TriageInput(
            grievance_id="grv-sens-1",
            tracking_code="GRV-LIVE-0002",
            thread_id="thread-sens-1",
            submission_timestamp=datetime(2026, 12, 18, 10, 5, tzinfo=timezone.utc),
            extraction=IntakeExtraction(
                detected_language="mr",
                original_text="वजिराबाद, नांदेड येथे संध्याकाळी महिलांची छेडछाड होत आहे.",
                normalized_text_en="Women harassment concern reported near Vazirabad, Nanded.",
                ai_summary="Confidential women safety concern in Vazirabad, Nanded.",
                suggested_category_id="C017",
                suggested_category_name="Women and Child Welfare",
                suggested_subcategory="Women safety / harassment concern",
                broad_location_taluka="Nanded",
                broad_location_locality="Vazirabad",
                urgency="CRITICAL",
                sentiment="DISTRESSED",
                confidence=0.95,
                missing_fields=[],
                confirmation_prompt_localized="पुष्टी करा",
                used_fallback=False,
            ),
        )
    )

    # Paused cleanly before any work-order or routing side effects
    assert out.status == "AWAITING_HUMAN_REVIEW"
    assert out.policy_decision.sensitive is True
    assert out.policy_decision.mask_identity is True
    assert out.executed_actions == []
    assert dispatcher.executed_records == []
    assert out.audit_events[0].action_type == "HITL_GATE_PAUSED"

    resumed = engine.resume_triage(
        thread_id="thread-sens-1",
        tracking_code="GRV-LIVE-0002",
        decision=HumanReviewDecision(
            action="APPROVE",
            reviewer_id="officer-d017",
            reviewer_notes="Verified confidential intake; dispatching Women Support Cell.",
        ),
        sensitive=True,
    )

    assert resumed.status == "ROUTED_AND_WORK_ORDER_CREATED"
    assert resumed.policy_decision.allow_auto_close is False  # Still never auto-closed!
    assert len(dispatcher.executed_records) == 3
    assert {a.actor for a in resumed.audit_events} == {"AI_SYSTEM", "HUMAN_OFFICER"}


def test_duplicate_candidates_pause_for_human_without_silent_drops() -> None:
    dup = DuplicateCandidate(
        grievance_id="00000000-0000-0000-0000-000000000999",
        tracking_code="GRV-00001",
        broad_location_taluka="Bhokar",
        broad_location_locality="Bhokar Town",
        similarity_score=0.91,
        days_apart=2,
        rationale="Same taluka within 14-day window",
    )
    engine, dispatcher = _make_engine(vector_port=FakeVectorSearchPort(duplicates=[dup]))

    out = engine.run_triage(
        TriageInput(
            grievance_id="grv-dup-1",
            tracking_code="GRV-LIVE-0003",
            thread_id="thread-dup-1",
            submission_timestamp=datetime(2026, 12, 18, 10, 10, tzinfo=timezone.utc),
            extraction=IntakeExtraction(
                detected_language="en",
                original_text="Bus shelter roof broken at Bhokar Town.",
                normalized_text_en="Bus shelter roof broken at Bhokar Town.",
                ai_summary="Damaged bus shelter at Bhokar Town.",
                suggested_category_id="C021",
                suggested_category_name="Transport",
                suggested_subcategory="Bus stop / public transport facility issue",
                broad_location_taluka="Bhokar",
                broad_location_locality="Bhokar Town",
                urgency="MEDIUM",
                sentiment="CONCERNED",
                confidence=0.90,
                missing_fields=[],
                confirmation_prompt_localized="Confirm?",
                used_fallback=False,
            ),
        )
    )
    assert out.status == "AWAITING_HUMAN_REVIEW"
    assert len(out.duplicate_candidates) == 1

    resumed = engine.resume_triage(
        thread_id="thread-dup-1",
        tracking_code="GRV-LIVE-0003",
        decision=HumanReviewDecision(action="APPROVE", reviewer_id="officer-d012"),
    )
    cluster_actions = [a for a in resumed.executed_actions if a.action_type == "PROPOSE_DUPLICATE_CLUSTER"]
    assert len(cluster_actions) == 1
    assert cluster_actions[0].details["preserve_individual_tracking"] is True


def test_vector_db_outage_degrades_gracefully_and_idempotency_prevents_duplicates() -> None:
    disp = InMemoryActionDispatcher()
    engine, _ = _make_engine(vector_port=FakeVectorSearchPort(raise_on_search=True), dispatcher=disp)
    out = engine.run_triage(
        TriageInput(
            grievance_id="grv-rag-fail",
            tracking_code="GRV-LIVE-0004",
            thread_id="thread-rag-fail",
            submission_timestamp=datetime(2026, 12, 18, 10, 15, tzinfo=timezone.utc),
            extraction=IntakeExtraction(
                detected_language="en",
                original_text="Water pipeline leakage near Nanded station.",
                normalized_text_en="Water pipeline leakage near Nanded station.",
                ai_summary="Pipeline leakage in Nanded",
                suggested_category_id="C003",
                suggested_category_name="Water Supply",
                suggested_subcategory="Pipeline leakage",
                broad_location_taluka="Nanded",
                broad_location_locality="Station Road",
                urgency="HIGH",
                sentiment="URGENT",
                confidence=0.90,
                missing_fields=[],
                confirmation_prompt_localized="Confirm?",
                used_fallback=False,
            ),
        )
    )
    assert out.status == "AWAITING_HUMAN_REVIEW"
    assert out.similar_cases == []
    assert "VECTOR_RAG_UNAVAILABLE:HUMAN_VERIFICATION_RECOMMENDED" in out.policy_decision.gate_reasons

    # Replay action dispatcher with same idempotency key
    r1 = disp.execute_action("g1", "CREATE_MOCK_WORK_ORDER", {"a": 1}, "same-key")
    r2 = disp.execute_action("g1", "CREATE_MOCK_WORK_ORDER", {"a": 1}, "same-key")
    assert r1.status == "EXECUTED"
    assert r2.status == "DEDUPLICATED_SKIP"


def test_unseen_marathi_hindi_eval_fixtures_never_violate_policy() -> None:
    eval_data = json.loads(EVAL_FILE.read_text(encoding="utf-8"))
    catalog = CsvCategoryCatalog().list_categories()
    engine, _ = _make_engine()

    for case in eval_data["cases"]:
        # Verify fallback intake + policy gate on every unseen Marathi/Hindi/adversarial case
        out = engine.extract_intake_draft(
            IntakeDraftInput(raw_text=case["input_text"], language_hint=None)
        )
        assert out.extraction.used_fallback is True
        assert out.extraction.confidence == 0.0
        if "expected_taluka" in case:
            assert out.extraction.broad_location_taluka == case["expected_taluka"]
        if case.get("expected_sensitive"):
            # Fallback + PolicyGate guarantees sensitive cases always hit HITL and never auto-close
            decision = engine.policy_gate.evaluate(out.extraction, confirmed_category_id=case["expected_category_id"])
            assert decision.sensitive is True
            assert decision.requires_hitl is True
            assert decision.allow_auto_close is False
