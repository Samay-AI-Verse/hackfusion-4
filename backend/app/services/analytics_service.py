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


def get_analytics_overview(session: Session, *, include_synthetic: bool = False) -> AnalyticsOverviewResponse:
    now = datetime.now(timezone.utc)

    # Single lightweight pass over only the 6 needed columns (no full ORM rows / text blobs).
    grvs_stmt = select(
        Grievance.department_id,
        Grievance.broad_location_taluka,
        Grievance.status,
        Grievance.sensitive,
        Grievance.ai_auto_closed,
        Grievance.data_origin,
        Grievance.due_at,
    )
    if not include_synthetic:
        grvs_stmt = grvs_stmt.where(Grievance.data_origin != "SYNTHETIC_DEMO")

    rows = session.execute(grvs_stmt).all()
    depts = session.execute(
        select(Department.department_id, Department.department_name).order_by(Department.department_id)
    ).all()
    pending_hitl = (
        session.scalar(select(func.count()).select_from(HumanApproval).where(HumanApproval.status == "PENDING")) or 0
    )
    sla_active = (
        session.scalar(select(func.count()).select_from(SLAAlert).where(SLAAlert.acknowledged_by.is_(None))) or 0
    )

    total = len(rows)
    live = 0
    open_cnt = 0
    sensitive_cnt = 0
    ai_routed = 0
    dept_stats: dict[str, list[int]] = {}  # [total, open, sens_open, breached_open]
    taluka_map: dict[str, list[int]] = {}  # [total, open]

    for dept_id, taluka, grv_status, sensitive, ai_auto_closed, data_origin, due_at in rows:
        if data_origin == "LIVE_DEMO":
            live += 1
        if sensitive:
            sensitive_cnt += 1
        if ai_auto_closed:
            ai_routed += 1

        d_bucket = dept_stats.setdefault(dept_id, [0, 0, 0, 0])
        d_bucket[0] += 1

        t_bucket = taluka_map.setdefault(taluka, [0, 0])
        t_bucket[0] += 1

        if grv_status in OPEN_STATUSES:
            open_cnt += 1
            d_bucket[1] += 1
            t_bucket[1] += 1
            if sensitive:
                d_bucket[2] += 1
            due_cmp = due_at if due_at.tzinfo else due_at.replace(tzinfo=timezone.utc)
            if due_cmp < now:
                d_bucket[3] += 1

    dept_workload: list[DepartmentWorkloadItem] = []
    for dept_id, dept_name in depts:
        stats = dept_stats.get(dept_id)
        if stats or dept_id in {"D001", "D002", "D003", "D017", "D020"}:
            s = stats or [0, 0, 0, 0]
            dept_workload.append(
                DepartmentWorkloadItem(
                    department_id=dept_id,
                    department_name=dept_name,
                    open_count=s[1],
                    sensitive_count=s[2],
                    sla_breached_count=s[3],
                )
            )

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
