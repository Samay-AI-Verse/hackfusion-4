"""SMTP-backed, single-use password reset flow."""

from __future__ import annotations

import hashlib
import logging
import secrets
import smtplib
import ssl
import uuid
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from urllib.parse import urlencode

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.core.security import hash_password
from database.schema import PasswordResetToken, User, UserSession

logger = logging.getLogger(__name__)
GENERIC_RESET_MESSAGE = "If an account matches that email, password reset instructions will be sent."


def _ensure_smtp_configured(settings: BackendSettings) -> None:
    if (
        not settings.smtp_host
        or not settings.smtp_from_email
        or (settings.smtp_use_ssl and settings.smtp_starttls)
        or bool(settings.smtp_username) != bool(settings.smtp_password)
    ):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Password reset email is not configured. Please contact support.",
        )


def _send_reset_email(settings: BackendSettings, recipient: str, reset_url: str) -> None:
    message = EmailMessage()
    message["Subject"] = "Reset your SamadhanSetu password"
    message["From"] = settings.smtp_from_email
    message["To"] = recipient
    message.set_content(
        "We received a request to reset your SamadhanSetu password.\n\n"
        f"Use this one-time link within {settings.password_reset_expire_minutes} minutes:\n"
        f"{reset_url}\n\n"
        "If you did not request this, you can ignore this email."
    )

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


def request_password_reset(session: Session, email: str, settings: BackendSettings) -> str:
    _ensure_smtp_configured(settings)
    normalized_email = email.strip().casefold()
    user = session.scalar(select(User).where(User.email == normalized_email))
    if user is None or user.is_demo_account:
        return GENERIC_RESET_MESSAGE

    user = session.scalar(select(User).where(User.id == user.id).with_for_update())
    if user is None:
        return GENERIC_RESET_MESSAGE
    now = datetime.now(timezone.utc)
    recent_token = session.scalar(
        select(PasswordResetToken.id)
        .where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.created_at >= now - timedelta(minutes=1),
        )
        .limit(1)
    )
    if recent_token is not None:
        return GENERIC_RESET_MESSAGE

    for previous in session.scalars(
        select(PasswordResetToken).where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.consumed_at.is_(None),
        )
    ).all():
        previous.consumed_at = now

    raw_token = secrets.token_urlsafe(48)
    session.add(
        PasswordResetToken(
            id=uuid.uuid4(),
            user_id=user.id,
            token_hash=hashlib.sha256(raw_token.encode("utf-8")).hexdigest(),
            expires_at=now + timedelta(minutes=settings.password_reset_expire_minutes),
            created_at=now,
        )
    )
    reset_url = f"{settings.password_reset_frontend_url}#{urlencode({'token': raw_token})}"
    try:
        _send_reset_email(settings, user.email, reset_url)
        session.commit()
    except (OSError, smtplib.SMTPException) as exc:
        session.rollback()
        logger.error("Password reset email delivery failed: %s", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Password reset email could not be delivered. Please try again later.",
        ) from exc
    return GENERIC_RESET_MESSAGE


def confirm_password_reset(session: Session, token: str, password: str) -> None:
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    reset_token = session.scalar(
        select(PasswordResetToken)
        .where(PasswordResetToken.token_hash == token_hash)
        .with_for_update()
    )
    now = datetime.now(timezone.utc)
    if (
        reset_token is None
        or reset_token.consumed_at is not None
        or _is_expired(reset_token.expires_at, now)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This password reset link is invalid or expired. Request a new link.",
        )

    user = session.get(User, reset_token.user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This password reset link is invalid or expired. Request a new link.",
        )
    user.password_hash = hash_password(password)
    reset_token.consumed_at = now
    for other_token in session.scalars(
        select(PasswordResetToken).where(
            PasswordResetToken.user_id == user.id,
            PasswordResetToken.id != reset_token.id,
            PasswordResetToken.consumed_at.is_(None),
        )
    ).all():
        other_token.consumed_at = now
    for user_session in session.scalars(
        select(UserSession).where(
            UserSession.user_id == user.id,
            UserSession.revoked_at.is_(None),
        )
    ).all():
        user_session.revoked_at = now
    session.commit()


def _is_expired(expires_at: datetime, now: datetime) -> bool:
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return expires_at <= now
