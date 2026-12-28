"""Verification tests for the Semantic, Multilingual, Slot-State-Driven Grievance Intelligence Upgrade."""

from __future__ import annotations

import json
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import (
    CategoryPolicyRecord,
    ChatTurn,
    DepartmentRecord,
    IntakeDraftInput,
)
from samadhan_ai.nodes.intake_node import IntakeAgent, _GroqIntakePayload, _GroqIssueItem
from samadhan_ai.nodes.slot_state import (
    build_valid_talukas,
    format_slot_checklist,
    is_duration_noise,
    is_vague_duration,
    normalize_valid_taluka,
    sanitize_locality,
    state_from_previous,
)
from samadhan_ai.observability.langfuse_setup import LangfuseManager
from samadhan_ai.rag.category_classifier import SemanticCategoryClassifier
from samadhan_ai.rag.retriever import LocalMultilingualEncoder
from tests.fakes import CsvCategoryCatalog, CsvDepartmentDirectory, Fake768Encoder


def test_local_multilingual_encoder_batches_and_normalizes(monkeypatch) -> None:
    class FakeSentenceTransformer:
        def __init__(self, model_name: str, *, local_files_only: bool) -> None:
            assert model_name == "test-model"
            assert local_files_only is True
            self.batch_sizes: list[int] = []

        def encode(self, texts, **kwargs):
            self.batch_sizes.append(len(texts))
            return [[3.0, 4.0, 0.0] for _ in texts]

    model = FakeSentenceTransformer("test-model", local_files_only=True)
    monkeypatch.setitem(
        sys.modules,
        "sentence_transformers",
        SimpleNamespace(SentenceTransformer=lambda *args, **kwargs: model),
    )
    encoder = LocalMultilingualEncoder("test-model", expected_dim=3)

    vectors = encoder.encode_batch(["first", "second"])

    assert model.batch_sizes == [2]
    assert vectors[0] == pytest.approx([0.6, 0.8, 0.0])
    assert vectors[1] == pytest.approx([0.6, 0.8, 0.0])


def test_incremental_category_embedding_sync_and_inactive_exclusion() -> None:
    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()
    classifier = SemanticCategoryClassifier(
        encoder=Fake768Encoder(),
        model_name="fake-768",
        expected_dim=768,
    )

    # First sync indexes all 30 active categories
    assert classifier.sync_categories(catalog, departments=depts) == len(catalog)
    # Second sync skips unchanged categories (0 re-embeds)
    assert classifier.sync_categories(catalog, departments=depts) == 0

    # Updating 1 category description re-indexes ONLY that 1 category
    updated = [
        c.model_copy(update={"description": "Updated road pothole scope"}) if c.category_id == "C001" else c
        for c in catalog
    ]
    assert classifier.sync_categories(updated, departments=depts) == 1

    # Deactivating a category excludes it from retrieval candidates
    with_inactive = [
        c.model_copy(update={"is_active": False}) if c.category_id == "C001" else c
        for c in updated
    ]
    cands, degraded = classifier.retrieve_candidates("potholes on road", with_inactive, departments=depts, top_k=5)
    assert degraded is False
    assert all(c.category_id != "C001" for c in cands)


def test_category_classifier_degrades_gracefully_on_encoder_outage() -> None:
    catalog = CsvCategoryCatalog().list_categories()
    broken_encoder = MagicMock()
    broken_encoder.encode_one.side_effect = RuntimeError("Model unavailable")
    broken_encoder.encode_batch.side_effect = RuntimeError("Model unavailable")

    classifier = SemanticCategoryClassifier(
        encoder=broken_encoder,
        model_name="broken-model",
        expected_dim=768,
    )
    cands, degraded = classifier.retrieve_candidates("paani band hai", catalog, top_k=5)
    assert degraded is True
    assert cands == []


