"""Durable, consent-aware delivery of grievance notifications."""

from __future__ import annotations

import logging
import hashlib
import secrets
import smtplib
import string
import uuid
from datetime import datetime, timedelta, timezone
from email.utils import parseaddr

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.services.email_transport import send_email
from database.schema import (
    Department,
    Grievance,
    NotificationDelivery,
    User,
    WhatsAppActionToken,
    WhatsAppContact,
)

logger = logging.getLogger(__name__)
MAX_DELIVERY_ATTEMPTS = 8
MAX_BATCH_SIZE = 25

_TEMPLATES = {
    "citizen_submitted": "whatsapp_template_citizen_submitted",
    "citizen_status": "whatsapp_template_citizen_status",
    "staff_assignment": "whatsapp_template_staff_assignment",
    "staff_status": "whatsapp_template_staff_status",
}


def _enqueue(
    session: Session,
    *,
    event_key: str,
    grievance: Grievance,
    recipient: User,
    channel: str,
    template_key: str,
    payload: dict[str, str],
) -> None:
    if session.scalar(select(NotificationDelivery.id).where(NotificationDelivery.event_key == event_key)):
        return
    session.add(
        NotificationDelivery(
            event_key=event_key,
            grievance_id=grievance.id,
            recipient_user_id=recipient.id,
            recipient_address=recipient.email if channel == "EMAIL" else _whatsapp_address(session, recipient),
            channel=channel,
            template_key=template_key,
            payload=payload,
        )
    )


def _whatsapp_address(session: Session, user: User) -> str:
    contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == user.id))
    if contact is not None:
        return contact.phone_number
    return _canonical_phone(user.phone_number or "")


def _canonical_phone(value: str) -> str:
    digits = "".join(char for char in value if char.isdigit())
    if len(digits) == 10:
        digits = f"91{digits}"
    return digits


def _locale(language: str) -> str:
    return language if language in {"en", "hi", "mr"} else "en"


def _action_token(session: Session, grievance: Grievance, recipient: User, action: str) -> str:
    token = "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(12))
    session.add(
        WhatsAppActionToken(
            token_hash=hashlib.sha256(token.encode("ascii")).hexdigest(),
            grievance_id=grievance.id,
            user_id=recipient.id,
            action=action,
            expires_at=datetime.now(timezone.utc) + timedelta(days=7),
        )
    )
    return token


def queue_grievance_notifications(
    session: Session,
    grievance: Grievance,
    settings: BackendSettings,
    *,
    event: str,
    event_id: str | None = None,
) -> None:
    """Queue email and WhatsApp messages in the caller's grievance transaction."""
    citizen = session.get(User, grievance.citizen_id) if grievance.citizen_id else None
    department = session.get(Department, grievance.department_id)
    department_name = department.department_name if department else grievance.department_id
    officer = session.get(User, grievance.assigned_officer_id) if grievance.assigned_officer_id else None
    updated_at = getattr(grievance, "updated_at", None)
    event_suffix = event_id or (
        f"{grievance.status}:{updated_at.isoformat()}"
        if updated_at is not None
        else f"{grievance.status}:{datetime.now(timezone.utc).isoformat()}"
    )
    base_payload = {
        "tracking_code": grievance.tracking_code,
        "status": grievance.status,
        "department": department_name,
        "assigned_to": grievance.assigned_to_label or department_name,
        "category": grievance.category_id,
        "language": _locale(citizen.preferred_language if citizen else "en"),
    }

    if citizen is not None:
        contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == citizen.id))
        citizen_payload = {**base_payload, "name": citizen.full_name}
        if event == "submitted":
            if citizen.email_notifications_enabled and parseaddr(citizen.email)[1]:
                _enqueue(
                    session,
                    event_key=f"grievance:{grievance.id}:{event_suffix}:citizen:EMAIL:{citizen.id}",
                    grievance=grievance,
                    recipient=citizen,
                    channel="EMAIL",
                    template_key="citizen_submitted",
                    payload=citizen_payload,
                )
        elif citizen.email_notifications_enabled and parseaddr(citizen.email)[1]:
            _enqueue(
                session,
                event_key=f"grievance:{grievance.id}:{event_suffix}:citizen:EMAIL:{citizen.id}",
                grievance=grievance,
                recipient=citizen,
                channel="EMAIL",
                template_key="citizen_status",
                payload=citizen_payload,
            )

        whatsapp_origin = contact is not None and contact.active_draft_id == grievance.draft_id
        if (
            contact is not None
            and contact.whatsapp_opted_in
            and not whatsapp_origin
            and event == "submitted"
        ):
            _enqueue(
                session,
                event_key=f"grievance:{grievance.id}:{event_suffix}:citizen:WHATSAPP:{citizen.id}",
                grievance=grievance,
                recipient=citizen,
                channel="WHATSAPP",
                template_key="citizen_submitted",
                payload=citizen_payload,
            )
        elif contact is not None and contact.whatsapp_opted_in and event != "submitted":
            _enqueue(
                session,
                event_key=f"grievance:{grievance.id}:{event_suffix}:citizen:WHATSAPP:{citizen.id}",
                grievance=grievance,
                recipient=citizen,
                channel="WHATSAPP",
                template_key="citizen_status",
                payload=citizen_payload,
            )

    if event not in {"submitted", "assignment"}:
        return

    staff: dict[uuid.UUID, tuple[User, str]] = {}
    if officer is not None and officer.role == "OFFICER" and officer.account_status == "APPROVED":
        staff[officer.id] = (officer, "ACCEPT")
    department_users = session.scalars(
        select(User).where(
            User.role == "DEPARTMENT",
            User.account_status == "APPROVED",
            User.department_id == grievance.department_id,
        )
    ).all()
    for user in department_users:
        staff.setdefault(user.id, (user, "ACK"))

    for recipient, action in staff.values():
        staff_payload = {
            **base_payload,
            "name": recipient.full_name,
            "action": action,
        }
        if parseaddr(recipient.email)[1]:
            _enqueue(
                session,
                event_key=f"grievance:{grievance.id}:{event_suffix}:staff:EMAIL:{recipient.id}",
                grievance=grievance,
                recipient=recipient,
                channel="EMAIL",
                template_key="staff_assignment",
                payload=staff_payload,
            )
        contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == recipient.id))
        if contact is not None and contact.whatsapp_opted_in:
            token = _action_token(session, grievance, recipient, action)
            staff_payload["action_token"] = token
            _enqueue(
                session,
                event_key=f"grievance:{grievance.id}:{event_suffix}:staff:WHATSAPP:{recipient.id}",
                grievance=grievance,
                recipient=recipient,
                channel="WHATSAPP",
                template_key="staff_assignment",
                payload=staff_payload,
            )


