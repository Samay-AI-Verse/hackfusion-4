"""Proactive SLA breach & locality recurrence hotspot scanner."""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from database.schema import AuditLog, Grievance, SLAAlert

OPEN_STATUSES = {"Submitted", "In Progress", "Pending Human Review", "Reopened"}


def scan_open_grievances(session: Session, now: datetime | None = None) -> list[SLAAlert]:
    current_time = now or datetime.now(timezone.utc)
    open_rows = session.scalars(select(Grievance).where(Grievance.status.in_(OPEN_STATUSES))).all()

    existing_alerts = set(
        session.execute(
            select(SLAAlert.grievance_id, SLAAlert.alert_type).where(SLAAlert.acknowledged_by.is_(None))
        ).all()
    )

    hotspot_counts = Counter((g.category_id, g.broad_location_taluka) for g in open_rows)
    created: list[SLAAlert] = []

    for grv in open_rows:
        due_at = grv.due_at if grv.due_at.tzinfo else grv.due_at.replace(tzinfo=timezone.utc)
        hours_left = (due_at - current_time).total_seconds() / 3600.0

        alert_type: str | None = None
        risk_score = 0.0
        rec_action = ""

        if hours_left < 0:
            alert_type = "BREACHED"
            risk_score = 0.98
            rec_action = f"Escalate {grv.tracking_code} immediately to {grv.department_id} supervisor (overdue by {abs(hours_left):.1f}h)."
        elif hours_left <= 24.0:
            alert_type = "APPROACHING_BREACH"
            risk_score = 0.82
            rec_action = f"Prioritize {grv.tracking_code} before deadline ({hours_left:.1f}h remaining)."
        elif hotspot_counts[(grv.category_id, grv.broad_location_taluka)] >= 3:
            alert_type = "RECURRENCE_HOTSPOT"
            risk_score = 0.76
            count = hotspot_counts[(grv.category_id, grv.broad_location_taluka)]
            rec_action = f"Recurring hotspot ({count} open {grv.category_id} tickets in {grv.broad_location_taluka}); dispatch preventive field inspection."

        if alert_type and (grv.id, alert_type) not in existing_alerts:
            alert = SLAAlert(
                grievance_id=grv.id,
                alert_type=alert_type,
                risk_score=risk_score,
                recommended_action=rec_action,
            )
            session.add(alert)
            existing_alerts.add((grv.id, alert_type))
            created.append(alert)

    if created:
        session.add(
            AuditLog(
                actor="AI_SYSTEM",
                model_name="deterministic-sla-engine",
                confidence=1.0,
                action_type="PROACTIVE_SLA_SCAN",
                policy_rule="Demo SLA threshold + locality recurrence (>=3 open tickets)",
                affected_record=f"{len(created)}_ALERTS",
                reasoning_summary=f"Generated {len(created)} proactive SLA/hotspot escalation alerts.",
            )
        )
    session.commit()
    return created
