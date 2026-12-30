"""Dedicated executive case summary generator for Admin, Department, and Officer portals."""

from __future__ import annotations

import logging
import re
from typing import Any

from samadhan_ai.config import AICoreSettings
from samadhan_ai.observability.pii_redactor import redact_pii_text

logger = logging.getLogger(__name__)

_GREETING_NOISE_RE = re.compile(
    r"^(?:hello|hi|hey|namaste|namaskar|hii+|buddy|bro|sir|madam|what'?s\s+up)[^.?!\n]*[.?!\n]?\s*",
    re.IGNORECASE,
)

_BOILERPLATE_SUMMARY_RE = re.compile(
    r"^(?:a citizen has reported a grievance regarding|key details indicate:|this case falls under|it has been routed to)",
    re.IGNORECASE,
)

_LANG_INSTRUCTIONS: dict[str, tuple[str, str]] = {
    "en": ("English", "crisp, formal English"),
    "hi": ("Hindi", "100% pure, formal Hindi in Devanagari script (हिंदी)"),
    "mr": ("Marathi", "100% pure, formal Marathi in Devanagari script (मराठी)"),
}

_PRIORITY_LABELS: dict[str, dict[str, str]] = {
    "hi": {"LOW": "निम्न", "MEDIUM": "मध्यम", "HIGH": "उच्च", "CRITICAL": "अति-गंभीर"},
    "mr": {"LOW": "कमी", "MEDIUM": "मध्यम", "HIGH": "उच्च", "CRITICAL": "अति-गंभीर"},
}

_DEPT_LABELS: dict[str, dict[str, str]] = {
    "hi": {
        "public works": "लोक निर्माण विभाग",
        "water supply": "जल आपूर्ति विभाग",
        "electricity": "विद्युत वितरण विभाग",
        "sanitation": "स्वच्छता विभाग",
        "health": "स्वास्थ्य विभाग",
        "police": "पुलिस विभाग",
        "revenue": "राजस्व विभाग",
        "education": "शिक्षा विभाग",
        "women": "महिला एवं बाल कल्याण विभाग",
        "transport": "परिवहन विभाग",
        "municipal": "नगर पालिका प्रशासन",
        "agriculture": "कृषि विभाग",
    },
    "mr": {
        "public works": "सार्वजनिक बांधकाम विभाग",
        "water supply": "पाणीपुरवठा विभाग",
        "electricity": "वीज वितरण विभाग",
        "sanitation": "स्वच्छता विभाग",
        "health": "आरोग्य विभाग",
        "police": "पोलीस विभाग",
        "revenue": "महसूल विभाग",
        "education": "शिक्षण विभाग",
        "women": "महिला व बाल कल्याण विभाग",
        "transport": "परिवहन विभाग",
        "municipal": "महानगरपालिका प्रशासन",
        "agriculture": "कृषी विभाग",
    },
}

_CATEGORY_LABELS: dict[str, dict[str, str]] = {
    "hi": {
        "water supply": "जल आपूर्ति",
        "irregular water supply": "अनियमित जल आपूर्ति",
        "roads": "सड़क एवं बुनियादी ढांचा",
        "potholes": "गड्ढे / क्षतिग्रस्त सड़कें",
        "street lighting": "स्ट्रीट लाइट एवं बिजली",
        "streetlight": "स्ट्रीट लाइट बंद होना",
        "drainage": "नाली जाम / जल निकासी",
        "blocked drainage": "बंद नाली की समस्या",
        "sanitation": "स्वच्छता एवं कचरा",
        "garbage": "कचरा प्रबंधन",
        "health": "सार्वजनिक स्वास्थ्य",
        "safety": "सुरक्षा एवं संरक्षण",
    },
    "mr": {
        "water supply": "पाणीपुरवठा",
        "irregular water supply": "अनियमित पाणीपुरवठा",
        "roads": "रस्ते व पायाभूत सुविधा",
        "potholes": "खड्डे / खराब रस्ते",
        "street lighting": "पथदिवे व वीज",
        "streetlight": "पथदिवे बंद असणे",
        "drainage": "नाली तुंबणे / सांडपाणी",
        "blocked drainage": "तुंबलेल्या नालीची समस्या",
        "sanitation": "स्वच्छता व कचरा",
        "garbage": "कचरा व्यवस्थापन",
        "health": "सार्वजनिक आरोग्य",
        "safety": "सुरक्षा व संरक्षण",
    },
}


def _clean_text_for_summary(raw: str) -> str:
    txt = (raw or "").strip()
    if not txt:
        return ""
    lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
    cleaned = " ".join(lines)
    for _ in range(3):
        next_c = _GREETING_NOISE_RE.sub("", cleaned).strip()
        if next_c == cleaned:
            break
        cleaned = next_c
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _translate_by_keyword(raw: str, lang: str, table: dict[str, dict[str, str]]) -> str:
    if lang not in table or not raw:
        return raw
    low = raw.lower()
    for key, val in table[lang].items():
        if key in low:
            return val
    return raw


