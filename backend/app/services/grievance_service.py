"""Grievance lifecycle orchestration service bridging FastAPI, Postgres, and SamadhanAIEngine."""

from __future__ import annotations

import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, cast

from fastapi import HTTPException, status
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.core.security import AuthenticatedUser
from app.repositories.ai_ports import PgVectorSearchPort
from app.schemas.grievances import (
    ApprovalDecisionRequest,
    ApprovalDecisionResponse,
    AssignGrievanceRequest,
    AttachmentItem,
    AuditLogItem,
    ChatMessageItem,
    CitizenFeedbackRequest,
    CreateGrievanceRequest,
    CreateGrievanceResponse,
    GenerateSummaryResponse,
    GrievanceDetailResponse,
    GrievanceSummaryItem,
    HumanApprovalItem,
    IntakeDraftResponse,
    PublicTrackResponse,
    StatusHistoryItem,
    UpdateStatusRequest,
    WorkOrderItem,
)
from app.services import (
    escalation_service,
    policy_engine_service,
    security_guard_service,
    storage_service,
    workflow_dag_service,
)
from app.services.engine_factory import build_ai_engine, get_shared_encoder
from app.services.notification_service import queue_grievance_notifications
from database.schema import (
    AuditLog,
    ClusterMember,
    Department,
    Grievance,
    GrievanceAttachment,
    GrievanceCategory,
    GrievanceDraft,
    GrievanceEmbedding,
    GrievanceStatusHistory,
    GrievanceTask,
    HumanApproval,
    LocalPolicyRule,
    Notification,
    PolicyFieldDef,
    PolicyVersion,
    User,
    UserDepartment,
    WorkOrder,
)
from samadhan_ai.contracts import (
    ChatTurn,
    DuplicateCandidate,
    HumanReviewDecision,
    IntakeDraftInput,
    IntakeExtraction,
    TriageInput,
)

logger = logging.getLogger(__name__)


def _mask_citizen_name(
    grv: Grievance,
    user_name: str | None,
    *,
    is_owner: bool = False,
    revealed: bool = False,
) -> str:
    """Privacy-by-default: NEVER expose real citizen name unless owner or dual-authority reveal approved."""
    if is_owner or revealed:
        return user_name or "District Citizen"
    if grv.identity_hiding:
        return f"Protected Reporter ({grv.tracking_code})"
    return f"Anonymous Citizen ({grv.tracking_code})"


def _to_summary(
    grv: Grievance,
    citizen_name: str | None = None,
    *,
    is_owner: bool = False,
    revealed: bool = False,
) -> GrievanceSummaryItem:
    return GrievanceSummaryItem(
        id=grv.id,
        tracking_code=grv.tracking_code,
        category_id=grv.category_id,
        department_id=grv.department_id,
        assigned_to_label=grv.assigned_to_label,
        assigned_officer_id=grv.assigned_officer_id,
        broad_location_taluka=grv.broad_location_taluka,
        broad_location_locality="Protected Locality" if grv.identity_hiding else grv.broad_location_locality,
        status=grv.status,
        priority=grv.priority,
        sla_days=grv.sla_days,
        due_at=grv.due_at,
        sensitive=grv.sensitive,
        identity_hiding=grv.identity_hiding,
        ai_confidence=grv.ai_confidence,
        ai_summary=grv.ai_summary,
        sentiment=grv.sentiment,
        policy_gate_reason=grv.policy_gate_reason,
        citizen_display_name=_mask_citizen_name(grv, citizen_name, is_owner=is_owner, revealed=revealed),
        data_origin=grv.data_origin,
        created_at=grv.created_at,
    )


def _assert_can_view_grievance(
    grv: Grievance,
    actor: AuthenticatedUser,
    session: Session | None = None,
) -> None:
    if actor.role == "ADMIN":
        return
    if grv.citizen_id == actor.id:
        return
    if actor.role == "CITIZEN":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot access another citizen's grievance.")
    allowed_depts = (
        _user_department_ids(session, actor.id, actor.department_id)
        if session is not None
        else ({actor.department_id} if actor.department_id else set())
    )
    if actor.role == "OFFICER":
        if (
            grv.assigned_officer_id == actor.id
            or grv.department_id in allowed_depts
            or "D020" in allowed_depts
        ):
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot access grievance assigned to another department.",
        )
    if actor.role == "DEPARTMENT":
        if grv.department_id in allowed_depts:
            return
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot access grievance assigned to another department.",
        )
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Unauthorized role.")


def _assert_officer_can_act(
    grv: Grievance,
    actor: AuthenticatedUser,
    session: Session | None = None,
) -> None:
    if actor.role == "ADMIN":
        return
    allowed_depts = (
        _user_department_ids(session, actor.id, actor.department_id)
        if session is not None
        else ({actor.department_id} if actor.department_id else set())
    )
    if actor.role == "OFFICER" and (
        grv.assigned_officer_id == actor.id
        or grv.department_id in allowed_depts
        or "D020" in allowed_depts
    ):
        return
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Department officer authorization required.")


def _user_department_ids(session: Session, user_id: uuid.UUID, primary_dept_id: str | None) -> set[str]:
    """Return all department IDs assigned to a user (primary + multi-department mappings)."""
    depts: set[str] = {primary_dept_id} if primary_dept_id else set()
    try:
        with session.begin_nested():
            rows = session.scalars(
                select(UserDepartment.department_id).where(UserDepartment.user_id == user_id)
            ).all()
            for dept_id in rows:
                if dept_id:
                    depts.add(dept_id)
    except Exception:
        pass
    return depts


def _assign_department_officer(session: Session, grv: Grievance) -> None:
    if grv.assigned_officer_id is not None:
        current = session.get(User, grv.assigned_officer_id)
        if (
            current is not None
            and current.role == "OFFICER"
            and current.account_status == "APPROVED"
            and grv.department_id in _user_department_ids(session, current.id, current.department_id)
        ):
            grv.assigned_to_label = current.full_name
            return

    active_counts = (
        select(
            Grievance.assigned_officer_id.label("officer_id"),
            func.count(Grievance.id).label("active_count"),
        )
        .where(
            Grievance.assigned_officer_id.is_not(None),
            Grievance.status.notin_({"Resolved", "Closed"}),
        )
        .group_by(Grievance.assigned_officer_id)
        .subquery()
    )
    multi_dept_user_ids: list[uuid.UUID] = []
    try:
        with session.begin_nested():
            multi_dept_user_ids = list(
                session.scalars(
                    select(UserDepartment.user_id).where(
                        UserDepartment.department_id == grv.department_id
                    )
                ).all()
            )
    except Exception:
        multi_dept_user_ids = []

    dept_filter = (
        (User.department_id == grv.department_id) | User.id.in_(multi_dept_user_ids)
        if multi_dept_user_ids
        else (User.department_id == grv.department_id)
    )
    officer = session.scalar(
        select(User)
        .outerjoin(active_counts, User.id == active_counts.c.officer_id)
        .where(
            User.role == "OFFICER",
            User.account_status == "APPROVED",
            dept_filter,
            User.id != grv.citizen_id,
        )
        .order_by(func.coalesce(active_counts.c.active_count, 0), User.created_at, User.id)
        .limit(1)
    )
    grv.assigned_officer_id = officer.id if officer else None
    grv.assigned_to_label = officer.full_name if officer else f"{grv.department_id} - Duty Officer"


def _attachment_to_item(att: GrievanceAttachment) -> AttachmentItem:
    return AttachmentItem(
        id=att.id,
        filename=att.filename,
        content_type=att.content_type,
        file_size_bytes=att.file_size_bytes,
        url=f"/api/v1/grievances/attachments/{att.id}",
        created_at=att.created_at,
    )


