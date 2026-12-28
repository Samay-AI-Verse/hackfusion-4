"""Authentication service separating standard credential auth from gated demo-login."""

from __future__ import annotations

import uuid

from datetime import datetime, timezone
from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.core.security import (
    AuthenticatedUser,
    hash_password,
    verify_password,
)
from app.schemas.auth import (
    AccessDecisionRequest,
    CreateOfficerRequest,
    DepartmentOption,
    LoginRequest,
    OfficialAccountItem,
    OfficerRosterItem,
    OfficialRegisterRequest,
    OfficialRegistrationResponse,
    OfficialUpgradeRequest,
    RegisterRequest,
    SwitchToCitizenRequest,
    TokenResponse,
    UserProfile,
)
from app.services.notification_service import ensure_staff_whatsapp_contact, queue_staff_whatsapp_message
from database.schema import AuditLog, Department, Grievance, User, UserSession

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


def _to_token_response(
    user: User,
    settings: BackendSettings,
    session: Session,
) -> TokenResponse:
    """Build a token response with a revocable refresh-token session."""
    from app.services.google_auth_service import create_user_session

    access_token, refresh_token = create_user_session(session, user, settings)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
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


def register_citizen(session: Session, req: RegisterRequest, settings: BackendSettings) -> TokenResponse:
    email = str(req.email).strip().lower()
    existing = session.scalar(select(User).where(User.email == email))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    user = User(
        email=email,
        password_hash=hash_password(req.password),
        full_name=req.full_name.strip(),
        phone_number=req.phone_number,
        email_notifications_enabled=req.email_notifications_enabled,
        role="CITIZEN",
        department_id=None,
        preferred_language=req.preferred_language,
        is_demo_account=False,
    )
    session.add(user)
    session.commit()
    session.refresh(user)
    return _to_token_response(user, settings, session)


def list_registration_departments(session: Session) -> list[DepartmentOption]:
    return [
        DepartmentOption(department_id=department_id, department_name=department_name)
        for department_id, department_name in session.execute(
            select(Department.department_id, Department.department_name).order_by(Department.department_name)
        ).all()
    ]


