from __future__ import annotations

from hashlib import sha256
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit

from app.core.config import get_settings
from app.services import password_reset_service
from database.schema import PasswordResetToken, User, UserSession


def _register_user(client) -> dict:
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "password.reset@example.com",
            "password": "OriginalPassword#123",
            "full_name": "Password Reset",
            "preferred_language": "en",
        },
    )
    assert response.status_code == 201
    return response.json()


def test_password_reset_is_single_use_revokes_sessions_and_hides_account_existence(
    client, db_session_factory, test_settings, monkeypatch
) -> None:
    test_settings.smtp_host = "smtp.example.test"
    test_settings.smtp_from_email = "noreply@example.test"
    user_session = _register_user(client)
    delivered: list[tuple[str, str]] = []
    monkeypatch.setattr(
        password_reset_service,
        "_send_reset_email",
        lambda _settings, recipient, url: delivered.append((recipient, url)),
    )
    client.app.dependency_overrides[get_settings] = lambda: test_settings

    requested = client.post(
        "/api/v1/auth/password/forgot",
        json={"email": "password.reset@example.com"},
    )
    assert requested.status_code == 200
    assert requested.json()["message"] == password_reset_service.GENERIC_RESET_MESSAGE
    assert len(delivered) == 1

    unknown = client.post(
        "/api/v1/auth/password/forgot",
        json={"email": "unknown@example.com"},
    )
    assert unknown.status_code == requested.status_code
    assert unknown.json() == requested.json()
    assert len(delivered) == 1

    raw_token = parse_qs(urlsplit(delivered[0][1]).fragment)["token"][0]
    with db_session_factory() as session:
        stored_token = session.query(PasswordResetToken).one()
        assert stored_token.token_hash == sha256(raw_token.encode("utf-8")).hexdigest()
        assert raw_token not in stored_token.token_hash
        registered_user = session.query(User).filter_by(email="password.reset@example.com").one()
        assert session.query(UserSession).filter_by(user_id=registered_user.id).count() == 1

    reset = client.post(
        "/api/v1/auth/password/reset",
        json={
            "token": raw_token,
            "password": "UpdatedPassword#123",
            "confirm_password": "UpdatedPassword#123",
        },
    )
    assert reset.status_code == 200
    assert client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {user_session['access_token']}"},
    ).status_code == 401
    assert client.post(
        "/api/v1/auth/password/reset",
        json={
            "token": raw_token,
            "password": "UpdatedPassword#123",
            "confirm_password": "UpdatedPassword#123",
        },
    ).status_code == 400
    assert client.post(
        "/api/v1/auth/login",
        json={"email": "password.reset@example.com", "password": "OriginalPassword#123"},
    ).status_code == 401
    assert client.post(
        "/api/v1/auth/login",
        json={"email": "password.reset@example.com", "password": "UpdatedPassword#123"},
    ).status_code == 200
    assert client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": user_session["refresh_token"]},
    ).status_code == 401

    with db_session_factory() as session:
        user = session.query(User).filter_by(email="password.reset@example.com").one()
        sessions = session.query(UserSession).filter_by(user_id=user.id).all()
        assert len(sessions) == 2
        assert sum(user_session.revoked_at is None for user_session in sessions) == 1
        assert sum(user_session.revoked_at is not None for user_session in sessions) == 1


def test_password_reset_requires_smtp_configuration(client) -> None:
    response = client.post(
        "/api/v1/auth/password/forgot",
        json={"email": "unknown@example.com"},
    )
    assert response.status_code == 503
    assert "not configured" in response.json()["detail"].lower()


def test_expired_password_reset_token_is_rejected(
    client, db_session_factory, test_settings, monkeypatch
) -> None:
    test_settings.smtp_host = "smtp.example.test"
    test_settings.smtp_from_email = "noreply@example.test"
    _register_user(client)
    delivered: list[str] = []
    monkeypatch.setattr(
        password_reset_service,
        "_send_reset_email",
        lambda _settings, _recipient, url: delivered.append(url),
    )
    client.app.dependency_overrides[get_settings] = lambda: test_settings
    request = client.post(
        "/api/v1/auth/password/forgot",
        json={"email": "password.reset@example.com"},
    )
    assert request.status_code == 200
    raw_token = parse_qs(urlsplit(delivered[0]).fragment)["token"][0]

    with db_session_factory() as session:
        reset_token = session.query(PasswordResetToken).one()
        reset_token.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        session.commit()

    response = client.post(
        "/api/v1/auth/password/reset",
        json={
            "token": raw_token,
            "password": "UpdatedPassword#123",
            "confirm_password": "UpdatedPassword#123",
        },
    )
    assert response.status_code == 400
    assert "expired" in response.json()["detail"].lower()