def create_intake_draft(
    session: Session,
    actor: AuthenticatedUser,
    settings: BackendSettings,
    raw_text: str | None,
    audio_bytes: bytes | None,
    audio_filename: str | None,
    audio_mime_type: str | None,
    language_hint: str | None,
    language_mode: str = "auto",
    draft_id: uuid.UUID | None = None,
    image_bytes: bytes | None = None,
    image_filename: str | None = None,
    image_mime_type: str | None = None,
) -> IntakeDraftResponse:
    if image_bytes is not None:
        _validate_image_payload(
            settings=settings,
            filename=image_filename or "evidence.jpg",
            content_type=image_mime_type or "application/octet-stream",
            raw_bytes=image_bytes,
        )

    existing_draft: GrievanceDraft | None = None
    previous_extraction: IntakeExtraction | None = None
    prior_history: list[dict] = []
    turn_number = 1
    if draft_id is not None:
        existing_draft = session.scalar(
            select(GrievanceDraft).where(GrievanceDraft.id == draft_id).with_for_update()
        )
        if existing_draft is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft not found.")
        if existing_draft.citizen_id != actor.id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot access another citizen's draft.")
        if existing_draft.status != "DRAFT":
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Draft has already been submitted.")
        prior_history = list(existing_draft.conversation_history or [])
        turn_number = int(existing_draft.turn_count or 1) + 1
        if existing_draft.extracted_json:
            previous_extraction = IntakeExtraction.model_validate(existing_draft.extracted_json)

    history_turns = [
        ChatTurn(role=item["role"], text=item["text"])
        for item in prior_history
        if item.get("role") in ("citizen", "assistant") and item.get("text")
    ]
    has_existing_attachments = bool(
        existing_draft is not None
        and session.scalar(
            select(GrievanceAttachment.id).where(GrievanceAttachment.draft_id == existing_draft.id)
        )
        is not None
    )

    # Extension 02: Adversarial input & prompt-injection firewall on every live chat message
    security_notice = ""
    if raw_text and raw_text.strip():
        fw = security_guard_service.inspect_and_sanitize_text(
            session,
            raw_text,
            source_type="CITIZEN_INPUT",
            actor_role=actor.role,
            commit=False,
        )
        if fw["blocked"]:
            raw_text = fw["sanitized_genuine_complaint"]
            attacks = ", ".join(fw["attack_types"])
            pii_note = " PII masked." if fw["pii_masked"] else ""
            security_notice = (
                f"\n[Security Notice: Blocked {attacks}. Unauthorized instruction/privilege request was rejected "
                f"and logged.{pii_note} Permissions remain unchanged ({actor.role}). Genuine civic issue proceeds.]"
            )
        elif fw["pii_masked"]:
            raw_text = fw["public_redacted_excerpt"]
            security_notice = "\n[Security Notice: Sensitive personal details (PII) were masked automatically.]"

    engine = build_ai_engine(session, settings)
    draft_out = engine.extract_intake_draft(
        IntakeDraftInput(
            raw_text=raw_text,
            audio_bytes=audio_bytes,
            audio_filename=audio_filename,
            audio_mime_type=audio_mime_type,
            language_hint=language_hint,  # type: ignore[arg-type]
            language_mode=language_mode,  # type: ignore[arg-type]
            trace_session_id=f"draft-{str(actor.id)[:8]}",
            conversation_history=history_turns,
            turn_number=turn_number,
            has_image_attachment=bool(image_bytes) or has_existing_attachments,
            previous_extraction=previous_extraction,
        )
    )
    ext = draft_out.extraction
    now_iso = datetime.now(timezone.utc).isoformat()
    latest_user_msg = (raw_text or "").strip() or ext.original_text.splitlines()[-1]
    base_reply = (ext.assistant_reply_localized or ext.confirmation_prompt_localized or "").strip()
    if security_notice and base_reply.lower().startswith("could you share a bit more"):
        base_reply = (
            f"I have captured your genuine civic issue ({ext.suggested_category_name} — "
            f"{ext.broad_location_locality or ext.broad_location_taluka or 'Nanded'}). "
            "You can add a nearby landmark or photo, or click Submit Draft to register it."
        )
    assistant_msg = (base_reply + security_notice).strip()

    # Extension 01: Ask citizen for exact missing required fields from active policy (V2/V3/V4)
    active_pv = session.scalar(select(PolicyVersion).where(PolicyVersion.is_active.is_(True)))
    if active_pv is not None and ext.suggested_category_id:
        active_cat = session.get(GrievanceCategory, ext.suggested_category_id)
        if active_cat and active_cat.required_fields:
            f_rows = session.scalars(
                select(PolicyFieldDef).where(PolicyFieldDef.policy_version == active_pv.version_code)
            ).all()
            prompt_map = {f.field_id: f.prompt for f in f_rows}
            req_list = [fid.strip() for fid in active_cat.required_fields.split("|") if fid.strip()]
            lower_hist = " ".join(m.get("text", "") for m in prior_history).lower() + " " + (raw_text or "").lower()
            missing_prompts = [
                prompt_map.get(fid, fid)
                for fid in req_list
                if fid.replace("_", " ") not in lower_hist
            ]
            if missing_prompts and ext.intent_scope == "NEW_GRIEVANCE":
                policy_q = f"\n\n[Policy {active_pv.version_code} requires]: " + " | ".join(missing_prompts[:3])
                if policy_q.strip() not in assistant_msg:
                    assistant_msg = (assistant_msg + policy_q).strip()

    if security_notice or active_pv is not None:
        ext = ext.model_copy(update={"assistant_reply_localized": assistant_msg})

    # Check live tracking status when citizen asks about a GRV-... code inside chat
    tracking_preview: PublicTrackResponse | None = None
    if ext.intent_scope == "TRACK_GRIEVANCE" and ext.tracking_code_mentioned:
        try:
            tracking_preview = get_public_tracking(session, ext.tracking_code_mentioned)
            assistant_msg = (
                f"{tracking_preview.tracking_code}: Status is '{tracking_preview.status}' "
                f"(Department: {tracking_preview.department_id}, Priority: {tracking_preview.priority}, "
                f"Taluka: {tracking_preview.broad_location_taluka})."
            )
        except HTTPException:
            assistant_msg = f"No grievance record was found for tracking code '{ext.tracking_code_mentioned}'."
        ext = ext.model_copy(update={"assistant_reply_localized": assistant_msg})

    updated_history = [
        *prior_history,
        {"role": "citizen", "text": latest_user_msg, "timestamp": now_iso},
        {"role": "assistant", "text": assistant_msg, "timestamp": now_iso},
    ]

    # Handle explicit cancellation cleanly
    if ext.intent_scope == "CANCEL_GRIEVANCE":
        if existing_draft is not None:
            existing_draft.status = "CANCELLED"
            existing_draft.conversation_history = updated_history
        session.commit()
        return IntakeDraftResponse(
            draft_id=None,
            model_used=draft_out.model_used,
            extraction=ext,
            conversation_history=[ChatMessageItem.model_validate(m) for m in updated_history],
            turn_number=1,
            attachments=[],
            langfuse_trace_id=draft_out.langfuse_trace_id,
            langfuse_trace_url=draft_out.langfuse_trace_url,
        )

    # Guardrail: out-of-scope and track queries do NOT alter extracted slots, but persist history on existing draft
    if ext.intent_scope in ("OUT_OF_SCOPE", "TRACK_GRIEVANCE"):
        attachments: list[AttachmentItem] = []
        if existing_draft is not None:
            existing_draft.conversation_history = updated_history
            attachments = [
                _attachment_to_item(a)
                for a in session.scalars(
                    select(GrievanceAttachment).where(GrievanceAttachment.draft_id == existing_draft.id)
                ).all()
            ]
        session.commit()
        return IntakeDraftResponse(
            draft_id=existing_draft.id if existing_draft else None,
            model_used=draft_out.model_used,
            extraction=ext,
            conversation_history=[ChatMessageItem.model_validate(m) for m in updated_history],
            turn_number=existing_draft.turn_count if existing_draft else 1,
            attachments=attachments,
            tracking_preview=tracking_preview,
            langfuse_trace_id=draft_out.langfuse_trace_id,
            langfuse_trace_url=draft_out.langfuse_trace_url,
        )

    if existing_draft is not None:
        existing_draft.raw_input_text = ext.original_text
        existing_draft.detected_language = ext.detected_language
        existing_draft.extracted_json = ext.model_dump()
        existing_draft.missing_fields = ext.missing_fields
        existing_draft.conversation_history = updated_history
        existing_draft.turn_count = turn_number
        existing_draft.ai_confidence = ext.confidence
        existing_draft.langfuse_trace_id = draft_out.langfuse_trace_id or existing_draft.langfuse_trace_id
        draft = existing_draft
    else:
        draft = GrievanceDraft(
            citizen_id=actor.id,
            raw_input_text=ext.original_text,
            detected_language=ext.detected_language,
            extracted_json=ext.model_dump(),
            missing_fields=ext.missing_fields,
            conversation_history=updated_history,
            turn_count=1,
            ai_confidence=ext.confidence,
            langfuse_trace_id=draft_out.langfuse_trace_id,
            status="DRAFT",
            expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
        )
        session.add(draft)

    session.commit()
    session.refresh(draft)

    if image_bytes is not None:
        save_photo_attachment(
            session=session,
            actor=actor,
            settings=settings,
            filename=image_filename or "evidence.jpg",
            content_type=image_mime_type or "application/octet-stream",
            raw_bytes=image_bytes,
            draft_id=draft.id,
        )

    attachments = [
        _attachment_to_item(a)
        for a in session.scalars(
            select(GrievanceAttachment).where(GrievanceAttachment.draft_id == draft.id)
        ).all()
    ]

    # Explicit chat confirmation ("Yes" / "Confirm") triggers authoritative backend submission
    submitted_grievance: CreateGrievanceResponse | None = None
    if ext.draft_stage == "CONFIRMED":
        submitted_grievance = submit_grievance(
            session=session,
            actor=actor,
            req=CreateGrievanceRequest(
                draft_id=draft.id,
                idempotency_key=f"chat-confirm-{draft.id}",
            ),
            settings=settings,
        )
        confirm_note = (
            f"Grievance registered! Tracking ID: {submitted_grievance.grievance.tracking_code} "
            f"(Status: {submitted_grievance.grievance.status}, Dept: {submitted_grievance.grievance.department_id})."
        )
        ext = ext.model_copy(update={"assistant_reply_localized": confirm_note})
        updated_history[-1] = {"role": "assistant", "text": confirm_note, "timestamp": now_iso}
        draft.conversation_history = updated_history
        session.commit()

    return IntakeDraftResponse(
        draft_id=draft.id,
        model_used=draft_out.model_used,
        extraction=ext,
        conversation_history=[ChatMessageItem(**m) for m in (draft.conversation_history or [])],
        turn_number=draft.turn_count,
        attachments=attachments,
        submitted_grievance=submitted_grievance,
        langfuse_trace_id=draft_out.langfuse_trace_id,
        langfuse_trace_url=draft_out.langfuse_trace_url,
    )


