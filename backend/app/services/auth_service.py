"""Authentication service separating standard credential auth from gated demo-login."""

from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.core.security import (
    AuthenticatedUser,
    create_access_token,
    hash_password,
    verify_password,
)
from app.schemas.auth import LoginRequest, RegisterRequest, TokenResponse, UserProfile
from database.schema import AuditLog, User

DEMO_PERSONA_SPECS = {
    "CITIZEN": {
        "email": "citizen.demo@samadhansetu.invalid",
        "full_name": "Aarav Deshmukh (Demo Citizen)",
        "role": "CITIZEN",
        "department_id": None,
        "preferred_language": "mr",
    },
    "OFFICER_PWD": {
        "email": "officer.pwd@samadhansetu.invalid",
        "full_name": "PWD Duty Officer (Demo)",
        "role": "OFFICER",
        "department_id": "D001",
        "preferred_language": "en",
    },
    "OFFICER_WOMEN": {
        "email": "officer.women@samadhansetu.invalid",
        "full_name": "Women Support Cell Officer (Demo)",
        "role": "OFFICER",
        "department_id": "D017",
        "preferred_language": "mr",
    },
    "ADMIN": {
        "email": "admin.district@samadhansetu.invalid",
        "full_name": "District Grievance Coordinator (Demo)",
        "role": "ADMIN",
        "department_id": "D020",
        "preferred_language": "en",
    },
}


def _to_auth_user(user: User) -> AuthenticatedUser:
    return AuthenticatedUser(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        department_id=user.department_id,
        preferred_language=user.preferred_language,
    )


def _to_token_response(user: User, settings: BackendSettings) -> TokenResponse:
    auth_user = _to_auth_user(user)
    token = create_access_token(auth_user, settings)
    return TokenResponse(
        access_token=token,
        user=UserProfile(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            role=user.role,  # type: ignore[arg-type]
            department_id=user.department_id,
            preferred_language=user.preferred_language,
        ),
    )


def register_citizen(session: Session, req: RegisterRequest, settings: BackendSettings) -> TokenResponse:
    existing = session.scalar(select(User).where(User.email == req.email.lower()))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    user = User(
        email=req.email.lower(),
        password_hash=hash_password(req.password),
        full_name=req.full_name.strip(),
        role="CITIZEN",
        department_id=None,
        preferred_language=req.preferred_language,
        is_demo_account=False,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return _to_token_response(user, settings)


def authenticate_with_password(session: Session, req: LoginRequest, settings: BackendSettings) -> TokenResponse:
    user = session.scalar(select(User).where(User.email == req.email.lower()))
    if user is None or not verify_password(req.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    return _to_token_response(user, settings)


def demo_login(session: Session, persona: str, settings: BackendSettings) -> TokenResponse:
    """Strictly gated demo login: blocked in production or whenever ENABLE_DEMO_AUTH=false."""
    if not settings.is_demo_auth_allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo quick-login is disabled in this environment.",
        )
    spec = DEMO_PERSONA_SPECS.get(persona)
    if spec is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown demo persona.")

    user = session.scalar(select(User).where(User.email == spec["email"]))
    if user is None:
        user = User(
            email=spec["email"],
            password_hash=hash_password("DemoAccount#2026"),
            full_name=spec["full_name"],
            role=spec["role"],
            department_id=spec["department_id"],
            preferred_language=spec["preferred_language"],
            is_demo_account=True,
        )
        session.add(user)
        session.flush()

    session.add(
        AuditLog(
            actor="SYSTEM",
            actor_user_id=user.id,
            action_type="DEMO_SESSION_ISSUED",
            affected_record=user.email,
            reasoning_summary=f"Issued demo session for persona {persona} under APP_ENV={settings.app_env}.",
        )
    )
    session.commit()
    session.refresh(user)
    return _to_token_response(user, settings)
