"""Shared SMTP transport for transactional email."""

from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import BackendSettings


def send_email(settings: BackendSettings, recipient: str, subject: str, body: str) -> None:
    if (
        not settings.smtp_host
        or not settings.smtp_from_email
        or (settings.smtp_use_ssl and settings.smtp_starttls)
        or bool(settings.smtp_username) != bool(settings.smtp_password)
    ):
        raise RuntimeError("SMTP is not configured.")

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = settings.smtp_from_email
    message["To"] = recipient
    message.set_content(body)

    context = ssl.create_default_context()
    if settings.smtp_use_ssl:
        with smtplib.SMTP_SSL(
            settings.smtp_host,
            settings.smtp_port,
            timeout=10,
            context=context,
        ) as smtp:
            if settings.smtp_username:
                smtp.login(settings.smtp_username, settings.smtp_password)
            smtp.send_message(message)
        return

    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        if settings.smtp_starttls:
            smtp.starttls(context=context)
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(message)
