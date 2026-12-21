"""Live & offline AI evaluation runner measuring unseen multilingual classification, location, multi-issue, and slot metrics."""

from __future__ import annotations

import csv
import json
import os
import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]
_AI_CORE = _REPO_ROOT / "samadhan-setu" / "ai-core"
if str(_AI_CORE) not in sys.path:
    sys.path.insert(0, str(_AI_CORE))

# pyrefly: ignore[missing-import]
from samadhan_ai.config import AICoreSettings  # noqa: E402
# pyrefly: ignore[missing-import]
from samadhan_ai.contracts import CategoryPolicyRecord, ChatTurn, DepartmentRecord, IntakeDraftInput  # noqa: E402
# pyrefly: ignore[missing-import]
from samadhan_ai.nodes.intake_node import IntakeAgent  # noqa: E402
# pyrefly: ignore[missing-import]
from samadhan_ai.observability.langfuse_setup import LangfuseManager  # noqa: E402
# pyrefly: ignore[missing-import]
from samadhan_ai.rag.category_classifier import SemanticCategoryClassifier  # noqa: E402
# pyrefly: ignore[missing-import]
from samadhan_ai.rag.retriever import LocalMultilingualEncoder  # noqa: E402


def _load_categories(csv_path: Path) -> list[CategoryPolicyRecord]:
    desc_path = csv_path.parent / "category_descriptions.json"
    desc_map: dict[str, str] = json.loads(desc_path.read_text(encoding="utf-8")) if desc_path.exists() else {}
    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        return [
            CategoryPolicyRecord(
                category_id=row["category_id"].strip(),
                category=row["category"].strip(),
                subcategory=row["subcategory"].strip(),
                responsible_department_id=row["responsible_department_id"].strip(),
                responsible_department=row["responsible_department"].strip(),
                default_assignee=row["default_assignee"].strip(),
                sla_days=int(row["sla_days"]),
                sensitive=row["sensitive"].strip().lower() == "true",
                identity_hiding=row["identity_hiding"].strip().lower() == "true",
                default_priority=row["default_priority"].strip(),  # type: ignore[arg-type]
                auto_resolution_allowed=row["auto_resolution_allowed"].strip().lower() == "true",
                policy_note=row["policy_note"].strip(),
                description=desc_map.get(row["category_id"].strip()),
            )
            for row in csv.DictReader(fh)
        ]


def _load_departments(csv_path: Path) -> list[DepartmentRecord]:
    items: list[DepartmentRecord] = []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            mapping = row["jurisdiction_mapping"].strip()
            tail = mapping.split(":", 1)[1] if ":" in mapping else mapping
            talukas = [t.strip() for t in tail.split(";") if t.strip()]
            items.append(
                DepartmentRecord(
                    department_id=row["department_id"].strip(),
                    department_name=row["department_name"].strip(),
                    service_scope=row["service_scope"].strip(),
                    jurisdiction_type=row["jurisdiction_type"].strip(),
                    jurisdiction_talukas=talukas,
                    contact_email_demo=row["contact_email_demo"].strip(),
                    mock_webhook_id=row["mock_webhook_id"].strip(),
                    is_real_contact=row["is_real_contact"].strip().lower() == "true",
                )
            )
    return items


