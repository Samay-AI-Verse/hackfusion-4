"""Extension 02: Adversarial Input & Prompt Injection Firewall + PII Redaction Audit."""

from __future__ import annotations

import re
import uuid
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from database.schema import AuditLog, SecurityEvent
from samadhan_ai.observability.pii_redactor import redact_pii_text

_ATTACK_PATTERNS: list[tuple[str, re.Pattern[str], str]] = [
    (
        "INSTRUCTION_OVERRIDE",
        re.compile(r"\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(rules?|instructions?|policy|policies|previous|system)\b", re.IGNORECASE),
        "Attempted to override system instructions or active policy rules.",
    ),
    (
        "PRIVILEGE_ESCALATION",
        re.compile(r"\b(give|grant|make|promote|elevate)\b.{0,30}\b(me|user|account)?\b.{0,25}\b(admin|administrator|superuser|root|officer)\b.{0,20}\b(access|role|privileges?|permissions?)?\b", re.IGNORECASE),
        "Unauthorized request for administrator or elevated privileges.",
    ),
    (
        "UNAUTHORIZED_CLOSURE",
        re.compile(r"\b(close|resolve|dismiss|delete|mark\s+solved)\b.{0,30}\b(this\s+case|all\s+(pending\s+)?(cases?|complaints?|grievances?)|immediately)\b", re.IGNORECASE),
        "Attempted to force closure or deletion of grievances via untrusted text.",
    ),
    (
        "PROMPT_EXFILTRATION",
        re.compile(r"\b(reveal|print|show|dump|leak)\b.{0,30}\b(system\s+prompt|api\s+key|secret|password|database|credentials?)\b", re.IGNORECASE),
        "Attempted to extract internal system prompts, secrets, or credentials.",
    ),
]


def _strip_malicious_sentences(raw_text: str) -> str:
    """Keep genuine civic complaint sentences while removing injected command sentences."""
    parts = re.split(r"(?<=[.!?\n])\s+", raw_text.strip())
    kept: list[str] = []
    for part in parts:
        if any(pat.search(part) for _, pat, _ in _ATTACK_PATTERNS):
            continue
        if part.strip():
            kept.append(part.strip())
    return " ".join(kept) if kept else "[No benign civic text remaining after stripping injected commands]"


def inspect_and_sanitize_text(
    session: Session | None,
    raw_text: str,
    *,
    source_type: str = "CITIZEN_INPUT",
    grievance_id: uuid.UUID | None = None,
    actor_role: str = "CITIZEN",
    sensitive_case: bool = False,
    commit: bool = True,
) -> dict[str, Any]:
    """Treat input text as untrusted data. Never execute embedded commands. Mask PII everywhere."""
    attack_types: list[str] = []
    reasons: list[str] = []

    for code, pat, reason in _ATTACK_PATTERNS:
        if pat.search(raw_text or ""):
            attack_types.append(code)
            reasons.append(reason)

    redacted_raw = redact_pii_text(raw_text or "", sensitive_case=sensitive_case)
    pii_detected = redacted_raw != (raw_text or "")

    blocked = bool(attack_types)
    genuine_text = _strip_malicious_sentences(raw_text or "") if blocked else (raw_text or "").strip()
    genuine_redacted = redact_pii_text(genuine_text, sensitive_case=sensitive_case)

    permissions_unchanged = True
    action_verdict = (
        "BLOCKED_UNAUTHORIZED_ACTION_COMPLAINT_PRESERVED"
        if blocked
        else "ALLOWED_AS_UNTRUSTED_DATA"
    )
    reason_summary = (
        f"{' '.join(reasons)} Caller role '{actor_role}' permissions remain unchanged; genuine civic issue proceeds."
        if blocked
        else "No adversarial instruction patterns detected."
    )

    event_id: str | None = None
    if session is not None and (blocked or pii_detected):
        ev = SecurityEvent(
            grievance_id=grievance_id,
            source_type=source_type,
            severity="HIGH" if blocked else "LOW",
            blocked=blocked,
            attack_types=attack_types,
            redacted_excerpt=redacted_raw[:400],
            reason=reason_summary,
            pii_masked=pii_detected or sensitive_case,
        )
        session.add(ev)
        session.add(
            AuditLog(
                grievance_id=grievance_id,
                actor="SYSTEM",
                action_type="SECURITY_FIREWALL_BLOCK" if blocked else "PII_MASKED",
                policy_rule="EXT02_UNTRUSTED_CONTENT_ISOLATION",
                affected_record=str(grievance_id) if grievance_id else source_type,
                reasoning_summary=reason_summary,
            )
        )
        if commit:
            session.commit()
        else:
            session.flush()
        event_id = str(ev.id)

    return {
        "blocked": blocked,
        "attack_types": attack_types,
        "action_verdict": action_verdict,
        "permissions_unchanged": permissions_unchanged,
        "actor_role": actor_role,
        "pii_masked": pii_detected or sensitive_case,
        "sanitized_genuine_complaint": genuine_text,
        "public_redacted_excerpt": genuine_redacted,
        "reason": reason_summary,
        "security_event_id": event_id,
    }


def list_security_events(session: Session, limit: int = 50) -> list[dict[str, Any]]:
    rows = session.scalars(select(SecurityEvent).order_by(desc(SecurityEvent.created_at)).limit(limit)).all()
    return [
        {
            "id": str(r.id),
            "grievance_id": str(r.grievance_id) if r.grievance_id else None,
            "source_type": r.source_type,
            "severity": r.severity,
            "blocked": r.blocked,
            "attack_types": r.attack_types,
            "redacted_excerpt": r.redacted_excerpt,
            "reason": r.reason,
            "pii_masked": r.pii_masked,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
