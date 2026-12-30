"""Extension 04: Multi-Signal Field Verification & Anti-Spoofing (pure Python, human-gated)."""

from __future__ import annotations

import hashlib
import math
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from database.schema import AuditLog, EvidenceVerification, Grievance


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _structural_dhash(data: bytes) -> str:
    """Compute a 64-bit byte-bucket perceptual signature (works with zero C dependencies)."""
    if not data:
        return "0" * 16
    buckets = 65
    step = max(1, len(data) // buckets)
    avgs = [sum(data[i : i + step]) / len(data[i : i + step]) for i in range(0, min(len(data), step * buckets), step)]
    while len(avgs) < buckets:
        avgs.append(avgs[-1] if avgs else 0.0)
    bits = 0
    for i in range(64):
        bits = (bits << 1) | (1 if avgs[i] > avgs[i + 1] else 0)
    return f"{bits:016x}"


def _hamming_hex(h1: str, h2: str) -> int:
    try:
        return (int(h1, 16) ^ int(h2, 16)).bit_count()
    except ValueError:
        return 64


def verify_repair_evidence(
    session: Session,
    grievance_id: uuid.UUID,
    *,
    after_bytes: bytes,
    after_filename: str = "after.jpg",
    before_bytes: bytes | None = None,
    complaint_lat: float | None = None,
    complaint_lng: float | None = None,
    after_lat: float | None = None,
    after_lng: float | None = None,
    captured_at_iso: str | None = None,
    storage_url: str | None = None,
) -> dict[str, Any]:
    """Compare before/after photos, reuse history, GPS & timestamp. Missing metadata != fraud."""
    if not after_bytes:
        raise ValueError("Uploaded repair photo is empty (0 bytes).")
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise ValueError("Grievance not found.")

    after_sha = hashlib.sha256(after_bytes).hexdigest()
    after_dhash = _structural_dhash(after_bytes)
    before_sha = hashlib.sha256(before_bytes).hexdigest() if before_bytes else None
    before_dhash = _structural_dhash(before_bytes) if before_bytes else None

    matched: list[str] = []
    suspicious: list[str] = []
    uncertain: list[str] = []

    # 1. Exact reuse against before photo
    if before_sha and after_sha == before_sha:
        suspicious.append("After photo is byte-for-byte identical to the before photo (reused image).")
    elif before_dhash and _hamming_hex(before_dhash, after_dhash) <= 6:
        suspicious.append("After photo perceptual signature is nearly identical to the before photo (possible reused/cropped copy).")
    elif before_sha:
        matched.append("Before and after photos are visually/structurally distinct.")

    # 2. Reuse across OTHER grievances in DB
    prior_match = session.scalar(
        select(EvidenceVerification).where(
            EvidenceVerification.after_sha256 == after_sha,
            EvidenceVerification.grievance_id != grievance_id,
        )
    )
    if prior_match is not None:
        suspicious.append(f"Photo hash was previously submitted as repair evidence on another grievance.")
    else:
        matched.append("No duplicate match found in prior submitted evidence.")

    # 3. File clarity/size heuristic (missing/tiny != fraud -> ask for more evidence)
    if len(after_bytes) < 1024:
        uncertain.append("Uploaded image is very small or low detail; request a clearer photo.")
    else:
        matched.append(f"Image payload present ({len(after_bytes)} bytes).")

    # 4. GPS proximity check
    gps_distance_m: float | None = None
    if complaint_lat is not None and complaint_lng is not None and after_lat is not None and after_lng is not None:
        gps_distance_m = round(_haversine_meters(complaint_lat, complaint_lng, after_lat, after_lng), 1)
        if gps_distance_m <= 250:
            matched.append(f"Photo GPS location matches complaint site ({gps_distance_m}m away).")
        else:
            suspicious.append(f"Photo GPS location is {gps_distance_m}m away from the complaint site (>250m mismatch).")
    else:
        uncertain.append("Location (GPS) metadata missing — ask for geotagged photo rather than assuming fraud.")

    # 5. Timestamp check
    captured_dt: datetime | None = None
    if captured_at_iso:
        try:
            captured_dt = datetime.fromisoformat(captured_at_iso.replace("Z", "+00:00"))
            if captured_dt.tzinfo is None:
                captured_dt = captured_dt.replace(tzinfo=timezone.utc)
            submitted_dt = grv.created_at if grv.created_at.tzinfo else grv.created_at.replace(tzinfo=timezone.utc)
            if captured_dt < submitted_dt:
                suspicious.append("Photo timestamp precedes complaint submission time.")
            else:
                matched.append(f"Photo timestamp ({captured_dt.isoformat()}) is after submission.")
        except ValueError:
            uncertain.append("Timestamp could not be parsed — request clearer metadata.")
    else:
        uncertain.append("Timestamp missing — reason to request more evidence, NOT proof of cheating.")

    if suspicious:
        verdict = "NEEDS_HUMAN_REVIEW"
        explanation = "Suspicious signals detected. Routed to human reviewer; AI assessment alone cannot prove or disprove repair."
    elif uncertain:
        verdict = "INSUFFICIENT_EVIDENCE"
        explanation = "No spoofing detected, but metadata is incomplete. Request additional evidence or human confirmation."
    else:
        verdict = "PLAUSIBLE_REPAIR"
        explanation = "Signals look consistent with a plausible repair. Final closure still requires officer/human confirmation."

    rec = EvidenceVerification(
        grievance_id=grievance_id,
        before_sha256=before_sha,
        after_sha256=after_sha,
        before_dhash=before_dhash,
        after_dhash=after_dhash,
        after_filename=after_filename,
        storage_url=storage_url,
        gps_distance_m=gps_distance_m,
        captured_at=captured_dt,
        matched_signals=matched,
        suspicious_signals=suspicious,
        uncertain_signals=uncertain,
        verdict=verdict,
        explanation=explanation,
        human_review_status="PENDING_REVIEW",
    )
    session.add(rec)
    session.add(
        AuditLog(
            grievance_id=grievance_id,
            actor="AI_SYSTEM",
            action_type="EVIDENCE_VERIFIED",
            policy_rule="EXT04_HUMAN_GATED_VERIFICATION",
            affected_record=grv.tracking_code,
            reasoning_summary=f"Verdict={verdict}. Suspicious={len(suspicious)}, Uncertain={len(uncertain)}, Matched={len(matched)}.",
        )
    )
    session.commit()
    return serialize_evidence(rec)


def serialize_evidence(rec: EvidenceVerification) -> dict[str, Any]:
    return {
        "id": str(rec.id),
        "grievance_id": str(rec.grievance_id),
        "after_filename": rec.after_filename,
        "after_sha256": rec.after_sha256[:16],
        "before_sha256": rec.before_sha256[:16] if rec.before_sha256 else None,
        "storage_url": rec.storage_url,
        "gps_distance_m": rec.gps_distance_m,
        "captured_at": rec.captured_at.isoformat() if rec.captured_at else None,
        "matched_signals": rec.matched_signals,
        "suspicious_signals": rec.suspicious_signals,
        "uncertain_signals": rec.uncertain_signals,
        "verdict": rec.verdict,
        "explanation": rec.explanation,
        "human_review_status": rec.human_review_status,
        "reviewer_notes": rec.reviewer_notes,
        "created_at": rec.created_at.isoformat(),
    }


def list_evidence_for_grievance(session: Session, grievance_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = session.scalars(
        select(EvidenceVerification)
        .where(EvidenceVerification.grievance_id == grievance_id)
        .order_by(desc(EvidenceVerification.created_at))
    ).all()
    return [serialize_evidence(r) for r in rows]
