"""Category Master & Department Directory endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.core.security import AuthenticatedUser, get_current_user, require_roles
from app.repositories.ai_ports import (
    PgCategorySearchPort,
    SqlAlchemyCategoryCatalogPort,
    SqlAlchemyDepartmentDirectoryPort,
)
from app.schemas.grievances import CategoryCreateRequest, CategoryUpdateRequest
from app.services.engine_factory import get_shared_encoder
from database.schema import AuditLog, Department, GrievanceCategory
from samadhan_ai.contracts import CategoryPolicyRecord, DepartmentRecord
from samadhan_ai.rag.category_classifier import SemanticCategoryClassifier

router = APIRouter(tags=["Catalog & Policies"])


def _sync_category_index(db: Session, settings: BackendSettings) -> int:
    classifier = SemanticCategoryClassifier(
        encoder=get_shared_encoder(settings),
        model_name=settings.embedding_model,
        expected_dim=settings.embedding_dim,
        category_search_port=PgCategorySearchPort(db),
    )
    cats = SqlAlchemyCategoryCatalogPort(db).list_categories(active_only=True)
    depts = SqlAlchemyDepartmentDirectoryPort(db).list_departments()
    return classifier.sync_categories(cats, departments=depts)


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
