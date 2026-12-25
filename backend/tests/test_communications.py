import hashlib
import hmac
import json

from app.core.config import BackendSettings
from app.core.database import get_db
from app.core.config import get_settings
from app.main import create_app
from database.schema import WhatsAppInboundEvent


def test_whatsapp_webhook_signature_and_duplicate_dedup(db_session_factory) -> None:
    settings = BackendSettings(
        app_env="test",
        sync_database_url="sqlite:///:memory:",
        whatsapp_app_secret="test-app-secret",
        whatsapp_verify_token="test-verify-token",
        whatsapp_phone_number_id="123456",
    )
    app = create_app()

    def _override_db():
        db = db_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: settings

    from fastapi.testclient import TestClient

    payload = {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "changes": [
                    {
                        "value": {
                            "metadata": {"phone_number_id": "123456"},
                            "messages": [
                                {
                                    "id": "wamid.test-1",
                                    "from": "9876543210",
                                    "type": "text",
                                    "text": {"body": "AGREE"},
                                }
                            ],
                        }
                    }
                ]
            }
        ],
    }
    raw = json.dumps(payload).encode("utf-8")
    signature = "sha256=" + hmac.new(
        b"test-app-secret",
        raw,
        hashlib.sha256,
    ).hexdigest()

    with TestClient(app) as client:
        verify = client.get(
            "/api/v1/integrations/whatsapp/webhook",
            params={"hub.mode": "subscribe", "hub.verify_token": "test-verify-token", "hub.challenge": "ready"},
        )
        assert verify.status_code == 200
        assert verify.text == '"ready"'

        first = client.post(
            "/api/v1/integrations/whatsapp/webhook",
            content=raw,
            headers={"X-Hub-Signature-256": signature, "Content-Type": "application/json"},
        )
        assert first.status_code == 200
        second = client.post(
            "/api/v1/integrations/whatsapp/webhook",
            content=raw,
            headers={"X-Hub-Signature-256": signature, "Content-Type": "application/json"},
        )
        assert second.status_code == 200

    db = db_session_factory()
    try:
        assert db.query(WhatsAppInboundEvent).filter_by(provider_message_id="wamid.test-1").count() == 1
    finally:
        db.close()


def test_whatsapp_webhook_rejects_bad_signature(db_session_factory) -> None:
    settings = BackendSettings(
        app_env="test",
        sync_database_url="sqlite:///:memory:",
        whatsapp_app_secret="test-app-secret",
        whatsapp_verify_token="test-verify-token",
    )
    app = create_app()

    def _override_db():
        db = db_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: settings

    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/integrations/whatsapp/webhook",
            content=b'{"object":"whatsapp_business_account","entry":[]}',
            headers={
                "X-Hub-Signature-256": "sha256=invalid",
                "Content-Type": "application/json",
            },
        )
    assert response.status_code == 401
