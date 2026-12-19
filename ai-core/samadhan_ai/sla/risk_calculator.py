"""Deterministic SLA deadline and historical delay-risk estimation."""

from __future__ import annotations

from datetime import datetime, timedelta

from samadhan_ai.contracts import PriorityLevel, SLARiskAssessment
from samadhan_ai.ports import VectorSearchPort


class SLARiskCalculator:
    """Calculates due_at and estimates SLA breach risk from mock_grievance_history durations."""

    def __init__(self, vector_port: VectorSearchPort) -> None:
        self.vector_port = vector_port

    def assess(
        self,
        category_id: str,
        sla_days: int,
        priority: PriorityLevel,
        submission_timestamp: datetime,
    ) -> SLARiskAssessment:
        due_at = submission_timestamp + timedelta(days=sla_days)
        try:
            breach_rate, p75_days = self.vector_port.get_category_sla_stats(category_id)
        except Exception:
            breach_rate, p75_days = (0.35, float(sla_days))

        priority_boost = {"LOW": 0.0, "MEDIUM": 0.05, "HIGH": 0.15, "CRITICAL": 0.25}[priority]
        duration_ratio = min(1.0, p75_days / max(1, sla_days))
        score = min(1.0, round(0.55 * breach_rate + 0.25 * duration_ratio + priority_boost, 3))

        if score >= 0.75 or priority == "CRITICAL":
            risk_level = "CRITICAL"
        elif score >= 0.55:
            risk_level = "HIGH"
        elif score >= 0.35:
            risk_level = "MEDIUM"
        else:
            risk_level = "LOW"

        rationale = (
            f"Demo SLA={sla_days}d (due {due_at.date().isoformat()}). "
            f"Historical category breach rate={breach_rate:.0%}, p75 resolution={p75_days:.1f}d."
        )

        return SLARiskAssessment(
            sla_days=sla_days,
            due_at=due_at,
            historical_breach_rate=round(breach_rate, 3),
            historical_p75_days=round(p75_days, 2),
            delay_risk_score=score,
            risk_level=risk_level,
            rationale=rationale,
        )