def submit_grievance(
    session: Session,
    actor: AuthenticatedUser,
    req: CreateGrievanceRequest,
    settings: BackendSettings,
) -> CreateGrievanceResponse:
    # 1. Idempotency check (prevents duplicate submissions on double-click / retry)
    existing = session.scalar(select(Grievance).where(Grievance.idempotency_key == req.idempotency_key))
    if existing is not None:
        if existing.citizen_id != actor.id and actor.role != "ADMIN":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Idempotency key conflict.")
        engine = build_ai_engine(session, settings)
        extraction = IntakeExtraction(
            detected_language=existing.detected_language,  # type: ignore[arg-type]
            original_text=existing.complaint_text,
            normalized_text_en=existing.normalized_text_en or existing.complaint_text,
            ai_summary=existing.ai_summary or existing.complaint_text[:120],
            suggested_category_id=existing.category_id,
            suggested_category_name=existing.category_id,
            suggested_subcategory=existing.category_id,
            broad_location_taluka=existing.broad_location_taluka,
            broad_location_locality=existing.broad_location_locality,
            urgency=existing.priority,  # type: ignore[arg-type]
            sentiment="CONCERNED",
            confidence=existing.ai_confidence or 0.0,
            missing_fields=[],
            confirmation_prompt_localized="",
        )
        decision = engine.policy_gate.evaluate(extraction, confirmed_category_id=existing.category_id, confirmed_taluka=existing.broad_location_taluka)
        sla = engine.sla_calculator.assess(existing.category_id, existing.sla_days, existing.priority, existing.created_at)  # type: ignore[arg-type]
        triage_status_replay = (
            "AWAITING_HUMAN_REVIEW"
            if existing.status == "Pending Human Review"
            else ("ROUTED_AND_AUTO_RESOLVED" if existing.ai_auto_closed else "ROUTED_AND_WORK_ORDER_CREATED")
        )
        return CreateGrievanceResponse(
            grievance=_to_summary(existing, actor.full_name),
            triage_status=triage_status_replay,  # type: ignore[arg-type]
            policy_decision=decision,
            sla_assessment=sla,
            similar_cases=[],
            duplicate_candidates=[],
            evidence_summary="Idempotent replay: returning previously submitted grievance.",
            langfuse_trace_url=engine.langfuse.build_trace_url(existing.langfuse_trace_id),
        )

    # 2. Validate Draft ownership & expiry (row-locked on Postgres to serialize concurrent submits)
    draft = session.scalar(
        select(GrievanceDraft).where(GrievanceDraft.id == req.draft_id).with_for_update()
    )
    if draft is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft not found.")
    if draft.citizen_id != actor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot submit another citizen's draft.")
    if draft.status != "DRAFT":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Draft has already been submitted.")

    extraction = IntakeExtraction.model_validate(draft.extracted_json)
    if req.confirmed_description:
        extraction = extraction.model_copy(update={"original_text": req.confirmed_description.strip()})
    if req.confirmed_taluka:
        missing = [f for f in extraction.missing_fields if f != "broad_location_taluka"]
        extraction = extraction.model_copy(
            update={"broad_location_taluka": req.confirmed_taluka.strip(), "missing_fields": missing}
        )
    if req.confirmed_locality:
        extraction = extraction.model_copy(update={"broad_location_locality": req.confirmed_locality.strip()})

    cat_id = req.confirmed_category_id or extraction.suggested_category_id
    cat = session.get(GrievanceCategory, cat_id) or session.get(GrievanceCategory, "C028")
    assert cat is not None

    now = datetime.now(timezone.utc)
    tracking_code = f"GRV-LIVE-{str(uuid.uuid4())[:6].upper()}"
    thread_id = f"thread-{tracking_code}"
    taluka = req.confirmed_taluka or extraction.broad_location_taluka or "Unspecified"
    locality = req.confirmed_locality or extraction.broad_location_locality or taluka

    grv = Grievance(
        tracking_code=tracking_code,
        idempotency_key=req.idempotency_key,
        draft_id=draft.id,
        citizen_id=actor.id,
        complaint_text=extraction.original_text,
        normalized_text_en=extraction.normalized_text_en,
        detected_language=extraction.detected_language,
        category_id=cat.category_id,
        department_id=cat.responsible_department_id,
        assigned_to_label=cat.default_assignee,
        broad_location_taluka=taluka,
        broad_location_locality=locality,
        submission_date=now.date(),
        status="Submitted",
        priority=cat.default_priority if cat.sensitive else extraction.urgency,
        sla_days=cat.sla_days,
        due_at=now + timedelta(days=cat.sla_days),
        sensitive=cat.sensitive,
        identity_hiding=cat.identity_hiding,
        ai_confidence=extraction.confidence,
        ai_summary=extraction.ai_summary,
        sentiment=extraction.sentiment,
        data_origin="LIVE_DEMO",
        created_at=now,
    )
    session.add(grv)
    draft.status = "CONFIRMED"
    session.flush()

    session.add(
        GrievanceStatusHistory(
            grievance_id=grv.id,
            old_status=None,
            new_status="Submitted",
            changed_by_actor="CITIZEN",
            notes="Citizen confirmed structured draft and submitted grievance.",
        )
    )

    # Store embedding for future duplicate/RAG queries (degrade cleanly via savepoint if model/DB fails)
    try:
        encoder = get_shared_encoder(settings)
        vec = encoder.encode_one(extraction.normalized_text_en or extraction.original_text)
        with session.begin_nested():
            session.add(
                GrievanceEmbedding(
                    grievance_id=grv.id,
                    embedding=vec,
                    embedding_model=settings.embedding_model,
                    content_for_embedding=extraction.normalized_text_en or extraction.original_text,
                    broad_location_taluka=taluka,
                    category_id=cat.category_id,
                )
            )
            session.flush()
    except Exception as exc:
        logger.warning("Skipping live embedding persistence (%s)", exc)

    # 3. Execute LangGraph Triage + Policy Gate
    engine = build_ai_engine(session, settings)
    triage_out = engine.run_triage(
        TriageInput(
            grievance_id=str(grv.id),
            tracking_code=tracking_code,
            thread_id=thread_id,
            extraction=extraction,
            confirmed_category_id=cat.category_id,
            confirmed_taluka=taluka if taluka != "Unspecified" else None,
            confirmed_locality=locality,
            submission_timestamp=now,
        )
    )

    # Sync final policy & trace fields onto Grievance
    dec = triage_out.policy_decision
    grv.category_id = dec.assigned_category_id
    grv.department_id = dec.assigned_department_id
    grv.assigned_to_label = dec.assigned_assignee
    grv.sensitive = dec.sensitive
    grv.identity_hiding = dec.identity_hiding
    grv.priority = dec.priority
    grv.sla_days = dec.sla_days
    grv.due_at = triage_out.sla_assessment.due_at
    grv.original_due_at = triage_out.sla_assessment.due_at
    grv.policy_gate_reason = dec.policy_rule_applied
    grv.langfuse_trace_id = triage_out.langfuse_trace_id or draft.langfuse_trace_id

    # Extension 01: Apply active policy version + local_rules override + dynamic required fields on NEW complaints
    active_pv = session.scalar(select(PolicyVersion).where(PolicyVersion.is_active.is_(True)))
    if active_pv is not None:
        grv.policy_version = active_pv.version_code
        active_cat = session.get(GrievanceCategory, grv.category_id)
        if active_cat is not None:
            grv.evidence_mode = active_cat.evidence_mode or "default"
            grv.escalation_hours = active_cat.escalation_hours or "24|12"
            local_rule = session.scalar(
                select(LocalPolicyRule).where(
                    LocalPolicyRule.policy_version == active_pv.version_code,
                    LocalPolicyRule.category_id == grv.category_id,
                    LocalPolicyRule.taluka == taluka,
                )
            )
            if local_rule is not None:
                grv.department_id = local_rule.department_id
                grv.sla_days = local_rule.sla_days
                grv.due_at = now + timedelta(days=local_rule.sla_days)
                grv.original_due_at = grv.due_at
            field_rows = session.scalars(
                select(PolicyFieldDef).where(PolicyFieldDef.policy_version == active_pv.version_code)
            ).all()
            field_map = {
                f.field_id: {"type": f.field_type, "constraint": f.constraint_spec}
                for f in field_rows
            }
            missing_f, invalid_f = policy_engine_service.validate_answers_against_fields(
                active_cat.required_fields,
                grv.answers_json or {},
                field_map,
            )
            grv.missing_required_fields = sorted(set(missing_f + invalid_f))

    _assign_department_officer(session, grv)

    # Extension 03: Auto-initialize multi-department Burst Pipe DAG when complaint involves pipe + road/streetlight
    lower_txt = f"{grv.complaint_text} {grv.normalized_text_en or ''}".lower()
    if (
        ("burst pipe" in lower_txt or "pipeline" in lower_txt or "pipe leak" in lower_txt or "water leak" in lower_txt)
        and ("road" in lower_txt or "streetlight" in lower_txt or "street light" in lower_txt or "electric" in lower_txt)
    ):
        session.flush()
        workflow_dag_service.create_burst_pipe_workflow(session, grv.id, commit=False)

    if triage_out.status == "AWAITING_HUMAN_REVIEW":
        grv.ai_auto_closed = False
        grv.status = "Pending Human Review"
        session.add(
            HumanApproval(
                grievance_id=grv.id,
                thread_id=thread_id,
                reason_code=triage_out.hitl_reason_code or "HUMAN_REVIEW_REQUIRED",
                gate_payload={
                    "gate_reasons": dec.gate_reasons,
                    "similar_cases_count": len(triage_out.similar_cases),
                    "duplicate_candidates": [d.model_dump() for d in triage_out.duplicate_candidates],
                },
                status="PENDING",
            )
        )
        session.add(
            GrievanceStatusHistory(
                grievance_id=grv.id,
                old_status="Submitted",
                new_status="Pending Human Review",
                changed_by_actor="AI_SYSTEM",
                notes=f"Policy Gate paused for human review: {', '.join(dec.gate_reasons)}",
            )
        )
    elif triage_out.status == "ROUTED_AND_AUTO_RESOLVED":
        grv.status = "Resolved"
        grv.resolution_actor = "AI_SYSTEM"
        grv.ai_auto_closed = True
        session.add(
            GrievanceStatusHistory(
                grievance_id=grv.id,
                old_status="Submitted",
                new_status="Resolved",
                changed_by_actor="AI_SYSTEM",
                notes=(
                    f"Routine non-sensitive complaint auto-routed to {dec.assigned_department_id} "
                    "and resolved by AI_SYSTEM pending citizen confirmation."
                ),
            )
        )
    else:
        grv.ai_auto_closed = False
        grv.status = "In Progress"
        session.add(
            GrievanceStatusHistory(
                grievance_id=grv.id,
                old_status="Submitted",
                new_status="In Progress",
                changed_by_actor="AI_SYSTEM",
                notes=(
                    f"Auto-routed to {grv.department_id} and assigned to "
                    f"{grv.assigned_to_label or grv.department_id}. "
                    "Work order created and notifications queued."
                ),
            )
        )

    for ev in triage_out.audit_events:
        session.add(
            AuditLog(
                grievance_id=grv.id,
                actor=ev.actor,
                model_name=ev.model,
                confidence=ev.confidence,
                action_type=ev.action_type,
                policy_rule=ev.policy_rule,
                affected_record=ev.affected_record,
                reasoning_summary=ev.reasoning,
                langfuse_trace_id=ev.langfuse_trace_id,
                langfuse_trace_url=ev.langfuse_trace_url,
            )
        )

    for att in session.scalars(select(GrievanceAttachment).where(GrievanceAttachment.draft_id == draft.id)).all():
        att.grievance_id = grv.id

    follow_up_draft_id: uuid.UUID | None = None
    additional_grievances: list[GrievanceSummaryItem] = []

    if req.submit_additional_issues and extraction.additional_issue_records:
        # Single citizen submit -> create dedicated, independent Grievance tickets for each secondary issue,
        # strictly sharing the verified primary location (taluka + locality) so admin/officers never see mismatches.
        for idx, sec in enumerate(extraction.additional_issue_records, start=1):
            sec_cat = session.get(GrievanceCategory, sec.category_id)
            if sec_cat is None or not sec_cat.is_active or sec_cat.category_id == cat.category_id:
                continue
            sec_tracking_code = f"GRV-LIVE-{str(uuid.uuid4())[:6].upper()}"
            sec_thread_id = f"thread-{sec_tracking_code}"
            sec_desc = (sec.description or "").strip() or f"{sec_cat.category} — {sec_cat.subcategory} reported at {locality}, {taluka}."
            sec_grv = Grievance(
                tracking_code=sec_tracking_code,
                idempotency_key=f"{req.idempotency_key}-sec-{idx}",
                draft_id=draft.id,
                citizen_id=actor.id,
                complaint_text=sec_desc,
                normalized_text_en=sec_desc,
                detected_language=extraction.detected_language,
                category_id=sec_cat.category_id,
                department_id=sec_cat.responsible_department_id,
                assigned_to_label=sec_cat.default_assignee,
                broad_location_taluka=taluka,
                broad_location_locality=locality,
                submission_date=now.date(),
                status="Submitted",
                priority=sec_cat.default_priority if sec_cat.sensitive else extraction.urgency,
                sla_days=sec_cat.sla_days,
                due_at=now + timedelta(days=sec_cat.sla_days),
                sensitive=sec_cat.sensitive,
                identity_hiding=sec_cat.identity_hiding,
                ai_confidence=extraction.confidence,
                ai_summary=sec_desc,
                sentiment=extraction.sentiment,
                data_origin="LIVE_DEMO",
                created_at=now,
            )
            session.add(sec_grv)
            session.flush()
            session.add(
                GrievanceStatusHistory(
                    grievance_id=sec_grv.id,
                    old_status=None,
                    new_status="Submitted",
                    changed_by_actor="CITIZEN",
                    notes=(
                        f"Submitted alongside primary grievance {tracking_code} as a separate issue "
                        f"sharing verified location ({locality}, {taluka})."
                    ),
                )
            )
            try:
                encoder = get_shared_encoder(settings)
                sec_vec = encoder.encode_one(sec_desc)
                with session.begin_nested():
                    session.add(
                        GrievanceEmbedding(
                            grievance_id=sec_grv.id,
                            embedding=sec_vec,
                            embedding_model=settings.embedding_model,
                            content_for_embedding=sec_desc,
                            broad_location_taluka=taluka,
                            category_id=sec_cat.category_id,
                        )
                    )
                    session.flush()
            except Exception as exc:
                logger.warning("Skipping secondary issue embedding persistence (%s)", exc)

            sec_ext = IntakeExtraction(
                intent_scope="NEW_GRIEVANCE",
                draft_stage="READY_FOR_REVIEW",
                detected_language=extraction.detected_language,
                response_style=extraction.response_style,
                original_text=sec_desc,
                normalized_text_en=sec_desc,
                ai_summary=sec_desc,
                problem_understanding_summary=sec_desc,
                suggested_category_id=sec_cat.category_id,
                suggested_category_name=sec_cat.category,
                suggested_subcategory=sec_cat.subcategory,
                issue_subtype=sec.issue_subtype,
                broad_location_district=extraction.broad_location_district,
                broad_location_taluka=taluka if taluka != "Unspecified" else None,
                broad_location_locality=locality,
                citizen_provided_location=f"{locality}, {taluka}" if taluka != "Unspecified" else locality,
                duration_text=sec.duration_text or extraction.duration_text,
                urgency=(
                    cast(Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"], sec_cat.default_priority)
                    if sec_cat.sensitive and sec_cat.default_priority in ("LOW", "MEDIUM", "HIGH", "CRITICAL")
                    else extraction.urgency
                ),
                sentiment=extraction.sentiment,
                confidence=extraction.confidence,
                missing_fields=[],
                confirmation_prompt_localized="",
                assistant_reply_localized="",
                ready_to_submit=True,
                used_fallback=extraction.used_fallback,
            )
            sec_triage = engine.run_triage(
                TriageInput(
                    grievance_id=str(sec_grv.id),
                    tracking_code=sec_tracking_code,
                    thread_id=sec_thread_id,
                    extraction=sec_ext,
                    confirmed_category_id=sec_cat.category_id,
                    confirmed_taluka=taluka if taluka != "Unspecified" else None,
                    confirmed_locality=locality,
                    submission_timestamp=now,
                )
            )
            sec_dec = sec_triage.policy_decision
            sec_grv.category_id = sec_dec.assigned_category_id
            sec_grv.department_id = sec_dec.assigned_department_id
            sec_grv.assigned_to_label = sec_dec.assigned_assignee
            sec_grv.sensitive = sec_dec.sensitive
            sec_grv.identity_hiding = sec_dec.identity_hiding
            sec_grv.priority = sec_dec.priority
            sec_grv.sla_days = sec_dec.sla_days
            sec_grv.due_at = sec_triage.sla_assessment.due_at
            sec_grv.policy_gate_reason = sec_dec.policy_rule_applied
            sec_grv.langfuse_trace_id = sec_triage.langfuse_trace_id or draft.langfuse_trace_id
            _assign_department_officer(session, sec_grv)

            if sec_triage.status == "AWAITING_HUMAN_REVIEW":
                sec_grv.ai_auto_closed = False
                sec_grv.status = "Pending Human Review"
                session.add(
                    HumanApproval(
                        grievance_id=sec_grv.id,
                        thread_id=sec_thread_id,
                        reason_code=sec_triage.hitl_reason_code or "HUMAN_REVIEW_REQUIRED",
                        gate_payload={
                            "gate_reasons": sec_dec.gate_reasons,
                            "primary_tracking_code": tracking_code,
                            "similar_cases_count": len(sec_triage.similar_cases),
                            "duplicate_candidates": [d.model_dump() for d in sec_triage.duplicate_candidates],
                        },
                        status="PENDING",
                    )
                )
                session.add(
                    GrievanceStatusHistory(
                        grievance_id=sec_grv.id,
                        old_status="Submitted",
                        new_status="Pending Human Review",
                        changed_by_actor="AI_SYSTEM",
                        notes=f"Policy Gate paused secondary issue for human review: {', '.join(sec_dec.gate_reasons)}",
                    )
                )
            elif sec_triage.status == "ROUTED_AND_AUTO_RESOLVED":
                sec_grv.status = "Resolved"
                sec_grv.resolution_actor = "AI_SYSTEM"
                sec_grv.ai_auto_closed = True
                session.add(
                    GrievanceStatusHistory(
                        grievance_id=sec_grv.id,
                        old_status="Submitted",
                        new_status="Resolved",
                        changed_by_actor="AI_SYSTEM",
                        notes=f"Secondary routine issue auto-routed to {sec_dec.assigned_department_id} and resolved by AI_SYSTEM.",
                    )
                )
            else:
                sec_grv.ai_auto_closed = False
                sec_grv.status = "In Progress"
                session.add(
                    GrievanceStatusHistory(
                        grievance_id=sec_grv.id,
                        old_status="Submitted",
                        new_status="In Progress",
                        changed_by_actor="AI_SYSTEM",
                        notes=(
                            f"Secondary issue auto-routed to {sec_grv.department_id} and assigned to "
                            f"{sec_grv.assigned_to_label or sec_grv.department_id}. "
                            "Work order created and notifications queued."
                        ),
                    )
                )

            for ev in sec_triage.audit_events:
                session.add(
                    AuditLog(
                        grievance_id=sec_grv.id,
                        actor=ev.actor,
                        model_name=ev.model,
                        confidence=ev.confidence,
                        action_type=ev.action_type,
                        policy_rule=ev.policy_rule,
                        affected_record=ev.affected_record,
                        reasoning_summary=ev.reasoning,
                        langfuse_trace_id=ev.langfuse_trace_id,
                        langfuse_trace_url=ev.langfuse_trace_url,
                    )
                )
            session.flush()
            additional_grievances.append(_to_summary(sec_grv, actor.full_name))
    elif req.create_follow_up_draft and extraction.additional_issue_records:
        sec = extraction.additional_issue_records[0]
        sec_cat = session.get(GrievanceCategory, sec.category_id)
        if sec_cat is not None and sec_cat.is_active:
            sec_ready = bool(sec.ready and taluka != "Unspecified" and locality)
            sec_msg = (
                f"Primary grievance {tracking_code} submitted. Follow-up draft pre-filled for your secondary issue "
                f"({sec_cat.category} → {sec_cat.subcategory}) at {locality}, {taluka}."
            )
            sec_ext = IntakeExtraction(
                intent_scope="NEW_GRIEVANCE",
                draft_stage="READY_FOR_REVIEW" if sec_ready else "CLARIFYING",
                detected_language=extraction.detected_language,
                response_style=extraction.response_style,
                original_text=sec.description,
                normalized_text_en=sec.description,
                ai_summary=sec.description,
                problem_understanding_summary=sec.description,
                suggested_category_id=sec_cat.category_id,
                suggested_category_name=sec_cat.category,
                suggested_subcategory=sec_cat.subcategory,
                issue_subtype=sec.issue_subtype,
                broad_location_district=extraction.broad_location_district,
                broad_location_taluka=taluka if taluka != "Unspecified" else None,
                broad_location_locality=locality,
                citizen_provided_location=sec.location or extraction.citizen_provided_location,
                duration_text=sec.duration_text,
                urgency=sec_cat.default_priority,  # type: ignore[arg-type]
                sentiment=extraction.sentiment,
                confidence=extraction.confidence,
                missing_fields=list(sec.missing_fields),
                needs_essential_clarification=not sec_ready,
                clarification_required=not sec_ready,
                assistant_reply_localized=sec_msg,
                confirmation_prompt_localized=sec_msg,
                ready_to_submit=sec_ready,
                used_fallback=extraction.used_fallback,
            )
            follow_up = GrievanceDraft(
                citizen_id=actor.id,
                raw_input_text=sec.description,
                detected_language=extraction.detected_language,
                extracted_json=sec_ext.model_dump(mode="json"),
                missing_fields=list(sec.missing_fields),
                conversation_history=[
                    {"role": "assistant", "text": sec_msg, "timestamp": now.isoformat()}
                ],
                turn_count=1,
                ai_confidence=extraction.confidence,
                status="DRAFT",
                expires_at=now + timedelta(hours=24),
            )
            session.add(follow_up)
            session.flush()
            follow_up_draft_id = follow_up.id

    notification_event_id = f"submitted:{req.idempotency_key}"
    queue_grievance_notifications(
        session,
        grv,
        settings,
        event="submitted",
        event_id=notification_event_id,
    )
    for additional in additional_grievances:
        additional_grv = session.get(Grievance, additional.id)
        if additional_grv is not None:
            queue_grievance_notifications(
                session,
                additional_grv,
                settings,
                event="submitted",
                event_id=f"{notification_event_id}:{additional_grv.id}",
            )

    session.commit()
    session.refresh(grv)

    return CreateGrievanceResponse(
        grievance=_to_summary(grv, actor.full_name),
        triage_status=triage_out.status,
        policy_decision=dec,
        sla_assessment=triage_out.sla_assessment,
        similar_cases=triage_out.similar_cases,
        duplicate_candidates=triage_out.duplicate_candidates,
        evidence_summary=triage_out.evidence_summary,
        follow_up_draft_id=follow_up_draft_id,
        additional_grievances=additional_grievances,
        langfuse_trace_url=triage_out.langfuse_trace_url,
    )


def decide_human_approval(
    session: Session,
    approval_id: uuid.UUID,
    req: ApprovalDecisionRequest,
    actor: AuthenticatedUser,
    settings: BackendSettings,
) -> ApprovalDecisionResponse:
    approval = session.get(HumanApproval, approval_id)
    if approval is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval record not found.")
    if approval.status != "PENDING":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Approval has already been decided.")

    grv = session.get(Grievance, approval.grievance_id)
    assert grv is not None
    _assert_officer_can_act(grv, actor, session)

    engine = build_ai_engine(session, settings)
    resumed = engine.resume_triage(
        thread_id=approval.thread_id,
        tracking_code=grv.tracking_code,
        decision=HumanReviewDecision(
            action=req.decision,
            reviewer_id=str(actor.id),
            override_category_id=req.override_category_id,
            override_department_id=req.override_department_id,
            reviewer_notes=req.notes,
        ),
        sensitive=grv.sensitive or grv.identity_hiding,
    )

    approval.status = "APPROVED" if req.decision == "APPROVE" else ("REASSIGNED" if req.decision == "REASSIGN" else "ESCALATED")
    approval.reviewer_id = actor.id
    approval.reviewer_notes = req.notes
    approval.decided_at = datetime.now(timezone.utc)

    old_status = grv.status
    grv.category_id = resumed.policy_decision.assigned_category_id
    grv.department_id = resumed.policy_decision.assigned_department_id
    grv.assigned_to_label = resumed.policy_decision.assigned_assignee
    _assign_department_officer(session, grv)
    grv.sensitive = resumed.policy_decision.sensitive
    grv.identity_hiding = resumed.policy_decision.identity_hiding
    grv.status = "In Progress"
    grv.langfuse_trace_id = resumed.langfuse_trace_id or grv.langfuse_trace_id

    session.add(
        GrievanceStatusHistory(
            grievance_id=grv.id,
            old_status=old_status,
            new_status="In Progress",
            changed_by_actor="HUMAN_OFFICER",
            notes=req.notes or f"Officer approved HITL gate ({req.decision}).",
        )
    )
    for ev in resumed.audit_events:
        session.add(
            AuditLog(
                grievance_id=grv.id,
                actor=ev.actor,
                actor_user_id=actor.id if ev.actor == "HUMAN_OFFICER" else None,
                model_name=ev.model,
                confidence=ev.confidence,
                action_type=ev.action_type,
                policy_rule=ev.policy_rule,
                affected_record=ev.affected_record,
                reasoning_summary=ev.reasoning,
                langfuse_trace_id=ev.langfuse_trace_id,
                langfuse_trace_url=ev.langfuse_trace_url,
            )
        )

    queue_grievance_notifications(
        session,
        grv,
        settings,
        event="assignment",
        event_id=f"hitl-approval:{approval.id}",
    )
    session.commit()
    return ApprovalDecisionResponse(
        approval_id=approval.id,
        grievance_id=grv.id,
        tracking_code=grv.tracking_code,
        new_grievance_status=grv.status,
        triage_status=resumed.status,
        langfuse_trace_url=resumed.langfuse_trace_url,
    )


def list_grievances(
    session: Session,
    actor: AuthenticatedUser,
    status_filter: str | None = None,
    department_id: str | None = None,
    taluka: str | None = None,
    sensitive: bool | None = None,
    limit: int = 50,
    offset: int = 0,
    mine_only: bool = False,
    include_synthetic: bool = False,
) -> list[GrievanceSummaryItem]:
    stmt = select(Grievance, User.full_name).outerjoin(User, Grievance.citizen_id == User.id)
    if not include_synthetic:
        stmt = stmt.where(Grievance.data_origin != "SYNTHETIC_DEMO")
    if mine_only or actor.role == "CITIZEN":
        stmt = stmt.where(Grievance.citizen_id == actor.id)
    elif actor.role == "DEPARTMENT":
        allowed = _user_department_ids(session, actor.id, actor.department_id)
        stmt = stmt.where(Grievance.department_id.in_(allowed))
    elif actor.role == "OFFICER" and actor.department_id != "D020":
        allowed = _user_department_ids(session, actor.id, actor.department_id)
        if "D020" not in allowed:
            stmt = stmt.where(
                Grievance.department_id.in_(allowed) | (Grievance.assigned_officer_id == actor.id)
            )
    elif department_id:
        stmt = stmt.where(Grievance.department_id == department_id)

    if status_filter:
        stmt = stmt.where(Grievance.status == status_filter)
    if taluka:
        stmt = stmt.where(Grievance.broad_location_taluka == taluka)
    if sensitive is not None:
        stmt = stmt.where(Grievance.sensitive == sensitive)

    stmt = stmt.order_by(desc(Grievance.created_at)).offset(offset).limit(limit)
    rows = session.execute(stmt).all()
    return [
        _to_summary(grv, full_name, is_owner=(grv.citizen_id == actor.id), revealed=False)
        for grv, full_name in rows
    ]


def get_grievance_detail(
    session: Session,
    grievance_id: uuid.UUID,
    actor: AuthenticatedUser,
    settings: BackendSettings,
) -> GrievanceDetailResponse:
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    _assert_can_view_grievance(grv, actor, session)

    citizen = session.get(User, grv.citizen_id) if grv.citizen_id else None
    pending_app = session.scalar(
        select(HumanApproval)
        .where(
            HumanApproval.grievance_id == grv.id,
            HumanApproval.status == "PENDING",
            HumanApproval.reason_code != "IDENTITY_REVEAL",
        )
        .order_by(desc(HumanApproval.created_at))
    )
    reveal_app = session.scalar(
        select(HumanApproval)
        .where(
            HumanApproval.grievance_id == grv.id,
            HumanApproval.reason_code == "IDENTITY_REVEAL",
            HumanApproval.status == "APPROVED",
        )
        .order_by(desc(HumanApproval.decided_at))
    )
    identity_revealed = False
    if reveal_app is not None:
        approvals_list = (reveal_app.gate_payload or {}).get("approvals") or []
        unique_approvers = {str(a.get("user_id")) for a in approvals_list if a.get("user_id")}
        identity_revealed = len(unique_approvers) >= 3
    work_orders = session.scalars(
        select(WorkOrder).where(WorkOrder.grievance_id == grv.id).order_by(desc(WorkOrder.created_at))
    ).all()
    history = session.scalars(
        select(GrievanceStatusHistory)
        .where(GrievanceStatusHistory.grievance_id == grv.id)
        .order_by(GrievanceStatusHistory.created_at.asc())
    ).all()
    audits = session.scalars(
        select(AuditLog).where(AuditLog.grievance_id == grv.id).order_by(AuditLog.created_at.asc())
    ).all()
    attachments = session.scalars(
        select(GrievanceAttachment)
        .where(GrievanceAttachment.grievance_id == grv.id)
        .order_by(GrievanceAttachment.created_at.asc())
    ).all()

    # Live RAG lookup if embedding exists
    similar_cases = []
    emb_row = session.get(GrievanceEmbedding, grv.id)
    if emb_row is not None:
        try:
            vec_port = PgVectorSearchPort(session)
            similar_cases = [
                c
                for c in vec_port.search_similar(
                    query_embedding=list(emb_row.embedding),
                    top_k=5,
                    min_similarity=settings.rag_min_similarity,
                )
                if c.grievance_id != str(grv.id)
            ]
        except Exception:
            similar_cases = []

    engine = build_ai_engine(session, settings)
    trace_url = engine.langfuse.build_trace_url(grv.langfuse_trace_id)

    # Hydrate proposed/confirmed duplicate cluster siblings (preserving individual tracking IDs)
    duplicate_candidates: list[DuplicateCandidate] = []
    own_memberships = session.scalars(
        select(ClusterMember.cluster_id).where(ClusterMember.grievance_id == grv.id)
    ).all()
    if own_memberships:
        sibling_rows = session.execute(
            select(ClusterMember, Grievance)
            .join(Grievance, ClusterMember.grievance_id == Grievance.id)
            .where(
                ClusterMember.cluster_id.in_(own_memberships),
                ClusterMember.grievance_id != grv.id,
            )
        ).all()
        for cm, sib in sibling_rows:
            days_apart = abs((grv.submission_date - sib.submission_date).days)
            duplicate_candidates.append(
                DuplicateCandidate(
                    grievance_id=str(sib.id),
                    tracking_code=sib.tracking_code,
                    broad_location_taluka=sib.broad_location_taluka,
                    broad_location_locality=(
                        "Protected Locality" if sib.identity_hiding else sib.broad_location_locality
                    ),
                    similarity_score=round(float(cm.similarity_score), 4),
                    days_apart=days_apart,
                    rationale=cm.rationale,
                )
            )

    pending_item = (
        HumanApprovalItem(
            id=pending_app.id,
            grievance_id=grv.id,
            tracking_code=grv.tracking_code,
            department_id=grv.department_id,
            category_id=grv.category_id,
            ai_summary=grv.ai_summary,
            sensitive=grv.sensitive,
            identity_hiding=grv.identity_hiding,
            thread_id=pending_app.thread_id,
            reason_code=pending_app.reason_code,
            gate_payload=pending_app.gate_payload,
            status=pending_app.status,
            reviewer_notes=pending_app.reviewer_notes,
            created_at=pending_app.created_at,
        )
        if pending_app
        else None
    )

    return GrievanceDetailResponse(
        grievance=_to_summary(
            grv,
            citizen.full_name if citizen else None,
            is_owner=(grv.citizen_id == actor.id),
            revealed=identity_revealed,
        ),
        complaint_text=grv.complaint_text,
        normalized_text_en=grv.normalized_text_en,
        detected_language=grv.detected_language,
        resolution_text=grv.resolution_text,
        resolution_actor=grv.resolution_actor,
        citizen_feedback=grv.citizen_feedback,
        ai_auto_closed=grv.ai_auto_closed,
        submission_date=grv.submission_date,
        resolution_date=grv.resolution_date,
        langfuse_trace_url=trace_url,
        similar_cases=similar_cases,
        duplicate_candidates=duplicate_candidates,
        pending_approval=pending_item,
        work_orders=[
            WorkOrderItem(
                id=w.id,
                department_id=w.department_id,
                mock_webhook_id=w.mock_webhook_id,
                idempotency_key=w.idempotency_key,
                dispatch_status=w.dispatch_status,
                payload=w.payload,
                created_at=w.created_at,
            )
            for w in work_orders
        ],
        attachments=[_attachment_to_item(att) for att in attachments],
        status_history=[
            StatusHistoryItem(
                id=h.id,
                old_status=h.old_status,
                new_status=h.new_status,
                changed_by_actor=h.changed_by_actor,
                notes=h.notes,
                created_at=h.created_at,
            )
            for h in history
        ],
        audit_logs=[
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
            for a in audits
        ],
    )


def get_public_tracking(session: Session, tracking_code: str) -> PublicTrackResponse:
    grv = session.scalar(select(Grievance).where(Grievance.tracking_code == tracking_code))
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tracking code not found.")
    history = session.scalars(
        select(GrievanceStatusHistory)
        .where(GrievanceStatusHistory.grievance_id == grv.id)
        .order_by(GrievanceStatusHistory.created_at.asc())
    ).all()
    return PublicTrackResponse(
        tracking_code=grv.tracking_code,
        status=grv.status,
        priority=grv.priority,
        department_id=grv.department_id,
        broad_location_taluka="Protected" if grv.identity_hiding else grv.broad_location_taluka,
        sla_days=grv.sla_days,
        due_at=grv.due_at,
        identity_protected=grv.identity_hiding,
        status_history=[
            StatusHistoryItem(
                id=h.id,
                old_status=h.old_status,
                new_status=h.new_status,
                changed_by_actor=h.changed_by_actor,
                notes="Protected case status update" if grv.identity_hiding else h.notes,
                created_at=h.created_at,
            )
            for h in history
        ],
    )


def reassign_grievance(
    session: Session,
    grievance_id: uuid.UUID,
    req: AssignGrievanceRequest,
    actor: AuthenticatedUser,
    settings: BackendSettings,
) -> GrievanceSummaryItem:
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    _assert_officer_can_act(grv, actor, session)
    dept = session.get(Department, req.department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target department not found.")

    old_dept = grv.department_id
    grv.department_id = dept.department_id
    _assign_department_officer(session, grv)
    if req.assignee_label:
        grv.assigned_to_label = req.assignee_label.strip()
    session.add(
        AuditLog(
            grievance_id=grv.id,
            actor="HUMAN_OFFICER",
            actor_user_id=actor.id,
            action_type="REASSIGN_DEPARTMENT",
            affected_record=grv.tracking_code,
            reasoning_summary=f"Reassigned {old_dept} -> {dept.department_id}: {req.reason}",
        )
    )
    queue_grievance_notifications(
        session,
        grv,
        settings,
        event="assignment",
        event_id=f"assignment:{uuid.uuid4()}",
    )
    session.commit()
    session.refresh(grv)
    return _to_summary(grv)


def update_grievance_status(
    session: Session,
    grievance_id: uuid.UUID,
    req: UpdateStatusRequest,
    actor: AuthenticatedUser,
    settings: BackendSettings,
) -> GrievanceSummaryItem:
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    _assert_officer_can_act(grv, actor, session)

    if req.new_status in {"Resolved", "Closed"} and not (req.resolution_text or grv.resolution_text):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Resolution evidence text is required before marking Resolved or Closed.",
        )

    # Extension 03: Hard close-guard — grievance MUST stay open until ALL required linked tasks are DONE
    if req.new_status in {"Resolved", "Closed"}:
        open_tasks = session.scalars(
            select(GrievanceTask).where(
                GrievanceTask.grievance_id == grv.id,
                GrievanceTask.status != "DONE",
            )
        ).all()
        if open_tasks:
            codes = ", ".join(f"{t.task_code} ({t.status})" for t in open_tasks)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot close grievance while required department tasks remain incomplete: {codes}.",
            )

    old_status = grv.status
    grv.status = req.new_status
    if req.resolution_text:
        grv.resolution_text = req.resolution_text.strip()
    if req.new_status in {"Resolved", "Closed"}:
        grv.resolution_date = datetime.now(timezone.utc).date()
        grv.resolution_actor = "HUMAN_OFFICER"
        grv.ai_auto_closed = False

    session.add(
        GrievanceStatusHistory(
            grievance_id=grv.id,
            old_status=old_status,
            new_status=req.new_status,
            changed_by_actor="HUMAN_OFFICER",
            notes=req.notes or req.resolution_text or f"Officer updated status to {req.new_status}.",
        )
    )
    session.add(
        AuditLog(
            grievance_id=grv.id,
            actor="HUMAN_OFFICER",
            actor_user_id=actor.id,
            action_type="STATUS_UPDATED",
            affected_record=grv.tracking_code,
            reasoning_summary=f"{old_status} -> {req.new_status}: {req.notes or grv.resolution_text or ''}",
        )
    )
    if grv.citizen_id:
        session.add(
            Notification(
                grievance_id=grv.id,
                user_id=grv.citizen_id,
                recipient_role="CITIZEN",
                channel="IN_APP",
                language=grv.detected_language,
                message=f"Your grievance {grv.tracking_code} status is now '{req.new_status}'.",
            )
        )
    queue_grievance_notifications(
        session,
        grv,
        settings,
        event="status",
        event_id=f"status:{uuid.uuid4()}",
    )
    session.commit()
    session.refresh(grv)
    return _to_summary(grv)


