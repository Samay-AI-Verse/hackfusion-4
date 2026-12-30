"""Verified Meta webhook intake and WhatsApp citizen conversation handling."""

from __future__ import annotations

import hashlib
import hmac
import logging
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.core.security import AuthenticatedUser, hash_password
from app.schemas.grievances import CreateGrievanceRequest
from app.services import grievance_service
from app.services.notification_service import queue_whatsapp_reply
from database.schema import (
    AuditLog,
    Grievance,
    GrievanceDraft,
    Notification,
    NotificationDelivery,
    User,
    WhatsAppActionToken,
    WhatsAppContact,
    WhatsAppInboundEvent,
    WhatsAppLinkChallenge,
)

logger = logging.getLogger(__name__)
_ACCEPT_COMMAND = re.compile(r"^(ACCEPT|ACK)\s+([A-Z0-9]{12})$", re.IGNORECASE)
_TRACK_COMMAND = re.compile(r"^TRACK(?:\s+([A-Z0-9-]{4,32}))?$", re.IGNORECASE)
_LINK_COMMAND = re.compile(r"^LINK\s+(\d{8})$", re.IGNORECASE)


def canonical_phone(value: str) -> str:
    digits = "".join(char for char in value if char.isdigit())
    if len(digits) == 10:
        local = digits
    elif len(digits) == 12 and digits.startswith("91"):
        local = digits[2:]
    else:
        raise ValueError("Only Indian WhatsApp phone numbers are supported.")
    if not re.fullmatch(r"[6-9]\d{9}", local):
        raise ValueError("Invalid WhatsApp phone number.")
    return f"91{local}"


def _phone_local(value: str) -> str:
    return canonical_phone(value)[2:]


def _event_text(event: WhatsAppInboundEvent) -> str:
    return (event.message_body or "").strip()[:4000]


def _actor(user: User) -> AuthenticatedUser:
    return AuthenticatedUser(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        department_id=user.department_id,
        preferred_language=user.preferred_language,
        account_status=user.account_status,
    )


def _find_or_create_contact(
    session: Session,
    phone: str,
) -> WhatsAppContact:
    contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.phone_number == phone))
    if contact is not None:
        return contact

    contact = WhatsAppContact(
        phone_number=phone,
        onboarding_state="CONSENT",
    )
    session.add(contact)
    session.flush()
    return contact


def _new_whatsapp_citizen(session: Session, contact: WhatsAppContact, full_name: str) -> User:
    phone = _phone_local(contact.phone_number)
    user = User(
        email=f"whatsapp-{secrets.token_hex(16)}@noemail.invalid",
        password_hash=hash_password(secrets.token_urlsafe(48)),
        full_name=full_name,
        role="CITIZEN",
        phone_number=phone,
        preferred_language="en",
        account_status="APPROVED",
        is_demo_account=False,
        is_whatsapp_guest=True,
    )
    session.add(user)
    session.flush()
    contact.user_id = user.id
    contact.display_name = user.full_name
    contact.onboarding_state = "ACTIVE"
    return user


def _queue_reply(
    session: Session,
    event: WhatsAppInboundEvent,
    contact: WhatsAppContact,
    text: str,
    buttons: list[dict[str, str]] | None = None,
) -> str:
    response = text.strip()[:4000]
    contact.last_provider_message_id = event.provider_message_id
    contact.last_response_text = response
    queue_whatsapp_reply(
        session,
        event_id=event.provider_message_id,
        recipient=contact.phone_number,
        text=response,
        recipient_user_id=contact.user_id,
        buttons=buttons,
    )
    session.commit()
    return response


