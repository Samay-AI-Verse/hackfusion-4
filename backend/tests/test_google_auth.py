from __future__ import annotations

from hashlib import sha256
from urllib.parse import parse_qs, urlsplit

from app.core.config import BackendSettings, get_settings
from app.services import google_auth_service


def _google_settings() -> BackendSettings:
    return BackendSettings(
        app_env="development",
        sync_database_url="sqlite:///:memory:",
        google_client_id="test-google-client",
        google_client_secret="test-google-secret",
        google_redirect_uri="http://localhost:8000/api/v1/auth/google/callback",
        google_frontend_redirect_uri="http://localhost:3000/login",
    )


def test_google_oauth_first_registration_flow(client, db_session_factory, monkeypatch) -> None:
    settings = _google_settings()
    client.app.dependency_overrides[get_settings] = lambda: settings

    start_response = client.get("/api/v1/auth/google/start")
    assert start_response.status_code == 200
    authorization_url = start_response.json()["authorization_url"]
    authorization_params = parse_qs(urlsplit(authorization_url).query)
    state = authorization_params["state"][0]
    nonce = authorization_params["nonce"][0]
    assert authorization_params["client_id"] == [settings.google_client_id]
    assert "state" not in start_response.json()

    async def exchange_code(code: str, _settings: BackendSettings) -> dict[str, str]:
        assert code == "test-authorization-code"
        return {"id_token": "mock-google-id-token"}

    def verify_id_token(
        _id_token: str,
        _audience: str,
        expected_nonce_hash: str,
        _certs: dict,
    ) -> dict[str, str | bool]:
        assert expected_nonce_hash == sha256(nonce.encode("utf-8")).hexdigest()
        return {
            "sub": "google-subject-123",
            "email": "new.citizen@example.com",
            "email_verified": True,
            "name": "New Citizen",
        }

    monkeypatch.setattr(google_auth_service, "_exchange_code_for_tokens", exchange_code)
    monkeypatch.setattr(google_auth_service, "_verify_id_token", verify_id_token)

    callback = client.get(
        "/api/v1/auth/google/callback",
        params={"code": "test-authorization-code", "state": state},
        follow_redirects=False,
    )
    assert callback.status_code == 303
    callback_data = parse_qs(urlsplit(callback.headers["location"]).fragment)
    assert callback_data["google_email"] == ["new.citizen@example.com"]
    assert callback_data["google_name"] == ["New Citizen"]
    pending_token = callback_data["google_pending_registration_token"][0]

    registration = client.post(
        "/api/v1/auth/google/complete-registration",
        json={
            "pending_registration_token": pending_token,
            "full_name": "New Citizen",
            "gender": "Prefer not to say",
            "phone_number": "9876543210",
            "preferred_language": "mr",
            "password": "StrongPassword#123",
            "confirm_password": "StrongPassword#123",
        },
    )
    assert registration.status_code == 200
    registered_user = registration.json()["user"]
    assert registered_user["role"] == "CITIZEN"
    assert registered_user["email"] == "new.citizen@example.com"
    assert registered_user["gender"] == "Prefer not to say"
    assert registration.json()["refresh_token"]

    replay = client.post(
        "/api/v1/auth/google/complete-registration",
        json={
            "pending_registration_token": pending_token,
            "full_name": "New Citizen",
            "phone_number": "9876543210",
            "password": "StrongPassword#123",
            "confirm_password": "StrongPassword#123",
        },
    )
    assert replay.status_code == 400

    with db_session_factory() as session:
        assert session.query(google_auth_service.GoogleIdentity).count() == 1


def _start_and_callback_google(client, monkeypatch, email: str, sub: str, name: str = "Test User") -> tuple[str, dict]:
    settings = _google_settings()
    client.app.dependency_overrides[get_settings] = lambda: settings

    start_response = client.get("/api/v1/auth/google/start")
    assert start_response.status_code == 200
    params = parse_qs(urlsplit(start_response.json()["authorization_url"]).query)
    state = params["state"][0]
    nonce = params["nonce"][0]

    async def exchange_code(_code: str, _settings: BackendSettings) -> dict[str, str]:
        return {"id_token": "mock-google-id-token"}

    def verify_id_token(_id_token: str, _audience: str, expected_nonce_hash: str, _certs: dict):
        assert expected_nonce_hash == sha256(nonce.encode("utf-8")).hexdigest()
        return {"sub": sub, "email": email, "email_verified": True, "name": name}

    monkeypatch.setattr(google_auth_service, "_exchange_code_for_tokens", exchange_code)
    monkeypatch.setattr(google_auth_service, "_verify_id_token", verify_id_token)

    callback = client.get(
        "/api/v1/auth/google/callback",
        params={"code": "mock-code", "state": state},
        follow_redirects=False,
    )
    assert callback.status_code == 303
    return callback.headers["location"], parse_qs(urlsplit(callback.headers["location"]).fragment)


