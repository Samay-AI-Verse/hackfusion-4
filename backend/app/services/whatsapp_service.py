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
        f"{item.tracking_code}: {item.status} | {item.department_id} | due {item.due_at.date().isoformat()}"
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


def _handle_message(
    session: Session,
    event: WhatsAppInboundEvent,
    contact: WhatsAppContact,
    settings: BackendSettings,
) -> str:
    message = _event_text(event)
    upper = message.upper()

    link_response = _process_link_command(session, event, contact, message, settings)
    if link_response is not None:
        return link_response

    if upper in {"STOP", "UNSUBSCRIBE", "QUIT"}:
        contact.whatsapp_opted_in = False
        contact.onboarding_state = "OPTED_OUT"
        return "WhatsApp messages are turned off. Send AGREE any time to opt in again."
    if upper in {"HELP", "MENU"}:
        return (
            "SamadhanSetu: send AGREE to enable this WhatsApp service. Then share your name and describe "
            "the issue. Send STATUS or TRACK <tracking-code> for your own complaint updates. Send STOP to opt out."
        )
    if contact.onboarding_state == "BLOCKED":
        return "We could not safely link this number to one account. Please contact support or sign in to the dashboard."
    if not contact.whatsapp_opted_in:
        if upper not in {"AGREE", "START"}:
            return (
                "To file complaints and receive WhatsApp updates, reply AGREE. This service uses your WhatsApp "
                "number to link and track your complaints. Reply STOP any time to opt out."
            )
        contact.whatsapp_opted_in = True
        if contact.user_id is None:
            contact.onboarding_state = "NAME"
            return "Thanks. Please send your full name to create your Citizen profile."
        contact.onboarding_state = "ACTIVE"
        return (
            f"WhatsApp updates are enabled for {contact.display_name or 'your account'}. "
            "Describe a civic issue to file it, or send STATUS to track your complaints."
        )

    user = session.get(User, contact.user_id) if contact.user_id else None
    if user is None and contact.onboarding_state == "NAME":
        name = " ".join(message.split())
        if len(name) < 2 or len(name) > 160 or any(char.isdigit() for char in name):
            return "Please send your name using 2 to 160 letters; do not include a phone number."
        _new_whatsapp_citizen(session, contact, name)
        return f"Welcome, {name}. Describe the civic issue and where it is happening."
    if user is None:
        contact.whatsapp_opted_in = False
        contact.onboarding_state = "CONSENT"
        return "Please reply AGREE to start the secure Citizen setup."

    if user.role in {"OFFICER", "DEPARTMENT"}:
        action_reply = _process_staff_action(session, event, contact, message)
        if action_reply is not None:
            return action_reply
        return "Staff WhatsApp is for assignment alerts only. Reply ACCEPT <code> or ACK <code> from an assignment message. Send STOP to opt out."
    if user.role != "CITIZEN":
        return "This account cannot use the Citizen WhatsApp service. Please contact support."

    track_match = _TRACK_COMMAND.fullmatch(message)
    if upper in {"STATUS", "MY COMPLAINTS"} or track_match is not None:
        code = track_match.group(1) if track_match else None
        return _status_for_contact(session, user, code)
    if upper == "CANCEL":
        if contact.active_draft_id:
            grievance_service.cancel_draft(session, contact.active_draft_id, _actor(user))
            contact.active_draft_id = None
        return "Draft cancelled. Send a new message whenever you want to report an issue."
    if not message:
        return "Send a text description of the civic issue. Send STATUS to track a complaint."

    response = grievance_service.create_intake_draft(
        session=session,
        actor=_actor(user),
        settings=settings,
        raw_text=message,
        audio_bytes=None,
        audio_filename=None,
        audio_mime_type=None,
        language_hint=None,
        draft_id=contact.active_draft_id,
    )
    contact.active_draft_id = response.draft_id
    if response.submitted_grievance is not None:
        grievance = response.submitted_grievance.grievance
        contact.active_draft_id = response.draft_id
        return (
            f"Complaint submitted successfully. Tracking ID: {grievance.tracking_code}. "
            f"Status: {grievance.status}. Send STATUS any time to check progress."
        )
    extraction = response.extraction
    return (
        extraction.assistant_reply_localized
        or extraction.confirmation_prompt_localized
        or "Please share a little more detail so I can prepare your complaint."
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

    response = _handle_message(session, event, contact, settings)
    contact = session.get(WhatsAppContact, contact.id)
    if contact is None:
        raise RuntimeError("WhatsApp contact disappeared after processing a message.")
    return _queue_reply(session, event, contact, response)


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
    session.commit()
    event = session.get(WhatsAppInboundEvent, event_id)
    if event is None:
        raise RuntimeError("WhatsApp inbound event disappeared while being processed.")
    try:
        _process_event(session, event, settings)
    except Exception as exc:
        session.rollback()
        failed = session.get(WhatsAppInboundEvent, event_id)
        if failed is None:
            raise
        failed.last_error = f"{type(exc).__name__}: processing failed"[:240]
        if failed.attempts >= 8:
            failed.status = "FAILED"
            failed.message_body = None
            logger.error("WhatsApp inbound event %s failed after retries (%s).", failed.id, type(exc).__name__)
        else:
            failed.status = "RETRY"
            failed.next_attempt_at = datetime.now(timezone.utc) + timedelta(
                seconds=min(3600, 15 * 2 ** min(failed.attempts, 8))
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