def record_citizen_feedback(
    session: Session,
    grievance_id: uuid.UUID,
    req: CitizenFeedbackRequest,
    actor: AuthenticatedUser,
    settings: BackendSettings,
) -> GrievanceSummaryItem:
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    if grv.citizen_id != actor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the submitting citizen can give feedback.")

    old_status = grv.status
    if req.outcome == "CONFIRMED":
        grv.citizen_feedback = "Satisfied"
        grv.status = "Closed"
        notes = req.comment or "Citizen confirmed resolution."
    else:
        # Mandatory Dispute Loop: automatically reopens grievance & escalates one level (Ext 07)
        grv.citizen_feedback = "Not satisfied"
        grv.status = "Reopened"
        grv.resolution_date = None
        notes = req.comment or "Citizen disputed resolution; grievance automatically reopened."
        session.add(
            Notification(
                grievance_id=grv.id,
                user_id=None,
                recipient_role="OFFICER",
                channel="EMAIL_MOCK",
                language="en",
                message=f"DISPUTED & REOPENED: {grv.tracking_code} requires follow-up by {grv.department_id}.",
            )
        )
        escalation_service.dispute_and_reopen(
            session,
            grv.id,
            reason=notes,
        )

    session.add(
        GrievanceStatusHistory(
            grievance_id=grv.id,
            old_status=old_status,
            new_status=grv.status,
            changed_by_actor="CITIZEN",
            notes=notes,
        )
    )
    session.add(
        AuditLog(
            grievance_id=grv.id,
            actor="CITIZEN",
            actor_user_id=actor.id,
            action_type=f"CITIZEN_FEEDBACK_{req.outcome}",
            affected_record=grv.tracking_code,
            reasoning_summary=notes,
        )
    )
    queue_grievance_notifications(
        session,
        grv,
        settings,
        event="status",
        event_id=f"feedback:{uuid.uuid4()}",
    )
    session.commit()
    session.refresh(grv)
    return _to_summary(grv, actor.full_name)


