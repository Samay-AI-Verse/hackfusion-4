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
    Notification,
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


def ensure_staff_whatsapp_contact(session: Session, user: User) -> WhatsAppContact | None:
    """Ensure an official (OFFICER/DEPARTMENT) with a valid Indian mobile has an opted-in WhatsAppContact."""
    if user.role not in {"OFFICER", "DEPARTMENT"} or not user.phone_number:
        return None
    phone = _canonical_phone(user.phone_number)
    if len(phone) != 12 or not phone.startswith("91"):
        return None
    try:
        with session.begin_nested():
            contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == user.id))
            phone_owner = session.scalar(select(WhatsAppContact).where(WhatsAppContact.phone_number == phone))
            if contact is None:
                if phone_owner is not None:
                    if phone_owner.user_id is None:
                        phone_owner.user_id = user.id
                        phone_owner.display_name = user.full_name
                        phone_owner.whatsapp_opted_in = True
                        phone_owner.onboarding_state = "ACTIVE"
                        session.flush()
                    return phone_owner
                contact = WhatsAppContact(
                    phone_number=phone,
                    user_id=user.id,
                    display_name=user.full_name,
                    onboarding_state="ACTIVE",
                    whatsapp_opted_in=True,
                )
                session.add(contact)
                session.flush()
            else:
                if phone_owner is not None and phone_owner.id != contact.id and phone_owner.user_id is None:
                    # Adopt the unlinked contact matching the official's current phone number.
                    session.delete(contact)
                    session.flush()
                    phone_owner.user_id = user.id
                    phone_owner.display_name = user.full_name
                    phone_owner.whatsapp_opted_in = True
                    phone_owner.onboarding_state = "ACTIVE"
                    session.flush()
                    return phone_owner
                if phone_owner is None or phone_owner.id == contact.id:
                    contact.phone_number = phone
                contact.display_name = user.full_name
                contact.whatsapp_opted_in = True
                if contact.onboarding_state in {"CONSENT", "NAME"}:
                    contact.onboarding_state = "ACTIVE"
                session.flush()
            return contact
    except Exception as exc:
        logger.warning("Skipping WhatsApp contact sync for user %s: %s", user.id, exc)
        return None


def queue_staff_whatsapp_message(
    session: Session,
    *,
    user: User,
    event_key: str,
    text: str,
    buttons: list[dict[str, str]] | None = None,
) -> bool:
    """Queue a direct WhatsApp message (with optional quick-reply buttons) to an officer/department user's mobile."""
    contact = ensure_staff_whatsapp_contact(session, user)
    recipient_phone = contact.phone_number if contact is not None else _canonical_phone(user.phone_number or "")
    if len(recipient_phone) != 12 or not recipient_phone.startswith("91"):
        return False
    if session.scalar(select(NotificationDelivery.id).where(NotificationDelivery.event_key == event_key)):
        return False
    clean_buttons = _normalize_buttons(buttons)
    payload: dict[str, object] = {"text": text[:4000]}
    if clean_buttons:
        payload["buttons"] = clean_buttons
    session.add(
        NotificationDelivery(
            event_key=event_key,
            recipient_user_id=user.id,
            recipient_address=recipient_phone,
            channel="WHATSAPP",
            template_key="session_text",
            payload=payload,
        )
    )
    return True


def _enqueue(
    session: Session,
    *,
    event_key: str,
    grievance: Grievance,
    recipient: User,
    channel: str,
    template_key: str,
    payload: dict[str, str],
    recipient_address: str | None = None,
) -> None:
    if session.scalar(select(NotificationDelivery.id).where(NotificationDelivery.event_key == event_key)):
        return
    resolved_address = (
        recipient_address
        if recipient_address is not None
        else (recipient.email if channel == "EMAIL" else _whatsapp_address(session, recipient))
    )
    if not resolved_address:
        return
    session.add(
        NotificationDelivery(
            event_key=event_key,
            grievance_id=grievance.id,
            recipient_user_id=recipient.id,
            recipient_address=resolved_address,
            channel=channel,
            template_key=template_key,
            payload=payload,
        )
    )


def _whatsapp_address(session: Session, user: User) -> str:
    # For officials, always prefer the current valid phone_number on their user profile.
    if user.role in {"OFFICER", "DEPARTMENT"} and user.phone_number:
        canonical = _canonical_phone(user.phone_number)
        if len(canonical) == 12 and canonical.startswith("91"):
            return canonical
    contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == user.id))
    if contact is not None:
        return contact.phone_number
    return _canonical_phone(user.phone_number or "")


