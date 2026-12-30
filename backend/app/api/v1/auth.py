"""Authentication endpoints separating standard login from gated demo-login."""

from __future__ import annotations

import uuid
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.core.security import AuthenticatedUser, get_current_user, require_roles
from app.schemas.auth import (
    AccessDecisionRequest,
    CreateOfficerRequest,
    DemoLoginRequest,
    DepartmentOption,
    GoogleLinkStatusResponse,
    GoogleMobileSignInRequest,
    GoogleMobileStartResponse,
    LoginRequest,
    OfficialAccountItem,
    OfficerRosterItem,
    OfficialRegisterRequest,
    OfficialRegistrationResponse,
    OfficialUpgradeRequest,
    PasswordResetConfirmRequest,
    PasswordResetRequest,
    PasswordResetResponse,
    RegisterRequest,
    SwitchToCitizenRequest,
    TokenResponse,
    UpdateOfficialAccountRequest,
    UserProfile,
)
from app.services import auth_service
from app.schemas.auth import GoogleAuthStartResponse, GoogleCompleteRegistrationRequest, RefreshRequest
from app.services import google_auth_service, password_reset_service
from database.schema import GoogleIdentity, User

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/register", response_model=TokenResponse, status_code=201)
def register(
    req: RegisterRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return auth_service.register_citizen(db, req, settings)


@router.get("/departments", response_model=list[DepartmentOption])
def registration_departments(db: Session = Depends(get_db)) -> list[DepartmentOption]:
    return auth_service.list_registration_departments(db)


@router.post("/register-official", response_model=OfficialRegistrationResponse, status_code=201)
def register_official(
    req: OfficialRegisterRequest,
    db: Session = Depends(get_db),
) -> OfficialRegistrationResponse:
    return auth_service.register_official(db, req)


@router.get("/department-requests", response_model=list[OfficialAccountItem])
def department_requests(
    db: Session = Depends(get_db),
    _: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> list[OfficialAccountItem]:
    return auth_service.list_pending_department_accounts(db)


@router.patch("/department-requests/{account_id}", response_model=OfficialAccountItem)
def decide_department_request(
    account_id: uuid.UUID,
    req: AccessDecisionRequest,
    db: Session = Depends(get_db),
    admin: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> OfficialAccountItem:
    return auth_service.decide_department_account(db, account_id, req, admin)


@router.get("/officer-requests", response_model=list[OfficialAccountItem])
def officer_requests(
    department_id: str | None = None,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("DEPARTMENT", "ADMIN")),
) -> list[OfficialAccountItem]:
    if actor.role == "ADMIN":
        clean_dept = department_id.strip().upper() if department_id else None
        return auth_service.list_pending_officers(db, clean_dept)
    if actor.department_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Department access is not configured.",
        )
    return auth_service.list_pending_officers(db, actor.department_id)


@router.get("/officers", response_model=list[OfficerRosterItem])
def department_officers(
    department_id: str | None = None,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("DEPARTMENT", "ADMIN")),
) -> list[OfficerRosterItem]:
    if actor.role == "ADMIN":
        clean_dept = department_id.strip().upper() if department_id else None
        return auth_service.list_department_officers(db, clean_dept)
    if actor.department_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Department access is not configured.",
        )
    return auth_service.list_department_officers(db, actor.department_id)


@router.post("/officers", response_model=OfficerRosterItem, status_code=201)
def create_officer(
    req: CreateOfficerRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("DEPARTMENT", "ADMIN")),
) -> OfficerRosterItem:
    return auth_service.create_approved_officer(db, req, actor)


@router.patch("/officer-requests/{account_id}", response_model=OfficialAccountItem)
def decide_officer_request(
    account_id: uuid.UUID,
    req: AccessDecisionRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("DEPARTMENT", "ADMIN")),
) -> OfficialAccountItem:
    return auth_service.decide_officer_account(db, account_id, req, actor)


@router.patch("/users/{account_id}", response_model=OfficerRosterItem)
def update_official_user(
    account_id: uuid.UUID,
    req: UpdateOfficialAccountRequest,
    db: Session = Depends(get_db),
    actor: AuthenticatedUser = Depends(require_roles("DEPARTMENT", "ADMIN")),
) -> OfficerRosterItem:
    return auth_service.update_official_account(db, account_id, req, actor)