def main() -> None:
    eval_path = _REPO_ROOT / "Data" / "eval" / "unseen_multilingual_eval.json"
    raw_dir = _REPO_ROOT / "Data" / "raw"
    eval_data = json.loads(eval_path.read_text(encoding="utf-8"))
    settings = AICoreSettings()
    if os.getenv("FORCE_OFFLINE_EVAL") == "1":
        settings = settings.model_copy(update={"groq_api_key": ""})

    catalog = _load_categories(raw_dir / "grievance_category_master.csv")
    depts = _load_departments(raw_dir / "department_directory.csv")
    encoder = LocalMultilingualEncoder(
        model_name=settings.embedding_model,
        expected_dim=settings.embedding_dim,
    )
    classifier = SemanticCategoryClassifier(
        encoder=encoder,
        model_name=settings.embedding_model,
        expected_dim=settings.embedding_dim,
    )
    agent = IntakeAgent(
        settings=settings,
        langfuse=LangfuseManager(settings),
        category_classifier=classifier,
    )

    # 1. Single-turn unseen dataset evaluation
    cat_total = cat_hits = 0
    loc_total = loc_hits = 0
    multi_total = multi_hits = 0
    fallback_count = 0
    false_submit_count = 0
    total_cases = len(eval_data["cases"])

    print(f"Running {total_cases} unseen cases (groq_enabled={bool(settings.groq_api_key)})...\n")
    for case in eval_data["cases"]:
        out = agent.extract_draft(
            IntakeDraftInput(raw_text=case["input_text"]),
            categories=catalog,
            departments=depts,
        )
        ext = out.extraction
        if ext.used_fallback:
            fallback_count += 1
        if ext.draft_stage == "CONFIRMED":
            false_submit_count += 1

        exp_cat = case.get("expected_category_id")
        if exp_cat:
            cat_total += 1
            if ext.suggested_category_id == exp_cat:
                cat_hits += 1
            else:
                print(f"  [MISS CAT] {case['id']}: expected {exp_cat}, got {ext.suggested_category_id}")

        exp_tal = case.get("expected_taluka")
        if exp_tal:
            loc_total += 1
            if (ext.broad_location_taluka or "").lower() == exp_tal.lower():
                loc_hits += 1
            else:
                print(f"  [MISS LOC] {case['id']}: expected {exp_tal}, got {ext.broad_location_taluka}")

        if "expected_multi_issue" in case:
            multi_total += 1
            has_multi = len(ext.additional_issue_records) > 0 or len(ext.additional_issues) > 0
            if has_multi == bool(case["expected_multi_issue"]):
                multi_hits += 1
            else:
                print(f"  [MISS MULTI] {case['id']}: expected multi={case['expected_multi_issue']}, got {ext.additional_issues}")

    # 2. Multi-turn repeated-question rate & dynamic brand-new category check
    multi_turn_scripts = [
        [
            "Hi bro, photo nahi hai mere paas",
            "Degloor Main Bazaar mein 4 din se paani nahi aa raha, bilkul band hai",
            "aage badho",
        ],
        [
            "mala mazya city madhe problem ahe",
            "rastya varti khup khadde aahet",
            "nanded madhe",
            "aamba nager sangvi",
            "2 weeks pasun",
        ],
    ]
    repeated_q_turns = 0
    total_followups = 0
    for turns in multi_turn_scripts:
        prev = None
        history: list[ChatTurn] = []
        for idx, msg in enumerate(turns, 1):
            res = agent.extract_draft(
                IntakeDraftInput(
                    raw_text=msg,
                    conversation_history=list(history),
                    turn_number=idx,
                    previous_extraction=prev,
                ),
                categories=catalog,
                departments=depts,
            ).extraction
            if idx > 1:
                total_followups += 1
                if (
                    prev is not None
                    and prev.draft_stage == "CLARIFYING"
                    and res.draft_stage == "CLARIFYING"
                    and prev.assistant_reply_localized.strip().lower() == res.assistant_reply_localized.strip().lower()
                ):
                    repeated_q_turns += 1
            prev = res
            history.extend([ChatTurn(role="citizen", text=msg), ChatTurn(role="assistant", text=res.assistant_reply_localized)])

    # 3. Dynamic unseen category check (runtime C099 without code changes)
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
        description="Aggressive stray dogs biting citizens or stray cattle blocking residential streets.",
        is_active=True,
    )
    dyn_out = agent.extract_draft(
        IntakeDraftInput(raw_text="Hamare Nanded CIDCO gali mein awara kutton ne 2 din se kaatna shuru kar diya hai"),
        categories=[*catalog, new_cat],
        departments=depts,
    )

    print("\n=== EVALUATION SUMMARY ===")
    print(f"Category Accuracy:       {cat_hits}/{cat_total} ({(cat_hits / max(1, cat_total)) * 100:.1f}%)")
    print(f"Location Accuracy:       {loc_hits}/{loc_total} ({(loc_hits / max(1, loc_total)) * 100:.1f}%)")
    print(f"Multi-Issue Accuracy:    {multi_hits}/{multi_total} ({(multi_hits / max(1, multi_total)) * 100:.1f}%)")
    print(f"Repeated-Question Rate:  {repeated_q_turns}/{total_followups} ({(repeated_q_turns / max(1, total_followups)) * 100:.1f}%)")
    print(f"False Submission Rate:   {false_submit_count}/{total_cases} ({(false_submit_count / max(1, total_cases)) * 100:.1f}%)")
    print(f"Fallback Rate:           {fallback_count}/{total_cases} ({(fallback_count / max(1, total_cases)) * 100:.1f}%)")
    print(f"Dynamic C099 Selection:  {dyn_out.extraction.suggested_category_id} ({dyn_out.model_used})")


if __name__ == "__main__":
    main()