def test_google_official_pending_then_switch_to_citizen(client, db_session_factory, monkeypatch) -> None:
    from database.schema import Department

    with db_session_factory() as session:
        if session.get(Department, "D001") is None:
            session.add(
                Department(
                    department_id="D001",
                    scope_id="district_nanded_demo",
                    department_name="Public Works Department",
                    department_type="FIELD",
                    contact_email_demo="pwd@demo.invalid",
                    contact_channel="portal",
                )
            )
            session.commit()

    _, frag = _start_and_callback_google(
        client, monkeypatch, email="officer.applicant@example.com", sub="sub-off-1", name="Officer Applicant"
    )
    pending_token = frag["google_pending_registration_token"][0]

    reg = client.post(
        "/api/v1/auth/google/complete-registration",
        json={
            "pending_registration_token": pending_token,
            "full_name": "Officer Applicant",
            "role": "OFFICER",
            "department_id": "D001",
            "phone_number": "+91 9811122233",
            "preferred_language": "en",
            "password": "StrongPassword#123",
            "confirm_password": "StrongPassword#123",
        },
    )
    assert reg.status_code == 200
    body = reg.json()
    assert body["pending_approval"] is True
    assert body["access_token"] == ""
    assert body["user"]["role"] == "OFFICER"
    assert body["user"]["account_status"] == "PENDING"

    # Cannot sign in while PENDING
    blocked = client.post(
        "/api/v1/auth/login",
        json={"email": "officer.applicant@example.com", "password": "StrongPassword#123"},
    )
    assert blocked.status_code == 403
    assert "pending approval" in blocked.json()["detail"].lower()

    # Shared, unverified phone numbers are allowed and normalized consistently.
    shared_phone = client.post(
        "/api/v1/auth/register-official",
        json={
            "email": "another.applicant@example.com",
            "password": "StrongPassword#123",
            "full_name": "Another Applicant",
            "phone_number": "98111-22233",
            "role": "OFFICER",
            "department_id": "D001",
        },
    )
    assert shared_phone.status_code == 201
    from database.schema import User

    with db_session_factory() as session:
        another_user = session.query(User).filter_by(email="another.applicant@example.com").one()
        assert another_user.phone_number == "9811122233"

    # Applicant switches back to Citizen and logs in immediately
    switched = client.post(
        "/api/v1/auth/switch-to-citizen",
        json={"email": "officer.applicant@example.com", "password": "StrongPassword#123"},
    )
    assert switched.status_code == 200
    sw_body = switched.json()
    assert sw_body["user"]["role"] == "CITIZEN"
    assert sw_body["user"]["account_status"] == "APPROVED"
    assert sw_body["access_token"]

    # APPROVED Citizen cannot call switch-to-citizen again
    denied = client.post(
        "/api/v1/auth/switch-to-citizen",
        json={"email": "officer.applicant@example.com", "password": "StrongPassword#123"},
    )
    assert denied.status_code == 403

    # Citizen can submit official upgrade request -> returns PENDING
    upgrade = client.post(
        "/api/v1/auth/request-official-upgrade",
        json={"role": "DEPARTMENT", "department_id": "D001"},
        headers={"Authorization": f"Bearer {sw_body['access_token']}"},
    )
    assert upgrade.status_code == 200
    assert upgrade.json()["user"]["role"] == "DEPARTMENT"
    assert upgrade.json()["user"]["account_status"] == "PENDING"


def test_admin_blocked_from_google_login(client, db_session_factory, monkeypatch) -> None:
    from app.core.security import hash_password
    from database.schema import User

    with db_session_factory() as session:
        admin = User(
            email="admin.secure@example.com",
            password_hash=hash_password("AdminSecret#2026"),
            full_name="Secure Admin",
            role="ADMIN",
            department_id=None,
            preferred_language="en",
            account_status="APPROVED",
            is_demo_account=False,
        )
        session.add(admin)
        session.flush()
        session.add(
            google_auth_service.GoogleIdentity(
                provider="google",
                provider_subject="sub-admin-blocked",
                provider_email="admin.secure@example.com",
                user_id=admin.id,
            )
        )
        session.commit()

    _, frag = _start_and_callback_google(
        client, monkeypatch, email="admin.secure@example.com", sub="sub-admin-blocked", name="Secure Admin"
    )
    assert "google_error" in frag
    assert "email and password" in frag["google_error"][0].lower()