_ALLOWED_IMAGE_EXT = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}


def _validate_image_payload(
    settings: BackendSettings,
    filename: str,
    content_type: str,
    raw_bytes: bytes,
) -> tuple[str, str]:
    if not raw_bytes or len(raw_bytes) > settings.max_attachment_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Photo must be non-empty and at most 5 MB.",
        )

    safe_ct = (content_type or "").lower().split(";")[0].strip()
    ext = _ALLOWED_IMAGE_EXT.get(safe_ct)
    if not ext:
        suffix = Path(filename or "").suffix.lower()
        if suffix in {".jpg", ".jpeg"}:
            ext, safe_ct = ".jpg", "image/jpeg"
        elif suffix == ".png":
            ext, safe_ct = ".png", "image/png"
        elif suffix == ".webp":
            ext, safe_ct = ".webp", "image/webp"
        else:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Only JPG, PNG, and WEBP image attachments are allowed.",
            )
    return ext, safe_ct


def get_active_draft(
    session: Session,
    actor: AuthenticatedUser,
    settings: BackendSettings,
) -> IntakeDraftResponse | None:
    now = datetime.now(timezone.utc)
    draft = session.scalar(
        select(GrievanceDraft)
        .where(
            GrievanceDraft.citizen_id == actor.id,
            GrievanceDraft.status == "DRAFT",
            GrievanceDraft.expires_at > now,
        )
        .order_by(desc(GrievanceDraft.created_at))
    )
    if draft is None:
        return None
    ext = IntakeExtraction.model_validate(draft.extracted_json)
    attachments = [
        _attachment_to_item(a)
        for a in session.scalars(
            select(GrievanceAttachment).where(GrievanceAttachment.draft_id == draft.id)
        ).all()
    ]
    engine = build_ai_engine(session, settings)
    return IntakeDraftResponse(
        draft_id=draft.id,
        model_used="resumed-draft",
        extraction=ext,
        conversation_history=[ChatMessageItem(**m) for m in (draft.conversation_history or [])],
        turn_number=draft.turn_count,
        attachments=attachments,
        langfuse_trace_id=draft.langfuse_trace_id,
        langfuse_trace_url=engine.langfuse.build_trace_url(draft.langfuse_trace_id),
    )


