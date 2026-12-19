"""Live PostgreSQL/SQLite analytics and readiness health service."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.schemas.grievances import (
    AnalyticsOverviewResponse,
    DepartmentWorkloadItem,
    HealthReadinessResponse,
    TalukaHotspotItem,
)
from database.schema import (
    Department,
    Grievance,
    GrievanceCategory,
    HumanApproval,
    SLAAlert,
)

OPEN_STATUSES = {"Submitted", "In Progress", "Pending Human Review", "Reopened"}


def get_analytics_overview(session: Session) -> AnalyticsOverviewResponse:
    total = session.scalar(select(func.count()).select_from(Grievance)) or 0
    live = session.scalar(select(func.count()).select_from(Grievance).where(Grievance.data_origin == "LIVE_DEMO")) or 0
    open_cnt = session.scalar(select(func.count()).select_from(Grievance).where(Grievance.status.in_(OPEN_STATUSES))) or 0
    pending_hitl = session.scalar(select(func.count()).select_from(HumanApproval).where(HumanApproval.status == "PENDING")) or 0
    sensitive_cnt = session.scalar(select(func.count()).select_from(Grievance).where(Grievance.sensitive.is_(True))) or 0
    sla_active = session.scalar(select(func.count()).select_from(SLAAlert).where(SLAAlert.acknowledged_by.is_(None))) or 0
    ai_routed = session.scalar(select(func.count()).select_from(Grievance).where(Grievance.ai_auto_closed.is_(True))) or 0

    depts = session.scalars(select(Department).order_by(Department.department_id)).all()
    all_grvs = session.scalars(select(Grievance)).all()
    now = datetime.now(timezone.utc)

    dept_workload: list[DepartmentWorkloadItem] = []
    for d in depts:
        d_grvs = [g for g in all_grvs if g.department_id == d.department_id]
        d_open = [g for g in d_grvs if g.status in OPEN_STATUSES]
        d_sens = [g for g in d_open if g.sensitive]
        d_breach = [
            g
            for g in d_open
            if (g.due_at if g.due_at.tzinfo else g.due_at.replace(tzinfo=timezone.utc)) < now
        ]
        if d_grvs or d.department_id in {"D001", "D002", "D003", "D017", "D020"}:
            dept_workload.append(
                DepartmentWorkloadItem(
                    department_id=d.department_id,
                    department_name=d.department_name,
                    open_count=len(d_open),
                    sensitive_count=len(d_sens),
                    sla_breached_count=len(d_breach),
                )
            )

    taluka_map: dict[str, list[int]] = {}
    for g in all_grvs:
        counts = taluka_map.setdefault(g.broad_location_taluka, [0, 0])
        counts[0] += 1
        if g.status in OPEN_STATUSES:
            counts[1] += 1

    hotspots = [
        TalukaHotspotItem(taluka=t, total_count=vals[0], open_count=vals[1])
        for t, vals in sorted(taluka_map.items(), key=lambda item: item[1][1], reverse=True)[:10]
    ]

    return AnalyticsOverviewResponse(
        total_grievances=total,
        live_grievances=live,
        open_grievances=open_cnt,
        pending_hitl_approvals=pending_hitl,
        sensitive_cases_total=sensitive_cnt,
        sla_alerts_active=sla_active,
        ai_auto_routed_count=ai_routed,
        department_workload=dept_workload,
        taluka_hotspots=hotspots,
    )


def get_readiness(session: Session, settings: BackendSettings) -> HealthReadinessResponse:
    db_ok = False
    pgvec_ok = False
    cat_cnt = 0
    dept_cnt = 0
    grv_cnt = 0
    try:
        session.execute(text("SELECT 1"))
        db_ok = True
        bind = session.get_bind()
        if bind is not None and bind.dialect.name == "postgresql":
            ext = session.scalar(text("SELECT extname FROM pg_extension WHERE extname = 'vector'"))
            pgvec_ok = ext == "vector"
        else:
            pgvec_ok = True
        cat_cnt = session.scalar(select(func.count()).select_from(GrievanceCategory)) or 0
        dept_cnt = session.scalar(select(func.count()).select_from(Department)) or 0
        grv_cnt = session.scalar(select(func.count()).select_from(Grievance)) or 0
    except Exception:
        db_ok = False

    status_val = "ok" if (db_ok and pgvec_ok and cat_cnt >= 30 and dept_cnt >= 20) else "degraded"
    return HealthReadinessResponse(
        status=status_val,
        database_connected=db_ok,
        pgvector_ready=pgvec_ok,
        categories_count=cat_cnt,
        departments_count=dept_cnt,
        grievances_count=grv_cnt,
        langfuse_enabled=bool(settings.langfuse_public_key and settings.langfuse_secret_key),
        demo_auth_enabled=settings.is_demo_auth_allowed,
    )