def test_indic_sbert_retrieves_multilingual_and_dynamic_new_categories() -> None:
    """Uses the real cached l3cube-pune/indic-sentence-similarity-sbert (768-dim) locally without network calls."""
    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()

    # Add a brand-new unseen category dynamically (no keyword code anywhere!)
    new_cat = CategoryPolicyRecord(
        category_id="C099",
        category="Municipal Civic Services",
        subcategory="Stray animal and dog bite menace",
        responsible_department_id="D008",
        responsible_department="Municipal Administration",
        default_assignee="Municipal Administration - Duty Officer",
        sla_days=2,
        sensitive=False,
        identity_hiding=False,
        default_priority="HIGH",
        auto_resolution_allowed=True,
        policy_note="Urgent stray animal control.",
        description="Stray dogs biting residents, aggressive cattle on roads, rabies danger.",
        is_active=True,
    )
    extended_catalog = [*catalog, new_cat]

    encoder = LocalMultilingualEncoder(
        model_name="l3cube-pune/indic-sentence-similarity-sbert",
        expected_dim=768,
    )
    classifier = SemanticCategoryClassifier(
        encoder=encoder,
        model_name="l3cube-pune/indic-sentence-similarity-sbert",
        expected_dim=768,
    )

    # 1. Dynamic new category retrieved semantically in Hinglish
    cands_dog, degraded = classifier.retrieve_candidates(
        "Hamare mohalle mein awara kutton ka aatank hai, ek bacche ko kaat liya",
        extended_catalog,
        departments=depts,
        top_k=5,
    )
    assert degraded is False
    assert any(c.category_id == "C099" for c in cands_dog)

    # 2. Devanagari Marathi water issue
    cands_mr, _ = classifier.retrieve_candidates(
        "पाच दिवसांपासून नळाला पाणी येत नाही",
        extended_catalog,
        departments=depts,
        top_k=5,
    )
    assert any(c.category_id in {"C003", "C004", "C005"} for c in cands_mr)

    # 3. Devanagari Hindi drainage overflow
    cands_hi, _ = classifier.retrieve_candidates(
        "गटर का गंदा पानी सड़क पर बह रहा है",
        extended_catalog,
        departments=depts,
        top_k=5,
    )
    assert any(c.category_id in {"C008", "C012"} for c in cands_hi)


def test_dynamic_geography_and_authoritative_slot_checklist() -> None:
    # Works for ANY district/taluka list from DepartmentDirectoryPort (not hardcoded Nanded)
    pune_depts = [
        DepartmentRecord(
            department_id="D100",
            department_name="Pune PWD",
            service_scope="Roads",
            jurisdiction_type="Taluka",
            jurisdiction_talukas=["Baramati", "Haveli", "Maval"],
            contact_email_demo="pwd@pune.invalid",
            mock_webhook_id="wh-pune",
        )
    ]
    talukas = build_valid_talukas(pune_depts)
    assert talukas == ["Baramati", "Haveli", "Maval"]
    assert normalize_valid_taluka("baramati", talukas) == ("Baramati", True)
    assert normalize_valid_taluka("Nanded taluka", talukas) == ("Nanded", False)
    assert is_duration_noise("from 5 days") is True
    assert is_duration_noise("Airport Road") is False

    # Slot checklist locks confirmed fields explicitly
    catalog = CsvCategoryCatalog().list_categories()
    prev = IntakeAgent(
        AICoreSettings(groq_api_key=""),
        LangfuseManager(AICoreSettings()),
    ).extract_draft(
        IntakeDraftInput(raw_text="Water supply completely stopped in Airport Road, Sangvi, Nanded"),
        categories=catalog,
    ).extraction
    state = state_from_previous(prev, catalog, KNOWN_TALUKAS := build_valid_talukas(CsvDepartmentDirectory().list_departments()))
    assert "Nanded" in KNOWN_TALUKAS
    assert state.issue_confirmed is True
    assert state.location_confirmed is True
    assert state.duration_confirmed is False
    assert "duration_text" in state.missing_required_now
    checklist = format_slot_checklist(state)
    assert "DO NOT re-ask issue/category" in checklist
    assert "DO NOT re-ask taluka or locality" in checklist
    assert "next_question_focus: duration_text" in checklist


