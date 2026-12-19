"""Authentication endpoints separating standard login from gated demo-login."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.core.security import AuthenticatedUser, get_current_user
from app.schemas.auth import (
    DemoLoginRequest,
    LoginRequest,
    RegisterRequest,
    TokenResponse,
    UserProfile,
)
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/register", response_model=TokenResponse, status_code=201)
def register(
    req: RegisterRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return auth_service.register_citizen(db, req, settings)


@router.post("/login", response_model=TokenResponse)
def login(
    req: LoginRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return auth_service.authenticate_with_password(db, req, settings)


@router.post("/demo-login", response_model=TokenResponse)
def demo_login(
    req: DemoLoginRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return auth_service.demo_login(db, req.demo_persona, settings)


@router.get("/me", response_model=UserProfile)
def me(user: AuthenticatedUser = Depends(get_current_user)) -> UserProfile:
    return UserProfile(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,  # type: ignore[arg-type]
        department_id=user.department_id,
        preferred_language=user.preferred_language,
    )
