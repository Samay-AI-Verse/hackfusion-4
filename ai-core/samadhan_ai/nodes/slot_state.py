"""Authoritative Conversation Slot State Machine and Dynamic Geography Validator."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from samadhan_ai.contracts import (
    CategoryPolicyRecord,
    DepartmentRecord,
    ExtractedIssueItem,
    IntakeExtraction,
    ResponseStyle,
)

# Fallback talukas ONLY used if caller omits DepartmentDirectoryPort completely
_DEFAULT_FALLBACK_TALUKAS: tuple[str, ...] = (
    "Nanded",
    "Ardhapur",
    "Bhokar",
    "Mudkhed",
    "Loha",
    "Kandhar",
    "Kinwat",
    "Mahur",
    "Hadgaon",
    "Himayatnagar",
    "Degloor",
    "Biloli",
    "Dharmabad",
    "Naigaon",
    "Umri",
    "Mukhed",
)

_DURATION_ONLY_RE = re.compile(
    r"^(?:for|from|since|past|last|about|around)?\s*\d+\s*"
    r"(?:day|days|din|dino|week|weeks|month|months|year|years|hour|hours|hafte|mahine|तास|दिवस|आठवडे|महिने|दिन|सप्ताह|महीने)$",
    re.IGNORECASE,
)

_SAFETY_OR_UNMATCHED_CATS = {"C010", "C017", "C018", "C026", "C027", "C028", "C030"}


@dataclass
class AuthoritativeSlotState:
    issue_confirmed: bool = False
    confirmed_category_id: str | None = None
    confirmed_category_label: str | None = None
    confirmed_subcategory: str | None = None
    confirmed_issue_subtype: str | None = None
    confirmed_summary: str | None = None

    location_confirmed: bool = False
    confirmed_district: str | None = None
    confirmed_taluka: str | None = None
    confirmed_locality: str | None = None
    confirmed_citizen_location: str | None = None

    duration_confirmed: bool = False
    confirmed_duration: str | None = None

    affected_scope_confirmed: bool = False
    confirmed_affected_scope: str | None = None
    confirmed_households: str | None = None
    nearby_landmark: str | None = None
    evidence_status: str = "not_checked"

    additional_issue_records: list[ExtractedIssueItem] = field(default_factory=list)
    confirmed_response_style: ResponseStyle | None = None
    missing_required_now: list[str] = field(default_factory=list)
    ready_to_submit: bool = False
    draft_stage: str = "COLLECTING"


def build_valid_talukas(departments: list[DepartmentRecord] | None) -> list[str]:
    """Collect unique jurisdiction talukas dynamically from DepartmentDirectoryPort."""
    seen: dict[str, str] = {}
    for dept in departments or []:
        for tal in dept.jurisdiction_talukas:
            clean = tal.strip()
            if clean and clean.lower() not in seen:
                seen[clean.lower()] = clean
    if seen:
        return list(seen.values())
    return list(_DEFAULT_FALLBACK_TALUKAS)


def normalize_valid_taluka(
    raw_taluka: str | None,
    valid_talukas: list[str],
) -> tuple[str | None, bool]:
    """Validate candidate taluka against active department jurisdictions.

    Returns (canonical_taluka_or_none, is_verified).
    """
    if not raw_taluka:
        return None, False
    cleaned = raw_taluka.strip()
    if not cleaned:
        return None, False
    if cleaned.lower() in {"unspecified", "unknown", "not specified", "n/a", "none"}:
        return "Unspecified", False

    # Strip accidental "taluka" suffix added by models while preserving canonical casing
    stripped = re.sub(r"\s+taluka$", "", cleaned, flags=re.IGNORECASE).strip()
    lookup = {t.lower(): t for t in valid_talukas}
    if stripped.lower() in lookup:
        return lookup[stripped.lower()], True

    # Check if any valid taluka is a whole-word component inside raw_taluka (e.g. "Bhokar, Nanded")
    for low_t, canon_t in lookup.items():
        if re.search(rf"\b{re.escape(low_t)}\b", stripped.lower()):
            return canon_t, True
    return stripped, False


def is_duration_noise(val: str | None) -> bool:
    if not val:
        return False
    return bool(_DURATION_ONLY_RE.fullmatch(val.strip()))


_LOCALITY_FILLER_TOKENS = {
    "in", "at", "on", "of", "the", "my", "our", "near", "from", "this", "area",
    "locality", "location", "place", "city", "town", "village", "district",
    "taluka", "tahsil", "tehsil", "street", "road", "lane", "gali", "galli",
    "mohalla", "ward", "colony", "unspecified", "unknown", "none", "null", "na",
    "me", "mein", "hai", "he", "hi", "ho", "ka", "ki", "ke", "se", "see",
    "hamri", "hamree", "hamari", "hamara", "humara", "meri", "mere", "apni", "apne",
    "madhe", "madhye", "ahe", "aahe", "majhya", "mazya", "bhi",
    "में", "है", "से", "का", "की", "के", "जिल्हा", "तालुका", "शहर", "परिसर", "गल्ली", "गली",
    "मोहल्ला", "इलाका", "एरिया", "क्षेत्र", "भाग", "मध्ये", "आहे",
}


def sanitize_locality(
    raw_locality: str | None,
    taluka: str | None = None,
    valid_talukas: list[str] | None = None,
) -> str | None:
    """Reject duration strings, taluka-only echoes, and generic phrases like 'nanded me he' or 'hamri gali'."""
    if not raw_locality:
        return None
    cleaned = raw_locality.strip(" ,.-")
    if not cleaned or is_duration_noise(cleaned):
        return None
    low = cleaned.lower()
    if low in {"unspecified", "unknown", "not specified", "not provided", "n/a", "na", "none", "null"}:
        return None
    if re.search(r"\d", cleaned):
        return cleaned

    taluka_tokens: set[str] = set()
    if taluka and taluka != "Unspecified":
        taluka_tokens.update(re.findall(r"[a-z0-9\u0900-\u097f]+", taluka.lower()))
    for t in valid_talukas or []:
        taluka_tokens.update(re.findall(r"[a-z0-9\u0900-\u097f]+", t.lower()))

    tokens = re.findall(r"[a-z0-9\u0900-\u097f]+", low)
    if not tokens:
        return None
    meaningful = [
        tok for tok in tokens
        if tok not in _LOCALITY_FILLER_TOKENS and tok not in taluka_tokens
    ]
    if not meaningful:
        return None
    return cleaned


_CONCRETE_RELATIVE_DURATIONS = (
    "yesterday", "today", "tonight", "morning", "evening", "last night",
    "kal", "aaj", "subah", "raat", "parso",
    "काल", "आज", "सकाळ", "रात्री", "परवा", "कल", "सुबह", "रात",
)


def is_vague_duration(val: str | None) -> bool:
    """Return True when duration has no number and no concrete relative day anchor (e.g. 'many days', 'bhto din')."""
    if not val:
        return False
    cleaned = val.strip().lower()
    if not cleaned:
        return False
    if re.search(r"\d", cleaned):
        return False
    if any(anchor in cleaned or anchor in val for anchor in _CONCRETE_RELATIVE_DURATIONS):
        return False
    return True


def compute_missing_required(
    *,
    category_id: str,
    taluka: str | None,
    taluka_verified: bool,
    locality: str | None,
    duration_text: str | None,
    combined_text: str,
    unmatched_flag: bool,
    skipped_optional: bool = False,
    category_obj: CategoryPolicyRecord | None = None,
    issue_subtype: str | None = None,
) -> list[str]:
    missing: list[str] = []
    if len(combined_text.strip()) < 10 or (category_id == "C028" and unmatched_flag):
        missing.append("detailed_description")

    # Water Supply (C004) needs subtype clarification (complete outage vs irregular vs low pressure)
    if category_id == "C004" and not issue_subtype and not skipped_optional:
        missing.append("issue_subtype")

    if not taluka or taluka == "Unspecified" or not taluka_verified:
        missing.append("broad_location_taluka")

    # Require locality/area granularity for routine place-specific civic issues
    need_locality = (
        bool(taluka)
        and taluka != "Unspecified"
        and taluka_verified
        and not sanitize_locality(locality, taluka=taluka)
        and not skipped_optional
        and not (category_obj and category_obj.sensitive)
        and category_id not in _SAFETY_OR_UNMATCHED_CATS
    )
    if need_locality:
        missing.append("broad_location_locality")

    need_duration = (
        (category_id not in _SAFETY_OR_UNMATCHED_CATS)
        and not (category_obj and category_obj.sensitive)
        and (not duration_text or is_vague_duration(duration_text))
        and not skipped_optional
        and not missing
    )
    if need_duration:
        missing.append("duration_text")

    return missing


def state_from_previous(
    prev: IntakeExtraction | None,
    categories: list[CategoryPolicyRecord],
    valid_talukas: list[str],
) -> AuthoritativeSlotState:
    if prev is None:
        return AuthoritativeSlotState()

    cat_map = {c.category_id: c for c in categories if c.is_active}
    cat = cat_map.get(prev.suggested_category_id)
    tal_canon, tal_ok = normalize_valid_taluka(prev.broad_location_taluka, valid_talukas)
    loc = sanitize_locality(prev.broad_location_locality, taluka=tal_canon, valid_talukas=valid_talukas)
    cit_loc = None if is_duration_noise(prev.citizen_provided_location) else prev.citizen_provided_location

    issue_ok = bool(cat and prev.suggested_category_id != "C028" and not prev.unmatched_category_flag)
    loc_ok = bool(tal_canon and tal_ok and (loc or (cat and cat.sensitive)))

    clean_duration = None if is_vague_duration(prev.duration_text) else prev.duration_text
    missing = compute_missing_required(
        category_id=prev.suggested_category_id,
        taluka=tal_canon,
        taluka_verified=tal_ok,
        locality=loc,
        duration_text=clean_duration,
        combined_text=prev.original_text,
        unmatched_flag=prev.unmatched_category_flag,
        category_obj=cat,
        issue_subtype=prev.issue_subtype,
    )

    return AuthoritativeSlotState(
        issue_confirmed=issue_ok,
        confirmed_category_id=cat.category_id if cat else None,
        confirmed_category_label=f"{cat.category} -> {cat.subcategory}" if cat else None,
        confirmed_subcategory=cat.subcategory if cat else prev.suggested_subcategory,
        confirmed_issue_subtype=prev.issue_subtype,
        confirmed_summary=prev.problem_understanding_summary or prev.ai_summary or None,
        location_confirmed=loc_ok,
        confirmed_district=prev.broad_location_district,
        confirmed_taluka=tal_canon,
        confirmed_locality=loc,
        confirmed_citizen_location=cit_loc,
        duration_confirmed=bool(clean_duration),
        confirmed_duration=clean_duration,
        affected_scope_confirmed=bool(prev.affected_scope or prev.affected_households),
        confirmed_affected_scope=prev.affected_scope,
        confirmed_households=prev.affected_households,
        nearby_landmark=prev.nearby_landmark,
        evidence_status=prev.evidence_status,
        additional_issue_records=list(prev.additional_issue_records or []),
        confirmed_response_style=prev.response_style,
        missing_required_now=missing,
        ready_to_submit=prev.ready_to_submit,
        draft_stage=prev.draft_stage,
    )


def format_slot_checklist(state: AuthoritativeSlotState) -> str:
    """Render an unambiguous <slot_checklist> block instructing the LLM what NOT to re-ask."""
    if not state.confirmed_category_id and not state.confirmed_taluka and not state.confirmed_duration:
        return (
            "<slot_checklist>\n"
            "issue_confirmed: false\n"
            "location_confirmed: false\n"
            "duration_confirmed: false\n"
            "ready_to_submit: false\n"
            "instruction: New conversation. Understand the citizen's issue, extract all explicitly stated fields, and ask ONE concise question for the highest-priority missing detail.\n"
            "</slot_checklist>"
        )

    locked_notes: list[str] = []
    if state.issue_confirmed:
        locked_notes.append(f"DO NOT re-ask issue/category ({state.confirmed_category_label}; subtype={state.confirmed_issue_subtype or 'general'}).")
    if state.location_confirmed:
        locked_notes.append(f"DO NOT re-ask taluka or locality ({state.confirmed_citizen_location or state.confirmed_locality}, {state.confirmed_taluka}).")
    elif state.confirmed_taluka and state.confirmed_taluka != "Unspecified":
        locked_notes.append(f"DO NOT re-ask taluka ({state.confirmed_taluka}); only ask for exact street/colony/area inside {state.confirmed_taluka}.")
    if state.duration_confirmed:
        locked_notes.append(f"DO NOT re-ask duration ({state.confirmed_duration}).")
    if state.affected_scope_confirmed:
        locked_notes.append(f"DO NOT re-ask affected scope ({state.confirmed_affected_scope or state.confirmed_households}).")
    if state.evidence_status != "not_checked":
        locked_notes.append(f"DO NOT re-ask for photo (evidence_status={state.evidence_status}).")

    next_focus = state.missing_required_now[0] if state.missing_required_now else "none (draft is ready for citizen review)"
    lines = [
        "<slot_checklist>",
        f"issue_confirmed: {str(state.issue_confirmed).lower()}",
        f"confirmed_category_id: {state.confirmed_category_id or 'null'}",
        f"confirmed_category: {state.confirmed_category_label or 'null'}",
        f"confirmed_issue_subtype: {state.confirmed_issue_subtype or 'null'}",
        f"location_confirmed: {str(state.location_confirmed).lower()}",
        f"confirmed_taluka: {state.confirmed_taluka or 'null'}",
        f"confirmed_locality: {state.confirmed_locality or 'null'}",
        f"confirmed_citizen_location: {state.confirmed_citizen_location or 'null'}",
        f"duration_confirmed: {str(state.duration_confirmed).lower()}",
        f"confirmed_duration: {state.confirmed_duration or 'null'}",
        f"affected_scope_confirmed: {str(state.affected_scope_confirmed).lower()}",
        f"confirmed_affected_scope: {state.confirmed_affected_scope or 'null'}",
        f"evidence_status: {state.evidence_status}",
        f"missing_required_now: {state.missing_required_now}",
        f"next_question_focus: {next_focus}",
        f"locked_response_style: {state.confirmed_response_style or 'auto'}",
        f"ready_to_submit: {str(state.ready_to_submit).lower()}",
        f"draft_stage: {state.draft_stage}",
        "locked_slot_rules:",
        *[f"  - {note}" for note in locked_notes],
        "</slot_checklist>",
    ]
    return "\n".join(lines)