def _resolve_citizen_whatsapp_contact(session: Session, citizen: User) -> WhatsAppContact | None:
    """Find an opted-in WhatsAppContact for a citizen, including an opted-in guest row matching their phone."""
    contact = session.scalar(select(WhatsAppContact).where(WhatsAppContact.user_id == citizen.id))
    if contact is not None:
        return contact
    if not citizen.phone_number:
        return None
    phone = _canonical_phone(citizen.phone_number)
    if len(phone) != 12 or not phone.startswith("91"):
        return None
    phone_contact = session.scalar(
        select(WhatsAppContact).where(
            WhatsAppContact.phone_number == phone,
            WhatsAppContact.whatsapp_opted_in.is_(True),
        )
    )
    if phone_contact is None:
        return None
    if phone_contact.user_id is None:
        return phone_contact
    owner = session.get(User, phone_contact.user_id)
    if owner is not None and owner.is_whatsapp_guest:
        return phone_contact
    return None


def _canonical_phone(value: str) -> str:
    digits = "".join(char for char in value if char.isdigit())
    if len(digits) == 10:
        digits = f"91{digits}"
    return digits


def _locale(language: str) -> str:
    return language if language in {"en", "hi", "mr"} else "en"


def _template_locale(language: str) -> str:
    """Preserve full Meta WhatsApp template language codes such as en_US, en, hi, mr."""
    cleaned = (language or "").strip()
    return cleaned if cleaned else "en_US"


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
    raw_summary = (
        getattr(grievance, "english_summary", None)
        or getattr(grievance, "complaint_text", None)
        or getattr(grievance, "raw_input_text", None)
        or ""
    ).strip()
    summary = " ".join(raw_summary.split())[:240]
    location = ", ".join(
        part.strip()
        for part in (grievance.broad_location_locality, grievance.broad_location_taluka)
        if part and part.strip()
    )
    due_at = getattr(grievance, "due_at", None)
    due_date = due_at.strftime("%d %b %Y") if due_at is not None else ""
    base_payload = {
        "tracking_code": grievance.tracking_code,
        "status": grievance.status,
        "department": department_name,
        "assigned_to": grievance.assigned_to_label or department_name,
        "category": grievance.category_id,
        "priority": grievance.priority,
        "location": location or "Nanded",
        "due_date": due_date,
        "summary": summary,
        "citizen_name": citizen.full_name if citizen is not None else "Citizen",
        "language": _locale(citizen.preferred_language if citizen else "en"),
    }

    if citizen is not None:
        contact = _resolve_citizen_whatsapp_contact(session, citizen)
        # Keep personal officer names private from citizen-facing WhatsApp messages.
        citizen_payload = {
            **base_payload,
            "name": citizen.full_name,
            "assigned_to": f"{department_name} Officer",
        }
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

        whatsapp_origin = (
            contact is not None
            and grievance.draft_id is not None
            and contact.active_draft_id == grievance.draft_id
        )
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
                recipient_address=contact.phone_number,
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
                recipient_address=contact.phone_number,
            )

    if event not in {"submitted", "assignment"}:
        return

    is_urgent = grievance.priority in {"CRITICAL", "HIGH"} or grievance.sensitive
    urgency_prefix = (
        f"🚨 URGENT [{grievance.priority}] "
        if grievance.priority == "CRITICAL" or grievance.sensitive
        else (f"⚠️ [{grievance.priority}] " if grievance.priority == "HIGH" else "")
    )

    # Create in-app notification rows so mobile app and dashboards show live alerts immediately.
    if officer is not None and officer.role == "OFFICER" and officer.account_status == "APPROVED":
        session.add(
            Notification(
                grievance_id=grievance.id,
                user_id=officer.id,
                recipient_role="OFFICER",
                channel="APP",
                language=_locale(officer.preferred_language),
                message=(
                    f"{urgency_prefix}New complaint {grievance.tracking_code} auto-assigned to you "
                    f"for {department_name}. Location: {grievance.broad_location_taluka}."
                ),
            )
        )
    session.add(
        Notification(
            grievance_id=grievance.id,
            user_id=None,
            recipient_role="DEPARTMENT",
            channel="APP",
            language="en",
            message=(
                f"{urgency_prefix}Complaint {grievance.tracking_code} routed to {department_name}. "
                f"Assigned to: {grievance.assigned_to_label or department_name}."
            ),
        )
    )
    if is_urgent:
        session.add(
            Notification(
                grievance_id=grievance.id,
                user_id=None,
                recipient_role="ADMIN",
                channel="APP",
                language="en",
                message=(
                    f"{urgency_prefix}High-priority complaint {grievance.tracking_code} routed to "
                    f"{department_name} ({grievance.broad_location_taluka})."
                ),
            )
        )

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
            "priority": grievance.priority,
            "location": f"{grievance.broad_location_locality}, {grievance.broad_location_taluka}",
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
        contact = ensure_staff_whatsapp_contact(session, recipient)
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