def _recover_previous_reply(session: Session, contact: WhatsAppContact) -> str:
    if contact.last_response_text:
        return contact.last_response_text
    user = session.get(User, contact.user_id) if contact.user_id else None
    if user is None:
        return "Your last message is being processed. Please send it again in a moment."
    draft = None
    if contact.active_draft_id:
        draft = session.get(GrievanceDraft, contact.active_draft_id)
    if draft is None:
        draft = session.scalar(
            select(GrievanceDraft)
            .where(GrievanceDraft.citizen_id == user.id, GrievanceDraft.status == "DRAFT")
            .order_by(GrievanceDraft.created_at.desc())
        )
    if draft is not None:
        history = draft.conversation_history or []
        if history and history[-1].get("role") == "assistant":
            return str(history[-1].get("text", "Your complaint draft is ready to continue."))
        contact.active_draft_id = draft.id
        return "Your complaint draft is saved. Send your next details or reply CANCEL."
    grievance = session.scalar(
        select(Grievance).where(Grievance.draft_id == contact.active_draft_id)
    ) if contact.active_draft_id else None
    if grievance is not None:
        return f"Complaint registered. Tracking ID: {grievance.tracking_code}. Status: {grievance.status}."
    return "Your last message was already received. Send another message to continue."


def _citizen_status_label(status_value: str) -> str:
    """Keep citizen-facing WhatsApp messages clean and autonomous (never show internal HITL jargon)."""
    if status_value == "Pending Human Review":
        return "Prioritized for Specialist Verification"
    return status_value


_STAFF_STATUS_COMMAND = re.compile(r"^STATUS(?:\s+([A-Z0-9-]{4,32}))?$", re.IGNORECASE)


def _staff_status_for_contact(session: Session, user: User, tracking_code: str | None) -> str:
    stmt = select(Grievance)
    if user.role == "OFFICER":
        stmt = stmt.where(
            (Grievance.assigned_officer_id == user.id)
            | (Grievance.department_id == user.department_id)
        )
    else:
        stmt = stmt.where(Grievance.department_id == user.department_id)
    if tracking_code:
        stmt = stmt.where(Grievance.tracking_code == tracking_code.upper())
    grievances = list(
        session.scalars(stmt.order_by(Grievance.updated_at.desc()).limit(5)).all()
    )
    if not grievances:
        return "No matching complaint found for your department."
    lines = []
    for item in grievances:
        due = item.due_at.strftime("%d %b %Y") if item.due_at else "N/A"
        assignee = item.assigned_to_label or item.department_id
        lines.append(
            f"*{item.tracking_code}*\n"
            f"• Status: {item.status}\n"
            f"• Priority: {item.priority}\n"
            f"• Location: {item.broad_location_locality}, {item.broad_location_taluka}\n"
            f"• Assigned: {assignee}\n"
            f"• Due: {due}"
        )
    return "\n\n".join(lines)


def _status_for_contact(session: Session, user: User, tracking_code: str | None) -> str:
    stmt = select(Grievance).where(Grievance.citizen_id == user.id)
    if tracking_code:
        stmt = stmt.where(Grievance.tracking_code == tracking_code.upper())
    grievances = list(
        session.scalars(stmt.order_by(Grievance.created_at.desc()).limit(5)).all()
    )
    if not grievances:
        return "No matching complaint was found for this WhatsApp number. Check the tracking code or send a new complaint."
    return "\n".join(
        f"{item.tracking_code}: {_citizen_status_label(item.status)} | {item.department_id} | due {item.due_at.date().isoformat()}"
        for item in grievances
    )


def _process_staff_action(
    session: Session,
    event: WhatsAppInboundEvent,
    contact: WhatsAppContact,
    message: str,
) -> str | None:
    match = _ACCEPT_COMMAND.fullmatch(message)
    if match is None:
        return None
    action_text, raw_token = match.groups()
    action = action_text.upper()
    token_hash = hashlib.sha256(raw_token.upper().encode("ascii")).hexdigest()
    token = session.scalar(
        select(WhatsAppActionToken)
        .where(WhatsAppActionToken.token_hash == token_hash)
        .with_for_update()
    )
    now = datetime.now(timezone.utc)
    if (
        token is None
        or token.used_at is not None
        or token.expires_at <= now
        or token.action != action
    ):
        return "That assignment action is invalid, expired, or already used. Please open the officer dashboard."
    user = session.get(User, token.user_id)
    grievance = session.get(Grievance, token.grievance_id)
    if (
        user is None
        or grievance is None
        or contact.user_id != user.id
        or _phone_local(user.phone_number or "") != _phone_local(contact.phone_number)
        or user.account_status != "APPROVED"
    ):
        return "This action is not authorized for this WhatsApp number."
    if action == "ACCEPT" and (user.role != "OFFICER" or grievance.assigned_officer_id != user.id):
        return "This grievance is no longer assigned to you. Please refresh the officer dashboard."
    if action == "ACK" and (user.role != "DEPARTMENT" or grievance.department_id != user.department_id):
        return "This department acknowledgement is not authorized."

    token.used_at = now
    session.add(
        AuditLog(
            grievance_id=grievance.id,
            actor="HUMAN_OFFICER",
            actor_user_id=user.id,
            action_type="WHATSAPP_ASSIGNMENT_ACCEPTED" if action == "ACCEPT" else "WHATSAPP_DEPARTMENT_ACKNOWLEDGED",
            affected_record=grievance.tracking_code,
            reasoning_summary=f"Approved {user.role.lower()} acknowledged assignment by WhatsApp.",
        )
    )
    return f"Confirmed for {grievance.tracking_code}. Thank you."


