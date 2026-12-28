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


def _clean_text_for_summary(raw: str) -> str:
    txt = (raw or "").strip()
    if not txt:
        return ""
    lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
    cleaned = " ".join(lines)
    # Strip repeated casual greetings at the start
    for _ in range(3):
        next_c = _GREETING_NOISE_RE.sub("", cleaned).strip()
        if next_c == cleaned:
            break
        cleaned = next_c
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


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
) -> str:
    """Clean 2-3 sentence executive summary fallback when the LLM key is unavailable."""
    core_issue = (current_summary or "").strip()
    cleaned_body = _clean_text_for_summary(normalized_text_en or complaint_text)

    if len(core_issue) < 20 and cleaned_body:
        core_issue = cleaned_body[:220].rstrip(" ,.;:")

    place_parts = []
    if not identity_hiding and locality and locality.lower() not in {"protected locality", "unknown", ""}:
        place_parts.append(locality.strip())
    if taluka and taluka.strip():
        place_parts.append(taluka.strip())
    place_str = ", ".join(place_parts) if place_parts else "the reported area"

    s1 = f"A citizen has reported a grievance regarding {core_issue or category_name or 'a civic issue'} in {place_str}."
    if cleaned_body and cleaned_body.lower() not in (core_issue or "").lower():
        excerpt = cleaned_body[:240].rstrip(" ,.;:")
        s2 = f"Key details extracted from the submission indicate: {excerpt}."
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
) -> tuple[str, str]:
    """Generate a formal 3-4 sentence executive summary for admin/officer case review.

    Returns ``(summary_text, model_used)``.
    """
    safe_source = redact_pii_text(
        (normalized_text_en or complaint_text or "").strip(),
        sensitive_case=identity_hiding,
    )
    safe_locality = "Protected Locality" if identity_hiding else (locality or "").strip()

    if not settings.groq_api_key:
        summary = _build_deterministic_summary(
            complaint_text=safe_source,
            normalized_text_en=normalized_text_en,
            current_summary=current_summary,
            taluka=taluka,
            locality=safe_locality,
            department_name=department_name,
            category_name=category_name,
            priority=priority,
            identity_hiding=identity_hiding,
        )
        return summary, "deterministic-summary-fallback"

    try:
        from langchain_groq import ChatGroq

        llm = ChatGroq(
            api_key=settings.groq_api_key,
            model=settings.groq_llm_model,
            temperature=0.2,
            max_tokens=220,
        )

        system_prompt = (
            "You are a senior government grievance analyst writing an executive case brief "
            "for a District Admin and Department Officer.\n"
            "Write a clear, formal, factual summary in EXACTLY 3 to 4 sentences (50 to 85 words) "
            "in crisp English.\n"
            "Rules:\n"
            "- Explain the ACTUAL civic/public problem clearly in plain professional language.\n"
            "- Mention the location (taluka/locality), duration, affected people, or specific issue details "
            "ONLY if present in the input.\n"
            "- Ignore casual chat greetings or filler (e.g., 'hello buddy', 'what's up', 'bro').\n"
            "- Focus on the PRIMARY complaint assigned to the listed department (ignore unrelated secondary "
            "issues briefly if mentioned, or note them concisely only as context).\n"
            "- End with a concise sentence stating the recommended departmental attention/action.\n"
            "- If the case is confidential/protected, NEVER reveal names, phone numbers, or exact addresses.\n"
            "- Output ONLY the paragraph text. No bullet points, no markdown, no labels like 'Summary:'."
        )

        user_prompt = (
            f"Department: {department_name or 'Concerned Department'}\n"
            f"Category: {category_name or 'Civic Grievance'}\n"
            f"Taluka: {taluka or 'Unknown'}\n"
            f"Locality: {safe_locality or 'Not specified'}\n"
            f"Priority: {priority or 'MEDIUM'}\n"
            f"Status: {status or 'Open'}\n"
            f"Existing Short Title: {(current_summary or '').strip() or 'None'}\n"
            f"Confidential Case: {'Yes' if identity_hiding else 'No'}\n\n"
            f"Citizen Submission:\n{safe_source[:2500]}"
        )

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
        if len(summary) >= 40:
            return summary, settings.groq_llm_model
    except Exception as exc:
        logger.warning("Executive summary LLM call failed, using deterministic fallback: %s", exc)

    fallback = _build_deterministic_summary(
        complaint_text=safe_source,
        normalized_text_en=normalized_text_en,
        current_summary=current_summary,
        taluka=taluka,
        locality=safe_locality,
        department_name=department_name,
        category_name=category_name,
        priority=priority,
        identity_hiding=identity_hiding,
    )
    return fallback, "deterministic-summary-fallback"