def queue_whatsapp_reply(
    session: Session,
    *,
    event_id: str,
    recipient: str,
    text: str,
    recipient_user_id: uuid.UUID | None = None,
) -> None:
    event_key = f"whatsapp-reply:{event_id}"
    if session.scalar(select(NotificationDelivery.id).where(NotificationDelivery.event_key == event_key)):
        return
    session.add(
        NotificationDelivery(
            event_key=event_key,
            recipient_user_id=recipient_user_id,
            recipient_address=recipient,
            channel="WHATSAPP",
            template_key="session_text",
            payload={"text": text[:4000]},
        )
    )


def _email_content(delivery: NotificationDelivery) -> tuple[str, str]:
    data = delivery.payload
    code = data.get("tracking_code", "your grievance")
    if delivery.template_key == "citizen_submitted":
        return (
            f"SamadhanSetu grievance received: {code}",
            f"Hello {data.get('name', 'Citizen')},\n\n"
            f"Your grievance {code} has been registered.\n"
            f"Status: {data.get('status', 'Submitted')}\n"
            f"Department: {data.get('department', 'Assigned department')}\n"
            "You can track it by signing in to SamadhanSetu.\n\n"
            "This is a transactional notification for your grievance.",
        )
    if delivery.template_key == "staff_assignment":
        return (
            f"Grievance assigned: {code}",
            f"Hello {data.get('name', 'Team member')},\n\n"
            f"Grievance {code} is assigned to {data.get('assigned_to', 'your department')}.\n"
            f"Department: {data.get('department', '')}\n"
            f"Category: {data.get('category', '')}\n"
            "Open the SamadhanSetu workbench to review and acknowledge it.",
        )
    return (
        f"Grievance update: {code}",
        f"Hello {data.get('name', 'Citizen')},\n\n"
        f"Grievance {code} status: {data.get('status', 'Updated')}.\n"
        f"Department: {data.get('department', 'Assigned department')}\n"
        "Sign in to SamadhanSetu for details.",
    )