def _process_link_command(
    session: Session,
    event: WhatsAppInboundEvent,
    contact: WhatsAppContact,
    message: str,
    settings: BackendSettings,
) -> str | None:
    match = _LINK_COMMAND.fullmatch(message)
    if match is None:
        return None

    phone = canonical_phone(event.from_phone)
    now = datetime.now(timezone.utc)
    challenge = session.scalar(
        select(WhatsAppLinkChallenge)
        .where(
            WhatsAppLinkChallenge.phone_number == phone,
            WhatsAppLinkChallenge.consumed_at.is_(None),
            WhatsAppLinkChallenge.expires_at > now,
            WhatsAppLinkChallenge.failed_attempts < 5,
        )
        .order_by(WhatsAppLinkChallenge.created_at.desc())
        .with_for_update()
        .limit(1)
    )
    if challenge is None:
        return "Link code is invalid or expired. Sign in to your SamadhanSetu account and request a new code."

    candidate_hash = hmac.digest(
        settings.jwt_secret_key.encode("utf-8"),
        f"whatsapp-link:{phone}:{match.group(1)}".encode("ascii"),
        "sha256",
    ).hex()
    if not hmac.compare_digest(challenge.code_hash, candidate_hash):
        challenge.failed_attempts += 1
        if challenge.failed_attempts >= 5:
            challenge.consumed_at = now
        return "Link code is invalid or expired. Check the code and try again."

    user = session.get(User, challenge.user_id)
    if (
        user is None
        or user.role == "ADMIN"
        or user.account_status != "APPROVED"
        or not user.phone_number
        or _phone_local(user.phone_number) != _phone_local(phone)
    ):
        challenge.consumed_at = now
        return "This account cannot be linked to that WhatsApp number."

    other_contact = session.scalar(
        select(WhatsAppContact).where(
            WhatsAppContact.user_id == user.id,
            WhatsAppContact.id != contact.id,
        )
    )
    if other_contact is not None:
        challenge.consumed_at = now
        return "This account already has a different WhatsApp number linked. Update it from the account settings first."

    if contact.user_id is not None and contact.user_id != user.id:
        guest = session.get(User, contact.user_id)
        if guest is None or not guest.is_whatsapp_guest:
            challenge.consumed_at = now
            return "This WhatsApp number is already linked to a different account. Contact support."
        for grievance in session.scalars(
            select(Grievance).where(Grievance.citizen_id == guest.id).with_for_update()
        ).all():
            grievance.citizen_id = user.id
        for draft in session.scalars(
            select(GrievanceDraft).where(GrievanceDraft.citizen_id == guest.id)
        ).all():
            draft.citizen_id = user.id
        for notice in session.scalars(
            select(Notification).where(Notification.user_id == guest.id)
        ).all():
            notice.user_id = user.id
        for delivery in session.scalars(
            select(NotificationDelivery).where(NotificationDelivery.recipient_user_id == guest.id)
        ).all():
            delivery.recipient_user_id = user.id
        guest.phone_number = None
        guest.account_status = "REJECTED"

    challenge.consumed_at = now
    contact.user_id = user.id
    contact.display_name = user.full_name
    contact.onboarding_state = "ACTIVE"
    contact.whatsapp_opted_in = True
    session.add(
        AuditLog(
            actor="SYSTEM",
            actor_user_id=user.id,
            action_type="WHATSAPP_PHONE_VERIFIED",
            affected_record=phone,
            reasoning_summary="Account holder proved control of the registered WhatsApp number with a one-time code.",
        )
    )
    return (
        f"WhatsApp is securely linked to {user.full_name}. Complaint updates can now be sent here. "
        "Send STATUS to track your complaints or a message to file one. Send STOP to opt out."
    )