def _normalize_buttons(buttons: list[dict[str, str]] | None) -> list[dict[str, str]]:
    """Sanitize up to 3 WhatsApp reply buttons (Meta Cloud API limits: max 3, title <= 20 chars)."""
    out: list[dict[str, str]] = []
    for item in buttons or []:
        btn_id = str(item.get("id") or "").strip()[:256]
        title = str(item.get("title") or "").strip()[:20]
        if btn_id and title:
            out.append({"id": btn_id, "title": title})
        if len(out) >= 3:
            break
    return out


def queue_whatsapp_reply(
    session: Session,
    *,
    event_id: str,
    recipient: str,
    text: str,
    recipient_user_id: uuid.UUID | None = None,
    buttons: list[dict[str, str]] | None = None,
) -> None:
    event_key = f"whatsapp-reply:{event_id}"
    if session.scalar(select(NotificationDelivery.id).where(NotificationDelivery.event_key == event_key)):
        return
    clean_buttons = _normalize_buttons(buttons)
    payload: dict[str, object] = {"text": text[:4000]}
    if clean_buttons and len(text) <= 1024:
        payload["buttons"] = clean_buttons
    session.add(
        NotificationDelivery(
            event_key=event_key,
            recipient_user_id=recipient_user_id,
            recipient_address=recipient,
            channel="WHATSAPP",
            template_key="session_text",
            payload=payload,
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
        raw_text = str(payload.get("text", ""))
        raw_buttons = payload.get("buttons")
        clean_buttons = _normalize_buttons(raw_buttons if isinstance(raw_buttons, list) else None)
        if clean_buttons and len(raw_text) <= 1024:
            body: dict[str, object] = {
                "messaging_product": "whatsapp",
                "to": delivery.recipient_address,
                "type": "interactive",
                "interactive": {
                    "type": "button",
                    "body": {"text": raw_text},
                    "action": {
                        "buttons": [
                            {"type": "reply", "reply": {"id": b["id"], "title": b["title"]}}
                            for b in clean_buttons
                        ]
                    },
                },
            }
        else:
            body = {
                "messaging_product": "whatsapp",
                "to": delivery.recipient_address,
                "type": "text",
                "text": {"preview_url": False, "body": raw_text},
            }
    else:
        template_setting = _TEMPLATES.get(delivery.template_key)
        template_name = getattr(settings, template_setting, "") if template_setting else ""
        if not template_name:
            if delivery.template_key == "staff_assignment":
                prio = str(payload.get("priority", "MEDIUM")).upper()
                action = str(payload.get("action", "ACCEPT")).upper()
                action_token = str(payload.get("action_token", "")).strip()
                tracking_code = str(payload.get("tracking_code", "")).strip()
                department = str(payload.get("department", "your department")).strip()
                is_department = action == "ACK"
                if is_department:
                    header = (
                        f"🚨 URGENT [{prio}] New complaint for {department}"
                        if prio == "CRITICAL"
                        else (
                            f"⚠️ [{prio}] New complaint received for {department}"
                            if prio == "HIGH"
                            else f"🏢 New complaint received for {department}"
                        )
                    )
                    lines = [
                        f"Hi {payload.get('name', 'Department Head')},",
                        header,
                        "",
                        f"*Tracking ID:* {tracking_code}",
                        f"*Assigned Officer:* {payload.get('assigned_to', department)}",
                        f"*Priority:* {prio}",
                        f"*Location:* {payload.get('location', '')}",
                    ]
                    btn_title = "Acknowledge"
                    prompt_line = "Tap *Acknowledge* below to confirm receipt, or *Check Status* for live progress."
                else:
                    header = (
                        f"🚨 URGENT [{prio}] COMPLAINT ASSIGNED TO YOU"
                        if prio == "CRITICAL"
                        else (
                            f"⚠️ [{prio}] New complaint assigned to you"
                            if prio == "HIGH"
                            else "📋 New complaint assigned to you on LokSetu"
                        )
                    )
                    lines = [
                        f"Hi {payload.get('name', 'Officer')},",
                        header,
                        "",
                        f"*Tracking ID:* {tracking_code}",
                        f"*Department:* {department}",
                        f"*Priority:* {prio}",
                        f"*Location:* {payload.get('location', '')}",
                    ]
                    btn_title = "Accept Case"
                    prompt_line = "Tap *Accept Case* below to take charge, or *Check Status* for live progress."

                if payload.get("due_date"):
                    lines.append(f"*Due Date:* {payload.get('due_date')}")
                if payload.get("summary"):
                    lines.append(f"*Issue:* {payload.get('summary')}")
                lines.extend(["", prompt_line])
                text_body = "\n".join(lines)[:1024]
                buttons = []
                if action_token:
                    buttons.append({"id": f"{action} {action_token}", "title": btn_title})
                if tracking_code:
                    buttons.append({"id": f"STATUS {tracking_code}", "title": "Check Status"})
                else:
                    buttons.append({"id": "STATUS", "title": "Check Status"})
                clean_buttons = _normalize_buttons(buttons)
                if clean_buttons and len(text_body) <= 1024:
                    body = {
                        "messaging_product": "whatsapp",
                        "to": delivery.recipient_address,
                        "type": "interactive",
                        "interactive": {
                            "type": "button",
                            "body": {"text": text_body},
                            "action": {
                                "buttons": [
                                    {"type": "reply", "reply": {"id": b["id"], "title": b["title"]}}
                                    for b in clean_buttons
                                ]
                            },
                        },
                    }
                else:
                    body = {
                        "messaging_product": "whatsapp",
                        "to": delivery.recipient_address,
                        "type": "text",
                        "text": {"preview_url": False, "body": text_body[:4000]},
                    }
            elif delivery.template_key == "citizen_submitted":
                dept_label = str(payload.get("department", "Assigned Department")).strip()
                lines = [
                    f"Namaste {payload.get('name', 'Citizen')},",
                    "✅ Your complaint has been registered on LokSetu!",
                    "",
                    f"*Tracking ID:* {payload.get('tracking_code', '')}",
                    f"*Department:* {dept_label}",
                    f"*Assigned To:* {dept_label} Officer",
                    f"*Location:* {payload.get('location', '')}",
                    f"*Status:* {payload.get('status', 'Submitted')}",
                ]
                if payload.get("due_date"):
                    lines.append(f"*Expected Due Date:* {payload.get('due_date')}")
                if payload.get("summary"):
                    lines.append(f"*Issue:* {payload.get('summary')}")
                lines.extend([
                    "",
                    f"Reply *TRACK {payload.get('tracking_code', '')}* or *STATUS* anytime for updates.",
                ])
                body = {
                    "messaging_product": "whatsapp",
                    "to": delivery.recipient_address,
                    "type": "text",
                    "text": {"preview_url": False, "body": "\n".join(lines)[:4000]},
                }
            elif delivery.template_key == "citizen_status":
                lines = [
                    f"Namaste {payload.get('name', 'Citizen')},",
                    f"🔔 Update on your complaint *{payload.get('tracking_code', '')}*:",
                    "",
                    f"*Status:* {payload.get('status', 'Updated')}",
                    f"*Department:* {payload.get('department', '')}",
                    f"*Location:* {payload.get('location', '')}",
                    "",
                    f"Reply *TRACK {payload.get('tracking_code', '')}* for full details.",
                ]
                body = {
                    "messaging_product": "whatsapp",
                    "to": delivery.recipient_address,
                    "type": "text",
                    "text": {"preview_url": False, "body": "\n".join(lines)[:4000]},
                }
            else:
                raise RuntimeError(f"WhatsApp template is not configured: {delivery.template_key}.")
        else:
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
                    "language": {"code": _template_locale(settings.whatsapp_template_language)},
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


def _format_delivery_error(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        status_code = exc.response.status_code
        try:
            data = exc.response.json()
            err = data.get("error") if isinstance(data, dict) else None
            if isinstance(err, dict):
                code = err.get("code")
                msg = str(err.get("message") or "").strip()
                if code or msg:
                    return f"HTTP {status_code} [{code}]: {msg}"[:240]
        except Exception:
            pass
        return f"HTTPStatusError({status_code}): delivery failed"[:240]
    return f"{type(exc).__name__}: delivery failed"[:240]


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
        failed.last_error = _format_delivery_error(exc)
        if failed.attempts >= MAX_DELIVERY_ATTEMPTS:
            failed.status = "FAILED"
            logger.error("Notification delivery %s failed after retries (%s).", failed.id, failed.last_error)
        else:
            failed.status = "RETRY"
            failed.next_attempt_at = _retry_at(failed.attempts)
            logger.warning("Notification delivery %s will retry (%s).", failed.id, failed.last_error)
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