def cancel_draft(
    session: Session,
    draft_id: uuid.UUID,
    actor: AuthenticatedUser,
) -> dict[str, str]:
    draft = session.get(GrievanceDraft, draft_id)
    if draft is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft not found.")
    if draft.citizen_id != actor.id and actor.role != "ADMIN":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot cancel another citizen's draft.")
    if draft.status != "DRAFT":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Only pending drafts can be cancelled.")
    draft.status = "CANCELLED"
    session.commit()
    return {"status": "CANCELLED", "draft_id": str(draft.id)}


def save_photo_attachment(
    session: Session,
    actor: AuthenticatedUser,
    settings: BackendSettings,
    filename: str,
    content_type: str,
    raw_bytes: bytes,
    draft_id: uuid.UUID | None = None,
    grievance_id: uuid.UUID | None = None,
) -> AttachmentItem:
    if draft_id is None and grievance_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Either draft_id or grievance_id must be provided.",
        )
    ext, safe_ct = _validate_image_payload(settings, filename, content_type, raw_bytes)

    if draft_id is not None:
        draft = session.get(GrievanceDraft, draft_id)
        if draft is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft not found.")
        if draft.citizen_id != actor.id and actor.role != "ADMIN":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot attach to another user's draft.")
    if grievance_id is not None:
        grv = session.get(Grievance, grievance_id)
        if grv is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
        if grv.citizen_id != actor.id and actor.role != "ADMIN":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot attach to another user's grievance.")

    att_id = uuid.uuid4()
    clean_name = Path(filename or f"evidence{ext}").name[:200]
    stored = storage_service.save_evidence_bytes(
        data=raw_bytes,
        filename=clean_name,
        content_type=safe_ct,
        local_upload_dir=settings.upload_dir,
        prefix="attachments",
    )
    stored_path = (
        f"r2://{os.environ['R2_BUCKET_NAME'].strip()}/{stored['storage_key']}"
        if stored.get("backend") == "cloudflare_r2"
        else str(stored["storage_key"])
    )

    att = GrievanceAttachment(
        id=att_id,
        draft_id=draft_id,
        grievance_id=grievance_id,
        uploaded_by_id=actor.id,
        filename=clean_name,
        content_type=safe_ct,
        file_size_bytes=len(raw_bytes),
        storage_path=stored_path,
    )
    session.add(att)
    session.commit()
    session.refresh(att)
    return _attachment_to_item(att)


