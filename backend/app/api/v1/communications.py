"""Notification preference management and Meta WhatsApp webhook endpoints."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import PlainTextResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.core.security import AuthenticatedUser, get_current_user
from app.schemas.communications import (
    NotificationPreferencesRequest,
    NotificationPreferencesResponse,
    WhatsAppLinkChallengeResponse,
)
from app.schemas.auth import normalize_indian_mobile
from database.schema import User, WhatsAppContact, WhatsAppInboundEvent, WhatsAppLinkChallenge

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Communications"])
_PHONE_RE = re.compile(r"^\d{10,15}$")


def _preferences_response(session: Session, user: User) -> NotificationPreferencesResponse:
    contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == user.id))
    return NotificationPreferencesResponse(
        email=user.email,
        phone_number=user.phone_number,
        email_notifications_enabled=user.email_notifications_enabled,
        whatsapp_notifications_enabled=bool(contact and contact.whatsapp_opted_in),
        whatsapp_linked=contact is not None and contact.whatsapp_opted_in,
    )


@router.get("/communications/preferences", response_model=NotificationPreferencesResponse)
def get_notification_preferences(
    session: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
) -> NotificationPreferencesResponse:
    user = session.get(User, actor.id)
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")
    return _preferences_response(session, user)


@router.patch("/communications/preferences", response_model=NotificationPreferencesResponse)
def update_notification_preferences(
    req: NotificationPreferencesRequest,
    session: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
) -> NotificationPreferencesResponse:
    if req.email_notifications_enabled is None and "phone_number" not in req.model_fields_set:
        raise HTTPException(status_code=422, detail="Provide an email preference or phone number update.")
    user = session.get(User, actor.id)
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")

    if req.email_notifications_enabled is not None:
        user.email_notifications_enabled = req.email_notifications_enabled

    if "phone_number" in req.model_fields_set:
        if req.phone_number is not None:
            existing = session.scalar(
                select(User.id).where(User.phone_number == req.phone_number, User.id != user.id).limit(1)
            )
            if existing is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="That phone number is already linked to another account.",
                )
            linked_contact = session.scalar(
                select(WhatsAppContact).where(
                    WhatsAppContact.phone_number == f"91{req.phone_number}",
                    WhatsAppContact.user_id.is_not(None),
                    WhatsAppContact.user_id != user.id,
                )
            )
            if linked_contact is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="That WhatsApp number is linked to another account.",
                )
        if user.phone_number != req.phone_number:
            previous = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == user.id))
            if previous is not None:
                previous.user_id = None
                previous.whatsapp_opted_in = False
                previous.onboarding_state = "CONSENT"
                previous.display_name = None
            user.phone_number = req.phone_number

    session.commit()
    session.refresh(user)
    return _preferences_response(session, user)


@router.post(
    "/communications/whatsapp/link-code",
    response_model=WhatsAppLinkChallengeResponse,
)
def create_whatsapp_link_challenge(
    session: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(get_current_user),
    settings: BackendSettings = Depends(get_settings),
) -> WhatsAppLinkChallengeResponse:
    user = session.scalar(select(User).where(User.id == actor.id).with_for_update())
    if user is None:
        raise HTTPException(status_code=404, detail="Account not found.")
    if user.role == "ADMIN" or user.account_status != "APPROVED":
        raise HTTPException(status_code=403, detail="This account cannot link a WhatsApp number.")
    if not user.phone_number:
        raise HTTPException(status_code=422, detail="Add your mobile number to your account first.")

    phone = f"91{normalize_indian_mobile(user.phone_number)}"
    existing_owner = session.scalar(
        select(User.id)
        .where(User.phone_number == phone[2:], User.id != user.id, User.is_whatsapp_guest.is_(False))
        .limit(1)
    )
    if existing_owner is not None:
        raise HTTPException(status_code=409, detail="This mobile number is linked to another account.")

    now = datetime.now(timezone.utc)
    recent = session.scalar(
        select(WhatsAppLinkChallenge.id)
        .where(
            WhatsAppLinkChallenge.user_id == user.id,
            WhatsAppLinkChallenge.created_at >= now - timedelta(minutes=1),
        )
        .limit(1)
    )
    if recent is not None:
        raise HTTPException(status_code=429, detail="Wait one minute before requesting another link code.")

    for previous in session.scalars(
        select(WhatsAppLinkChallenge)
        .where(WhatsAppLinkChallenge.user_id == user.id, WhatsAppLinkChallenge.consumed_at.is_(None))
        .with_for_update()
    ).all():
        previous.consumed_at = now

    code = f"{secrets.randbelow(100_000_000):08d}"
    expires_at = now + timedelta(minutes=5)
    session.add(
        WhatsAppLinkChallenge(
            user_id=user.id,
            phone_number=phone,
            code_hash=hmac.digest(
                settings.jwt_secret_key.encode("utf-8"),
                f"whatsapp-link:{phone}:{code}".encode("ascii"),
                "sha256",
            ).hex(),
            expires_at=expires_at,
        )
    )
    session.commit()
    return WhatsAppLinkChallengeResponse(
        phone_number=phone,
        command=f"LINK {code}",
        expires_at=expires_at,
    )


@router.get("/integrations/whatsapp/webhook", response_class=PlainTextResponse)
def verify_whatsapp_webhook(
    mode: str | None = Query(default=None, alias="hub.mode"),
    verify_token: str | None = Query(default=None, alias="hub.verify_token"),
    challenge: str | None = Query(default=None, alias="hub.challenge"),
    settings: BackendSettings = Depends(get_settings),
) -> PlainTextResponse:
    if not settings.whatsapp_verify_token:
        raise HTTPException(status_code=503, detail="WhatsApp webhook verification is not configured.")
    if (
        mode != "subscribe"
        or verify_token is None
        or challenge is None
        or not hmac.compare_digest(verify_token, settings.whatsapp_verify_token)
    ):
        raise HTTPException(status_code=403, detail="Webhook verification failed.")
    return PlainTextResponse(content=challenge)


def _message_content(message: dict[str, Any]) -> tuple[str | None, str]:
    message_type = str(message.get("type") or "unknown")
    if message_type == "text":
        text = message.get("text")
        body = text.get("body") if isinstance(text, dict) else None
        return (str(body)[:4000] if body else None, message_type)
    if message_type in ("audio", "voice"):
        media = message.get(message_type)
        if isinstance(media, dict) and media.get("id"):
            media_id = str(media["id"]).strip()
            mime_type = str(media.get("mime_type") or "audio/ogg").split(";", 1)[0].strip()
            return (f"__WA_AUDIO__:{media_id}:{mime_type}", "audio")
        return None, "audio"
    if message_type == "interactive":
        interactive = message.get("interactive")
        if isinstance(interactive, dict):
            for key in ("button_reply", "list_reply"):
                reply = interactive.get(key)
                if isinstance(reply, dict):
                    # Prefer button/list reply id so action payloads (ACCEPT <token>, ACK <token>, STATUS <code>) are preserved.
                    value = reply.get("id") or reply.get("title")
                    if value:
                        return str(value)[:4000], message_type
    if message_type == "button":
        button = message.get("button")
        if isinstance(button, dict) and button.get("text"):
            return str(button["text"])[:4000], message_type
    return None, message_type


def _drain_pending_communications_bg(settings: BackendSettings) -> None:
    """Process newly arrived WhatsApp webhooks immediately instead of waiting for the next poll."""
    from app.core.database import init_db_session_factory
    from app.services.notification_service import process_pending_communications

    try:
        session_factory = init_db_session_factory(settings.sync_database_url)
        bg_session = session_factory()
        try:
            process_pending_communications(bg_session, settings)
        finally:
            bg_session.close()
    except Exception:
        logger.exception("Immediate WhatsApp background dispatch failed; scheduler will retry.")


@router.post("/integrations/whatsapp/webhook")
async def receive_whatsapp_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    signature: str | None = Header(default=None, alias="X-Hub-Signature-256"),
    session: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> dict[str, str]:
    if not settings.whatsapp_app_secret or not settings.whatsapp_verify_token:
        raise HTTPException(status_code=503, detail="WhatsApp webhook is not configured.")
    raw_body = await request.body()
    expected = "sha256=" + hmac.new(
        settings.whatsapp_app_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    if signature is None or not hmac.compare_digest(signature, expected):
        raise HTTPException(status_code=401, detail="Invalid WhatsApp webhook signature.")

    try:
        payload = json.loads(raw_body)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid webhook JSON.") from exc
    if not isinstance(payload, dict) or payload.get("object") != "whatsapp_business_account":
        raise HTTPException(status_code=400, detail="Unsupported webhook payload.")

    accepted = 0
    for entry in payload.get("entry", []):
        if not isinstance(entry, dict):
            continue
        for change in entry.get("changes", []):
            value = change.get("value") if isinstance(change, dict) else None
            if not isinstance(value, dict):
                continue
            metadata = value.get("metadata")
            if (
                settings.whatsapp_phone_number_id
                and isinstance(metadata, dict)
                and metadata.get("phone_number_id") != settings.whatsapp_phone_number_id
            ):
                continue
            for message in value.get("messages", []):
                if not isinstance(message, dict):
                    continue
                message_id = message.get("id")
                sender = message.get("from")
                if not isinstance(message_id, str) or not isinstance(sender, str) or not _PHONE_RE.fullmatch(sender):
                    continue
                try:
                    from app.services.whatsapp_service import canonical_phone

                    phone = canonical_phone(sender)
                except ValueError:
                    logger.warning("Ignoring WhatsApp event with unsupported phone format.")
                    continue
                body, message_type = _message_content(message)
                if session.scalar(
                    select(WhatsAppInboundEvent.id).where(
                        WhatsAppInboundEvent.provider_message_id == message_id
                    )
                ):
                    continue
                try:
                    with session.begin_nested():
                        session.add(
                            WhatsAppInboundEvent(
                                provider_message_id=message_id,
                                from_phone=phone,
                                message_body=body,
                                message_type=message_type,
                            )
                        )
                        session.flush()
                except IntegrityError:
                    continue
                accepted += 1

    session.commit()
    if accepted > 0:
        background_tasks.add_task(_drain_pending_communications_bg, settings)
    return {"status": "accepted", "queued": str(accepted)}