def register_official(session: Session, req: OfficialRegisterRequest) -> OfficialRegistrationResponse:
    email = str(req.email).strip().lower()
    if session.scalar(select(User.id).where(User.email == email)) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    department = session.get(Department, req.department_id.strip().upper())
    if department is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected department was not found.")

    user = User(
        email=email,
        password_hash=hash_password(req.password),
        full_name=req.full_name.strip(),
        phone_number=req.phone_number,
        email_notifications_enabled=req.email_notifications_enabled,
        designation=req.designation,
        employee_id=req.employee_id,
        role=req.role,
        department_id=department.department_id,
        preferred_language="en",
        account_status="PENDING",
        is_demo_account=False,
    )
    session.add(user)
    session.flush()
    session.add(
        AuditLog(
            actor="SYSTEM",
            actor_user_id=user.id,
            action_type="OFFICIAL_ACCESS_REQUESTED",
            affected_record=user.email,
            reasoning_summary=(
                f"{user.role} access requested for department {department.department_id}; awaiting approval."
            ),
        )
    )
    ensure_staff_whatsapp_contact(session, user)
    role_label = "Officer" if user.role == "OFFICER" else "Department Head"
    queue_staff_whatsapp_message(
        session,
        user=user,
        event_key=f"official-registered:{user.id}",
        text=(
            f"Hi {role_label} {user.full_name},\n\n"
            f"Your SamadhanSetu registration for {department.department_name} ({department.department_id}) "
            "has been received and is pending approval.\n"
            "Once approved by Admin/Department, you will receive live complaint assignments on this WhatsApp number."
        ),
    )
    session.commit()
    session.refresh(user)
    return OfficialRegistrationResponse(
        message="Registration received. Your dashboard will unlock after approval.",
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


def list_pending_department_accounts(session: Session) -> list[OfficialAccountItem]:
    rows = session.execute(
        select(User, Department.department_name)
        .join(Department, User.department_id == Department.department_id)
        .where(User.role == "DEPARTMENT", User.account_status == "PENDING")
        .order_by(User.created_at.asc())
    ).all()
    return [_account_item(user, department_name) for user, department_name in rows]


def list_pending_officers(session: Session, department_id: str | None = None) -> list[OfficialAccountItem]:
    stmt = (
        select(User, Department.department_name)
        .join(Department, User.department_id == Department.department_id)
        .where(
            User.role == "OFFICER",
            User.account_status == "PENDING",
        )
    )
    if department_id:
        stmt = stmt.where(User.department_id == department_id)
    rows = session.execute(stmt.order_by(User.created_at.asc())).all()
    return [_account_item(user, department_name) for user, department_name in rows]


def list_department_officers(session: Session, department_id: str | None = None) -> list[OfficerRosterItem]:
    stmt = (
        select(User, Department.department_name)
        .join(Department, User.department_id == Department.department_id)
        .where(
            User.role == "OFFICER",
            User.account_status == "APPROVED",
        )
    )
    if department_id:
        stmt = stmt.where(User.department_id == department_id)
    rows = session.execute(stmt.order_by(User.department_id.asc(), User.full_name.asc())).all()

    officer_ids = [user.id for user, _ in rows]
    counts_by_officer: dict[uuid.UUID, list[int]] = {}
    if officer_ids:
        agg_rows = session.execute(
            select(Grievance.assigned_officer_id, Grievance.status, func.count(Grievance.id))
            .where(Grievance.assigned_officer_id.in_(officer_ids))
            .group_by(Grievance.assigned_officer_id, Grievance.status)
        ).all()
        for off_id, grv_status, cnt in agg_rows:
            if off_id is None:
                continue
            bucket = counts_by_officer.setdefault(off_id, [0, 0])  # [active, resolved]
            if grv_status in ("Resolved", "Closed"):
                bucket[1] += int(cnt)
            else:
                bucket[0] += int(cnt)

    roster: list[OfficerRosterItem] = []
    for user, department_name in rows:
        active_cases, resolved_cases = counts_by_officer.get(user.id, [0, 0])
        roster.append(
            OfficerRosterItem(
                **_account_item(user, department_name).model_dump(),
                active_cases=active_cases,
                resolved_cases=resolved_cases,
            )
        )
    return roster


def _account_item(user: User, department_name: str) -> OfficialAccountItem:
    return OfficialAccountItem(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        phone_number=user.phone_number,
        designation=user.designation,
        employee_id=user.employee_id,
        role=user.role,  # type: ignore[arg-type]
        department_id=user.department_id or "",
        department_name=department_name,
        account_status=user.account_status,  # type: ignore[arg-type]
        created_at=user.created_at,
    )


def decide_department_account(
    session: Session,
    account_id: uuid.UUID,
    req: AccessDecisionRequest,
    actor: AuthenticatedUser,
) -> OfficialAccountItem:
    account = session.get(User, account_id)
    if account is None or account.role != "DEPARTMENT":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Department request not found.")
    _set_account_decision(session, account, req, actor)
    department = session.get(Department, account.department_id)
    if department is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Request department no longer exists.")
    if req.decision == "APPROVE":
        ensure_staff_whatsapp_contact(session, account)
        queue_staff_whatsapp_message(
            session,
            user=account,
            event_key=f"official-approved:{account.id}",
            text=(
                f"Hi {account.full_name},\n\n"
                f"Your SamadhanSetu Department account for {department.department_name} ({department.department_id}) "
                "is APPROVED! You can now sign in to the department dashboard and manage officers & complaints."
            ),
        )
    session.commit()
    session.refresh(account)
    return _account_item(account, department.department_name)


def decide_officer_account(
    session: Session,
    account_id: uuid.UUID,
    req: AccessDecisionRequest,
    actor: AuthenticatedUser,
) -> OfficialAccountItem:
    account = session.get(User, account_id)
    if account is None or account.role != "OFFICER":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Officer request not found.")
    if actor.role != "ADMIN" and account.department_id != actor.department_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot approve officers from another department.")
    _set_account_decision(session, account, req, actor)
    department = session.get(Department, account.department_id)
    if department is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Request department no longer exists.")
    if req.decision == "APPROVE":
        ensure_staff_whatsapp_contact(session, account)
        queue_staff_whatsapp_message(
            session,
            user=account,
            event_key=f"official-approved:{account.id}",
            text=(
                f"Hi Officer {account.full_name},\n\n"
                f"Your SamadhanSetu Officer account for {department.department_name} ({department.department_id}) "
                "is APPROVED! Open the SamadhanSetu mobile app to view your department complaints and live alerts."
            ),
        )
    session.commit()
    session.refresh(account)
    return _account_item(account, department.department_name)


def create_approved_officer(
    session: Session,
    req: CreateOfficerRequest,
    actor: AuthenticatedUser,
) -> OfficerRosterItem:
    """Directly add an APPROVED field officer from Department or Admin dashboard with WhatsApp opt-in."""
    if actor.role == "DEPARTMENT":
        target_dept_id = (actor.department_id or "").strip().upper()
    else:
        target_dept_id = (req.department_id or actor.department_id or "").strip().upper()
    if not target_dept_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Department ID is required to add an officer.",
        )
    department = session.get(Department, target_dept_id)
    if department is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected department was not found.")

    email = str(req.email).strip().lower()
    if session.scalar(select(User).where(User.email == email)) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    officer = User(
        email=email,
        password_hash=hash_password(req.password),
        full_name=req.full_name.strip(),
        phone_number=req.phone_number,
        designation=req.designation,
        employee_id=req.employee_id,
        role="OFFICER",
        department_id=department.department_id,
        preferred_language="en",
        account_status="APPROVED",
        is_demo_account=False,
        email_notifications_enabled=True,
    )
    session.add(officer)
    session.flush()

    ensure_staff_whatsapp_contact(session, officer)
    queue_staff_whatsapp_message(
        session,
        user=officer,
        event_key=f"officer-added:{officer.id}",
        text=(
            f"Hi Officer {officer.full_name},\n\n"
            f"Your SamadhanSetu Officer account for {department.department_name} ({department.department_id}) "
            "has been created and activated! You will receive WhatsApp assignment alerts here whenever a "
            "complaint is auto-assigned to you."
        ),
    )
    session.add(
        AuditLog(
            actor="HUMAN_ADMIN" if actor.role == "ADMIN" else "DEPARTMENT",
            actor_user_id=actor.id,
            action_type="OFFICER_CREATED_DIRECTLY",
            affected_record=officer.email,
            reasoning_summary=(
                f"{actor.email} added approved officer {officer.full_name} to department {department.department_id} "
                f"(WhatsApp alert queued for +91 {officer.phone_number})."
            ),
        )
    )
    session.commit()
    session.refresh(officer)
    return OfficerRosterItem(
        **_account_item(officer, department.department_name).model_dump(),
        active_cases=0,
        resolved_cases=0,
    )