_BTN_OPTIN = [{"id": "AGREE", "title": "AGREE"}, {"id": "HELP", "title": "HELP"}]
_BTN_MENU = [{"id": "STATUS", "title": "STATUS"}, {"id": "HELP", "title": "HELP"}]
_BTN_DRAFT = [{"id": "STATUS", "title": "STATUS"}, {"id": "CANCEL", "title": "CANCEL"}]
_BTN_REVIEW = [
    {"id": "Yes", "title": "Yes"},
    {"id": "Edit", "title": "Edit"},
    {"id": "CANCEL", "title": "CANCEL"},
]


_WA_AUDIO_PREFIX = "__WA_AUDIO__:"
_MAX_WA_AUDIO_BYTES = 10 * 1024 * 1024
_MIME_TO_EXT = {
    "audio/ogg": "ogg",
    "audio/opus": "opus",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/aac": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
    "audio/flac": "flac",
}


def _parse_whatsapp_audio_marker(message: str) -> tuple[str, str] | None:
    if not message.startswith(_WA_AUDIO_PREFIX):
        return None
    parts = message[len(_WA_AUDIO_PREFIX):].split(":", 1)
    media_id = parts[0].strip()
    if not media_id or not re.fullmatch(r"[A-Za-z0-9_-]{4,128}", media_id):
        return None
    mime_type = (parts[1].strip() if len(parts) > 1 else "audio/ogg") or "audio/ogg"
    return media_id, mime_type


def _download_whatsapp_media(
    media_id: str,
    mime_type: str,
    settings: BackendSettings,
) -> tuple[bytes, str, str] | None:
    """Download an inbound WhatsApp voice note via Meta Graph API."""
    if not settings.whatsapp_access_token:
        logger.warning("Cannot download WhatsApp audio %s: WHATSAPP_ACCESS_TOKEN missing.", media_id)
        return None
    import httpx

    headers = {"Authorization": f"Bearer {settings.whatsapp_access_token}"}
    meta_url = f"https://graph.facebook.com/{settings.whatsapp_graph_api_version}/{media_id}"
    try:
        with httpx.Client(timeout=20.0) as client:
            meta_resp = client.get(meta_url, headers=headers)
            meta_resp.raise_for_status()
            meta_data = meta_resp.json()
            media_url = meta_data.get("url")
            if not media_url:
                return None
            resolved_mime = str(meta_data.get("mime_type") or mime_type).split(";", 1)[0].strip().lower()
            audio_resp = client.get(media_url, headers=headers)
            audio_resp.raise_for_status()
            content = audio_resp.content
            if not content or len(content) > _MAX_WA_AUDIO_BYTES:
                logger.warning("WhatsApp audio %s invalid size: %d bytes", media_id, len(content))
                return None
            ext = _MIME_TO_EXT.get(resolved_mime, "ogg")
            return content, f"whatsapp_voice.{ext}", resolved_mime
    except Exception:
        logger.exception("Failed to download WhatsApp media %s", media_id)
        return None