@router.post("/login", response_model=TokenResponse)
def login(
    req: LoginRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return auth_service.authenticate_with_password(db, req, settings)


@router.post("/switch-to-citizen", response_model=TokenResponse)
def switch_to_citizen(
    req: SwitchToCitizenRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return auth_service.switch_pending_official_to_citizen(db, req, settings)


@router.post("/request-official-upgrade", response_model=OfficialRegistrationResponse)
def request_official_upgrade(
    req: OfficialUpgradeRequest,
    db: Session = Depends(get_db),
    user: AuthenticatedUser = Depends(get_current_user),
) -> OfficialRegistrationResponse:
    return auth_service.request_official_upgrade(db, user, req)


@router.post("/password/forgot", response_model=PasswordResetResponse)
def request_password_reset(
    req: PasswordResetRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> PasswordResetResponse:
    message = password_reset_service.request_password_reset(db, str(req.email), settings)
    return PasswordResetResponse(message=message)


@router.post("/password/reset", response_model=PasswordResetResponse)
def confirm_password_reset(
    req: PasswordResetConfirmRequest,
    db: Session = Depends(get_db),
) -> PasswordResetResponse:
    password_reset_service.confirm_password_reset(db, req.token, req.password)
    return PasswordResetResponse(message="Password reset successfully. You can now sign in.")


@router.post("/demo-login", response_model=TokenResponse)
def demo_login(
    req: DemoLoginRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return auth_service.demo_login(db, req.demo_persona, settings)


@router.get("/me", response_model=UserProfile)
def me(
    db: Session = Depends(get_db),
    user: AuthenticatedUser = Depends(get_current_user),
) -> UserProfile:
    db_user = db.get(User, user.id)
    dept_ids = (
        auth_service._load_user_departments_map(db, [db_user]).get(user.id, ([], []))[0]
        if db_user is not None
        else []
    )
    if not dept_ids and user.department_id:
        dept_ids = [user.department_id]
    return UserProfile(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,  # type: ignore[arg-type]
        department_id=user.department_id,
        department_ids=dept_ids,
        preferred_language=user.preferred_language,
        account_status=user.account_status,  # type: ignore[arg-type]
        gender=db_user.gender if db_user else None,
        phone_number=db_user.phone_number if db_user else None,
        email_notifications_enabled=db_user.email_notifications_enabled if db_user else False,
    )


def _google_frontend_redirect(settings: BackendSettings, params: dict[str, str]) -> RedirectResponse:
    return RedirectResponse(
        url=f"{settings.google_frontend_redirect_uri}#{urlencode(params)}",
        status_code=status.HTTP_303_SEE_OTHER,
        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
    )


@router.get("/google/start", response_model=GoogleAuthStartResponse)
def google_start(
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> GoogleAuthStartResponse:
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured.")
    start, state, nonce = google_auth_service.build_google_auth_start(settings)
    google_auth_service.store_oauth_state(db, state, nonce, settings)
    return start


@router.post("/google/mobile", response_model=TokenResponse)
async def google_mobile_sign_in(
    req: GoogleMobileSignInRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return await google_auth_service.authenticate_google_mobile(db, req.id_token, settings)


@router.post("/google/mobile-start", response_model=GoogleMobileStartResponse)
async def google_mobile_start(
    req: GoogleMobileSignInRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> GoogleMobileStartResponse:
    return await google_auth_service.start_google_mobile(db, req.id_token, settings)


@router.get("/google/link/status", response_model=GoogleLinkStatusResponse)
def google_link_status(
    db: Session = Depends(get_db),
    user: AuthenticatedUser = Depends(get_current_user),
) -> GoogleLinkStatusResponse:
    if user.role == "ADMIN":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin Google linking is disabled.")
    identity = db.scalar(
        select(GoogleIdentity).where(
            GoogleIdentity.provider == "google",
            GoogleIdentity.user_id == user.id,
        )
    )
    return GoogleLinkStatusResponse(
        linked=identity is not None,
        email=identity.provider_email if identity else None,
    )


@router.post("/google/link/start", response_model=GoogleAuthStartResponse)
def google_link_start(
    db: Session = Depends(get_db),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: BackendSettings = Depends(get_settings),
) -> GoogleAuthStartResponse:
    if user.role == "ADMIN":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin Google linking is disabled.")
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured.")
    start, state, nonce = google_auth_service.build_google_auth_start(settings)
    google_auth_service.store_oauth_state(
        db,
        state,
        nonce,
        settings,
        flow_type="LINK",
        link_user_id=user.id,
    )
    return start


@router.get("/google/callback")
async def google_callback(
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> RedirectResponse:
    if error:
        return _google_frontend_redirect(settings, {"google_error": "Google sign-in was cancelled."})
    if not code or not state:
        return _google_frontend_redirect(
            settings,
            {"google_error": "Google did not return a valid sign-in response. Please try again."},
        )

    try:
        result = await google_auth_service.handle_google_callback(db, code, state, settings)
    except HTTPException as exc:
        detail = exc.detail if isinstance(exc.detail, str) else "Google sign-in could not be completed."
        return _google_frontend_redirect(settings, {"google_error": detail})

    if result["status"] == "authenticated":
        token = result["token"]
        return _google_frontend_redirect(
            settings,
            {
                "google_access_token": token.access_token,
                "google_refresh_token": token.refresh_token or "",
            },
        )
    if result["status"] == "google_linked":
        return _google_frontend_redirect(
            settings,
            {
                "google_link_status": "success",
                "google_link_email": result["email"],
            },
        )
    return _google_frontend_redirect(
        settings,
        {
            "google_pending_registration_token": result["pending_registration_token"],
            "google_email": result["email"],
            "google_name": result["full_name"],
        },
    )


@router.post("/google/complete-registration", response_model=TokenResponse)
def google_complete_registration(
    req: GoogleCompleteRegistrationRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return google_auth_service.complete_google_registration(db, req, settings)


@router.post("/refresh", response_model=TokenResponse)
def refresh(
    req: RefreshRequest,
    db: Session = Depends(get_db),
    settings: BackendSettings = Depends(get_settings),
) -> TokenResponse:
    return google_auth_service.refresh_session(db, req, settings)


@router.post("/logout", status_code=204)
def logout(req: RefreshRequest, db: Session = Depends(get_db)) -> None:
    google_auth_service.logout_session(db, req)
    return None
