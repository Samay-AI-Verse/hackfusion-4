"""Two-layer PII redaction for prompts, transcripts, tool arguments, and Langfuse OTel spans."""

from __future__ import annotations

import json
import re
from typing import Any

# Patterns covering emails, Indian mobile/landline numbers, Aadhaar/12-digit IDs, PAN
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(r"(?:\+?91[\s-]?)?[6-9]\d{9}\b|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b")
_GOV_ID_RE = re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b")
_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")

_SENSITIVE_SPAN_KEYS = ("prompt", "completion", "input", "output", "content", "transcript", "tool")
_METADATA_KEYS = ("langfuse.trace.metadata", "langfuse.observation.metadata")
_BLOCKED_METADATA_FIELDS = {
    "citizen_id",
    "citizen_name",
    "citizen_email",
    "citizen_phone",
    "raw_audio_bytes",
    "exact_address",
}


def redact_pii_text(text: str, sensitive_case: bool = False) -> str:
    """Scrub PII tokens from text; hard-mask entire body when sensitive_case=True."""
    if not isinstance(text, str):
        return text
    if sensitive_case:
        return "[REDACTED_SENSITIVE_CASE_CONTENT]"
    scrubbed = _EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    scrubbed = _PHONE_RE.sub("[REDACTED_PHONE]", scrubbed)
    scrubbed = _GOV_ID_RE.sub("[REDACTED_GOV_ID]", scrubbed)
    scrubbed = _PAN_RE.sub("[REDACTED_PAN]", scrubbed)
    return scrubbed


def redact_structured_payload(value: Any, sensitive_case: bool = False) -> Any:
    """Recursively sanitize dicts/lists (tool arguments, prompts, metadata)."""
    if isinstance(value, str):
        return redact_pii_text(value, sensitive_case=sensitive_case)
    if isinstance(value, list):
        return [redact_structured_payload(v, sensitive_case=sensitive_case) for v in value]
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            if k in _BLOCKED_METADATA_FIELDS:
                cleaned[k] = "[REDACTED_PII_FIELD]"
            else:
                cleaned[k] = redact_structured_payload(v, sensitive_case=sensitive_case)
        return cleaned
    return value


def sanitize_trace_metadata(metadata: dict[str, Any], sensitive_case: bool = False) -> dict[str, Any]:
    """Strip blocked PII fields and scrub residual string values before sending metadata to Langfuse."""
    return redact_structured_payload(metadata, sensitive_case=sensitive_case)


def _is_sensitive_span(attributes: dict[str, Any]) -> bool:
    for key, val in attributes.items():
        if key.startswith(_METADATA_KEYS) and isinstance(val, str):
            lower = val.lower()
            if '"sensitive": true' in lower or '"identity_hiding": true' in lower:
                return True
            if '"sensitive":true' in lower or '"identity_hiding":true' in lower:
                return True
    return False


def scrub_span_attributes(attributes: dict[str, Any]) -> dict[str, Any]:
    """Pure attribute scrubber usable directly in unit tests and inside Langfuse mask_otel_spans."""
    sensitive_case = _is_sensitive_span(attributes)
    updated: dict[str, Any] = {}
    for key, value in attributes.items():
        if key.startswith(_METADATA_KEYS):
            if isinstance(value, str):
                try:
                    parsed = json.loads(value)
                    cleaned = redact_structured_payload(parsed, sensitive_case=False)
                    updated[key] = json.dumps(cleaned)
                except json.JSONDecodeError:
                    updated[key] = redact_pii_text(value, sensitive_case=False)
        elif any(token in key.lower() for token in _SENSITIVE_SPAN_KEYS):
            if isinstance(value, str):
                updated[key] = redact_pii_text(value, sensitive_case=sensitive_case)
    return updated


def mask_otel_spans(*, params: Any) -> Any:
    """Export-stage OpenTelemetry span scrubber registered with Langfuse v3+."""
    try:
        from langfuse.types import MaskOtelSpansResult, OtelSpanPatch
    except Exception:
        return None

    patches: dict[Any, Any] = {}
    for identifier, span in params.spans.items():
        attrs = getattr(span, "attributes", None)
        if not attrs:
            continue
        updated = scrub_span_attributes(dict(attrs))
        if updated:
            patches[identifier] = OtelSpanPatch(
                set_attributes=updated,
                delete_attributes=(),
            )
    return MaskOtelSpansResult(span_patches=patches) if patches else None
