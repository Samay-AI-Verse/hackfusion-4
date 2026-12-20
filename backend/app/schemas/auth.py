"""Authentication and user profile schemas."""

from __future__ import annotations

import re
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator

_BASIC_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=160)
    preferred_language: Literal["en", "hi", "mr"] = "en"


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
    role: Literal["CITIZEN", "OFFICER", "ADMIN"]
    department_id: str | None = None
    preferred_language: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserProfile
