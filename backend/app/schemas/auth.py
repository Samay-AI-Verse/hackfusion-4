"""Authentication and user profile schemas."""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=160)
    preferred_language: Literal["en", "hi", "mr"] = "en"


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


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
