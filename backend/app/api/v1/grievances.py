"""Grievance submission, intake draft, tracking, queue, history search, status, and feedback routes."""

from __future__ import annotations

import logging
import time
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from starlette.concurrency import run_in_threadpool
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.core.security import AuthenticatedUser, get_current_user, require_roles
from app.repositories.ai_ports import PgVectorSearchPort
from app.schemas.grievances import (
    AssignGrievanceRequest,
    AttachmentItem,
    CitizenFeedbackRequest,
    CreateGrievanceRequest,
    CreateGrievanceResponse,
    GenerateSummaryResponse,
    GrievanceDetailResponse,
    GrievanceSummaryItem,
    IntakeDraftResponse,
    PublicTrackResponse,
    UpdateStatusRequest,
)
from app.services import grievance_service
from app.services.engine_factory import get_shared_encoder
from database.schema import Grievance
from samadhan_ai.contracts import SimilarCaseMatch

router = APIRouter(prefix="/grievances", tags=["Grievances"])
logger = logging.getLogger(__name__)


@router.post("/intake-draft", response_model=IntakeDraftResponse)
async def create_intake_draft(
    text: Optional[str] = Form(default=None),
    language_hint: Optional[str] = Form(default=None),
    language_mode: str = Form(default="auto"),
    draft_id: Optional[uuid.UUID] = Form(default=None),
    audio_file: Optional[UploadFile] = File(default=None),
    image_file: Optional[UploadFile] = File(default=None),
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("CITIZEN", "DEPARTMENT", "OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> IntakeDraftResponse:
    audio_bytes: bytes | None = None
    audio_filename: str | None = None
    audio_mime: str | None = None
    if audio_file is not None:
        audio_bytes = await audio_file.read()
        audio_filename = audio_file.filename
        audio_mime = audio_file.content_type

    image_bytes: bytes | None = None
    image_filename: str | None = None
    image_mime: str | None = None
    if image_file is not None:
        image_bytes = await image_file.read()
        image_filename = image_file.filename
        image_mime = image_file.content_type

    if not (text and text.strip()) and not audio_bytes and not image_bytes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Provide complaint text, an audio recording, or a photo attachment.",
        )

    safe_mode = "locked" if language_mode == "locked" else "auto"
    started_at = time.monotonic()
    response = await run_in_threadpool(
        grievance_service.create_intake_draft,
        session=db,
        actor=actor,
        settings=settings,
        raw_text=text,
        audio_bytes=audio_bytes,
        audio_filename=audio_filename,
        audio_mime_type=audio_mime,
        image_bytes=image_bytes,
        image_filename=image_filename,
        image_mime_type=image_mime,
        language_hint=language_hint,
        language_mode=safe_mode,
        draft_id=draft_id,
    )
    logger.info(
        "intake_request_timing role=%s duration_ms=%.1f",
        actor.role,
        (time.monotonic() - started_at) * 1000,
    )
    return response


@router.get("/drafts/active", response_model=IntakeDraftResponse | None)
def get_active_draft(
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("CITIZEN", "DEPARTMENT", "OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> IntakeDraftResponse | None:
    return grievance_service.get_active_draft(db, actor, settings)


@router.post("/drafts/{draft_id}/cancel")
def cancel_active_draft(
    draft_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("CITIZEN", "DEPARTMENT", "OFFICER", "ADMIN")),
) -> dict[str, str]:
    return grievance_service.cancel_draft(db, draft_id, actor)


@router.post("/attachments", response_model=AttachmentItem, status_code=201)
async def upload_attachment(
    file: UploadFile = File(...),
    draft_id: Optional[uuid.UUID] = Form(default=None),
    grievance_id: Optional[uuid.UUID] = Form(default=None),
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("CITIZEN", "DEPARTMENT", "OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> AttachmentItem:
    raw = await file.read()
    return grievance_service.save_photo_attachment(
        session=db,
        actor=actor,
        settings=settings,
        filename=file.filename or "evidence.jpg",
        content_type=file.content_type or "application/octet-stream",
        raw_bytes=raw,
        draft_id=draft_id,
        grievance_id=grievance_id,
    )


@router.get("/attachments/{attachment_id}")
def get_attachment(
    attachment_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
):
    att = grievance_service.get_attachment_for_actor(db, attachment_id, actor)
    if att.storage_path.startswith("r2://"):
        from app.services import storage_service

        raw = storage_service.read_evidence_bytes(att.storage_path)
        if raw is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Attachment file missing on R2 storage.",
            )
        return Response(
            content=raw,
            media_type=att.content_type,
            headers={"Content-Disposition": f'inline; filename="{att.filename}"'},
        )
    return FileResponse(path=att.storage_path, media_type=att.content_type, filename=att.filename)


@router.post("", response_model=CreateGrievanceResponse, status_code=201)
def submit_grievance(
    req: CreateGrievanceRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("CITIZEN", "DEPARTMENT", "OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> CreateGrievanceResponse:
    return grievance_service.submit_grievance(db, actor, req, settings)


@router.get("/my", response_model=list[GrievanceSummaryItem])
def my_grievances(
    status_filter: str | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
) -> list[GrievanceSummaryItem]:
    return grievance_service.list_grievances(db, actor, status_filter=status_filter, mine_only=True)


@router.get("/track/{tracking_code}", response_model=PublicTrackResponse)
def track_public(
    tracking_code: str,
    db: Session = Depends(get_db),
) -> PublicTrackResponse:
    return grievance_service.get_public_tracking(db, tracking_code)


@router.get("/history/search", response_model=list[SimilarCaseMatch])
def search_history(
    q: str = Query(..., min_length=2),
    taluka: str | None = Query(default=None),
    top_k: int = Query(default=5, ge=1, le=20),
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> list[SimilarCaseMatch]:
    try:
        encoder = get_shared_encoder(settings)
        vec = encoder.encode_one(q)
        return PgVectorSearchPort(db).search_similar(
            query_embedding=vec,
            top_k=top_k,
            min_similarity=0.0,
            taluka=taluka,
        )
    except Exception:
        # Clean keyword fallback if local embedding model isn't loaded
        stmt = select(Grievance).where(
            or_(
                Grievance.complaint_text.ilike(f"%{q}%"),
                Grievance.tracking_code.ilike(f"%{q}%"),
            )
        )
        if taluka:
            stmt = stmt.where(Grievance.broad_location_taluka == taluka)
        rows = db.scalars(stmt.limit(top_k)).all()
        return [
            SimilarCaseMatch(
                grievance_id=str(g.id),
                tracking_code=g.tracking_code,
                category_id=g.category_id,
                broad_location_taluka=g.broad_location_taluka,
                broad_location_locality="Protected" if g.identity_hiding else g.broad_location_locality,
                status=g.status,
                resolution_text=g.resolution_text,
                resolution_actor=g.resolution_actor,
                citizen_feedback=g.citizen_feedback,
                similarity_score=0.5,
                submission_date=g.submission_date.isoformat(),
            )
            for g in rows
        ]


@router.get("", response_model=list[GrievanceSummaryItem])
def list_grievances(
    status_filter: str | None = Query(default=None, alias="status"),
    department_id: str | None = Query(default=None),
    taluka: str | None = Query(default=None),
    sensitive: bool | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("DEPARTMENT", "OFFICER", "ADMIN")),
) -> list[GrievanceSummaryItem]:
    return grievance_service.list_grievances(
        db,
        actor,
        status_filter=status_filter,
        department_id=department_id,
        taluka=taluka,
        sensitive=sensitive,
        limit=limit,
        offset=offset,
    )


@router.get("/{grievance_id}", response_model=GrievanceDetailResponse)
def get_detail(
    grievance_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
    settings: BackendSettings = Depends(get_settings),
) -> GrievanceDetailResponse:
    return grievance_service.get_grievance_detail(db, grievance_id, actor, settings)


@router.post("/{grievance_id}/generate-summary", response_model=GenerateSummaryResponse)
async def generate_summary(
    grievance_id: uuid.UUID,
    force: bool = Query(default=False),
    lang: str = Query(default="en", pattern="^(en|hi|mr)$"),
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("DEPARTMENT", "OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> GenerateSummaryResponse:
    return await run_in_threadpool(
        grievance_service.generate_grievance_ai_summary,
        db,
        grievance_id,
        actor,
        settings,
        force,
        lang,
    )


@router.patch("/{grievance_id}/assign", response_model=GrievanceSummaryItem)
def assign_grievance(
    grievance_id: uuid.UUID,
    req: AssignGrievanceRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> GrievanceSummaryItem:
    return grievance_service.reassign_grievance(db, grievance_id, req, actor, settings)


@router.patch("/{grievance_id}/status", response_model=GrievanceSummaryItem)
def update_status(
    grievance_id: uuid.UUID,
    req: UpdateStatusRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> GrievanceSummaryItem:
    return grievance_service.update_grievance_status(db, grievance_id, req, actor, settings)


@router.post("/{grievance_id}/feedback", response_model=GrievanceSummaryItem)
def submit_feedback(
    grievance_id: uuid.UUID,
    req: CitizenFeedbackRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("CITIZEN", "DEPARTMENT", "OFFICER", "ADMIN")),
    settings: BackendSettings = Depends(get_settings),
) -> GrievanceSummaryItem:
    return grievance_service.record_citizen_feedback(db, grievance_id, req, actor, settings)
