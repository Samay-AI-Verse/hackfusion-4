"""Schemas for notification preferences and external messaging webhooks."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, field_validator

from app.schemas.auth import normalize_indian_mobile


class NotificationPreferencesRequest(BaseModel):
    email_notifications_enabled: bool | None = None
    phone_number: str | None = None

    @field_validator("phone_number")
    @classmethod
    def _clean_phone(cls, value: str | None) -> str | None:
        return normalize_indian_mobile(value) if value else None


class NotificationPreferencesResponse(BaseModel):
    email: str
    phone_number: str | None
    email_notifications_enabled: bool
    whatsapp_notifications_enabled: bool
    whatsapp_linked: bool


class WhatsAppLinkChallengeResponse(BaseModel):
    phone_number: str
    command: str
    expires_at: datetime