def _send_whatsapp(settings: BackendSettings, delivery: NotificationDelivery) -> str | None:
    if not settings.whatsapp_access_token or not settings.whatsapp_phone_number_id:
        raise RuntimeError("WhatsApp Cloud API is not configured.")
    url = (
        f"https://graph.facebook.com/{settings.whatsapp_graph_api_version}/"
        f"{settings.whatsapp_phone_number_id}/messages"
    )
    headers = {"Authorization": f"Bearer {settings.whatsapp_access_token}"}
    payload = delivery.payload
    if delivery.template_key == "session_text":
        body: dict[str, object] = {
            "messaging_product": "whatsapp",
            "to": delivery.recipient_address,
            "type": "text",
            "text": {"preview_url": False, "body": payload["text"]},
        }
    else:
        template_setting = _TEMPLATES.get(delivery.template_key)
        template_name = getattr(settings, template_setting, "") if template_setting else ""
        if not template_name:
            raise RuntimeError(f"WhatsApp template is not configured: {delivery.template_key}.")
        if delivery.template_key == "staff_assignment":
            parameters = [
                str(payload.get("tracking_code", "")),
                str(payload.get("department", "")),
                str(payload.get("category", "")),
                str(payload.get("action", "")),
                str(payload.get("action_token", "")),
            ]
        elif delivery.template_key == "citizen_submitted":
            parameters = [
                str(payload.get("tracking_code", "")),
                str(payload.get("status", "")),
                str(payload.get("department", "")),
            ]
        else:
            parameters = [
                str(payload.get("tracking_code", "")),
                str(payload.get("status", "")),
                str(payload.get("department", "")),
            ]
        body = {
            "messaging_product": "whatsapp",
            "to": delivery.recipient_address,
            "type": "template",
            "template": {
                "name": template_name,
                "language": {"code": _locale(settings.whatsapp_template_language)},
                "components": [
                    {
                        "type": "body",
                        "parameters": [{"type": "text", "text": item} for item in parameters],
                    }
                ],
            },
        }
    with httpx.Client(timeout=15) as client:
        response = client.post(url, headers=headers, json=body)
        response.raise_for_status()
        result = response.json()
    messages = result.get("messages") if isinstance(result, dict) else None
    return str(messages[0]["id"]) if messages and messages[0].get("id") else None


def _retry_at(attempts: int) -> datetime:
    return datetime.now(timezone.utc) + timedelta(seconds=min(3600, 15 * 2 ** min(attempts, 8)))


def _deliver_one(session: Session, settings: BackendSettings) -> bool:
    delivery = session.scalar(
        select(NotificationDelivery)
        .where(
            NotificationDelivery.status.in_(("PENDING", "RETRY", "PROCESSING")),
            NotificationDelivery.next_attempt_at <= datetime.now(timezone.utc),
        )
        .order_by(NotificationDelivery.created_at)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if delivery is None:
        return False
    delivery.status = "PROCESSING"
    delivery.attempts += 1
    delivery.next_attempt_at = datetime.now(timezone.utc) + timedelta(minutes=2)
    session.commit()
    delivery_id = delivery.id
    try:
        if delivery.channel == "EMAIL":
            subject, body = _email_content(delivery)
            send_email(settings, delivery.recipient_address, subject, body)
            provider_id = None
        elif delivery.channel == "WHATSAPP":
            provider_id = _send_whatsapp(settings, delivery)
        else:
            raise RuntimeError("Unsupported notification channel.")
    except (httpx.HTTPError, OSError, smtplib.SMTPException, RuntimeError, ValueError) as exc:
        session.rollback()
        failed = session.get(NotificationDelivery, delivery_id)
        if failed is None:
            raise
        failed.last_error = f"{type(exc).__name__}: delivery failed"[:240]
        if failed.attempts >= MAX_DELIVERY_ATTEMPTS:
            failed.status = "FAILED"
            logger.error("Notification delivery %s failed after retries (%s).", failed.id, type(exc).__name__)
        else:
            failed.status = "RETRY"
            failed.next_attempt_at = _retry_at(failed.attempts)
            logger.warning("Notification delivery %s will retry (%s).", failed.id, type(exc).__name__)
        session.commit()
        return True

    sent = session.get(NotificationDelivery, delivery_id)
    if sent is None:
        raise RuntimeError("Notification delivery disappeared while being sent.")
    sent.status = "SENT"
    sent.provider_message_id = provider_id
    sent.last_error = None
    sent.sent_at = datetime.now(timezone.utc)
    session.commit()
    return True


def process_pending_communications(session: Session, settings: BackendSettings) -> int:
    """Process a bounded batch of inbound WhatsApp events and outbound deliveries."""
    processed = 0
    from app.services.whatsapp_service import process_next_inbound_event

    for _ in range(MAX_BATCH_SIZE):
        if process_next_inbound_event(session, settings):
            processed += 1
            continue
        if _deliver_one(session, settings):
            processed += 1
            continue
        break
    return processed