def _handle_message(
    session: Session,
    event: WhatsAppInboundEvent,
    contact: WhatsAppContact,
    settings: BackendSettings,
) -> tuple[str, list[dict[str, str]] | None]:
    message = _event_text(event)
    upper = message.upper()

    link_response = _process_link_command(session, event, contact, message, settings)
    if link_response is not None:
        return link_response, _BTN_MENU

    if upper in {"STOP", "UNSUBSCRIBE", "QUIT"}:
        contact.whatsapp_opted_in = False
        contact.onboarding_state = "OPTED_OUT"
        return "WhatsApp messages are turned off. Send AGREE any time to opt in again.", _BTN_OPTIN
    if upper in {"HELP", "MENU"}:
        if contact.whatsapp_opted_in and contact.user_id is not None:
            name = contact.display_name or "Citizen"
            return (
                f"Namaste {name}! 👋 Here is how I can help you:\n"
                "• Describe any civic issue (e.g. water, road, electricity) + area to file a complaint.\n"
                "• Send *STATUS* to view your complaints.\n"
                "• Send *TRACK <ID>* for details of a specific complaint.\n"
                "• Send *CANCEL* to cancel your current draft.\n"
                "• Send *STOP* to turn off WhatsApp messages.",
                _BTN_MENU,
            )
        return (
            "Welcome to SamadhanSetu! 👋\n"
            "Tap *AGREE* to enable WhatsApp grievance filing & status updates.\n"
            "Send *STOP* anytime to opt out.",
            _BTN_OPTIN,
        )
    if contact.onboarding_state == "BLOCKED":
        return (
            "We could not safely link this number to one account. Please contact support or sign in to the dashboard.",
            None,
        )
    if not contact.whatsapp_opted_in:
        if upper not in {"AGREE", "START"}:
            return (
                "To file complaints and receive WhatsApp updates, reply AGREE. This service uses your WhatsApp "
                "number to link and track your complaints. Reply STOP any time to opt out.",
                _BTN_OPTIN,
            )
        contact.whatsapp_opted_in = True
        if contact.user_id is None:
            contact.onboarding_state = "NAME"
            return "Thanks. Please send your full name to create your Citizen profile.", None
        contact.onboarding_state = "ACTIVE"
        return (
            f"WhatsApp updates are enabled for {contact.display_name or 'your account'}. "
            "Describe a civic issue to file it, or send STATUS to track your complaints.",
            _BTN_MENU,
        )

    user = session.get(User, contact.user_id) if contact.user_id else None
    if user is None and contact.onboarding_state == "NAME":
        name = " ".join(message.split())
        if len(name) < 2 or len(name) > 160 or any(char.isdigit() for char in name):
            return "Please send your name using 2 to 160 letters; do not include a phone number.", None
        _new_whatsapp_citizen(session, contact, name)
        return f"Welcome, {name}. Describe the civic issue and where it is happening.", _BTN_MENU
    if user is None:
        contact.whatsapp_opted_in = False
        contact.onboarding_state = "CONSENT"
        return "Please reply AGREE to start the secure Citizen setup.", _BTN_OPTIN

    if user.role in {"OFFICER", "DEPARTMENT"}:
        action_reply = _process_staff_action(session, event, contact, message)
        if action_reply is not None:
            return action_reply, None
        staff_status_match = _STAFF_STATUS_COMMAND.fullmatch(message)
        staff_track_match = _TRACK_COMMAND.fullmatch(message)
        if upper in {"CHECK STATUS", "STATUS"} or staff_status_match is not None or staff_track_match is not None:
            code = (
                staff_status_match.group(1)
                if staff_status_match and staff_status_match.group(1)
                else (staff_track_match.group(1) if staff_track_match else None)
            )
            return _staff_status_for_contact(session, user, code), [{"id": "STATUS", "title": "Check Status"}]
        return (
            "Tap *Accept Case* / *Acknowledge* on an assignment alert, or tap *Check Status* to view live complaint status.",
            [{"id": "STATUS", "title": "Check Status"}],
        )
    if user.role != "CITIZEN":
        return "This account cannot use the Citizen WhatsApp service. Please contact support.", None

    track_match = _TRACK_COMMAND.fullmatch(message)
    if upper in {"STATUS", "MY COMPLAINTS"} or track_match is not None:
        code = track_match.group(1) if track_match else None
        return _status_for_contact(session, user, code), _BTN_MENU
    if upper == "CANCEL":
        if contact.active_draft_id:
            existing_draft = session.get(GrievanceDraft, contact.active_draft_id)
            if (
                existing_draft is not None
                and existing_draft.citizen_id == user.id
                and existing_draft.status == "DRAFT"
            ):
                grievance_service.cancel_draft(session, contact.active_draft_id, _actor(user))
            contact.active_draft_id = None
        return "Draft cancelled. Send a new message whenever you want to report an issue.", _BTN_MENU
    if not message:
        return "Send a text description or voice note of the civic issue. Send STATUS to track a complaint.", _BTN_MENU

    audio_bytes: bytes | None = None
    audio_filename: str | None = None
    audio_mime_type: str | None = None
    raw_text_for_intake: str | None = message
    audio_marker = _parse_whatsapp_audio_marker(message) if event.message_type == "audio" or message.startswith(_WA_AUDIO_PREFIX) else None
    if audio_marker is not None:
        media_id, marker_mime = audio_marker
        downloaded = _download_whatsapp_media(media_id, marker_mime, settings)
        if downloaded is None:
            return (
                "Could not process that voice note right now. Please try recording again or send a text message describing the issue.",
                _BTN_MENU,
            )
        audio_bytes, audio_filename, audio_mime_type = downloaded
        raw_text_for_intake = None

    active_draft_id = contact.active_draft_id
    if active_draft_id is not None:
        existing_draft = session.get(GrievanceDraft, active_draft_id)
        if (
            existing_draft is None
            or existing_draft.citizen_id != user.id
            or existing_draft.status != "DRAFT"
        ):
            contact.active_draft_id = None
            active_draft_id = None

    response = grievance_service.create_intake_draft(
        session=session,
        actor=_actor(user),
        settings=settings,
        raw_text=raw_text_for_intake,
        audio_bytes=audio_bytes,
        audio_filename=audio_filename,
        audio_mime_type=audio_mime_type,
        language_hint=None,
        draft_id=active_draft_id,
    )
    contact.active_draft_id = response.draft_id
    transcript_prefix = ""
    if audio_bytes is not None:
        heard = (response.extraction.original_text or "").splitlines()[-1].strip()
        if heard and not heard.startswith("[Audio transcription unavailable"):
            transcript_prefix = f"Voice note heard: \"{heard}\"\n\n"
    if response.submitted_grievance is not None:
        grievance = response.submitted_grievance.grievance
        contact.active_draft_id = None
        dept_label = grievance.department_id
        friendly_status = _citizen_status_label(grievance.status)
        if grievance.status == "In Progress":
            return (
                f"{transcript_prefix}"
                f"Complaint submitted & auto-assigned! ✅\n"
                f"Tracking ID: {grievance.tracking_code}\n"
                f"Department: {dept_label}\n"
                f"Assigned to: {dept_label} Officer\n"
                f"Status: {friendly_status}\n"
                "Send STATUS any time to check progress.",
                _BTN_MENU,
            )
        if grievance.status == "Resolved":
            return (
                f"{transcript_prefix}"
                f"Complaint submitted & resolved! ✅\n"
                f"Tracking ID: {grievance.tracking_code}\n"
                f"Department: {grievance.department_id}\n"
                "Send STATUS any time to view details or dispute if needed.",
                _BTN_MENU,
            )
        return (
            f"{transcript_prefix}"
            f"Complaint submitted successfully. Tracking ID: {grievance.tracking_code}. "
            f"Status: {friendly_status}. Assigned Department: {grievance.department_id}. "
            "Send STATUS any time to check progress.",
            _BTN_MENU,
        )
    extraction = response.extraction
    reply_buttons = (
        _BTN_REVIEW
        if (extraction.draft_stage == "READY_FOR_REVIEW" or extraction.ready_to_submit)
        else _BTN_DRAFT
    )
    return (
        f"{transcript_prefix}"
        + (
            extraction.assistant_reply_localized
            or extraction.confirmation_prompt_localized
            or "Please share a little more detail so I can prepare your complaint."
        ),
        reply_buttons,
    )


