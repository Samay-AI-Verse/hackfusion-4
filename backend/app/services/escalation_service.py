"""Extensions 05, 06, 07: Silent Citizens, Recurring Hotspots (Burst vs Chronic), Simulated Clock & Escalation."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from database.schema import (
    AuditLog,
    EscalationEvent,
    Grievance,
    GrievanceDraft,
    Notification,
    PreventiveInspection,
    SystemClockState,
)


# ---------------------------------------------------------------------------
# Simulated Clock (used by Extension 07 Demo Check)
# ---------------------------------------------------------------------------

def get_clock_state(session: Session) -> dict[str, Any]:
    state = session.get(SystemClockState, 1)
    offset = state.offset_hours if state else 0.0
    effective = datetime.now(timezone.utc) + timedelta(hours=offset)
    return {
        "offset_hours": offset,
        "effective_now": effective.isoformat(),
    }


def get_effective_now(session: Session) -> datetime:
    state = session.get(SystemClockState, 1)
    offset = state.offset_hours if state else 0.0
    return datetime.now(timezone.utc) + timedelta(hours=offset)


def advance_clock(session: Session, hours: float) -> dict[str, Any]:
    state = session.get(SystemClockState, 1)
    if state is None:
        state = SystemClockState(id=1, offset_hours=hours)
        session.add(state)
    else:
        state.offset_hours += hours
    session.commit()
    return get_clock_state(session)


def reset_clock(session: Session) -> dict[str, Any]:
    state = session.get(SystemClockState, 1)
    if state is None:
        state = SystemClockState(id=1, offset_hours=0.0)
        session.add(state)
    else:
        state.offset_hours = 0.0
    session.commit()
    return get_clock_state(session)


# ---------------------------------------------------------------------------
# Extension 05: Silent Citizens & Draft Reminders (Silence != Agreed)
# ---------------------------------------------------------------------------

def scan_silent_citizens(session: Session) -> dict[str, Any]:
    now = get_effective_now(session)
    drafts = session.scalars(select(GrievanceDraft).where(GrievanceDraft.status == "DRAFT")).all()
    reminded_drafts = 0
    urgent_flagged = 0
    items: list[dict[str, Any]] = []

    for d in drafts:
        d.reminder_count += 1
        d.last_reminded_at = now
        reminded_drafts += 1
        urgency = str((d.extracted_json or {}).get("urgency", "")).upper()
        if urgency in {"HIGH", "CRITICAL"}:
            d.silent_flagged_urgent = True
            urgent_flagged += 1
        items.append(
            {
                "draft_id": str(d.id),
                "reminder_count": d.reminder_count,
                "urgent_flagged_for_human": d.silent_flagged_urgent,
                "status": "DRAFT_SAVED_RESUMABLE",
                "policy_note": "Silence never counts as agreement that a problem is fixed.",
            }
        )

    session.commit()
    return {
        "reminded_drafts": reminded_drafts,
        "urgent_flagged": urgent_flagged,
        "items": items,
        "rule": "Silence never closes a complaint or counts as citizen agreement.",
    }


# ---------------------------------------------------------------------------
# Extension 06: Recurring Hotspots (Burst Duplicates vs Chronic Recurring)
# ---------------------------------------------------------------------------

def analyze_hotspots(session: Session) -> dict[str, Any]:
    """Separate same-incident bursts (<=14d) from chronic recurring incidents (>=30d apart)."""
    rows = session.execute(
        select(
            Grievance.tracking_code,
            Grievance.category_id,
            Grievance.broad_location_taluka,
            Grievance.broad_location_locality,
            Grievance.submission_date,
            Grievance.status,
        ).order_by(Grievance.submission_date)
    ).all()
    groups: dict[tuple[str, str, str], list[Any]] = defaultdict(list)
    for g in rows:
        groups[(g.category_id, g.broad_location_taluka, g.broad_location_locality)].append(g)

    chronic: list[dict[str, Any]] = []
    bursts: list[dict[str, Any]] = []

    for (cat_id, taluka, locality), cases in groups.items():
        if len(cases) < 2:
            continue
        dates = sorted(c.submission_date for c in cases)
        span_days = (dates[-1] - dates[0]).days
        case_refs = [
            {
                "tracking_code": c.tracking_code,
                "submission_date": c.submission_date.isoformat(),
                "status": c.status,
                "locality": c.broad_location_locality,
            }
            for c in cases
        ]
        if span_days >= 30:
            entry = {
                "pattern_type": "CHRONIC_RECURRING",
                "category_id": cat_id,
                "taluka": taluka,
                "locality": locality,
                "case_count": len(cases),
                "span_days": span_days,
                "cases": case_refs,
                "possible_root_cause": (
                    f"Repeated {cat_id} incidents across {span_days} days in {locality}, {taluka} "
                    "suggest a possible underlying infrastructure fault (e.g. aging pipeline or weak sub-base)."
                ),
                "uncertainty_note": (
                    "Pattern is a risk indicator, not proof of a single root cause. "
                    "A physical field inspection is required to confirm."
                ),
                "proposed_action": f"Schedule preventive inspection for {cat_id} assets in {locality}, {taluka}.",
            }
            chronic.append(entry)
        else:
            entry = {
                "pattern_type": "BURST_DUPLICATE",
                "category_id": cat_id,
                "taluka": taluka,
                "locality": locality,
                "case_count": len(cases),
                "span_days": span_days,
                "cases": case_refs,
                "explanation": (
                    f"All {len(cases)} reports arrived within {span_days} days — likely multiple citizen reports "
                    "of the SAME active incident, NOT a chronic recurring failure."
                ),
            }
            bursts.append(entry)

    return {
        "chronic_recurring": chronic,
        "burst_duplicates": bursts,
        "summary": {
            "chronic_count": len(chronic),
            "burst_count": len(bursts),
            "total_cases_scanned": len(rows),
            "locations_analyzed": len(groups),
            "date_range": {
                "earliest": rows[0].submission_date.isoformat() if rows else None,
                "latest": rows[-1].submission_date.isoformat() if rows else None,
            },
        },
    }


def propose_preventive_inspection(
    session: Session,
    *,
    category_id: str,
    taluka: str,
    locality: str,
    case_ids: list[str],
    possible_root_cause: str,
    uncertainty_note: str,
    proposed_action: str,
) -> dict[str, Any]:
    insp = PreventiveInspection(
        category_id=category_id,
        taluka=taluka,
        locality=locality,
        pattern_type="CHRONIC_RECURRING",
        case_ids=case_ids,
        possible_root_cause=possible_root_cause,
        uncertainty_note=uncertainty_note,
        proposed_action=proposed_action,
        status="PROPOSED",
    )
    session.add(insp)
    session.commit()
    return {
        "id": str(insp.id),
        "category_id": insp.category_id,
        "taluka": insp.taluka,
        "locality": insp.locality,
        "case_ids": insp.case_ids,
        "possible_root_cause": insp.possible_root_cause,
        "uncertainty_note": insp.uncertainty_note,
        "proposed_action": insp.proposed_action,
        "status": insp.status,
    }


# ---------------------------------------------------------------------------
# Extension 07: Reopening & Single-Fire Escalation Engine
# ---------------------------------------------------------------------------

def _parse_esc_hours(raw: str | None) -> tuple[int, int]:
    text = (raw or "24|12").strip()
    parts = [p.strip() for p in text.split("|") if p.strip()]
    if len(parts) == 2:
        try:
            return int(parts[0]), int(parts[1])
        except ValueError:
            pass
    return 24, 12


def _next_level_and_hours(current: str, esc_hours: str) -> tuple[str, int]:
    sup_h, sen_h = _parse_esc_hours(esc_hours)
    if current == "DUTY_OFFICER":
        return "SUPERVISOR", sup_h
    if current == "SUPERVISOR":
        return "SENIOR_OFFICER", sen_h
    return "HUMAN_INTERVENTION", 0


def _apply_escalation(
    session: Session,
    grv: Grievance,
    *,
    trigger_key: str,
    trigger_type: str,
    reason: str,
    existing_keys: set[tuple[uuid.UUID, str]] | None = None,
    now_override: datetime | None = None,
) -> dict[str, Any] | None:
    """Apply a single escalation trigger EXACTLY ONCE (idempotent via unique trigger_key)."""
    if existing_keys is not None:
        if (grv.id, trigger_key) in existing_keys:
            return None
        existing_keys.add((grv.id, trigger_key))
    else:
        existing = session.scalar(
            select(EscalationEvent.id).where(
                EscalationEvent.grievance_id == grv.id,
                EscalationEvent.trigger_key == trigger_key,
            )
        )
        if existing is not None:
            return None  # Already processed this trigger once!

    now = now_override or get_effective_now(session)
    from_lvl = grv.escalation_level or "DUTY_OFFICER"
    to_lvl, window_hours = _next_level_and_hours(from_lvl, grv.escalation_hours)
    prev_due = grv.escalation_due_at or grv.due_at
    new_due = (now + timedelta(hours=window_hours)) if window_hours > 0 else None

    grv.escalation_level = to_lvl
    grv.escalation_due_at = new_due
    if to_lvl == "HUMAN_INTERVENTION":
        grv.human_intervention_required = True
    grv.assigned_to_label = f"{grv.department_id} - {to_lvl.replace('_', ' ').title()}"

    ev = EscalationEvent(
        grievance_id=grv.id,
        trigger_key=trigger_key,
        trigger_type=trigger_type,
        from_level=from_lvl,
        to_level=to_lvl,
        reason=reason,
        previous_due_at=prev_due,
        new_due_at=new_due,
    )
    session.add(ev)
    session.add(
        Notification(
            grievance_id=grv.id,
            recipient_role="OFFICER",
            channel="IN_APP",
            language="en",
            message=f"[{grv.tracking_code}] Escalated {from_lvl} -> {to_lvl}. Reason: {reason}",
        )
    )
    session.add(
        AuditLog(
            grievance_id=grv.id,
            actor="SYSTEM",
            action_type=f"ESCALATION_{trigger_type}",
            policy_rule=f"EXT07_{grv.escalation_hours}",
            affected_record=grv.tracking_code,
            reasoning_summary=f"Escalated {from_lvl} -> {to_lvl} (trigger={trigger_key}). {reason}",
        )
    )
    session.flush()
    return {
        "trigger_key": trigger_key,
        "trigger_type": trigger_type,
        "from_level": from_lvl,
        "to_level": to_lvl,
        "reason": reason,
        "previous_due_at": prev_due.isoformat() if prev_due else None,
        "new_due_at": new_due.isoformat() if new_due else None,
    }


def dispute_and_reopen(
    session: Session,
    grievance_id: uuid.UUID,
    reason: str = "Citizen disputed resolution — problem persists.",
    trigger_suffix: str | None = None,
) -> dict[str, Any]:
    """Reopen the SAME grievance ID on citizen dispute and escalate one level."""
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise ValueError("Grievance not found.")
    if grv.original_due_at is None:
        grv.original_due_at = grv.due_at
    grv.status = "Reopened"
    grv.citizen_feedback = "Disputed"

    tkey = f"dispute:{trigger_suffix or grv.escalation_level}"
    created = _apply_escalation(
        session,
        grv,
        trigger_key=tkey,
        trigger_type="DISPUTE",
        reason=reason,
    )
    session.commit()
    return {
        "deduplicated": created is None,
        "escalation_event": created,
        "timeline": get_escalation_timeline(session, grievance_id),
    }


def run_simulated_escalation_scan(session: Session, *, include_synthetic: bool = False) -> dict[str, Any]:
    """Check all open/reopened cases against simulated clock and escalate missed deadlines once per level."""
    now = get_effective_now(session)
    stmt = select(Grievance).where(
        Grievance.status.in_({"Submitted", "In Progress", "Pending Human Review", "Reopened"})
    )
    if not include_synthetic:
        stmt = stmt.where(Grievance.data_origin != "SYNTHETIC_DEMO")
    open_cases = session.scalars(stmt).all()
    existing_keys: set[tuple[uuid.UUID, str]] = set()
    if open_cases:
        open_ids = [g.id for g in open_cases]
        existing_keys = set(
            session.execute(
                select(EscalationEvent.grievance_id, EscalationEvent.trigger_key).where(
                    EscalationEvent.grievance_id.in_(open_ids)
                )
            ).all()
        )
    events: list[dict[str, Any]] = []

    for grv in open_cases:
        if grv.human_intervention_required:
            continue
        target_due = grv.escalation_due_at or grv.due_at
        if target_due.tzinfo is None:
            target_due = target_due.replace(tzinfo=timezone.utc)
        if now > target_due:
            tkey = f"sla_missed:{grv.escalation_level}:{target_due.strftime('%Y%m%d%H')}"
            ev = _apply_escalation(
                session,
                grv,
                trigger_key=tkey,
                trigger_type="SLA_MISSED",
                reason=f"Deadline {target_due.isoformat()} missed at simulated time {now.isoformat()}.",
                existing_keys=existing_keys,
                now_override=now,
            )
            if ev is not None:
                events.append({"tracking_code": grv.tracking_code, **ev})

    session.commit()
    return {
        "clock": get_clock_state(session),
        "escalations_triggered": len(events),
        "events": events,
    }


def get_escalation_timeline(session: Session, grievance_id: uuid.UUID) -> dict[str, Any]:
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise ValueError("Grievance not found.")
    evs = session.scalars(
        select(EscalationEvent)
        .where(EscalationEvent.grievance_id == grievance_id)
        .order_by(EscalationEvent.created_at)
    ).all()
    return {
        "grievance_id": str(grv.id),
        "tracking_code": grv.tracking_code,
        "status": grv.status,
        "submission_date": grv.submission_date.isoformat(),
        "original_due_at": grv.original_due_at.isoformat() if grv.original_due_at else grv.due_at.isoformat(),
        "current_escalation_level": grv.escalation_level,
        "escalation_hours": grv.escalation_hours,
        "escalation_due_at": grv.escalation_due_at.isoformat() if grv.escalation_due_at else None,
        "human_intervention_required": grv.human_intervention_required,
        "events": [
            {
                "id": str(e.id),
                "trigger_key": e.trigger_key,
                "trigger_type": e.trigger_type,
                "from_level": e.from_level,
                "to_level": e.to_level,
                "reason": e.reason,
                "previous_due_at": e.previous_due_at.isoformat() if e.previous_due_at else None,
                "new_due_at": e.new_due_at.isoformat() if e.new_due_at else None,
                "created_at": e.created_at.isoformat(),
            }
            for e in evs
        ],
    }