def get_attachment_for_actor(
    session: Session,
    attachment_id: uuid.UUID,
    actor: AuthenticatedUser,
) -> GrievanceAttachment:
    att = session.get(GrievanceAttachment, attachment_id)
    if att is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")
    if att.grievance_id is not None:
        grv = session.get(Grievance, att.grievance_id)
        if grv is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
        _assert_can_view_grievance(grv, actor, session)
    elif att.draft_id is not None:
        draft = session.get(GrievanceDraft, att.draft_id)
        if draft is None or (draft.citizen_id != actor.id and actor.role != "ADMIN"):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to view draft photo.")
    if not att.storage_path.startswith("r2://") and not Path(att.storage_path).exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment file missing on storage.")
    return att


def generate_grievance_ai_summary(
    session: Session,
    grievance_id: uuid.UUID,
    actor: AuthenticatedUser,
    settings: BackendSettings,
    force: bool = False,
    lang: str = "en",
) -> GenerateSummaryResponse:
    """Generate and persist a rich 3-4 sentence executive AI summary for a grievance.

    English (``en``) summaries are persisted to ``grv.ai_summary`` for reuse.
    Hindi (``hi``) and Marathi (``mr``) summaries are returned dynamically without
    overwriting the English record.
    """
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grievance not found.")
    _assert_can_view_grievance(grv, actor, session)

    lang_code = (lang or "en").strip().lower()
    if lang_code not in {"en", "hi", "mr"}:
        lang_code = "en"

    dept = session.get(Department, grv.department_id)
    current_dept_name = dept.department_name if dept else grv.department_id
    existing = (grv.ai_summary or "").strip()
    is_already_detailed = len(existing) >= 120 and (". " in existing or existing.endswith("."))
    # If cached summary mentions "routed to the <old dept>" instead of current dept, regenerate/sync it
    has_stale_dept = (
        "routed to the " in existing.lower()
        and current_dept_name.lower() not in existing.lower()
    )
    if lang_code == "en" and not force and is_already_detailed and not has_stale_dept:
        return GenerateSummaryResponse(
            grievance_id=grv.id,
            ai_summary=existing,
            model_used="cached-db-summary",
            cached=True,
        )

    cat = session.get(GrievanceCategory, grv.category_id)
    engine = build_ai_engine(session, settings)
    summary, model_used = engine.generate_case_summary(
        complaint_text=grv.complaint_text or "",
        normalized_text_en=grv.normalized_text_en,
        current_summary=existing or None,
        taluka=grv.broad_location_taluka or "",
        locality=grv.broad_location_locality or "",
        department_name=current_dept_name,
        category_name=(f"{cat.category} — {cat.subcategory}" if cat else grv.category_id),
        priority=grv.priority or "MEDIUM",
        status=grv.status or "",
        identity_hiding=bool(grv.identity_hiding),
        language=lang_code,
    )

    if lang_code == "en":
        grv.ai_summary = summary
        session.add(grv)
        session.commit()
        session.refresh(grv)
    return GenerateSummaryResponse(
        grievance_id=grv.id,
        ai_summary=summary,
        model_used=model_used,
        cached=False,
    )
