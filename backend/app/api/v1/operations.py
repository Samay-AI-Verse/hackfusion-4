"""Approvals, mock work-orders, SLA alerts, notifications, analytics, audit, and health routes."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.core.security import AuthenticatedUser, get_current_user, require_roles
from app.repositories.ai_ports import SqlAlchemyActionDispatcherPort
from app.schemas.grievances import (
    AnalyticsOverviewResponse,
    ApprovalDecisionRequest,
    ApprovalDecisionResponse,
    AuditLogItem,
    HealthReadinessResponse,
    HumanApprovalItem,
    ManualWorkOrderRequest,
    NotificationItem,
    SLAAlertItem,
    WorkOrderItem,
)
from app.services import analytics_service, grievance_service, sla_service
from database.schema import (
    AuditLog,
    Department,
    Grievance,
    HumanApproval,
    Notification,
    SLAAlert,
    WorkOrder,
)

router = APIRouter(tags=["Operations, SLA & Governance"])


@router.get("/approvals/pending", response_model=list[HumanApprovalItem])
def list_pending_approvals(
    department_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> list[HumanApprovalItem]:
    stmt = (
        select(HumanApproval, Grievance)
        .join(Grievance, HumanApproval.grievance_id == Grievance.id)
        .where(HumanApproval.status == "PENDING")
    )
    if actor.role == "OFFICER" and actor.department_id != "D020":
        stmt = stmt.where(Grievance.department_id == actor.department_id)
    elif department_id:
        stmt = stmt.where(Grievance.department_id == department_id)
    rows = db.execute(stmt.order_by(desc(HumanApproval.created_at))).all()
    return [
        HumanApprovalItem(
            id=app.id,
            grievance_id=grv.id,
            tracking_code=grv.tracking_code,
            department_id=grv.department_id,
            category_id=grv.category_id,
            ai_summary=grv.ai_summary,
            sensitive=grv.sensitive,
            identity_hiding=grv.identity_hiding,
            thread_id=app.thread_id,
            reason_code=app.reason_code,
            gate_payload=app.gate_payload,
            status=app.status,
            reviewer_notes=app.reviewer_notes,
            created_at=app.created_at,
        )
        for app, grv in rows
    ]


@router.post("/approvals/{approval_id}/decide", response_model=ApprovalDecisionResponse)
def decide_approval(
    approval_id: uuid.UUID,
    req: ApprovalDecisionRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> ApprovalDecisionResponse:
    return grievance_service.decide_human_approval(db, approval_id, req, actor, settings)


@router.post("/work-orders", response_model=WorkOrderItem, status_code=201)
def create_work_order(
    req: ManualWorkOrderRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> WorkOrderItem:
    grv = db.get(Grievance, req.grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    dept = db.get(Department, req.department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Department not found.")

    dispatcher = SqlAlchemyActionDispatcherPort(
        db, allow_real_external_dispatch=settings.allow_real_external_dispatch
    )
    receipt = dispatcher.execute_action(
        grievance_id=str(grv.id),
        action_type="CREATE_MOCK_WORK_ORDER",
        payload={
            "grievance_id": str(grv.id),
            "tracking_code": grv.tracking_code,
            "department_id": dept.department_id,
            "mock_webhook_id": dept.mock_webhook_id,
            "priority": grv.priority,
            "summary": req.summary,
            "idempotency_key": req.idempotency_key,
        },
        idempotency_key=req.idempotency_key,
    )
    if receipt.status == "EXECUTED":
        db.add(
            AuditLog(
                grievance_id=grv.id,
                actor="HUMAN_OFFICER",
                actor_user_id=actor.id,
                action_type="MANUAL_WORK_ORDER",
                affected_record=grv.tracking_code,
                reasoning_summary=f"Created mock work-order {dept.mock_webhook_id}.",
            )
        )
    db.commit()
    wo = db.get(WorkOrder, uuid.UUID(receipt.reference_id))
    assert wo is not None
    return WorkOrderItem(
        id=wo.id,
        department_id=wo.department_id,
        mock_webhook_id=wo.mock_webhook_id,
        idempotency_key=wo.idempotency_key,
        dispatch_status=wo.dispatch_status,
        payload=wo.payload,
        created_at=wo.created_at,
    )


@router.get("/sla/alerts", response_model=list[SLAAlertItem])
def list_sla_alerts(
    alert_type: str | None = Query(default=None),
    department_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> list[SLAAlertItem]:
    stmt = select(SLAAlert, Grievance).join(Grievance, SLAAlert.grievance_id == Grievance.id)
    if actor.role == "OFFICER" and actor.department_id != "D020":
        stmt = stmt.where(Grievance.department_id == actor.department_id)
    elif department_id:
        stmt = stmt.where(Grievance.department_id == department_id)
    if alert_type:
        stmt = stmt.where(SLAAlert.alert_type == alert_type)
    rows = db.execute(stmt.order_by(desc(SLAAlert.created_at)).limit(100)).all()
    return [
        SLAAlertItem(
            id=a.id,
            grievance_id=grv.id,
            tracking_code=grv.tracking_code,
            department_id=grv.department_id,
            broad_location_taluka=grv.broad_location_taluka,
            alert_type=a.alert_type,
            risk_score=a.risk_score,
            recommended_action=a.recommended_action,
            acknowledged_by=a.acknowledged_by,
            created_at=a.created_at,
        )
        for a, grv in rows
    ]


@router.post("/sla/scan", response_model=dict[str, int])
def trigger_sla_scan(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> dict[str, int]:
    created = sla_service.scan_open_grievances(db)
    return {"alerts_created": len(created)}


@router.get("/notifications", response_model=list[NotificationItem])
def my_notifications(
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
) -> list[NotificationItem]:
    stmt = select(Notification)
    if actor.role == "CITIZEN":
        stmt = stmt.where(Notification.user_id == actor.id)
    elif actor.role == "OFFICER":
        dept_grievance_ids = select(Grievance.id).where(Grievance.department_id == actor.department_id)
        stmt = stmt.where(
            (Notification.user_id == actor.id)
            | (
                Notification.user_id.is_(None)
                & (Notification.recipient_role == "OFFICER")
                & Notification.grievance_id.in_(dept_grievance_ids)
            )
        )
    elif actor.role == "DEPARTMENT":
        stmt = (
            stmt.join(Grievance, Notification.grievance_id == Grievance.id)
            .where(
                Notification.user_id.is_(None),
                Notification.recipient_role.in_({"OFFICER", "DEPARTMENT"}),
                Grievance.department_id == actor.department_id,
            )
        )
    rows = db.scalars(stmt.order_by(desc(Notification.created_at)).limit(50)).all()
    return [
        NotificationItem(
            id=n.id,
            grievance_id=n.grievance_id,
            recipient_role=n.recipient_role,
            channel=n.channel,
            language=n.language,
            message=n.message,
            is_read=n.is_read,
            created_at=n.created_at,
        )
        for n in rows
    ]


@router.patch("/notifications/{notification_id}/read", response_model=NotificationItem)
def mark_notification_read(
    notification_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
) -> NotificationItem:
    notif = db.get(Notification, notification_id)
    if notif is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    if actor.role == "DEPARTMENT":
        grv = db.get(Grievance, notif.grievance_id)
        if (
            notif.user_id is not None
            or notif.recipient_role not in {"OFFICER", "DEPARTMENT"}
            or grv is None
            or grv.department_id != actor.department_id
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cannot modify a notification outside your department.",
            )
    if notif.user_id and notif.user_id != actor.id and actor.role != "ADMIN":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot modify another user's notification.")
    notif.is_read = True
    db.commit()
    return NotificationItem(
        id=notif.id,
        grievance_id=notif.grievance_id,
        recipient_role=notif.recipient_role,
        channel=notif.channel,
        language=notif.language,
        message=notif.message,
        is_read=notif.is_read,
        created_at=notif.created_at,
    )


@router.get("/analytics/overview", response_model=AnalyticsOverviewResponse)
def analytics_overview(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> AnalyticsOverviewResponse:
    return analytics_service.get_analytics_overview(db)


@router.get("/audit-logs", response_model=list[AuditLogItem])
def list_audit_logs(
    grievance_id: uuid.UUID | None = Query(default=None),
    actor_type: str | None = Query(default=None, alias="actor"),
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
) -> list[AuditLogItem]:
    stmt = select(AuditLog)
    if grievance_id:
        stmt = stmt.where(AuditLog.grievance_id == grievance_id)
    if actor_type:
        stmt = stmt.where(AuditLog.actor == actor_type)
    rows = db.scalars(stmt.order_by(desc(AuditLog.created_at)).limit(limit)).all()
    return [
        AuditLogItem(
            id=a.id,
            grievance_id=a.grievance_id,
            actor=a.actor,
            model_name=a.model_name,
            confidence=a.confidence,
            action_type=a.action_type,
            policy_rule=a.policy_rule,
            affected_record=a.affected_record,
            reasoning_summary=a.reasoning_summary,
            langfuse_trace_id=a.langfuse_trace_id,
            langfuse_trace_url=a.langfuse_trace_url,
            created_at=a.created_at,
        )
        for a in rows
    ]


@router.get("/health", response_model=dict[str, str])
def health_liveness() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/health/ready", response_model=HealthReadinessResponse)
def health_readiness(
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> HealthReadinessResponse:
    return analytics_service.get_readiness(db, settings)