def _set_account_decision(
    session: Session,
    account: User,
    req: AccessDecisionRequest,
    actor: AuthenticatedUser,
) -> None:
    if account.account_status != "PENDING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This access request has already been reviewed.",
        )
    account.account_status = "APPROVED" if req.decision == "APPROVE" else "REJECTED"
    session.add(
        AuditLog(
            actor="HUMAN_ADMIN" if actor.role == "ADMIN" else "DEPARTMENT",
            actor_user_id=actor.id,
            action_type=f"{account.role}_ACCESS_{req.decision}D",
            affected_record=account.email,
            reasoning_summary=(
                f"{actor.email} {req.decision.lower()}d {account.role.lower()} access "
                f"for department {account.department_id}."
            ),
        )
    )


def switch_pending_official_to_citizen(
    session: Session,
    req: SwitchToCitizenRequest,
    settings: BackendSettings,
) -> TokenResponse:
    """Allow a PENDING or REJECTED Department/Officer applicant to revert to Citizen access."""
    user = session.scalar(select(User).where(User.email == req.email.lower()))
    if user is None or not verify_password(req.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if user.role not in ("DEPARTMENT", "OFFICER") or user.account_status not in ("PENDING", "REJECTED"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only pending or rejected Department/Officer requests can switch to Citizen.",
        )
    previous_role = user.role
    previous_dept = user.department_id
    user.role = "CITIZEN"
    user.department_id = None
    user.designation = None
    user.employee_id = None
    user.account_status = "APPROVED"
    session.add(
        AuditLog(
            actor="SYSTEM",
            actor_user_id=user.id,
            action_type="OFFICIAL_REQUEST_CANCELLED_TO_CITIZEN",
            affected_record=user.email,
            reasoning_summary=(
                f"Applicant reverted from {previous_role} (dept={previous_dept or 'none'}) to APPROVED CITIZEN."
            ),
        )
    )
    session.commit()
    session.refresh(user)
    return _to_token_response(user, settings, session)


def request_official_upgrade(
    session: Session,
    actor: AuthenticatedUser,
    req: OfficialUpgradeRequest,
) -> OfficialRegistrationResponse:
    """Allow an authenticated CITIZEN to request upgrade to DEPARTMENT or OFFICER (PENDING approval)."""
    if actor.role != "CITIZEN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Citizen accounts can submit an official role upgrade request.",
        )
    user = session.get(User, actor.id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    dept_id = req.department_id.strip().upper()
    department = session.get(Department, dept_id)
    if department is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Selected department was not found.")

    user.role = req.role
    user.department_id = department.department_id
    user.designation = req.designation
    user.employee_id = req.employee_id
    user.account_status = "PENDING"
    now = datetime.now(timezone.utc)
    for row in session.scalars(
        select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
    ).all():
        row.revoked_at = now
    session.add(
        AuditLog(
            actor="SYSTEM",
            actor_user_id=user.id,
            action_type="OFFICIAL_ACCESS_REQUESTED",
            affected_record=user.email,
            reasoning_summary=(
                f"Citizen requested upgrade to {req.role} for department {department.department_id}; awaiting approval."
            ),
        )
    )
    session.commit()
    session.refresh(user)
    return OfficialRegistrationResponse(
        message=(
            "Upgrade request submitted. An Admin must approve your Department account before login."
            if req.role == "DEPARTMENT"
            else "Upgrade request submitted. Your Department must approve your Officer account before login."
        ),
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


def authenticate_with_password(session: Session, req: LoginRequest, settings: BackendSettings) -> TokenResponse:
    user = session.scalar(select(User).where(User.email == req.email.lower()))
    if user is None or not verify_password(req.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if user.account_status == "PENDING":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is pending approval. You will be able to sign in after it is approved.",
        )
    if user.account_status != "APPROVED":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account has been rejected or disabled.")
    return _to_token_response(user, settings, session)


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
    return _to_token_response(user, settings, session)