def _process_event(session: Session, event: WhatsAppInboundEvent, settings: BackendSettings) -> str:
    try:
        phone = canonical_phone(event.from_phone)
    except ValueError:
        return "This WhatsApp number format is not supported."
    contact = _find_or_create_contact(session, phone)
    if contact.last_provider_message_id == event.provider_message_id:
        return _recover_previous_reply(session, contact)

    contact.last_provider_message_id = event.provider_message_id
    contact.last_response_text = None
    session.commit()
    contact = session.get(WhatsAppContact, contact.id)
    if contact is None:
        raise RuntimeError("WhatsApp contact disappeared while processing a message.")

    response, buttons = _handle_message(session, event, contact, settings)
    contact = session.get(WhatsAppContact, contact.id)
    if contact is None:
        raise RuntimeError("WhatsApp contact disappeared after processing a message.")
    return _queue_reply(session, event, contact, response, buttons=buttons)


def process_next_inbound_event(session: Session, settings: BackendSettings) -> bool:
    event = session.scalar(
        select(WhatsAppInboundEvent)
        .where(
            WhatsAppInboundEvent.status.in_(("PENDING", "RETRY", "PROCESSING")),
            WhatsAppInboundEvent.next_attempt_at <= datetime.now(timezone.utc),
        )
        .order_by(WhatsAppInboundEvent.received_at)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if event is None:
        return False

    event.status = "PROCESSING"
    event.attempts += 1
    event.next_attempt_at = datetime.now(timezone.utc) + timedelta(minutes=2)
    event_id = event.id
    event_from_phone = event.from_phone
    event_received_at = event.received_at
    event_attempts = event.attempts
    session.commit()
    event = session.get(WhatsAppInboundEvent, event_id)
    if event is None:
        raise RuntimeError("WhatsApp inbound event disappeared while being processed.")

    # Never replay a delayed retry after the citizen has already sent a newer message;
    # doing so produces out-of-order/duplicate replies that pollute the active draft.
    if event_attempts > 1:
        newer_exists = session.scalar(
            select(WhatsAppInboundEvent.id)
            .where(
                WhatsAppInboundEvent.from_phone == event_from_phone,
                WhatsAppInboundEvent.received_at > event_received_at,
                WhatsAppInboundEvent.id != event_id,
            )
            .limit(1)
        )
        if newer_exists is not None:
            event.status = "FAILED"
            event.message_body = None
            event.last_error = "Superseded by newer message"
            event.processed_at = datetime.now(timezone.utc)
            session.commit()
            return True

    try:
        _process_event(session, event, settings)
    except HTTPException as exc:
        session.rollback()
        failed = session.get(WhatsAppInboundEvent, event_id)
        if failed is None:
            raise
        if 400 <= exc.status_code < 500:
            failed.status = "FAILED"
            failed.message_body = None
            failed.last_error = f"HTTPException({exc.status_code}): {str(exc.detail)[:200]}"
            logger.warning("WhatsApp inbound event %s failed permanently (%s).", failed.id, exc.status_code)
            session.commit()
            return True
        failed.last_error = f"HTTPException({exc.status_code}): processing failed"[:240]
        if failed.attempts >= 4:
            failed.status = "FAILED"
            failed.message_body = None
            logger.error("WhatsApp inbound event %s failed after retries (%s).", failed.id, exc.status_code)
        else:
            failed.status = "RETRY"
            failed.next_attempt_at = datetime.now(timezone.utc) + timedelta(
                seconds=min(300, 15 * 2 ** min(failed.attempts, 5))
            )
        session.commit()
        return True
    except Exception as exc:
        session.rollback()
        failed = session.get(WhatsAppInboundEvent, event_id)
        if failed is None:
            raise
        failed.last_error = f"{type(exc).__name__}: processing failed"[:240]
        if failed.attempts >= 4:
            failed.status = "FAILED"
            failed.message_body = None
            logger.error("WhatsApp inbound event %s failed after retries (%s).", failed.id, type(exc).__name__)
        else:
            failed.status = "RETRY"
            failed.next_attempt_at = datetime.now(timezone.utc) + timedelta(
                seconds=min(300, 15 * 2 ** min(failed.attempts, 5))
            )
        session.commit()
        return True

    event = session.get(WhatsAppInboundEvent, event_id)
    if event is not None:
        event.status = "PROCESSED"
        event.message_body = None
        event.last_error = None
        event.processed_at = datetime.now(timezone.utc)
        session.commit()
    return True