def _localize_priority(priority: str, lang: str) -> str:
    key = (priority or "MEDIUM").strip().upper()
    if lang in _PRIORITY_LABELS:
        return _PRIORITY_LABELS[lang].get(key, key)
    return key


def _devanagari_ratio(text: str) -> float:
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return 0.0
    dev = sum(1 for ch in letters if "\u0900" <= ch <= "\u097F")
    return dev / len(letters)


def _extract_clean_subject(
    *,
    current_summary: str | None,
    category_name: str,
    normalized_text_en: str | None,
    complaint_text: str,
) -> str:
    """Never reuse a full boilerplate paragraph as the short subject."""
    cur = (current_summary or "").strip().rstrip(" .")
    if cur and len(cur) < 120 and not _BOILERPLATE_SUMMARY_RE.match(cur):
        return cur
    if category_name:
        parts = [p.strip() for p in re.split(r"[—–-]", category_name) if p.strip()]
        if parts:
            return parts[-1]
    cleaned = _clean_text_for_summary(normalized_text_en or complaint_text)
    if cleaned:
        return cleaned[:160].rstrip(" ,.;:")
    return "a civic issue"


def _build_deterministic_summary(
    *,
    complaint_text: str,
    normalized_text_en: str | None,
    current_summary: str | None,
    taluka: str,
    locality: str,
    department_name: str,
    category_name: str,
    priority: str,
    identity_hiding: bool,
    language: str = "en",
) -> str:
    """Clean, natural 3-sentence fallback in pure EN, HI, or MR (no mixed-language blobs)."""
    subject_en = _extract_clean_subject(
        current_summary=current_summary,
        category_name=category_name,
        normalized_text_en=normalized_text_en,
        complaint_text=complaint_text,
    )

    place_parts = []
    if not identity_hiding and locality and locality.lower() not in {"protected locality", "unknown", ""}:
        place_parts.append(locality.strip())
    if taluka and taluka.strip():
        place_parts.append(taluka.strip())
    place_str = ", ".join(place_parts) if place_parts else ""

    issue_lower = subject_en.lower()
    taluka_in_issue = bool(taluka and taluka.strip().lower() in issue_lower)
    loc_in_issue = bool(locality and locality.strip().lower() in issue_lower)
    has_place_in_issue = taluka_in_issue or loc_in_issue

    if language == "hi":
        dept_hi = _translate_by_keyword(department_name, "hi", _DEPT_LABELS)
        cat_hi = _translate_by_keyword(subject_en, "hi", _CATEGORY_LABELS)
        prio_hi = _localize_priority(priority, "hi")
        loc_clause = f" ({place_str})" if (place_str and not has_place_in_issue) else ""
        # Use translated category label if matched; avoid dumping raw English boilerplate sentence
        issue_hi = cat_hi if _devanagari_ratio(cat_hi) >= 0.4 else _translate_by_keyword(category_name, "hi", _CATEGORY_LABELS)
        if _devanagari_ratio(issue_hi) < 0.4:
            issue_hi = "नागरिक समस्या"
        return (
            f"नागरिक द्वारा{loc_clause} {issue_hi} से संबंधित शिकायत दर्ज की गई है। "
            f"इस मामले की प्राथमिकता {prio_hi} निर्धारित की गई है। "
            f"जांच और समय पर समाधान के लिए इसे {dept_hi} को अग्रेषित किया गया है।"
        )

    if language == "mr":
        dept_mr = _translate_by_keyword(department_name, "mr", _DEPT_LABELS)
        cat_mr = _translate_by_keyword(subject_en, "mr", _CATEGORY_LABELS)
        prio_mr = _localize_priority(priority, "mr")
        loc_clause = f" ({place_str})" if (place_str and not has_place_in_issue) else ""
        issue_mr = cat_mr if _devanagari_ratio(cat_mr) >= 0.4 else _translate_by_keyword(category_name, "mr", _CATEGORY_LABELS)
        if _devanagari_ratio(issue_mr) < 0.4:
            issue_mr = "नागरी समस्या"
        return (
            f"नागरिकाकडून{loc_clause} {issue_mr} याबाबत तक्रार नोंदवण्यात आली आहे. "
            f"या प्रकरणाची प्राधान्यता {prio_mr} निश्चित करण्यात आली आहे. "
            f"तपासणी आणि वेळेत निवारणासाठी हे प्रकरण {dept_mr} कडे पाठवण्यात आले आहे."
        )

    location_clause = "" if (has_place_in_issue or not place_str) else f" in {place_str}"
    cleaned_body = _clean_text_for_summary(normalized_text_en or complaint_text)
    s1 = f"A citizen has reported a grievance regarding {subject_en}{location_clause}."
    if (
        cleaned_body
        and cleaned_body.lower() not in issue_lower
        and not _BOILERPLATE_SUMMARY_RE.match(cleaned_body)
    ):
        excerpt = cleaned_body[:200].rstrip(" ,.;:")
        s2 = f"Reported details indicate: {excerpt}."
    else:
        s2 = f"This case falls under {category_name or 'general public grievances'} and is prioritized as {priority or 'MEDIUM'}."
    s3 = f"It has been routed to the {department_name or 'concerned department'} for verification and timely resolution."
    return f"{s1} {s2} {s3}"


