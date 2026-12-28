"""Google OAuth 2.0 / OpenID Connect authentication service.

Reuses existing security utilities (bcrypt, JWT) and the shared User model.
Does NOT duplicate password hashing or JWT creation.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.core.security import (
    AuthenticatedUser,
    create_access_token,
    hash_password,
    verify_password,
)
from app.schemas.auth import (
    GoogleCompleteRegistrationRequest,
    GoogleAuthStartResponse,
    GoogleMobileStartResponse,
    RefreshRequest,
    TokenResponse,
    UserProfile,
)
from app.services.notification_service import ensure_staff_whatsapp_contact, queue_staff_whatsapp_message
from database.schema import (
    AuditLog,
    Department,
    GoogleIdentity,
    GooglePendingRegistration,
    User,
    UserSession,
)

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# OAuth state + nonce helpers
# ---------------------------------------------------------------------------

def _new_state() -> str:
    return secrets.token_urlsafe(32)


def _new_nonce() -> str:
    return secrets.token_urlsafe(32)


def _hash_state(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _is_expired(expires_at: datetime) -> bool:
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return expires_at < datetime.now(timezone.utc)


def _id_token_verification_error(exc: Exception) -> HTTPException:
    message = str(exc).casefold()
    if "audience" in message:
        category = "audience"
        detail = (
            "Google OAuth client ID mismatch. Set GOOGLE_CLIENT_ID to the Web application "
            "client ID that was used to start this sign-in."
        )
    elif "issuer" in message:
        category = "issuer"
        detail = "Google returned an unexpected token issuer. Check that this is a Google Web OAuth client."
    elif any(term in message for term in ("expired", "too early", "issued in the future")):
        category = "clock"
        detail = "Google token time validation failed. Check that the backend computer clock is correct."
    elif "signature" in message or "certificate" in message:
        category = "signature"
        detail = "Google token signature could not be verified. Check backend internet access and retry."
    elif "at_hash" in message:
        category = "at_hash"
        detail = "Google token binding verification failed (at_hash). Please retry sign-in."
    else:
        category = "verification"
        detail = (
            "Google could not verify the ID token. Check the backend Google Web client settings, "
            "server clock, and internet connection."
        )
    logger.warning(
        "Google ID-token verification failed; category=%s error_type=%s detail=%s",
        category,
        type(exc).__name__,
        str(exc)[:200],
    )
    return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail)


# ---------------------------------------------------------------------------
# Start flow
# ---------------------------------------------------------------------------

def build_google_auth_start(
    settings: BackendSettings,
) -> tuple[GoogleAuthStartResponse, str, str]:
    """Build the authorization URL and return state/nonce for server-side storage."""
    state = _new_state()
    nonce = _new_nonce()
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": settings.google_redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "prompt": "select_account",
        "access_type": "offline",
    }
    from urllib.parse import urlencode

    url = f"{GOOGLE_AUTH_URL}?{urlencode(params)}"
    return GoogleAuthStartResponse(authorization_url=url), state, nonce


def store_oauth_state(
    session: Session,
    state: str,
    nonce: str,
    settings: BackendSettings,
    *,
    flow_type: str = "AUTH",
    link_user_id: uuid.UUID | None = None,
) -> None:
    """Persist state+nonce hashes so callback can verify and prevent CSRF/replay."""
    expires = datetime.now(timezone.utc) + timedelta(
        minutes=settings.google_pending_registration_expire_minutes
    )
    row = GooglePendingRegistration(
        id=uuid.uuid4(),
        provider="google",
        provider_subject="__STATE__",  # marker; real subject filled at callback
        provider_email="",
        flow_type=flow_type,
        link_user_id=link_user_id,
        oauth_state_hash=_hash_state(state),
        nonce_hash=_hash_state(nonce),
        token_hash=_hash_state(state),  # reuse as opaque handle
        expires_at=expires,
        consumed_at=None,
    )
    session.add(row)
    session.commit()


def _consume_state(
    session: Session,
    state: str,
) -> GooglePendingRegistration:
    """Verify and consume the callback state; the ID token is checked against the stored nonce hash."""
    state_hash = _hash_state(state)
    row = session.scalar(
        select(GooglePendingRegistration).where(
            GooglePendingRegistration.oauth_state_hash == state_hash,
            GooglePendingRegistration.consumed_at.is_(None),
        )
    )
    if (
        row is None
        or row.provider_subject != "__STATE__"
        or _is_expired(row.expires_at)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired authentication state. Please retry Google sign-in.",
        )
    row.consumed_at = datetime.now(timezone.utc)
    session.commit()
    return row


# ---------------------------------------------------------------------------
# Token exchange + ID token verification
# ---------------------------------------------------------------------------

async def _exchange_code_for_tokens(code: str, settings: BackendSettings) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.post(
                GOOGLE_TOKEN_URL,
                data={
                    "code": code,
                    "client_id": settings.google_client_id,
                    "client_secret": settings.google_client_secret,
                    "redirect_uri": settings.google_redirect_uri,
                    "grant_type": "authorization_code",
                },
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not reach Google's token service. Please retry sign-in.",
        ) from exc
    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token exchange failed.",
        )
    return resp.json()


async def _fetch_google_certs() -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(GOOGLE_CERTS_URL)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not reach Google's signing-key service. Please retry sign-in.",
        ) from exc
    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to fetch Google signing certificates.",
        )
    return resp.json()


def _verify_id_token(
    id_token: str,
    expected_audience: str,
    expected_nonce_hash: str | None,
    certs: dict[str, Any],
) -> dict[str, Any]:
    """Verify Google ID token signature, issuer, audience, expiry, nonce, verified email.

    Uses google.auth if available; falls back to manual JWKS verification so the
    service does not hard-require the dependency at import time.
    """
    try:
        # pyrefly: ignore[missing-import]
        from google.auth.transport import requests as google_requests
        # pyrefly: ignore[missing-import]
        from google.auth.exceptions import GoogleAuthError
        # pyrefly: ignore[missing-import]
        from google.oauth2 import id_token as google_id_token

        try:
            payload = google_id_token.verify_oauth2_token(
                id_token,
                google_requests.Request(),
                expected_audience,
                clock_skew_in_seconds=10,
            )
        except (GoogleAuthError, ValueError) as exc:
            raise _id_token_verification_error(exc) from exc
        issuer = payload.get("iss")
        if issuer not in GOOGLE_ISSUERS:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Google token issuer.")
        nonce = payload.get("nonce")
        if expected_nonce_hash is not None and (
            not isinstance(nonce, str) or not hmac.compare_digest(_hash_state(nonce), expected_nonce_hash)
        ):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid OAuth nonce.")
        if not payload.get("email_verified"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Google email is not verified.",
            )
        if not payload.get("sub"):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Google subject missing.")
        return payload
    except ImportError:
        # Manual path using jose + JWKS
        from jose import JWTError, jwt

        try:
            unverified_header = jwt.get_unverified_header(id_token)
        except JWTError as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Malformed Google ID token.") from exc
        kid = unverified_header.get("kid")
        key = next((k for k in certs.get("keys", []) if k.get("kid") == kid), None)
        if key is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unknown Google signing key.")
        try:
            payload = jwt.decode(
                id_token,
                key,
                algorithms=["RS256"],
                audience=expected_audience,
                issuer=list(GOOGLE_ISSUERS),
                options={
                    "verify_exp": True,
                    "verify_aud": True,
                    "verify_iss": True,
                    "verify_at_hash": False,
                },
            )
        except JWTError as exc:
            raise _id_token_verification_error(exc) from exc
        nonce = payload.get("nonce")
        if expected_nonce_hash is not None and (
            not isinstance(nonce, str) or not hmac.compare_digest(_hash_state(nonce), expected_nonce_hash)
        ):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid OAuth nonce.")
        if not payload.get("email_verified"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Google email is not verified.",
            )
        if not payload.get("sub"):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Google subject missing.")
        return payload


async def authenticate_google_mobile(
    session: Session,
    id_token: str,
    settings: BackendSettings,
) -> TokenResponse:
    """Verify a native Google ID token and authenticate or create a citizen account."""
    if not settings.google_client_id:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Google sign-in is not configured.")

    certs: dict[str, Any] = {}
    try:
        # pyrefly: ignore[missing-import]
        import google.auth  # noqa: F401
    except ImportError:
        certs = await _fetch_google_certs()

    payload = _verify_id_token(id_token, settings.google_client_id, None, certs)
    google_sub = payload["sub"]
    google_email = payload["email"].strip().lower()
    google_name = (payload.get("name") or "").strip()

    identity = session.scalar(
        select(GoogleIdentity).where(
            GoogleIdentity.provider == "google",
            GoogleIdentity.provider_subject == google_sub,
        )
    )
    user = session.get(User, identity.user_id) if identity is not None else None

    if user is None:
        user = session.scalar(select(User).where(User.email == google_email))
        if user is not None:
            if user.role == "ADMIN":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Admin accounts must sign in using email and password.",
                )
            if user.account_status == "PENDING":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your account is pending approval. Please wait for it to be reviewed.",
                )
            if user.account_status != "APPROVED":
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account is not active.")
            session.add(
                GoogleIdentity(
                    user_id=user.id,
                    provider="google",
                    provider_subject=google_sub,
                    provider_email=google_email,
                )
            )
            action_type = "GOOGLE_IDENTITY_LINKED"
            reason = "Verified native Google identity linked to an existing SamadhanSetu account."
        else:
            user = User(
                email=google_email,
                password_hash=hash_password(secrets.token_urlsafe(48)),
                full_name=google_name or google_email,
                role="CITIZEN",
                department_id=None,
                preferred_language="en",
                is_demo_account=False,
            )
            session.add(user)
            session.flush()
            session.add(
                GoogleIdentity(
                    user_id=user.id,
                    provider="google",
                    provider_subject=google_sub,
                    provider_email=google_email,
                )
            )
            action_type = "GOOGLE_ACCOUNT_CREATED"
            reason = "New citizen account created from a verified native Google identity."

        session.add(
            AuditLog(
                actor="SYSTEM",
                actor_user_id=user.id,
                action_type=action_type,
                affected_record=google_email,
                reasoning_summary=reason,
            )
        )
        try:
            session.commit()
        except IntegrityError as exc:
            session.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This Google account is already linked. Please retry sign-in.",
            ) from exc
        session.refresh(user)
    elif user.role == "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin accounts must sign in using email and password.",
        )
    elif user.account_status == "PENDING":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is pending approval. Please wait for it to be reviewed.",
        )
    elif user.account_status != "APPROVED":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account is not active.")

    return _token_response(user, settings, session)


async def start_google_mobile(
    session: Session,
    id_token: str,
    settings: BackendSettings,
) -> GoogleMobileStartResponse:
    """Verify native Google ID token; authenticate existing users or start role-selection registration."""
    if not settings.google_client_id:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Google sign-in is not configured.")

    certs: dict[str, Any] = {}
    try:
        # pyrefly: ignore[missing-import]
        import google.auth  # noqa: F401
    except ImportError:
        certs = await _fetch_google_certs()

    payload = _verify_id_token(id_token, settings.google_client_id, None, certs)
    google_sub = payload["sub"]
    google_email = payload["email"].strip().lower()
    google_name = (payload.get("name") or "").strip()

    identity = session.scalar(
        select(GoogleIdentity).where(
            GoogleIdentity.provider == "google",
            GoogleIdentity.provider_subject == google_sub,
        )
    )
    user = session.get(User, identity.user_id) if identity is not None else None

    if user is None:
        user = session.scalar(select(User).where(User.email == google_email))
        if user is not None:
            if user.role == "ADMIN":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Admin accounts must sign in using email and password.",
                )
            if user.account_status == "PENDING":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Your account is pending approval. Please wait for it to be reviewed.",
                )
            if user.account_status != "APPROVED":
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account is not active.")
            session.add(
                GoogleIdentity(
                    user_id=user.id,
                    provider="google",
                    provider_subject=google_sub,
                    provider_email=google_email,
                )
            )
            session.commit()
            return GoogleMobileStartResponse(status="authenticated", token=_token_response(user, settings, session))

        raw_token = secrets.token_urlsafe(48)
        nonce = _new_nonce()
        state = _new_state()
        pending = GooglePendingRegistration(
            id=uuid.uuid4(),
            provider="google",
            provider_subject=google_sub,
            provider_email=google_email,
            provider_name=google_name,
            provider_email_verified=bool(payload.get("email_verified")),
            flow_type="REGISTRATION",
            oauth_state_hash=_hash_state(state),
            nonce_hash=_hash_state(nonce),
            token_hash=_hash_state(raw_token),
            expires_at=datetime.now(timezone.utc)
            + timedelta(minutes=settings.google_pending_registration_expire_minutes),
            consumed_at=None,
        )
        session.add(pending)
        session.commit()
        return GoogleMobileStartResponse(
            status="registration_required",
            pending_registration_token=raw_token,
            email=google_email,
            full_name=google_name,
        )

    if user.role == "ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin accounts must sign in using email and password.",
        )
    if user.account_status == "PENDING":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is pending approval. Please wait for it to be reviewed.",
        )
    if user.account_status != "APPROVED":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account is not active.")
    return GoogleMobileStartResponse(status="authenticated", token=_token_response(user, settings, session))

def _to_auth_user(user: User) -> AuthenticatedUser:
    return AuthenticatedUser(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        department_id=user.department_id,
        preferred_language=user.preferred_language,
        account_status=user.account_status,
    )


def create_user_session(session: Session, user: User, settings: BackendSettings) -> tuple[str, str]:
    """Create a refresh-token session row; return (access_token, refresh_token)."""
    auth_user = _to_auth_user(user)
    session_id = uuid.uuid4()
    raw_refresh = secrets.token_urlsafe(48)
    refresh_hash = hash_password(raw_refresh)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=settings.refresh_token_expire_days)
    session.add(
        UserSession(
            id=session_id,
            user_id=user.id,
            refresh_token_hash=refresh_hash,
            expires_at=expires_at,
            revoked_at=None,
            last_used_at=now,
        )
    )
    access_token = create_access_token(auth_user, settings, session_id)
    session.commit()
    return access_token, raw_refresh


def _token_response(user: User, settings: BackendSettings, session: Session) -> TokenResponse:
    access_token, refresh_token = create_user_session(session, user, settings)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        token_type="bearer",
        user=UserProfile(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            role=user.role,  # type: ignore[arg-type]
            department_id=user.department_id,
            preferred_language=user.preferred_language,
            account_status=user.account_status,  # type: ignore[arg-type]
            gender=getattr(user, "gender", None),
            phone_number=user.phone_number,
            email_notifications_enabled=user.email_notifications_enabled,
        ),
    )


# ---------------------------------------------------------------------------
# Callback handling
# ---------------------------------------------------------------------------

async def handle_google_callback(
    session: Session,
    code: str,
    state: str,
    settings: BackendSettings,
) -> dict[str, Any]:
    """Exchange code, verify ID token, then route to existing user / pending registration / linking."""
    oauth_state = _consume_state(session, state)
    tokens = await _exchange_code_for_tokens(code, settings)
    id_token = tokens.get("id_token")
    if not id_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Google did not return an ID token.")

    certs: dict[str, Any] = {}
    try:
        # pyrefly: ignore[missing-import]
        import google.auth  # noqa: F401
    except ImportError:
        certs = await _fetch_google_certs()

    payload = _verify_id_token(
        id_token,
        settings.google_client_id,
        oauth_state.nonce_hash,
        certs,
    )
    google_sub = payload["sub"]
    google_email = payload["email"].lower()
    google_name = payload.get("name", "")
    google_email_verified = bool(payload.get("email_verified"))

    if oauth_state.flow_type == "LINK":
        if not google_email_verified or oauth_state.link_user_id is None:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Google email is not verified.")
        user = session.get(User, oauth_state.link_user_id)
        if user is None or user.account_status != "APPROVED":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is not active.")
        if user.role == "ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Admin accounts cannot link Google sign-in.",
            )
        if user.email.casefold() != google_email.casefold():
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="The verified Google email must match your SamadhanSetu account email.",
            )

        identity = session.scalar(
            select(GoogleIdentity).where(
                GoogleIdentity.provider == "google",
                GoogleIdentity.provider_subject == google_sub,
            )
        )
        if identity is not None and identity.user_id != user.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This Google account is already linked to another SamadhanSetu account.",
            )
        existing_identity = session.scalar(
            select(GoogleIdentity).where(
                GoogleIdentity.provider == "google",
                GoogleIdentity.user_id == user.id,
            )
        )
        if existing_identity is not None and existing_identity.provider_subject != google_sub:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A different Google account is already linked to this account.",
            )
        if identity is None:
            session.add(
                GoogleIdentity(
                    user_id=user.id,
                    provider="google",
                    provider_subject=google_sub,
                    provider_email=google_email,
                )
            )
            session.add(
                AuditLog(
                    actor="SYSTEM",
                    actor_user_id=user.id,
                    action_type="GOOGLE_IDENTITY_LINKED",
                    affected_record=user.email,
                    reasoning_summary="Authenticated user linked a verified Google identity.",
                )
            )
        try:
            session.commit()
        except IntegrityError as exc:
            session.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This Google account or SamadhanSetu account already has a linked identity.",
            ) from exc
        return {
            "status": "google_linked",
            "email": google_email,
        }

    # Case A: existing Google identity
    identity = session.scalar(
        select(GoogleIdentity).where(
            GoogleIdentity.provider == "google",
            GoogleIdentity.provider_subject == google_sub,
        )
    )
    if identity is not None:
        user = session.get(User, identity.user_id)
        if user is None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Linked account no longer exists.")
        if user.role == "ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Admin accounts must sign in using email and password.",
            )
        if user.account_status == "PENDING":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account is pending approval.",
            )
        if user.account_status != "APPROVED":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account is not active.")
        identity.updated_at = datetime.now(timezone.utc)
        session.commit()
        return {
            "status": "authenticated",
            "token": _token_response(user, settings, session),
        }

    # Case C: existing email/password user (no linked Google identity) -> auto-link and sign in
    existing_email_user = session.scalar(select(User).where(User.email == google_email))
    if existing_email_user is not None:
        if existing_email_user.role == "ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Admin accounts must sign in using email and password.",
            )
        if existing_email_user.account_status == "PENDING":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account is pending approval. Please wait for it to be reviewed.",
            )
        if existing_email_user.account_status != "APPROVED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This account is not active. Please contact support.",
            )
        # Auto-link: attach the Google identity to the existing account and sign in.
        session.add(
            GoogleIdentity(
                id=uuid.uuid4(),
                user_id=existing_email_user.id,
                provider="google",
                provider_subject=google_sub,
                provider_email=google_email,
                created_at=datetime.now(timezone.utc),
                updated_at=datetime.now(timezone.utc),
            )
        )
        session.add(
            AuditLog(
                actor="SYSTEM",
                actor_user_id=existing_email_user.id,
                action_type="GOOGLE_IDENTITY_LINKED",
                affected_record=existing_email_user.email,
                reasoning_summary=(
                    "Google identity auto-linked on first Google sign-in for existing email/password account."
                ),
            )
        )
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
        return {
            "status": "authenticated",
            "token": _token_response(existing_email_user, settings, session),
        }

    # Case B: first-time Google user -> create pending registration transaction
    raw_token = secrets.token_urlsafe(48)
    pending = GooglePendingRegistration(
        id=uuid.uuid4(),
        provider="google",
        provider_subject=google_sub,
        provider_email=google_email,
        provider_name=google_name,
        provider_email_verified=google_email_verified,
        flow_type="REGISTRATION",
        oauth_state_hash=_hash_state(state),
        nonce_hash=oauth_state.nonce_hash,
        token_hash=_hash_state(raw_token),
        expires_at=datetime.now(timezone.utc)
        + timedelta(minutes=settings.google_pending_registration_expire_minutes),
        consumed_at=None,
    )
    session.add(pending)
    session.commit()
    return {
        "status": "registration_required",
        "pending_registration_token": raw_token,
        "email": google_email,
        "full_name": google_name,
    }


# ---------------------------------------------------------------------------
# Complete registration
# ---------------------------------------------------------------------------

def complete_google_registration(
    session: Session,
    req: GoogleCompleteRegistrationRequest,
    settings: BackendSettings,
) -> TokenResponse:
    """Create the user + Google identity + session after profile completion."""
    token_hash = _hash_state(req.pending_registration_token)
    pending = session.scalar(
        select(GooglePendingRegistration).where(
            GooglePendingRegistration.token_hash == token_hash,
            GooglePendingRegistration.consumed_at.is_(None),
        )
    )
    now = datetime.now(timezone.utc)
    if pending is None or _is_expired(pending.expires_at):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Registration session expired. Please start Google sign-in again.",
        )
    if not pending.provider_email_verified:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Google email is not verified.")

    email = pending.provider_email.lower()
    if session.scalar(select(User.id).where(User.email == email)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered.")
    # Admin can NEVER be created via Google OAuth (strictly enforced by schema & server).
    selected_role = req.role
    dept_id: str | None = None
    account_status = "APPROVED"

    if selected_role in ("DEPARTMENT", "OFFICER"):
        clean_dept = (req.department_id or "").strip().upper()
        if not clean_dept or session.get(Department, clean_dept) is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please select a valid department.",
            )
        dept_id = clean_dept
        account_status = "PENDING"

    user = User(
        email=email,
        password_hash=hash_password(req.password),
        full_name=req.full_name.strip(),
        phone_number=req.phone_number,
        email_notifications_enabled=req.email_notifications_enabled,
        designation=req.designation,
        employee_id=req.employee_id,
        role=selected_role,
        department_id=dept_id,
        preferred_language=req.preferred_language,
        account_status=account_status,
        is_demo_account=False,
        gender=req.gender if selected_role == "CITIZEN" else None,
    )
    session.add(user)
    session.flush()

    session.add(
        GoogleIdentity(
            id=uuid.uuid4(),
            user_id=user.id,
            provider="google",
            provider_subject=pending.provider_subject,
            provider_email=email,
            created_at=now,
            updated_at=now,
        )
    )
    session.add(
        AuditLog(
            actor="SYSTEM",
            actor_user_id=user.id,
            action_type="GOOGLE_IDENTITY_LINKED",
            affected_record=email,
            reasoning_summary=(
                f"First-time Google registration completed as {selected_role} "
                f"(status={account_status}, department={dept_id or 'none'})."
            ),
        )
    )
    pending.consumed_at = now
    if selected_role in ("DEPARTMENT", "OFFICER") and dept_id:
        dept = session.get(Department, dept_id)
        dept_name = dept.department_name if dept else dept_id
        role_label = "Officer" if selected_role == "OFFICER" else "Department Head"
        ensure_staff_whatsapp_contact(session, user)
        queue_staff_whatsapp_message(
            session,
            user=user,
            event_key=f"official-registered:{user.id}",
            text=(
                f"Hi {role_label} {user.full_name},\n\n"
                f"Your SamadhanSetu registration for {dept_name} ({dept_id}) has been received "
                "and is pending approval.\n"
                "Once approved by Admin/Department, you will receive live complaint assignments on this WhatsApp number."
            ),
        )
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This Google identity is already linked to another account.",
        ) from exc
    session.refresh(user)
    if account_status != "APPROVED":
        approval_msg = (
            "Department access request submitted. An Admin must approve your account before login."
            if selected_role == "DEPARTMENT"
            else "Officer access request submitted. Your Department must approve your account before login."
        )
        return TokenResponse(
            access_token="",
            refresh_token=None,
            user=UserProfile(
                id=user.id,
                email=user.email,
                full_name=user.full_name,
                role=user.role,  # type: ignore[arg-type]
                department_id=user.department_id,
                preferred_language=user.preferred_language,
                account_status=user.account_status,  # type: ignore[arg-type]
                gender=user.gender,
                phone_number=user.phone_number,
                email_notifications_enabled=user.email_notifications_enabled,
            ),
            pending_approval=True,
            message=approval_msg,
        )
    return _token_response(user, settings, session)


# ---------------------------------------------------------------------------
# Refresh + logout
# ---------------------------------------------------------------------------

def refresh_session(
    session: Session,
    req: RefreshRequest,
    settings: BackendSettings,
) -> TokenResponse:
    """Rotate refresh token: revoke old session row, issue new access+refresh."""
    now = datetime.now(timezone.utc)
    candidates = session.scalars(
        select(UserSession).where(
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    ).all()
    matched: UserSession | None = None
    for row in candidates:
        if verify_password(req.refresh_token, row.refresh_token_hash):
            matched = row
            break
    if matched is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired refresh token.")

    user = session.get(User, matched.user_id)
    if user is None or user.account_status != "APPROVED":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account is not active.")

    matched.revoked_at = now
    matched.last_used_at = now
    session.commit()
    return _token_response(user, settings, session)


def logout_session(
    session: Session,
    req: RefreshRequest,
) -> None:
    """Revoke the session matching the supplied refresh token."""
    now = datetime.now(timezone.utc)
    candidates = session.scalars(
        select(UserSession).where(UserSession.revoked_at.is_(None))
    ).all()
    for row in candidates:
        if verify_password(req.refresh_token, row.refresh_token_hash):
            row.revoked_at = now
            session.commit()
            return
    # Idempotent: logging out an already-revoked/unknown token is not an error.