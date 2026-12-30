"""FastAPI routes for HackFusion 4.0 Extensions (01 - 07)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import AuthenticatedUser, require_roles
from app.services import (
    escalation_service,
    evidence_verify_service,
    grievance_service,
    policy_engine_service,
    security_guard_service,
    storage_service,
    workflow_dag_service,
)
from app.services.policy_engine_service import PolicyValidationError
from database.schema import AuditLog, Grievance, HumanApproval, User

router = APIRouter(prefix="/extensions", tags=["HackFusion 4.0 Extensions"])


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------

class SecurityCheckRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    source_type: str = "CITIZEN_INPUT"
    grievance_id: uuid.UUID | None = None
    actor_role: str = "CITIZEN"
    sensitive_case: bool = False


class TransferTaskRequest(BaseModel):
    to_department_id: str = Field(min_length=2, max_length=16)
    progress_changed: bool = False
    note: str = ""


class DisputeRequest(BaseModel):
    reason: str = "Citizen disputed resolution — problem persists."
    trigger_suffix: str | None = None


class AdvanceClockRequest(BaseModel):
    hours: float = Field(gt=0, le=720)


class ProposeInspectionRequest(BaseModel):
    category_id: str
    taluka: str
    locality: str
    case_ids: list[str]
    possible_root_cause: str
    uncertainty_note: str
    proposed_action: str


class OfflineSubmitRequest(BaseModel):
    idempotency_key: str = Field(min_length=4, max_length=128)
    complaint_text: str = Field(min_length=3, max_length=4000)
    category_id: str = "C001"
    taluka: str = "Nanded"
    locality: str = "Station Road"


class IdentityRevealRequest(BaseModel):
    reason: str = Field(min_length=8, max_length=500)


class IdentityRevealApproveRequest(BaseModel):
    note: str = Field(default="Verified need-to-know justification.", max_length=500)


# ---------------------------------------------------------------------------
# Extension 01: Live Policy & Schema Changes
# ---------------------------------------------------------------------------

@router.get("/policy/status")
def policy_status(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return policy_engine_service.get_policy_status(db)


@router.get("/policy/preview/{version_code}")
def policy_preview(
    version_code: str,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    try:
        return policy_engine_service.preview_policy_impact(db, version_code.upper())
    except PolicyValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.to_dict()) from exc


@router.post("/policy/activate/{version_code}")
def policy_activate(
    version_code: str,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> dict[str, Any]:
    try:
        return policy_engine_service.activate_policy_version(
            db, version_code.upper(), actor_user_id=actor.id
        )
    except PolicyValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=exc.to_dict()) from exc


@router.post("/policy/rollback/{version_code}")
def policy_rollback(
    version_code: str,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> dict[str, Any]:
    try:
        return policy_engine_service.rollback_to_version(db, version_code.upper(), actor_user_id=actor.id)
    except PolicyValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.to_dict()) from exc


@router.post("/policy/test-invalid/{filename}")
def policy_test_invalid(
    filename: str,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> dict[str, Any]:
    try:
        return policy_engine_service.test_invalid_v3_file(db, filename, actor_user_id=actor.id)
    except PolicyValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.to_dict()) from exc


@router.get("/policy/batch-eval/{version_code}")
def policy_batch_eval(
    version_code: str,
    limit: int = Query(default=8000, ge=1, le=8000),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    try:
        return policy_engine_service.evaluate_policy_cases_batch(version_code.upper(), sample_limit=limit)
    except PolicyValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=exc.to_dict()) from exc


# ---------------------------------------------------------------------------
# Extension 02: Adversarial Inputs & Prompt Injection Firewall
# ---------------------------------------------------------------------------

@router.post("/security/inspect")
def security_inspect(
    req: SecurityCheckRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN", "CITIZEN")),
) -> dict[str, Any]:
    return security_guard_service.inspect_and_sanitize_text(
        db,
        req.text,
        source_type=req.source_type,
        grievance_id=req.grievance_id,
        actor_role=req.actor_role or actor.role,
        sensitive_case=req.sensitive_case,
    )


@router.get("/security/events")
def security_events(
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> list[dict[str, Any]]:
    return security_guard_service.list_security_events(db, limit=limit)


# ---------------------------------------------------------------------------
# Extension 03: Department Dependencies & Hand-off Loops
# ---------------------------------------------------------------------------

@router.post("/tasks/{grievance_id}/init-burst-pipe")
def init_burst_pipe(
    grievance_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    try:
        return workflow_dag_service.create_burst_pipe_workflow(db, grievance_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/tasks/{grievance_id}")
def get_tasks(
    grievance_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    try:
        return workflow_dag_service.get_grievance_tasks(db, grievance_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/tasks/item/{task_id}/complete")
def complete_task(
    task_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    try:
        return workflow_dag_service.complete_task(db, task_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/tasks/item/{task_id}/transfer")
def transfer_task(
    task_id: uuid.UUID,
    req: TransferTaskRequest,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    try:
        return workflow_dag_service.transfer_task(
            db,
            task_id,
            req.to_department_id,
            progress_changed=req.progress_changed,
            note=req.note,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Extension 04: Field Verification & Anti-Spoofing
# ---------------------------------------------------------------------------

@router.post("/evidence/{grievance_id}/verify")
async def verify_evidence(
    grievance_id: uuid.UUID,
    after_photo: UploadFile = File(...),
    before_photo: UploadFile | None = File(default=None),
    complaint_lat: float | None = Form(default=None),
    complaint_lng: float | None = Form(default=None),
    after_lat: float | None = Form(default=None),
    after_lng: float | None = Form(default=None),
    captured_at_iso: str | None = Form(default=None),
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    after_bytes = await after_photo.read()
    before_bytes = await before_photo.read() if before_photo is not None else None
    try:
        return evidence_verify_service.verify_repair_evidence(
            db,
            grievance_id,
            after_bytes=after_bytes,
            after_filename=after_photo.filename or "after.jpg",
            before_bytes=before_bytes,
            complaint_lat=complaint_lat,
            complaint_lng=complaint_lng,
            after_lat=after_lat,
            after_lng=after_lng,
            captured_at_iso=captured_at_iso,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/evidence/{grievance_id}")
def list_evidence(
    grievance_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> list[dict[str, Any]]:
    return evidence_verify_service.list_evidence_for_grievance(db, grievance_id)


# ---------------------------------------------------------------------------
# Extension 05: Silent Citizens & Idempotent Offline Retry
# ---------------------------------------------------------------------------

@router.post("/silent-citizens/scan")
def scan_silent(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return escalation_service.scan_silent_citizens(db)


@router.post("/offline/submit")
def offline_idempotent_submit(
    req: OfflineSubmitRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("CITIZEN", "OFFICER", "ADMIN")),
) -> dict[str, Any]:
    """Idempotent offline queue retry: same idempotency_key ALWAYS returns the exact same grievance ID."""
    existing = db.scalar(select(Grievance).where(Grievance.idempotency_key == req.idempotency_key))
    if existing is not None:
        return {
            "deduplicated": True,
            "grievance_id": str(existing.id),
            "tracking_code": existing.tracking_code,
            "status": existing.status,
            "message": "Duplicate offline retry safely deduplicated; original reference returned.",
        }

    from datetime import date, datetime, time, timedelta, timezone
    from database.schema import GrievanceCategory

    cat = db.get(GrievanceCategory, req.category_id)
    if cat is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown category_id '{req.category_id}'.")

    today = date(2026, 12, 29)
    tracking = f"SS-{today.strftime('%Y')}-{uuid.uuid4().hex[:6].upper()}"
    due = datetime.combine(today + timedelta(days=cat.sla_days), time(23, 59, 59, tzinfo=timezone.utc))
    grv = Grievance(
        tracking_code=tracking,
        idempotency_key=req.idempotency_key,
        citizen_id=actor.id,
        complaint_text=req.complaint_text,
        category_id=cat.category_id,
        department_id=cat.responsible_department_id,
        broad_location_taluka=req.taluka,
        broad_location_locality=req.locality,
        submission_date=today,
        status="Submitted",
        priority=cat.default_priority,
        sla_days=cat.sla_days,
        due_at=due,
        original_due_at=due,
        sensitive=cat.sensitive,
        identity_hiding=cat.identity_hiding,
    )
    db.add(grv)
    db.commit()
    return {
        "deduplicated": False,
        "grievance_id": str(grv.id),
        "tracking_code": grv.tracking_code,
        "status": grv.status,
        "message": "Offline grievance synced and saved once.",
    }


# ---------------------------------------------------------------------------
# Extension 06: Recurring Hotspots (Burst vs Chronic)
# ---------------------------------------------------------------------------

@router.get("/hotspots/analyze")
def hotspots_analyze(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return escalation_service.analyze_hotspots(db)


@router.post("/hotspots/propose-inspection")
def hotspots_propose(
    req: ProposeInspectionRequest,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return escalation_service.propose_preventive_inspection(db, **req.model_dump())


# ---------------------------------------------------------------------------
# Extension 07: Simulated Clock, Reopening & Escalations
# ---------------------------------------------------------------------------

@router.get("/clock")
def clock_state(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return escalation_service.get_clock_state(db)


@router.post("/clock/advance")
def clock_advance(
    req: AdvanceClockRequest,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return escalation_service.advance_clock(db, req.hours)


@router.post("/clock/reset")
def clock_reset(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return escalation_service.reset_clock(db)


@router.post("/escalations/{grievance_id}/dispute")
def escalate_dispute(
    grievance_id: uuid.UUID,
    req: DisputeRequest,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN", "CITIZEN")),
) -> dict[str, Any]:
    try:
        return escalation_service.dispute_and_reopen(
            db, grievance_id, reason=req.reason, trigger_suffix=req.trigger_suffix
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/escalations/scan")
def escalate_scan(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return escalation_service.run_simulated_escalation_scan(db)


@router.get("/escalations/{grievance_id}/timeline")
def escalate_timeline(
    grievance_id: uuid.UUID,
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN", "CITIZEN")),
) -> dict[str, Any]:
    try:
        return escalation_service.get_escalation_timeline(db, grievance_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Dual-Authority Break-Glass Identity Reveal (2 Distinct Authorities Required)
# ---------------------------------------------------------------------------

REQUIRED_REVEAL_APPROVALS = 3


def _serialize_identity_state(
    db: Session,
    grv: Grievance,
    actor: AuthenticatedUser,
    approval: HumanApproval | None,
) -> dict[str, Any]:
    masked_label = (
        f"Protected Reporter ({grv.tracking_code})"
        if grv.identity_hiding
        else f"Anonymous Citizen ({grv.tracking_code})"
    )
    if approval is None:
        return {
            "grievance_id": str(grv.id),
            "tracking_code": grv.tracking_code,
            "is_masked": True,
            "display_name": masked_label,
            "status": "HIDDEN",
            "approvals_count": 0,
            "required_approvals": REQUIRED_REVEAL_APPROVALS,
            "approvals": [],
            "reason": None,
            "can_request": True,
            "can_approve": False,
            "revealed_identity": None,
        }

    payload = dict(approval.gate_payload or {})
    approvals: list[dict[str, Any]] = list(payload.get("approvals") or [])
    unique_ids = {str(a.get("user_id")) for a in approvals if a.get("user_id")}
    already_approved = str(actor.id) in unique_ids
    is_unlocked = approval.status == "APPROVED" and len(unique_ids) >= REQUIRED_REVEAL_APPROVALS

    revealed_identity: dict[str, Any] | None = None
    display_name = masked_label
    if is_unlocked and grv.citizen_id:
        citizen = db.get(User, grv.citizen_id)
        if citizen is not None:
            display_name = citizen.full_name or masked_label
            revealed_identity = {
                "full_name": citizen.full_name,
                "email": citizen.email,
                "phone_number": citizen.phone_number,
            }

    return {
        "grievance_id": str(grv.id),
        "tracking_code": grv.tracking_code,
        "is_masked": not is_unlocked,
        "display_name": display_name,
        "status": approval.status,
        "approvals_count": len(unique_ids),
        "required_approvals": REQUIRED_REVEAL_APPROVALS,
        "approvals": approvals,
        "reason": payload.get("reason"),
        "can_request": approval.status in {"REJECTED", "REVOKED"},
        "can_approve": approval.status == "PENDING" and not already_approved,
        "revealed_identity": revealed_identity,
    }


def _latest_identity_approval(db: Session, grievance_id: uuid.UUID) -> HumanApproval | None:
    return db.scalar(
        select(HumanApproval)
        .where(
            HumanApproval.grievance_id == grievance_id,
            HumanApproval.reason_code == "IDENTITY_REVEAL",
        )
        .order_by(desc(HumanApproval.created_at))
    )


@router.get("/identity/{grievance_id}")
def get_identity_reveal_status(
    grievance_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    grv = db.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    grievance_service._assert_can_view_grievance(grv, actor, db)
    return _serialize_identity_state(db, grv, actor, _latest_identity_approval(db, grievance_id))


@router.post("/identity/{grievance_id}/request")
def request_identity_reveal(
    grievance_id: uuid.UUID,
    req: IdentityRevealRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    grv = db.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    grievance_service._assert_can_view_grievance(grv, actor, db)

    latest = _latest_identity_approval(db, grievance_id)
    if latest is not None and latest.status in {"PENDING", "APPROVED"}:
        return _serialize_identity_state(db, grv, actor, latest)

    now_iso = datetime.now(timezone.utc).isoformat()
    reason = req.reason.strip()
    approval = HumanApproval(
        grievance_id=grv.id,
        thread_id=f"identity-reveal:{grv.id}",
        reason_code="IDENTITY_REVEAL",
        status="PENDING",
        reviewer_id=actor.id,
        reviewer_notes=reason,
        gate_payload={
            "required_approvals": REQUIRED_REVEAL_APPROVALS,
            "reason": reason,
            "approvals": [
                {
                    "user_id": str(actor.id),
                    "email": actor.email,
                    "full_name": actor.full_name,
                    "role": actor.role,
                    "department_id": actor.department_id,
                    "note": reason,
                    "at": now_iso,
                }
            ],
        },
    )
    db.add(approval)
    db.add(
        AuditLog(
            grievance_id=grv.id,
            actor="HUMAN_OFFICER",
            actor_user_id=actor.id,
            action_type="IDENTITY_REVEAL_REQUESTED",
            policy_rule="DUAL_AUTHORITY_BREAK_GLASS_1_OF_3",
            affected_record=grv.tracking_code,
            reasoning_summary=f"Authority 1/3 ({actor.role} {actor.email}) requested identity reveal. Reason: {reason}. Identity remains HIDDEN.",
        )
    )
    db.commit()
    db.refresh(approval)
    return _serialize_identity_state(db, grv, actor, approval)


@router.post("/identity/{grievance_id}/approve")
def approve_identity_reveal(
    grievance_id: uuid.UUID,
    req: IdentityRevealApproveRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    grv = db.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    grievance_service._assert_can_view_grievance(grv, actor, db)

    approval = _latest_identity_approval(db, grievance_id)
    if approval is None or approval.status != "PENDING":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pending identity reveal request found. Submit a reveal request first.",
        )

    payload = dict(approval.gate_payload or {})
    approvals: list[dict[str, Any]] = list(payload.get("approvals") or [])
    unique_ids = {str(a.get("user_id")) for a in approvals if a.get("user_id")}
    if str(actor.id) in unique_ids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Self-approval blocked: a DIFFERENT second authority must approve this identity reveal.",
        )

    now_dt = datetime.now(timezone.utc)
    approvals.append(
        {
            "user_id": str(actor.id),
            "email": actor.email,
            "full_name": actor.full_name,
            "role": actor.role,
            "department_id": actor.department_id,
            "note": req.note.strip() or "Approved.",
            "at": now_dt.isoformat(),
        }
    )
    payload["approvals"] = approvals
    approval.gate_payload = payload
    approval.reviewer_id = actor.id
    approval.reviewer_notes = req.note.strip()
    approvals_count = len({str(a.get("user_id")) for a in approvals if a.get("user_id")})
    if approvals_count >= REQUIRED_REVEAL_APPROVALS:
        approval.status = "APPROVED"
        approval.decided_at = now_dt

    db.add(
        AuditLog(
            grievance_id=grv.id,
            actor="HUMAN_OFFICER",
            actor_user_id=actor.id,
            action_type="IDENTITY_REVEAL_APPROVED",
            policy_rule=f"MULTI_AUTHORITY_BREAK_GLASS_{approvals_count}_OF_{REQUIRED_REVEAL_APPROVALS}",
            affected_record=grv.tracking_code,
            reasoning_summary=(
                f"Authority {approvals_count}/{REQUIRED_REVEAL_APPROVALS} ({actor.role} {actor.email}) approved "
                f"identity reveal. "
                + (
                    "All 3 approvals complete — real citizen identity unlocked and logged."
                    if approvals_count >= REQUIRED_REVEAL_APPROVALS
                    else "Identity remains HIDDEN until all 3 authorities approve."
                )
            ),
        )
    )
    db.commit()
    db.refresh(approval)
    return _serialize_identity_state(db, grv, actor, approval)


@router.post("/identity/{grievance_id}/revoke")
def revoke_identity_reveal(
    grievance_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    grv = db.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    grievance_service._assert_can_view_grievance(grv, actor, db)

    approval = _latest_identity_approval(db, grievance_id)
    if approval is not None and approval.status in {"PENDING", "APPROVED"}:
        approval.status = "REJECTED"
        approval.decided_at = datetime.now(timezone.utc)
        db.add(
            AuditLog(
                grievance_id=grv.id,
                actor="HUMAN_OFFICER",
                actor_user_id=actor.id,
                action_type="IDENTITY_REVEAL_REVOKED",
                policy_rule="DUAL_AUTHORITY_BREAK_GLASS_REMASK",
                affected_record=grv.tracking_code,
                reasoning_summary=f"{actor.role} ({actor.email}) revoked/re-masked citizen identity.",
            )
        )
        db.commit()
        db.refresh(approval)
    return _serialize_identity_state(db, grv, actor, approval)


# Helper for UI selector
@router.get("/storage/status")
def storage_status(
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, Any]:
    return storage_service.get_storage_status()


@router.get("/cases/recent")
def list_recent_cases(
    limit: int = Query(default=20, ge=1, le=100),
    include_synthetic: bool = Query(default=False),
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> list[dict[str, Any]]:
    stmt = select(Grievance)
    if not include_synthetic:
        stmt = stmt.where(Grievance.data_origin != "SYNTHETIC_DEMO")
    rows = db.scalars(stmt.order_by(desc(Grievance.created_at)).limit(limit)).all()
    return [
        {
            "id": str(g.id),
            "tracking_code": g.tracking_code,
            "category_id": g.category_id,
            "department_id": g.department_id,
            "taluka": g.broad_location_taluka,
            "locality": g.broad_location_locality,
            "status": g.status,
            "sla_days": g.sla_days,
            "due_at": g.due_at.isoformat(),
            "policy_version": g.policy_version,
            "escalation_level": g.escalation_level,
            "missing_required_fields": g.missing_required_fields,
            "priority": g.priority,
            "ai_summary": g.ai_summary or "",
            "complaint_text": (g.complaint_text or "")[:220],
        }
        for g in rows
    ]


# ---------------------------------------------------------------------------
# Extension 08: Multi-Authority Quorum Identity Unmasking (Break-Glass Privacy)
# ---------------------------------------------------------------------------

_PRIVACY_TABLE_READY = False


def _ensure_privacy_table(db: Session) -> None:
    global _PRIVACY_TABLE_READY
    if _PRIVACY_TABLE_READY:
        return
    from sqlalchemy import Connection, text

    with db.begin_nested():
        exists = db.execute(text("SELECT to_regclass('public.identity_unmask_requests')")).scalar()
    if exists:
        _PRIVACY_TABLE_READY = True
        return
    bind = db.get_bind()
    engine = bind.engine if isinstance(bind, Connection) else bind
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS identity_unmask_requests (
                    id UUID PRIMARY KEY,
                    grievance_id UUID NOT NULL REFERENCES grievances(id) ON DELETE CASCADE,
                    requested_by_id UUID NOT NULL,
                    requested_by_name VARCHAR(160) NOT NULL,
                    requested_by_role VARCHAR(32) NOT NULL,
                    reason TEXT NOT NULL,
                    required_quorum INT NOT NULL DEFAULT 2,
                    approvers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                    status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
                    expires_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
        )
    _PRIVACY_TABLE_READY = True


class UnmaskRequestBody(BaseModel):
    reason: str = Field(min_length=8, max_length=500)
    required_quorum: int = Field(default=2, ge=2, le=3)


@router.get("/privacy/requests")
def list_privacy_quorum_cases(
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    """List anonymous/sensitive complaints with multi-authority unmasking quorum status."""
    from datetime import datetime, timezone
    from sqlalchemy import text
    from database.schema import User

    _ensure_privacy_table(db)
    now = datetime.now(timezone.utc)

    rows = db.scalars(
        select(Grievance)
        .where((Grievance.identity_hiding.is_(True)) | (Grievance.sensitive.is_(True)))
        .order_by(desc(Grievance.created_at))
        .limit(30)
    ).all()

    req_rows = db.execute(
        text(
            """
            SELECT id, grievance_id, requested_by_id, requested_by_name, requested_by_role,
                   reason, required_quorum, approvers_json, status, expires_at, created_at
            FROM identity_unmask_requests
            ORDER BY created_at DESC
            LIMIT 100
            """
        )
    ).mappings().all()

    latest_by_grv: dict[str, dict[str, Any]] = {}
    for r in req_rows:
        gid = str(r["grievance_id"])
        if gid not in latest_by_grv:
            approvers = list(r["approvers_json"] or [])
            exp = r["expires_at"]
            eff_status = r["status"]
            if eff_status == "UNLOCKED" and exp is not None and exp <= now:
                eff_status = "EXPIRED"
            latest_by_grv[gid] = {
                "request_id": str(r["id"]),
                "requested_by_id": str(r["requested_by_id"]),
                "requested_by_name": r["requested_by_name"],
                "requested_by_role": r["requested_by_role"],
                "reason": r["reason"],
                "required_quorum": int(r["required_quorum"]),
                "approvers": approvers,
                "approvals_count": len(approvers),
                "status": eff_status,
                "expires_at": exp.isoformat() if exp else None,
                "created_at": r["created_at"].isoformat() if r["created_at"] else None,
                "already_approved_by_me": any(str(a.get("user_id")) == str(actor.id) for a in approvers),
            }

    items: list[dict[str, Any]] = []
    for g in rows:
        req_info = latest_by_grv.get(str(g.id))
        unlocked = req_info is not None and req_info["status"] == "UNLOCKED"
        citizen = db.get(User, g.citizen_id) if unlocked and g.citizen_id else None
        items.append(
            {
                "grievance_id": str(g.id),
                "tracking_code": g.tracking_code,
                "category_id": g.category_id,
                "department_id": g.department_id,
                "taluka": g.broad_location_taluka,
                "status": g.status,
                "identity_hiding": bool(g.identity_hiding),
                "sensitive": bool(g.sensitive),
                "masked_label": f"Protected Reporter ({g.tracking_code})",
                "request": req_info,
                "revealed_identity": (
                    {
                        "full_name": citizen.full_name if citizen else "Unknown",
                        "email": citizen.email if citizen else "",
                        "phone_number": citizen.phone_number if citizen else "",
                    }
                    if unlocked
                    else None
                ),
            }
        )

    return {
        "viewer_id": str(actor.id),
        "viewer_name": actor.full_name,
        "viewer_role": actor.role,
        "cases": items,
    }


@router.post("/privacy/{grievance_id}/request")
def request_identity_unmask(
    grievance_id: uuid.UUID,
    body: UnmaskRequestBody,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    """Create a break-glass multi-authority identity reveal request (requester counts as 1st approval)."""
    import json
    from sqlalchemy import text
    from database.schema import AuditLog

    _ensure_privacy_table(db)
    grv = db.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=404, detail="Grievance not found.")

    req_id = uuid.uuid4()
    approvers = [
        {
            "user_id": str(actor.id),
            "name": actor.full_name,
            "role": actor.role,
        }
    ]
    db.execute(
        text(
            """
            INSERT INTO identity_unmask_requests
              (id, grievance_id, requested_by_id, requested_by_name, requested_by_role,
               reason, required_quorum, approvers_json, status)
            VALUES
              (:id, :gid, :uid, :uname, :urole, :reason, :quorum, CAST(:approvers AS jsonb), 'PENDING')
            """
        ),
        {
            "id": str(req_id),
            "gid": str(grievance_id),
            "uid": str(actor.id),
            "uname": actor.full_name,
            "urole": actor.role,
            "reason": body.reason.strip(),
            "quorum": body.required_quorum,
            "approvers": json.dumps(approvers),
        },
    )
    db.add(
        AuditLog(
            grievance_id=grv.id,
            actor=f"{actor.role}:{actor.full_name}",
            action_type="IDENTITY_UNMASK_REQUESTED",
            policy_rule="MULTI_AUTHORITY_QUORUM",
            affected_record=grv.tracking_code,
            reasoning_summary=f"Requested unmask (1/{body.required_quorum} approvals). Reason: {body.reason.strip()}",
        )
    )
    db.commit()
    return {
        "request_id": str(req_id),
        "status": "PENDING",
        "approvals_count": 1,
        "required_quorum": body.required_quorum,
        "message": f"Request logged (1/{body.required_quorum}). Waiting for another distinct authority to approve.",
    }


@router.post("/privacy/requests/{request_id}/approve")
def approve_identity_unmask(
    request_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    """Approve an unmask request. Blocks self-approval so a single admin cannot reveal identity alone."""
    import json
    from datetime import datetime, timedelta, timezone
    from sqlalchemy import text
    from database.schema import AuditLog

    _ensure_privacy_table(db)
    row = db.execute(
        text(
            """
            SELECT id, grievance_id, required_quorum, approvers_json, status, reason
            FROM identity_unmask_requests
            WHERE id = :id
            """
        ),
        {"id": str(request_id)},
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Unmask request not found.")
    if row["status"] == "REVOKED":
        raise HTTPException(status_code=409, detail="This unmask request was revoked.")

    approvers = list(row["approvers_json"] or [])
    if any(str(a.get("user_id")) == str(actor.id) for a in approvers):
        raise HTTPException(
            status_code=409,
            detail="Self-approval blocked! A DIFFERENT authorized official must provide the next approval.",
        )

    approvers.append({"user_id": str(actor.id), "name": actor.full_name, "role": actor.role})
    quorum = int(row["required_quorum"])
    unlocked = len(approvers) >= quorum
    new_status = "UNLOCKED" if unlocked else "PENDING"
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=30)) if unlocked else None

    db.execute(
        text(
            """
            UPDATE identity_unmask_requests
            SET approvers_json = CAST(:approvers AS jsonb),
                status = :status,
                expires_at = :expires_at,
                updated_at = NOW()
            WHERE id = :id
            """
        ),
        {
            "id": str(request_id),
            "approvers": json.dumps(approvers),
            "status": new_status,
            "expires_at": expires_at,
        },
    )
    grv = db.get(Grievance, row["grievance_id"])
    db.add(
        AuditLog(
            grievance_id=row["grievance_id"],
            actor=f"{actor.role}:{actor.full_name}",
            action_type="IDENTITY_UNMASK_UNLOCKED" if unlocked else "IDENTITY_UNMASK_APPROVED",
            policy_rule="MULTI_AUTHORITY_QUORUM",
            affected_record=grv.tracking_code if grv else str(row["grievance_id"]),
            reasoning_summary=(
                f"Quorum reached ({len(approvers)}/{quorum}). Identity temporarily unlocked for 30 min."
                if unlocked
                else f"Approval added ({len(approvers)}/{quorum})."
            ),
        )
    )
    db.commit()
    return {
        "request_id": str(request_id),
        "status": new_status,
        "approvals_count": len(approvers),
        "required_quorum": quorum,
        "expires_at": expires_at.isoformat() if expires_at else None,
        "message": (
            f"Quorum met ({len(approvers)}/{quorum}) — identity temporarily unlocked for 30 minutes."
            if unlocked
            else f"Approved ({len(approvers)}/{quorum}). Waiting for remaining authority."
        ),
    }


@router.post("/privacy/requests/{request_id}/revoke")
def revoke_identity_unmask(
    request_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "DEPARTMENT", "ADMIN")),
) -> dict[str, Any]:
    """Immediately re-lock a previously unlocked reporter identity."""
    from sqlalchemy import text
    from database.schema import AuditLog

    _ensure_privacy_table(db)
    row = db.execute(
        text("SELECT grievance_id FROM identity_unmask_requests WHERE id = :id"),
        {"id": str(request_id)},
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="Unmask request not found.")
    db.execute(
        text(
            "UPDATE identity_unmask_requests SET status = 'REVOKED', expires_at = NOW(), updated_at = NOW() WHERE id = :id"
        ),
        {"id": str(request_id)},
    )
    grv = db.get(Grievance, row["grievance_id"])
    db.add(
        AuditLog(
            grievance_id=row["grievance_id"],
            actor=f"{actor.role}:{actor.full_name}",
            action_type="IDENTITY_UNMASK_REVOKED",
            policy_rule="MULTI_AUTHORITY_QUORUM",
            affected_record=grv.tracking_code if grv else str(row["grievance_id"]),
            reasoning_summary="Reporter identity immediately re-locked to anonymous.",
        )
    )
    db.commit()
    return {"request_id": str(request_id), "status": "REVOKED", "message": "Reporter identity re-locked."}
