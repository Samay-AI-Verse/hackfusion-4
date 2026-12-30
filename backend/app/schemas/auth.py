"""Authentication and user profile schemas."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator

_BASIC_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=160)
    phone_number: str | None = None
    email_notifications_enabled: bool = False
    preferred_language: Literal["en", "hi", "mr"] = "en"

    @field_validator("phone_number")
    @classmethod
    def _clean_phone(cls, value: str | None) -> str | None:
        return normalize_indian_mobile(value) if value else None

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Please enter your full name.")
        return cleaned


def normalize_indian_mobile(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if not re.match(r"^[6-9]\d{9}$", digits):
        raise ValueError("Please enter a valid 10-digit Indian mobile number.")
    return digits


class OfficialVerificationFields(BaseModel):
    designation: str | None = Field(default=None, max_length=120)
    employee_id: str | None = Field(default=None, max_length=80)

    @field_validator("designation", "employee_id")
    @classmethod
    def _clean_optional_text(cls, value: str | None) -> str | None:
        cleaned = value.strip() if value else None
        return cleaned or None


class OfficialRegisterRequest(OfficialVerificationFields):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=160)
    phone_number: str
    role: Literal["DEPARTMENT", "OFFICER"]
    department_id: str = Field(min_length=1, max_length=16)
    department_ids: list[str] | None = None
    email_notifications_enabled: bool = False

    @field_validator("phone_number")
    @classmethod
    def _clean_phone(cls, value: str) -> str:
        return normalize_indian_mobile(value)

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Please enter your full name.")
        return cleaned


class AccessDecisionRequest(BaseModel):
    decision: Literal["APPROVE", "REJECT"]


class UpdateOfficialAccountRequest(OfficialVerificationFields):
    full_name: str | None = Field(default=None, min_length=2, max_length=160)
    phone_number: str | None = None
    role: Literal["DEPARTMENT", "OFFICER"] | None = None
    department_id: str | None = Field(default=None, max_length=16)
    department_ids: list[str] | None = None
    account_status: Literal["PENDING", "APPROVED", "REJECTED"] | None = None

    @field_validator("phone_number")
    @classmethod
    def _clean_phone_opt(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return normalize_indian_mobile(cleaned) if cleaned else None

    @field_validator("full_name")
    @classmethod
    def _clean_name_opt(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Please enter a valid full name.")
        return cleaned


class DepartmentOption(BaseModel):
    department_id: str
    department_name: str


class OfficialAccountItem(BaseModel):
    id: UUID
    email: str
    full_name: str
    phone_number: str | None
    designation: str | None = None
    employee_id: str | None = None
    role: Literal["DEPARTMENT", "OFFICER"]
    department_id: str
    department_name: str
    department_ids: list[str] = Field(default_factory=list)
    department_names: list[str] = Field(default_factory=list)
    account_status: Literal["PENDING", "APPROVED", "REJECTED"]
    created_at: datetime


class OfficerRosterItem(OfficialAccountItem):
    active_cases: int = 0
    resolved_cases: int = 0


class CreateOfficerRequest(OfficialVerificationFields):
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    phone_number: str
    department_id: str | None = Field(default=None, max_length=16)

    @field_validator("phone_number")
    @classmethod
    def _clean_phone(cls, value: str) -> str:
        return normalize_indian_mobile(value)

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Please enter the officer's full name.")
        return cleaned


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=180)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _validate_login_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not _BASIC_EMAIL_RE.match(cleaned):
            raise ValueError("Please enter a valid email address.")
        return cleaned


class DemoLoginRequest(BaseModel):
    demo_persona: Literal["CITIZEN", "OFFICER_PWD", "OFFICER_WOMEN", "ADMIN"]


class UserProfile(BaseModel):
    id: UUID
    email: str
    full_name: str
    role: Literal["CITIZEN", "DEPARTMENT", "OFFICER", "ADMIN"]
    department_id: str | None = None
    department_ids: list[str] = Field(default_factory=list)
    preferred_language: str
    account_status: Literal["PENDING", "APPROVED", "REJECTED"] = "APPROVED"
    gender: str | None = None
    phone_number: str | None = None
    email_notifications_enabled: bool = False


class OfficialRegistrationResponse(BaseModel):
    message: str
    user: UserProfile


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str | None = None
    token_type: str = "bearer"
    user: UserProfile
    pending_approval: bool = False
    message: str | None = None


class GoogleAuthStartResponse(BaseModel):
    authorization_url: str


class GoogleMobileSignInRequest(BaseModel):
    id_token: str = Field(min_length=1, max_length=8192)


class GoogleMobileStartResponse(BaseModel):
    status: Literal["authenticated", "registration_required"]
    token: TokenResponse | None = None
    pending_registration_token: str | None = None
    email: str | None = None
    full_name: str | None = None


class GoogleCompleteRegistrationRequest(OfficialVerificationFields):
    pending_registration_token: str = Field(min_length=16, max_length=256)
    full_name: str = Field(min_length=2, max_length=160)
    role: Literal["CITIZEN", "DEPARTMENT", "OFFICER"] = "CITIZEN"
    department_id: str | None = Field(default=None, max_length=16)
    department_ids: list[str] | None = None
    gender: Literal["Male", "Female", "Other", "Prefer not to say"] | None = None
    phone_number: str
    email_notifications_enabled: bool = False
    preferred_language: Literal["en", "hi", "mr"] = "en"
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)

    @field_validator("phone_number")
    @classmethod
    def _clean_phone(cls, value: str) -> str:
        return normalize_indian_mobile(value)

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Please enter your full name.")
        return cleaned

    @field_validator("confirm_password")
    @classmethod
    def _passwords_match(cls, value: str, info):
        pw = info.data.get("password")
        if pw is not None and value != pw:
            raise ValueError("Passwords do not match.")
        return value


class SwitchToCitizenRequest(BaseModel):
    email: str = Field(min_length=3, max_length=180)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _clean_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not _BASIC_EMAIL_RE.match(cleaned):
            raise ValueError("Please enter a valid email address.")
        return cleaned


class OfficialUpgradeRequest(OfficialVerificationFields):
    role: Literal["DEPARTMENT", "OFFICER"]
    department_id: str = Field(min_length=1, max_length=16)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=16, max_length=512)


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirmRequest(BaseModel):
    token: str = Field(min_length=32, max_length=256)
    password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)

    @field_validator("confirm_password")
    @classmethod
    def _passwords_match(cls, value: str, info):
        password = info.data.get("password")
        if password is not None and value != password:
            raise ValueError("Passwords do not match.")
        return value


class PasswordResetResponse(BaseModel):
    message: str


class GoogleLinkStatusResponse(BaseModel):
    linked: bool
    email: str | None = None