def generate_executive_case_summary(
    settings: AICoreSettings,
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
    """Generate a formal 3-4 sentence executive summary in pure EN, HI, or MR.

    Returns ``(summary_text, model_used)``.
    """
    lang_code = (language or "en").strip().lower()
    if lang_code not in _LANG_INSTRUCTIONS:
        lang_code = "en"
    lang_name, lang_style = _LANG_INSTRUCTIONS[lang_code]

    # Never feed an old English boilerplate paragraph as the citizen's raw message
    raw_source = (normalized_text_en or complaint_text or "").strip()
    safe_source = redact_pii_text(raw_source, sensitive_case=identity_hiding)
    safe_locality = "Protected Locality" if identity_hiding else (locality or "").strip()
    clean_subject = _extract_clean_subject(
        current_summary=current_summary,
        category_name=category_name,
        normalized_text_en=normalized_text_en,
        complaint_text=safe_source,
    )

    if not settings.groq_api_key:
        summary = _build_deterministic_summary(
            complaint_text=safe_source,
            normalized_text_en=normalized_text_en,
            current_summary=clean_subject,
            taluka=taluka,
            locality=safe_locality,
            department_name=department_name,
            category_name=category_name,
            priority=priority,
            identity_hiding=identity_hiding,
            language=lang_code,
        )
        return summary, "deterministic-summary-fallback"

    try:
        from langchain_groq import ChatGroq

        llm = ChatGroq(
            api_key=settings.groq_api_key,
            model=settings.groq_llm_model,
            temperature=0.15,
            max_tokens=320,
        )

        system_prompt = (
            "You are a senior Indian government grievance analyst writing an executive case brief "
            "for a District Collector / Admin and Department Officer.\n"
            f"Write a clear, formal, factual summary in EXACTLY 3 to 4 sentences (45 to 85 words) in {lang_style}.\n"
            "STRICT RULES:\n"
            f"- The ENTIRE output MUST be written in pure {lang_name}. "
            + (
                "Use Devanagari script ONLY. Translate department names, category names, priority words, "
                "and every single sentence into natural formal Hindi/Marathi. Do NOT mix English sentences.\n"
                if lang_code in {"hi", "mr"}
                else "\n"
            )
            + "- Explain the ACTUAL civic/public problem clearly in plain professional language.\n"
            "- Mention the location (taluka/locality), duration, affected people, or specific details "
            "ONLY if present in the input. Do NOT repeat the location twice.\n"
            "- Ignore casual chat greetings or filler (e.g., 'hello buddy', 'what's up', 'bro').\n"
            "- End with a concise sentence stating the recommended departmental verification/action.\n"
            "- If confidential/protected, NEVER reveal names, phone numbers, or exact addresses.\n"
            "- Output ONLY the paragraph text. No bullet points, no markdown, no labels."
        )

        user_prompt = (
            f"Target Output Language: {lang_name}\n"
            f"Department: {department_name or 'Concerned Department'}\n"
            f"Category: {category_name or 'Civic Grievance'}\n"
            f"Issue Title: {clean_subject}\n"
            f"Taluka: {taluka or 'Unknown'}\n"
            f"Locality: {safe_locality or 'Not specified'}\n"
            f"Priority: {priority or 'MEDIUM'}\n"
            f"Status: {status or 'Open'}\n"
            f"Confidential Case: {'Yes' if identity_hiding else 'No'}\n\n"
            f"Citizen Submission:\n{safe_source[:2500]}"
        )

        for attempt in range(2):
            response: Any = llm.invoke(
                [
                    ("system", system_prompt),
                    ("human", user_prompt),
                ]
            )
            content = getattr(response, "content", "")
            if isinstance(content, list):
                content = " ".join(str(part) for part in content)
            summary = re.sub(r"\s+", " ", str(content or "")).strip().strip('"')

            if len(summary) < 30:
                continue

            if lang_code in {"hi", "mr"} and _devanagari_ratio(summary) < 0.45:
                # Strict retry forcing pure Devanagari script
                if attempt == 0:
                    user_prompt = (
                        f"Translate this government grievance brief strictly into 100% pure formal {lang_name} "
                        f"using Devanagari script ONLY (zero English sentences):\n\n{summary}"
                    )
                    continue
                break

            return summary, settings.groq_llm_model
    except Exception as exc:
        logger.warning("Executive summary LLM call failed, using deterministic fallback: %s", exc)

    fallback = _build_deterministic_summary(
        complaint_text=safe_source,
        normalized_text_en=normalized_text_en,
        current_summary=clean_subject,
        taluka=taluka,
        locality=safe_locality,
        department_name=department_name,
        category_name=category_name,
        priority=priority,
        identity_hiding=identity_hiding,
        language=lang_code,
    )
    return fallback, "deterministic-summary-fallback"
