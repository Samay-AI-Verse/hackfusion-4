"""Category Master & Department Directory endpoints."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.core.security import AuthenticatedUser, get_current_user, require_roles
from app.repositories.ai_ports import (
    CategoryEmbeddingRecord,
    PgCategorySearchPort,
    SqlAlchemyCategoryCatalogPort,
    SqlAlchemyDepartmentDirectoryPort,
)
from app.schemas.grievances import CategoryCreateRequest, CategoryUpdateRequest
from app.services.engine_factory import get_shared_encoder
from database.schema import AuditLog, Department, Grievance, GrievanceCategory, User
from samadhan_ai.contracts import CategoryPolicyRecord, DepartmentRecord
from samadhan_ai.rag.category_classifier import build_category_embedding_text, compute_content_hash

router = APIRouter(tags=["Catalog & Policies"])


def _sync_category_index(db: Session, settings: BackendSettings) -> int:
    cats = SqlAlchemyCategoryCatalogPort(db).list_categories(active_only=True)
    depts = SqlAlchemyDepartmentDirectoryPort(db).list_departments()
    departments_by_id = {department.department_id: department for department in depts}
    index = PgCategorySearchPort(db)
    existing = index.get_category_embedding_metadata()
    encoder = get_shared_encoder(settings)
    records: list[CategoryEmbeddingRecord] = []

    for category in cats:
        department = departments_by_id.get(category.responsible_department_id)
        content = build_category_embedding_text(category, department)
        content_hash = compute_content_hash(content)
        metadata = (content_hash, settings.embedding_model, "v1")
        if existing.get(category.category_id) == metadata:
            continue
        embedding = encoder.encode_one(content)
        if len(embedding) != settings.embedding_dim:
            raise ValueError(
                f"Category embedding dimension mismatch: expected {settings.embedding_dim}, got {len(embedding)}."
            )
        records.append(
            CategoryEmbeddingRecord(
                category_id=category.category_id,
                embedding=embedding,
                embedding_model=settings.embedding_model,
                embedding_version="v1",
                content_hash=content_hash,
                content_for_embedding=content,
            )
        )
    return index.upsert_category_embeddings(records)


@router.get("/categories", response_model=list[CategoryPolicyRecord])
def list_categories(
    sensitive: bool | None = Query(default=None),
    department_id: str | None = Query(default=None),
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(get_current_user),
) -> list[CategoryPolicyRecord]:
    items = SqlAlchemyCategoryCatalogPort(db).list_categories(active_only=not include_inactive)
    if sensitive is not None:
        items = [c for c in items if c.sensitive == sensitive]
    if department_id:
        items = [c for c in items if c.responsible_department_id == department_id]
    return items


@router.post("/categories", response_model=CategoryPolicyRecord, status_code=201)
def create_category(
    req: CategoryCreateRequest,
    db: Session = Depends(get_db),
    admin: AuthenticatedUser = Depends(require_roles("ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> CategoryPolicyRecord:
    if db.get(GrievanceCategory, req.category_id) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Category ID already exists.")
    dept = db.get(Department, req.responsible_department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Responsible department not found.")
    if req.sensitive and req.auto_resolution_allowed:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Policy invariant violated: sensitive categories can NEVER enable auto_resolution_allowed.",
        )

    cat = GrievanceCategory(
        category_id=req.category_id.strip(),
        category=req.category.strip(),
        subcategory=req.subcategory.strip(),
        responsible_department_id=dept.department_id,
        responsible_department=dept.department_name,
        default_assignee=(req.default_assignee or f"{dept.department_name} - Duty Officer").strip(),
        sla_days=req.sla_days,
        sensitive=req.sensitive,
        identity_hiding=req.identity_hiding,
        default_priority=req.default_priority,
        auto_resolution_allowed=req.auto_resolution_allowed,
        policy_note=req.policy_note.strip(),
        description=req.description.strip() if req.description else None,
        is_active=req.is_active,
    )
    db.add(cat)
    db.add(
        AuditLog(
            actor="HUMAN_OFFICER",
            actor_user_id=admin.id,
            action_type="CATEGORY_CREATED",
            policy_rule=f"{cat.category_id}: {cat.category} -> {cat.subcategory}",
            affected_record=cat.category_id,
            reasoning_summary=f"Admin {admin.email} dynamically added active category {cat.category_id}.",
        )
    )
    db.commit()
    db.refresh(cat)
    _sync_category_index(db, settings)
    return SqlAlchemyCategoryCatalogPort._to_record(cat)


@router.patch("/categories/{category_id}", response_model=CategoryPolicyRecord)
def update_category_policy(
    category_id: str,
    req: CategoryUpdateRequest,
    db: Session = Depends(get_db),
    admin: AuthenticatedUser = Depends(require_roles("ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> CategoryPolicyRecord:
    cat = db.get(GrievanceCategory, category_id)
    if cat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found.")

    new_sensitive = req.sensitive if req.sensitive is not None else cat.sensitive
    new_auto = req.auto_resolution_allowed if req.auto_resolution_allowed is not None else cat.auto_resolution_allowed
    if new_sensitive and new_auto:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Policy invariant violated: sensitive categories can NEVER enable auto_resolution_allowed.",
        )

    if req.sla_days is not None:
        cat.sla_days = req.sla_days
    if req.sensitive is not None:
        cat.sensitive = req.sensitive
    if req.identity_hiding is not None:
        cat.identity_hiding = req.identity_hiding
    if req.auto_resolution_allowed is not None:
        cat.auto_resolution_allowed = req.auto_resolution_allowed
    if req.policy_note is not None:
        cat.policy_note = req.policy_note.strip()
    if req.description is not None:
        cat.description = req.description.strip()
    if req.is_active is not None:
        cat.is_active = req.is_active

    db.add(
        AuditLog(
            actor="HUMAN_OFFICER",
            actor_user_id=admin.id,
            action_type="POLICY_UPDATED",
            policy_rule=f"{cat.category_id}: sla={cat.sla_days}d, sensitive={cat.sensitive}, auto_res={cat.auto_resolution_allowed}",
            affected_record=cat.category_id,
            reasoning_summary=f"Admin {admin.email} updated category policy.",
        )
    )
    db.commit()
    db.refresh(cat)
    _sync_category_index(db, settings)
    return SqlAlchemyCategoryCatalogPort._to_record(cat)


@router.get("/departments", response_model=list[DepartmentRecord])
def list_departments(
    taluka: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(get_current_user),
) -> list[DepartmentRecord]:
    items = SqlAlchemyDepartmentDirectoryPort(db).list_departments()
    if taluka:
        t_low = taluka.strip().lower()
        items = [d for d in items if any(t.lower() == t_low for t in d.jurisdiction_talukas)]
    return items


# ---------------------------------------------------------------------------
# Department Management Module (Real DB-computed stats + RBAC)
# ---------------------------------------------------------------------------

class DepartmentHeadInfo(BaseModel):
    id: uuid.UUID
    full_name: str
    email: str
    phone_number: str | None = None
    designation: str | None = None
    employee_id: str | None = None
    account_status: str


class DepartmentStaffItem(BaseModel):
    id: uuid.UUID
    full_name: str
    email: str
    phone_number: str | None = None
    role: str
    designation: str | None = None
    employee_id: str | None = None
    account_status: str
    active_cases: int = 0
    resolved_cases: int = 0
    overdue_cases: int = 0
    created_at: datetime


class TalukaWorkloadItem(BaseModel):
    taluka: str
    total: int
    active: int
    pending_review: int
    in_progress: int
    resolved: int
    overdue: int
    critical: int


class MonthlyTrendItem(BaseModel):
    month: str
    assigned: int
    resolved: int


class DepartmentManagementSummary(BaseModel):
    department_id: str
    department_name: str
    service_scope: str
    jurisdiction_type: str
    jurisdiction_talukas: list[str]
    contact_email_demo: str
    contact_channel: str
    notes: str | None = None
    operational_status: Literal["ACTIVE", "ATTENTION", "CRITICAL"] = "ACTIVE"
    department_head: DepartmentHeadInfo | None = None
    total_staff: int = 0
    approved_officers: int = 0
    pending_staff_requests: int = 0
    total_cases: int = 0
    active_cases: int = 0
    pending_review_cases: int = 0
    in_progress_cases: int = 0
    resolved_cases: int = 0
    overdue_cases: int = 0
    critical_cases: int = 0
    resolution_rate: float = 0.0
    sla_compliance_rate: float = 0.0
    avg_resolution_hours: float | None = None
    taluka_workload: list[TalukaWorkloadItem] = []


class DepartmentManagementDetail(DepartmentManagementSummary):
    staff: list[DepartmentStaffItem] = []
    monthly_trends: list[MonthlyTrendItem] = []
    categories: list[CategoryPolicyRecord] = []


class DepartmentConfigUpdateRequest(BaseModel):
    department_name: str | None = Field(default=None, min_length=2, max_length=160)
    service_scope: str | None = Field(default=None, min_length=2, max_length=2000)
    contact_email_demo: str | None = Field(default=None, min_length=3, max_length=160)
    contact_channel: str | None = Field(default=None, min_length=2, max_length=80)
    jurisdiction_talukas: list[str] | None = None
    notes: str | None = Field(default=None, max_length=2000)


class DepartmentStaffUpdateRequest(BaseModel):
    account_status: Literal["APPROVED", "PENDING", "REJECTED"] | None = None
    role: Literal["DEPARTMENT", "OFFICER"] | None = None
    designation: str | None = Field(default=None, max_length=120)


def _compute_dept_summary(
    dept: Department,
    grievances: list[Grievance],
    staff_users: list[User],
    now: datetime,
    include_detail: bool = False,
) -> tuple[DepartmentManagementSummary, list[DepartmentStaffItem], list[MonthlyTrendItem]]:
    resolved_statuses = {"Resolved", "Closed"}
    total = len(grievances)
    resolved_list = [g for g in grievances if g.status in resolved_statuses]
    active_list = [g for g in grievances if g.status not in resolved_statuses]
    pending_review = sum(1 for g in active_list if g.status == "Pending Human Review")
    in_progress = sum(1 for g in active_list if g.status == "In Progress")
    overdue_list = []
    sla_compliant = 0
    res_hours: list[float] = []
    critical = sum(1 for g in active_list if g.priority in {"CRITICAL", "HIGH"})

    for g in grievances:
        due = g.due_at
        if due.tzinfo is None:
            due = due.replace(tzinfo=timezone.utc)
        if g.status in resolved_statuses:
            ref = g.updated_at
            if ref.tzinfo is None:
                ref = ref.replace(tzinfo=timezone.utc)
            if ref <= due:
                sla_compliant += 1
            created = g.created_at
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            hours = max(0.0, (ref - created).total_seconds() / 3600.0)
            res_hours.append(hours)
        else:
            if due < now:
                overdue_list.append(g)
            else:
                sla_compliant += 1

    overdue = len(overdue_list)
    resolution_rate = round((len(resolved_list) / total) * 100.0, 1) if total > 0 else 0.0
    sla_rate = round((sla_compliant / total) * 100.0, 1) if total > 0 else 100.0
    avg_hours = round(sum(res_hours) / len(res_hours), 1) if res_hours else None

    if overdue >= 10 or (total >= 5 and sla_rate < 60):
        op_status: Literal["ACTIVE", "ATTENTION", "CRITICAL"] = "CRITICAL"
    elif overdue > 0 or pending_review > 0:
        op_status = "ATTENTION"
    else:
        op_status = "ACTIVE"

    # Department head = approved DEPARTMENT user (fallback to any pending DEPARTMENT user)
    dept_heads = [u for u in staff_users if u.role == "DEPARTMENT"]
    head_user = next((u for u in dept_heads if u.account_status == "APPROVED"), dept_heads[0] if dept_heads else None)
    head_info = (
        DepartmentHeadInfo(
            id=head_user.id,
            full_name=head_user.full_name,
            email=head_user.email,
            phone_number=head_user.phone_number,
            designation=head_user.designation,
            employee_id=head_user.employee_id,
            account_status=head_user.account_status,
        )
        if head_user
        else None
    )

    approved_officers = sum(1 for u in staff_users if u.role == "OFFICER" and u.account_status == "APPROVED")
    pending_staff = sum(1 for u in staff_users if u.account_status == "PENDING")

    # Taluka-wise workload
    taluka_map: dict[str, list[Grievance]] = {}
    for t in dept.jurisdiction_talukas or []:
        taluka_map.setdefault(t, [])
    for g in grievances:
        t_key = g.broad_location_taluka or "Unspecified"
        taluka_map.setdefault(t_key, []).append(g)

    taluka_items: list[TalukaWorkloadItem] = []
    for t_name, t_list in taluka_map.items():
        if not t_list and t_name not in (dept.jurisdiction_talukas or []):
            continue
        t_res = sum(1 for g in t_list if g.status in resolved_statuses)
        t_act = len(t_list) - t_res
        t_rev = sum(1 for g in t_list if g.status == "Pending Human Review")
        t_ip = sum(1 for g in t_list if g.status == "In Progress")
        t_crit = sum(1 for g in t_list if g.status not in resolved_statuses and g.priority in {"CRITICAL", "HIGH"})
        t_ov = 0
        for g in t_list:
            if g.status not in resolved_statuses:
                d_at = g.due_at if g.due_at.tzinfo else g.due_at.replace(tzinfo=timezone.utc)
                if d_at < now:
                    t_ov += 1
        taluka_items.append(
            TalukaWorkloadItem(
                taluka=t_name,
                total=len(t_list),
                active=t_act,
                pending_review=t_rev,
                in_progress=t_ip,
                resolved=t_res,
                overdue=t_ov,
                critical=t_crit,
            )
        )
    taluka_items.sort(key=lambda x: (-x.active, -x.overdue, x.taluka))

    staff_items: list[DepartmentStaffItem] = []
    monthly_items: list[MonthlyTrendItem] = []
    if include_detail:
        cases_by_officer: dict[uuid.UUID, list[Grievance]] = {}
        for g in grievances:
            if g.assigned_officer_id:
                cases_by_officer.setdefault(g.assigned_officer_id, []).append(g)
        for u in sorted(staff_users, key=lambda x: (0 if x.role == "DEPARTMENT" else 1, x.full_name)):
            u_cases = cases_by_officer.get(u.id, [])
            u_res = sum(1 for g in u_cases if g.status in resolved_statuses)
            u_act = len(u_cases) - u_res
            u_ov = sum(
                1
                for g in u_cases
                if g.status not in resolved_statuses
                and (g.due_at if g.due_at.tzinfo else g.due_at.replace(tzinfo=timezone.utc)) < now
            )
            staff_items.append(
                DepartmentStaffItem(
                    id=u.id,
                    full_name=u.full_name,
                    email=u.email,
                    phone_number=u.phone_number,
                    role=u.role,
                    designation=u.designation,
                    employee_id=u.employee_id,
                    account_status=u.account_status,
                    active_cases=u_act,
                    resolved_cases=u_res,
                    overdue_cases=u_ov,
                    created_at=u.created_at,
                )
            )

        month_buckets: dict[str, dict[str, int]] = {}
        for g in grievances:
            c_at = g.created_at if g.created_at.tzinfo else g.created_at.replace(tzinfo=timezone.utc)
            key = c_at.strftime("%Y-%m")
            bucket = month_buckets.setdefault(key, {"assigned": 0, "resolved": 0})
            bucket["assigned"] += 1
            if g.status in resolved_statuses:
                bucket["resolved"] += 1
        monthly_items = [
            MonthlyTrendItem(month=k, assigned=v["assigned"], resolved=v["resolved"])
            for k, v in sorted(month_buckets.items())[-6:]
        ]

    summary = DepartmentManagementSummary(
        department_id=dept.department_id,
        department_name=dept.department_name,
        service_scope=dept.service_scope,
        jurisdiction_type=dept.jurisdiction_type,
        jurisdiction_talukas=list(dept.jurisdiction_talukas or []),
        contact_email_demo=dept.contact_email_demo,
        contact_channel=dept.contact_channel,
        notes=dept.notes,
        operational_status=op_status,
        department_head=head_info,
        total_staff=len(staff_users),
        approved_officers=approved_officers,
        pending_staff_requests=pending_staff,
        total_cases=total,
        active_cases=len(active_list),
        pending_review_cases=pending_review,
        in_progress_cases=in_progress,
        resolved_cases=len(resolved_list),
        overdue_cases=overdue,
        critical_cases=critical,
        resolution_rate=resolution_rate,
        sla_compliance_rate=sla_rate,
        avg_resolution_hours=avg_hours,
        taluka_workload=taluka_items,
    )
    return summary, staff_items, monthly_items


@router.get("/departments/management", response_model=list[DepartmentManagementSummary])
def list_departments_management(
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("ADMIN", "DEPARTMENT", "OFFICER")),
) -> list[DepartmentManagementSummary]:
    now = datetime.now(timezone.utc)
    dept_stmt = select(Department).order_by(Department.department_id)
    if actor.role != "ADMIN" and actor.department_id:
        dept_stmt = dept_stmt.where(Department.department_id == actor.department_id)
    departments = db.scalars(dept_stmt).all()
    dept_ids = [d.department_id for d in departments]
    if not dept_ids:
        return []

    grievances = db.execute(
        select(
            Grievance.department_id,
            Grievance.broad_location_taluka,
            Grievance.status,
            Grievance.priority,
            Grievance.due_at,
            Grievance.created_at,
            Grievance.updated_at,
            Grievance.assigned_officer_id,
        ).where(
            Grievance.department_id.in_(dept_ids),
            Grievance.data_origin != "SYNTHETIC_DEMO",
        )
    ).all()
    users = db.scalars(
        select(User).where(User.department_id.in_(dept_ids), User.role.in_(["DEPARTMENT", "OFFICER"]))
    ).all()

    g_by_dept: dict[str, list] = {}
    for g in grievances:
        g_by_dept.setdefault(g.department_id, []).append(g)
    u_by_dept: dict[str, list[User]] = {}
    for u in users:
        if u.department_id:
            u_by_dept.setdefault(u.department_id, []).append(u)

    return [
        _compute_dept_summary(d, g_by_dept.get(d.department_id, []), u_by_dept.get(d.department_id, []), now)[0]
        for d in departments
    ]


@router.get("/departments/{department_id}/management", response_model=DepartmentManagementDetail)
def get_department_management(
    department_id: str,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("ADMIN", "DEPARTMENT", "OFFICER")),
) -> DepartmentManagementDetail:
    if actor.role != "ADMIN" and actor.department_id != department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only access your own department.",
        )
    dept = db.get(Department, department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Department not found.")

    now = datetime.now(timezone.utc)
    grievances = list(
        db.execute(
            select(
                Grievance.department_id,
                Grievance.broad_location_taluka,
                Grievance.status,
                Grievance.priority,
                Grievance.due_at,
                Grievance.created_at,
                Grievance.updated_at,
                Grievance.assigned_officer_id,
            ).where(
                Grievance.department_id == department_id,
                Grievance.data_origin != "SYNTHETIC_DEMO",
            )
        ).all()
    )
    users = list(
        db.scalars(
            select(User).where(User.department_id == department_id, User.role.in_(["DEPARTMENT", "OFFICER"]))
        ).all()
    )
    summary, staff, trends = _compute_dept_summary(dept, grievances, users, now, include_detail=True)
    categories = [
        c
        for c in SqlAlchemyCategoryCatalogPort(db).list_categories(active_only=False)
        if c.responsible_department_id == department_id
    ]
    return DepartmentManagementDetail(
        **summary.model_dump(),
        staff=staff,
        monthly_trends=trends,
        categories=categories,
    )


class DepartmentCreateRequest(BaseModel):
    department_id: str = Field(min_length=2, max_length=16)
    department_name: str = Field(min_length=2, max_length=160)
    service_scope: str = Field(min_length=2, max_length=2000)
    jurisdiction_type: str = Field(default="DISTRICT", min_length=2, max_length=64)
    jurisdiction_talukas: list[str] = Field(default_factory=list)
    contact_email_demo: str = Field(min_length=3, max_length=160)
    contact_channel: str = Field(default="Portal", min_length=2, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)


@router.post("/departments", response_model=DepartmentRecord, status_code=201)
def create_department(
    req: DepartmentCreateRequest,
    db: Session = Depends(get_db),
    admin: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> DepartmentRecord:
    dept_id = req.department_id.strip().upper()
    if db.get(Department, dept_id) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Department ID '{dept_id}' already exists.",
        )
    talukas = [t.strip() for t in req.jurisdiction_talukas if t.strip()]
    dept = Department(
        department_id=dept_id,
        scope_id="district_nanded_demo",
        department_name=req.department_name.strip(),
        service_scope=req.service_scope.strip(),
        jurisdiction_type=req.jurisdiction_type.strip().upper(),
        jurisdiction_mapping=", ".join(talukas) if talukas else "District-wide",
        jurisdiction_talukas=talukas,
        contact_email_demo=req.contact_email_demo.strip(),
        contact_channel=req.contact_channel.strip(),
        mock_webhook_id=f"MOCK-WEBHOOK-{dept_id}",
        is_real_contact=False,
        notes=req.notes.strip() if req.notes else None,
    )
    db.add(dept)
    db.add(
        AuditLog(
            actor="HUMAN_OFFICER",
            actor_user_id=admin.id,
            action_type="DEPARTMENT_CREATED",
            affected_record=dept_id,
            reasoning_summary=f"Admin {admin.email} created new department {dept_id} ({dept.department_name}).",
        )
    )
    db.commit()
    db.refresh(dept)
    return SqlAlchemyDepartmentDirectoryPort._to_record(dept)


@router.patch("/departments/{department_id}", response_model=DepartmentRecord)
def update_department_config(
    department_id: str,
    req: DepartmentConfigUpdateRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("ADMIN", "DEPARTMENT")),
) -> DepartmentRecord:
    if actor.role == "DEPARTMENT" and actor.department_id != department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Department heads can only update their own department.",
        )
    dept = db.get(Department, department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Department not found.")

    if req.department_name is not None and actor.role == "ADMIN":
        dept.department_name = req.department_name.strip()
    if req.service_scope is not None:
        dept.service_scope = req.service_scope.strip()
    if req.contact_email_demo is not None:
        dept.contact_email_demo = req.contact_email_demo.strip()
    if req.contact_channel is not None:
        dept.contact_channel = req.contact_channel.strip()
    if req.jurisdiction_talukas is not None and actor.role == "ADMIN":
        cleaned = [t.strip() for t in req.jurisdiction_talukas if t.strip()]
        if cleaned:
            dept.jurisdiction_talukas = cleaned
    if req.notes is not None:
        dept.notes = req.notes.strip() or None

    db.add(
        AuditLog(
            actor="HUMAN_OFFICER",
            actor_user_id=actor.id,
            action_type="DEPARTMENT_CONFIG_UPDATED",
            affected_record=department_id,
            reasoning_summary=f"{actor.email} updated configuration for department {department_id}.",
        )
    )
    db.commit()
    db.refresh(dept)
    return SqlAlchemyDepartmentDirectoryPort._to_record(dept)


@router.patch("/departments/{department_id}/staff/{user_id}", response_model=DepartmentStaffItem)
def update_department_staff(
    department_id: str,
    user_id: uuid.UUID,
    req: DepartmentStaffUpdateRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("ADMIN", "DEPARTMENT")),
) -> DepartmentStaffItem:
    if actor.role == "DEPARTMENT" and actor.department_id != department_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Department heads can only manage staff in their own department.",
        )
    target = db.get(User, user_id)
    if target is None or target.department_id != department_id or target.role not in ("DEPARTMENT", "OFFICER"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff member not found in department.")

    if req.role is not None:
        if actor.role != "ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only District Admin can appoint or change a Department Head.",
            )
        target.role = req.role
    if req.account_status is not None:
        if actor.role == "DEPARTMENT" and target.role == "DEPARTMENT":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Department heads cannot modify other Department Head accounts.",
            )
        target.account_status = req.account_status
    if req.designation is not None:
        target.designation = req.designation.strip() or None

    db.add(
        AuditLog(
            actor="HUMAN_OFFICER",
            actor_user_id=actor.id,
            action_type="DEPARTMENT_STAFF_UPDATED",
            affected_record=target.email,
            reasoning_summary=f"{actor.email} updated {target.email} (role={target.role}, status={target.account_status}) in {department_id}.",
        )
    )
    db.commit()
    db.refresh(target)

    now = datetime.now(timezone.utc)
    resolved_statuses = {"Resolved", "Closed"}
    u_cases = list(db.scalars(select(Grievance).where(Grievance.assigned_officer_id == target.id)).all())
    u_res = sum(1 for g in u_cases if g.status in resolved_statuses)
    u_act = len(u_cases) - u_res
    u_ov = sum(
        1
        for g in u_cases
        if g.status not in resolved_statuses
        and (g.due_at if g.due_at.tzinfo else g.due_at.replace(tzinfo=timezone.utc)) < now
    )
    return DepartmentStaffItem(
        id=target.id,
        full_name=target.full_name,
        email=target.email,
        phone_number=target.phone_number,
        role=target.role,
        designation=target.designation,
        employee_id=target.employee_id,
        account_status=target.account_status,
        active_cases=u_act,
        resolved_cases=u_res,
        overdue_cases=u_ov,
        created_at=target.created_at,
    )