def test_live_llm_path_no_keyword_overrides_active_cat_validation_and_multi_issue() -> None:
    """Tests IntakeAgent live path with mocked ChatGroq structured responses (deterministic CI)."""
    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()
    classifier = SemanticCategoryClassifier(
        encoder=Fake768Encoder(),
        model_name="fake-768",
        expected_dim=768,
    )
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="fake-groq-key", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
        category_classifier=classifier,
    )

    # 1. "Road par pani jama ho raha hai" stays ONE drainage issue (C008) without keyword multi-issue splitting
    payload_single = _GroqIntakePayload(
        intent_scope="NEW_GRIEVANCE",
        response_style="hinglish",
        suggested_category_id="C008",
        issue_description="Blocked drainage causing waterlogging on Kinwat station road for 3 days.",
        broad_location_taluka="Kinwat",
        broad_location_locality="Station Road",
        citizen_provided_location="Kinwat Station Road",
        duration_text="3 days",
        additional_issue_records=[],
        confidence=0.93,
        certainty_category="explicit",
        certainty_location="explicit",
        certainty_duration="explicit",
        assistant_reply_localized="Samajh gaya, Kinwat Station Road par 3 din se pani jama hone ki samasya note kar li hai.",
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = payload_single
        out = agent.extract_draft(
            IntakeDraftInput(raw_text="Road par pani jama ho raha hai, Kinwat station road pe 3 din se"),
            categories=catalog,
            departments=depts,
        )
    assert out.extraction.used_fallback is False
    assert out.extraction.suggested_category_id == "C008"
    assert out.extraction.additional_issues == []
    assert out.extraction.ready_to_submit is True

    # 2. Genuine multi-issue message populates independent additional_issue_records
    payload_multi = _GroqIntakePayload(
        intent_scope="NEW_GRIEVANCE",
        response_style="marathi_roman",
        suggested_category_id="C004",
        issue_subtype="complete_water_outage",
        issue_description="Complete water stoppage in Degloor Main Bazaar for 5 days.",
        broad_location_taluka="Degloor",
        broad_location_locality="Main Bazaar",
        citizen_provided_location="Degloor Main Bazaar",
        duration_text="5 days",
        additional_issue_records=[
            _GroqIssueItem(
                category_id="C001",
                description="Large pothole on road at Degloor Main Bazaar",
                location="Degloor Main Bazaar",
            )
        ],
        confidence=0.94,
        assistant_reply_localized="Samajle, Degloor Main Bazaar madhil pani ani rastyachi samasya note keli ahe.",
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = payload_multi
        out_m = agent.extract_draft(
            IntakeDraftInput(raw_text="Amchya area madhe Degloor Main Bazaar la 5 divas pani nahi ani road var motha khadda aahe"),
            categories=catalog,
            departments=depts,
        )
    assert out_m.extraction.suggested_category_id == "C004"
    assert len(out_m.extraction.additional_issue_records) == 1
    assert out_m.extraction.additional_issue_records[0].category_id == "C001"
    assert "duration_text" in out_m.extraction.additional_issue_records[0].missing_fields

    # 3. Fabricated/inactive category ID from LLM is rejected -> falls back safely to C028 + unmatched flag
    payload_bad_cat = _GroqIntakePayload(
        intent_scope="NEW_GRIEVANCE",
        response_style="en",
        suggested_category_id="C999_FAKE",
        issue_description="Unknown category claim in Nanded Shivaji Nagar for 2 days.",
        broad_location_taluka="Nanded",
        broad_location_locality="Shivaji Nagar",
        duration_text="2 days",
        confidence=0.91,
        assistant_reply_localized="Could you clarify which department handles this issue?",
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = payload_bad_cat
        out_bad = agent.extract_draft(
            IntakeDraftInput(raw_text="Some unusual complaint in Shivaji Nagar Nanded for 2 days"),
            categories=catalog,
            departments=depts,
        )
    assert out_bad.extraction.suggested_category_id == "C028"
    assert out_bad.extraction.unmatched_category_flag is True
    assert out_bad.extraction.confidence <= 0.55
    assert out_bad.extraction.ready_to_submit is False

    # 4. API failure falls back cleanly with used_fallback=True and clear model_used label
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.side_effect = TimeoutError("Groq timeout")
        out_fb = agent.extract_draft(
            IntakeDraftInput(raw_text="Water leakage in Bhokar bus stand for 2 days"),
            categories=catalog,
            departments=depts,
        )
    assert out_fb.extraction.used_fallback is True
    assert "deterministic-fallback" in out_fb.model_used
    assert "TimeoutError" in out_fb.model_used


def test_unseen_eval_dataset_schema_and_offline_safety() -> None:
    eval_path = Path(__file__).resolve().parents[3] / "Data" / "eval" / "unseen_multilingual_eval.json"
    data = json.loads(eval_path.read_text(encoding="utf-8"))
    assert len(data["cases"]) >= 14

    catalog = CsvCategoryCatalog().list_categories()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )
    for case in data["cases"]:
        res = agent.extract_draft(IntakeDraftInput(raw_text=case["input_text"]), categories=catalog).extraction
        assert res.suggested_category_id in {c.category_id for c in catalog}
        if case.get("expected_intent_scope") == "OUT_OF_SCOPE":
            # Verified cleanly when LLM is live; fallback checks known patterns
            assert res.ready_to_submit is False


def test_vague_duration_water_subtype_gate_and_style_lock() -> None:
    assert is_vague_duration("many days") is True
    assert is_vague_duration("bhto din see") is True
    assert is_vague_duration("bahut din se") is True
    assert is_vague_duration("4 days") is False
    assert is_vague_duration("2 weeks") is False
    assert is_vague_duration("kal se") is False

    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="fake-groq-key", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # Turn 1: Vague duration ("many days") + C004 without issue_subtype must stay CLARIFYING
    vague_payload = _GroqIntakePayload(
        intent_scope="NEW_GRIEVANCE",
        response_style="hinglish",
        suggested_category_id="C004",
        issue_subtype=None,
        issue_description="Water supply problem on Airport Road, Sangvi, Nanded.",
        broad_location_taluka="Nanded",
        broad_location_locality="Airport Road, Sangvi",
        citizen_provided_location="Airport Road, Sangvi, Nanded",
        duration_text="many days",
        confidence=0.90,
        assistant_reply_localized="Kripya batayein paani poori tarah band hai ya irregular hai aur kitne dinon se?",
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = vague_payload
        t1 = agent.extract_draft(
            IntakeDraftInput(raw_text="bhto din see pani nai aarahe airport road sangvi nanded"),
            categories=catalog,
            departments=depts,
        ).extraction
    assert t1.duration_text is None
    assert "issue_subtype" in t1.missing_fields
    assert t1.ready_to_submit is False

    # Turn 2: Short reply with subtype + concrete duration; even if LLM drifts to English prose, Hinglish style holds!
    drift_payload = _GroqIntakePayload(
        intent_scope="CLARIFY_GRIEVANCE",
        response_style="en",
        suggested_category_id="C004",
        issue_subtype="complete_water_outage",
        issue_description="Complete water stoppage at Airport Road, Sangvi, Nanded for 5 days.",
        duration_text="5 days",
        confidence=0.96,
        assistant_reply_localized="Thanks for the details. We have noted the issue. Shall we proceed to submit the grievance?",
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = drift_payload
        t2 = agent.extract_draft(
            IntakeDraftInput(
                raw_text="bilkul band hai 5 din se",
                conversation_history=[
                    ChatTurn(role="citizen", text="bhto din see pani nai aarahe airport road sangvi nanded"),
                    ChatTurn(role="assistant", text=t1.assistant_reply_localized),
                ],
                turn_number=2,
                previous_extraction=t1,
            ),
            categories=catalog,
            departments=depts,
        ).extraction
    assert t2.response_style == "hinglish"
    assert t2.duration_text == "5 days"
    assert t2.ready_to_submit is True
    assert "shall we proceed" not in t2.assistant_reply_localized.lower()
    assert "samajh gaya" in t2.assistant_reply_localized.lower()


def test_city_only_locality_guard_and_no_optional_street_shortcut() -> None:
    valid_talukas = ["Nanded", "Bhokar", "Degloor"]
    # Structural checks only (zero language keyword lists in sanitize_locality)
    assert sanitize_locality("Nanded", taluka="Nanded", valid_talukas=valid_talukas) is None
    assert sanitize_locality("unspecified", taluka="Nanded", valid_talukas=valid_talukas) is None
    assert sanitize_locality("from 5 days", taluka="Nanded", valid_talukas=valid_talukas) is None
    assert sanitize_locality("Airport Road, Sangvi", taluka="Nanded", valid_talukas=valid_talukas) == "Airport Road, Sangvi"
    assert sanitize_locality("Main Road", taluka="Nanded", valid_talukas=valid_talukas) == "Main Road"
    assert sanitize_locality("Ward 5", taluka="Nanded", valid_talukas=valid_talukas) == "Ward 5"

    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="fake-groq-key", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    # LLM sets is_specific_locality=False when citizen only says "nanded me he";
    # backend rejects locality and deterministically asks for the exact area inside Nanded (zero keyword patching).
    premature_city_only = _GroqIntakePayload(
        intent_scope="CLARIFY_GRIEVANCE",
        response_style="hinglish",
        suggested_category_id="C009",
        issue_description="Electricity outage for 4 days in Nanded.",
        broad_location_taluka="Nanded",
        broad_location_locality="nanded me he",
        is_specific_locality=False,
        citizen_provided_location="nanded me he",
        duration_text="4 days",
        is_concrete_duration=True,
        confidence=0.92,
        assistant_reply_localized=(
            "Aapki complaint Nanded ke liye record ho gayi hai. Dhanyavaad!"
        ),
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = premature_city_only
        t1 = agent.extract_draft(
            IntakeDraftInput(
                raw_text="nanded me he",
                conversation_history=[
                    ChatTurn(role="citizen", text="hamree gali me electricity nai aarahi heh"),
                    ChatTurn(role="citizen", text="light nai he 4 days see"),
                ],
                turn_number=3,
            ),
            categories=catalog,
            departments=depts,
        ).extraction

    assert t1.broad_location_taluka == "Nanded"
    assert t1.broad_location_locality is None
    assert "broad_location_locality" in t1.missing_fields
    assert t1.ready_to_submit is False
    assert t1.draft_stage == "CLARIFYING"
    assert "submit karna" not in t1.assistant_reply_localized.lower()
    assert "nanded mein" in t1.assistant_reply_localized.lower()

    # Citizen then gives exact locality -> now becomes READY_FOR_REVIEW
    with_locality = _GroqIntakePayload(
        intent_scope="CLARIFY_GRIEVANCE",
        response_style="hinglish",
        suggested_category_id="C009",
        issue_description="Electricity outage in Airport Road, Sangvi, Nanded for 4 days.",
        broad_location_taluka="Nanded",
        broad_location_locality="Airport Road, Sangvi",
        citizen_provided_location="Airport Road, Sangvi, Nanded",
        duration_text="4 days",
        confidence=0.96,
        assistant_reply_localized="Samajh gaya, Airport Road, Sangvi, Nanded ki details note kar li hain. Neeche Grievance Review mein submit kar sakte hain.",
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = with_locality
        t2 = agent.extract_draft(
            IntakeDraftInput(
                raw_text="Airport Road, Sangvi",
                conversation_history=[
                    ChatTurn(role="citizen", text="nanded me he"),
                    ChatTurn(role="assistant", text=t1.assistant_reply_localized),
                ],
                turn_number=4,
                previous_extraction=t1,
            ),
            categories=catalog,
            departments=depts,
        ).extraction

    assert t2.broad_location_locality == "Airport Road, Sangvi"
    assert t2.missing_fields == []
    assert t2.ready_to_submit is True
    assert t2.draft_stage == "READY_FOR_REVIEW"


def test_ready_reply_blocks_abrupt_thank_you_and_guides_to_review() -> None:
    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="fake-groq-key", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )
    abrupt_payload = _GroqIntakePayload(
        intent_scope="CLARIFY_GRIEVANCE",
        response_style="hinglish",
        suggested_category_id="C004",
        issue_subtype="complete_water_outage",
        issue_description="Water supply completely stopped in Aamba Nagar, Sangvi BK, Budha Vihar, Nanded for 5 days.",
        broad_location_taluka="Nanded",
        broad_location_locality="Aamba Nagar, Sangvi BK, Budha Vihar",
        citizen_provided_location="Aamba Nagar, Sangvi BK, Budha Vihar, Nanded",
        duration_text="5 days",
        additional_issue_records=[
            _GroqIssueItem(
                category_id="C009",
                description="Electricity outage in the same area.",
                location="Aamba Nagar, Sangvi BK, Budha Vihar, Nanded",
            )
        ],
        confidence=0.95,
        assistant_reply_localized="The area Aamba Nagar, Sangvi BK, Budha Vihar in Nanded noted. Thank you.",
    )
    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = abrupt_payload
        out = agent.extract_draft(
            IntakeDraftInput(
                raw_text="aamba nager sangvi bk nanded budha vihar",
                conversation_history=[
                    ChatTurn(role="citizen", text="nanded me pani ke probelm he and light ki bhii"),
                    ChatTurn(role="citizen", text="suppy puri tarike see band he from 5 days"),
                ],
                turn_number=3,
            ),
            categories=catalog,
            departments=depts,
        ).extraction

    assert out.ready_to_submit is True
    assert "thank you" not in out.assistant_reply_localized.lower()
    assert "grievance review" in out.assistant_reply_localized.lower()
    assert "confirm & submit" in out.assistant_reply_localized.lower()
    assert len(out.additional_issue_records) == 1
    assert "alag ticket" in out.assistant_reply_localized.lower()
    assert "photo" in out.assistant_reply_localized.lower()


def test_marathi_roman_locality_extraction_does_not_reask_locality() -> None:
    """When the LLM extracts locality on the same turn, never reuse a stale reply that re-asks for locality."""
    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="fake-groq-key", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    turn2_payload = _GroqIntakePayload(
        intent_scope="CLARIFY_GRIEVANCE",
        response_style="marathi_roman",
        suggested_category_id="C004",
        issue_subtype="complete_water_outage",
        issue_description="Water supply problem in Biloli.",
        broad_location_taluka="Biloli",
        broad_location_locality=None,
        is_specific_locality=False,
        confidence=0.9,
        assistant_reply_localized="Nemka parisar, rasta kiwa javalcha landmark sangal ka?",
    )
    turn3_payload = _GroqIntakePayload(
        intent_scope="CLARIFY_GRIEVANCE",
        response_style="marathi_roman",
        suggested_category_id="C004",
        issue_subtype="complete_water_outage",
        issue_description="Water supply problem at Durga Nagar Main Road, Biloli.",
        broad_location_taluka="Biloli",
        broad_location_locality="Durga Nagar Main Road",
        is_specific_locality=True,
        citizen_provided_location="Durga Nagar Main Road, Biloli",
        confidence=0.92,
        assistant_reply_localized=(
            "Kripya Biloli madhil exact rasta, colony ki landmark sangal ka? "
            "Udaharanaarth, Durga Nagar Main Road."
        ),
    )

    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = turn2_payload
        t2 = agent.extract_draft(
            IntakeDraftInput(raw_text="biloli chi aahe", turn_number=2),
            categories=catalog,
            departments=depts,
        ).extraction
        assert "broad_location_locality" in t2.missing_fields

        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = turn3_payload
        t3 = agent.extract_draft(
            IntakeDraftInput(
                raw_text="durga nager main road",
                turn_number=3,
                previous_extraction=t2,
            ),
            categories=catalog,
            departments=depts,
        ).extraction

    assert t3.broad_location_locality == "Durga Nagar Main Road"
    assert t3.missing_fields == ["duration_text"]
    assert "divsanpasun" in t3.assistant_reply_localized.lower()
    assert "exact rasta" not in t3.assistant_reply_localized.lower()


@pytest.mark.parametrize(
    ("citizen_reply", "expected_duration"),
    [
        ("4", "4 days"),
        ("४", "4 days"),
        ("5 divsaaa padun", "5 days"),
    ],
)
def test_marathi_roman_duration_rescue_avoids_duplicate_question(
    citizen_reply: str,
    expected_duration: str,
) -> None:
    """Bare numbers and colloquial Marathi durations must resolve duration_text and advance to review."""
    catalog = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()
    agent = IntakeAgent(
        settings=AICoreSettings(groq_api_key="fake-groq-key", langfuse_public_key="", langfuse_secret_key=""),
        langfuse=LangfuseManager(AICoreSettings()),
    )

    prev_payload = _GroqIntakePayload(
        intent_scope="CLARIFY_GRIEVANCE",
        response_style="marathi_roman",
        suggested_category_id="C004",
        issue_subtype="complete_water_outage",
        issue_description="Water supply problem at Durga Nagar Main Road, Biloli.",
        broad_location_taluka="Biloli",
        broad_location_locality="Durga Nagar Main Road",
        is_specific_locality=True,
        citizen_provided_location="Durga Nagar Main Road, Biloli",
        confidence=0.92,
        assistant_reply_localized="Hi samasya kiti divsanpasun chalu ahe?",
    )
    dropped_duration_payload = prev_payload.model_copy(
        update={
            "duration_text": None,
            "is_concrete_duration": False,
            "assistant_reply_localized": "Hi samasya kiti divsanpasun chalu ahe?",
        }
    )

    with patch("langchain_groq.ChatGroq") as mock_groq:
        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = prev_payload
        t_prev = agent.extract_draft(
            IntakeDraftInput(raw_text="yes new bus stand biloli", turn_number=4),
            categories=catalog,
            departments=depts,
        ).extraction
        assert t_prev.missing_fields == ["duration_text"]

        mock_groq.return_value.with_structured_output.return_value.invoke.return_value = dropped_duration_payload
        t_next = agent.extract_draft(
            IntakeDraftInput(
                raw_text=citizen_reply,
                conversation_history=[
                    ChatTurn(role="citizen", text="mazya area madhe na wahter chii khup probelm aahe"),
                    ChatTurn(role="citizen", text="biloli chi aahe"),
                    ChatTurn(role="citizen", text="durga nager main road"),
                    ChatTurn(role="citizen", text="yes new bus stand biloli"),
                ],
                turn_number=5,
                previous_extraction=t_prev,
            ),
            categories=catalog,
            departments=depts,
        ).extraction

    assert t_next.duration_text == expected_duration
    assert t_next.missing_fields == []
    assert t_next.ready_to_submit is True
    assert t_next.draft_stage == "READY_FOR_REVIEW"
    assert "grievance review" in t_next.assistant_reply_localized.lower()
