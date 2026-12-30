import hashlib
import hmac
import json
from datetime import datetime, timedelta, timezone

from app.core.config import BackendSettings
from app.core.database import get_db
from app.core.config import get_settings
from app.core.security import AuthenticatedUser, get_current_user
from app.main import create_app
from app.services.whatsapp_service import (
    _find_or_create_contact,
    _new_whatsapp_citizen,
    _process_link_command,
)
from database.schema import (
    GrievanceDraft,
    User,
    WhatsAppContact,
    WhatsAppInboundEvent,
    WhatsAppLinkChallenge,
)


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
        assert verify.headers["content-type"].startswith("text/plain")
        assert verify.text == "ready"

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


def test_whatsapp_contact_is_not_linked_by_phone_match(db_session_factory) -> None:
    db = db_session_factory()
    try:
        user = User(
            email="citizen@example.com",
            password_hash="unused",
            full_name="Registered Citizen",
            role="CITIZEN",
            phone_number="9876543210",
            account_status="APPROVED",
        )
        db.add(user)
        db.commit()

        contact = _find_or_create_contact(db, "919876543210")

        assert contact.user_id is None
        assert contact.whatsapp_opted_in is False
    finally:
        db.close()


def test_whatsapp_guest_registration_does_not_reuse_previous_generated_email(
    db_session_factory,
) -> None:
    db = db_session_factory()
    try:
        old_guest = User(
            email="whatsapp-" + hashlib.sha256(b"919876543210").hexdigest()[:32] + "@noemail.invalid",
            password_hash="unused",
            full_name="Previous Guest",
            role="CITIZEN",
            phone_number="9876543210",
            account_status="APPROVED",
            is_whatsapp_guest=True,
        )
        contact = WhatsAppContact(phone_number="919876543210", onboarding_state="NAME")
        db.add_all([old_guest, contact])
        db.flush()

        new_guest = _new_whatsapp_citizen(db, contact, "New Number Owner")

        assert old_guest.email != new_guest.email
        assert new_guest.is_whatsapp_guest is True
        assert new_guest.id == contact.user_id
    finally:
        db.close()


def test_whatsapp_link_code_requires_matching_phone_and_is_one_time(db_session_factory) -> None:
    settings = BackendSettings(
        app_env="test",
        sync_database_url="sqlite:///:memory:",
        jwt_secret_key="test-link-secret",
    )
    db = db_session_factory()
    try:
        user = User(
            email="linked@example.com",
            password_hash="unused",
            full_name="Registered Citizen",
            role="CITIZEN",
            phone_number="9876543210",
            account_status="APPROVED",
        )
        db.add(user)
        db.flush()
        challenge = WhatsAppLinkChallenge(
            user_id=user.id,
            phone_number="919876543210",
            code_hash=hmac.digest(
                settings.jwt_secret_key.encode("utf-8"),
                b"whatsapp-link:919876543210:01234567",
                "sha256",
            ).hex(),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        contact = WhatsAppContact(phone_number="919876543210", onboarding_state="CONSENT")
        db.add_all([challenge, contact])
        db.flush()
        wrong_phone_event = WhatsAppInboundEvent(
            provider_message_id="wamid.wrong-phone",
            from_phone="919999999999",
            message_body="LINK 01234567",
        )
        wrong_code_event = WhatsAppInboundEvent(
            provider_message_id="wamid.wrong-code",
            from_phone="919876543210",
            message_body="LINK 99999999",
        )
        matching_phone_event = WhatsAppInboundEvent(
            provider_message_id="wamid.matching-phone",
            from_phone="919876543210",
            message_body="LINK 01234567",
        )
        db.add_all([wrong_phone_event, wrong_code_event, matching_phone_event])
        db.flush()

        wrong_result = _process_link_command(
            db,
            wrong_phone_event,
            contact,
            wrong_phone_event.message_body or "",
            settings,
        )
        assert wrong_result is not None
        assert contact.user_id is None
        assert challenge.failed_attempts == 0

        invalid_code_result = _process_link_command(
            db,
            wrong_code_event,
            contact,
            wrong_code_event.message_body or "",
            settings,
        )
        assert invalid_code_result is not None
        assert challenge.failed_attempts == 1
        assert contact.user_id is None

        result = _process_link_command(
            db,
            matching_phone_event,
            contact,
            matching_phone_event.message_body or "",
            settings,
        )
        assert result is not None and "securely linked" in result
        assert contact.user_id == user.id
        assert challenge.consumed_at is not None
        db.commit()

        replay = _process_link_command(
            db,
            matching_phone_event,
            contact,
            matching_phone_event.message_body or "",
            settings,
        )
        assert replay is not None and "invalid or expired" in replay
        assert contact.user_id == user.id
    finally:
        db.close()


def test_whatsapp_link_code_expires_and_locks_after_five_wrong_guesses(db_session_factory) -> None:
    settings = BackendSettings(
        app_env="test",
        sync_database_url="sqlite:///:memory:",
        jwt_secret_key="test-link-secret",
    )
    db = db_session_factory()
    try:
        user = User(
            email="limited-guesses@example.com",
            password_hash="unused",
            full_name="Registered Citizen",
            role="CITIZEN",
            phone_number="9876543210",
            account_status="APPROVED",
        )
        db.add(user)
        db.flush()
        challenge = WhatsAppLinkChallenge(
            user_id=user.id,
            phone_number="919876543210",
            code_hash="0" * 64,
            expires_at=datetime.now(timezone.utc) - timedelta(seconds=1),
        )
        expired_contact = WhatsAppContact(phone_number="919876543210")
        db.add_all([challenge, expired_contact])
        db.flush()
        expired_event = WhatsAppInboundEvent(
            provider_message_id="wamid.expired-code",
            from_phone="919876543210",
            message_body="LINK 01234567",
        )
        db.add(expired_event)
        db.flush()

        expired_response = _process_link_command(
            db,
            expired_event,
            expired_contact,
            expired_event.message_body or "",
            settings,
        )
        assert expired_response is not None and "invalid or expired" in expired_response
        assert challenge.failed_attempts == 0

        challenge.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        for attempt in range(5):
            event = WhatsAppInboundEvent(
                provider_message_id=f"wamid.bad-code-{attempt}",
                from_phone="919876543210",
                message_body="LINK 99999999",
            )
            db.add(event)
            db.flush()
            _process_link_command(db, event, expired_contact, event.message_body or "", settings)
            db.commit()

        assert challenge.failed_attempts == 5
        assert challenge.consumed_at is not None
        assert expired_contact.user_id is None
    finally:
        db.close()


def test_whatsapp_link_adopts_guest_drafts_without_losing_them(db_session_factory) -> None:
    settings = BackendSettings(
        app_env="test",
        sync_database_url="sqlite:///:memory:",
        jwt_secret_key="test-link-secret",
    )
    db = db_session_factory()
    try:
        registered_user = User(
            email="adopting-citizen@example.com",
            password_hash="unused",
            full_name="Registered Citizen",
            role="CITIZEN",
            phone_number="9876543210",
            account_status="APPROVED",
        )
        guest = User(
            email="whatsapp-old-guest@noemail.invalid",
            password_hash="unused",
            full_name="WhatsApp Guest",
            role="CITIZEN",
            phone_number="9876543210",
            account_status="APPROVED",
            is_whatsapp_guest=True,
        )
        db.add_all([registered_user, guest])
        db.flush()
        draft = GrievanceDraft(
            citizen_id=guest.id,
            raw_input_text="A damaged public streetlight",
            extracted_json={},
            missing_fields=[],
            conversation_history=[],
            turn_count=1,
            ai_confidence=0.5,
            status="DRAFT",
            expires_at=datetime.now(timezone.utc) + timedelta(days=1),
        )
        db.add(draft)
        db.flush()
        contact = WhatsAppContact(
            phone_number="919876543210",
            user_id=guest.id,
            display_name=guest.full_name,
            onboarding_state="ACTIVE",
            whatsapp_opted_in=True,
            active_draft_id=draft.id,
        )
        challenge = WhatsAppLinkChallenge(
            user_id=registered_user.id,
            phone_number="919876543210",
            code_hash=hmac.digest(
                settings.jwt_secret_key.encode("utf-8"),
                b"whatsapp-link:919876543210:01234567",
                "sha256",
            ).hex(),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
        )
        event = WhatsAppInboundEvent(
            provider_message_id="wamid.adopt-guest",
            from_phone="919876543210",
            message_body="LINK 01234567",
        )
        db.add_all([contact, challenge, event])
        db.flush()

        response = _process_link_command(db, event, contact, event.message_body or "", settings)
        db.commit()

        assert response is not None and "securely linked" in response
        assert contact.user_id == registered_user.id
        assert draft.citizen_id == registered_user.id
        assert guest.phone_number is None
        assert guest.account_status == "REJECTED"
    finally:
        db.close()


def test_whatsapp_link_code_endpoint_is_authenticated_and_returns_short_lived_code(
    client,
    db_session_factory,
) -> None:
    db = db_session_factory()
    try:
        user = User(
            email="link-request@example.com",
            password_hash="unused",
            full_name="Registered Citizen",
            role="CITIZEN",
            phone_number="9876543210",
            account_status="APPROVED",
        )
        db.add(user)
        db.commit()
        actor = AuthenticatedUser(
            id=user.id,
            email=user.email,
            full_name=user.full_name,
            role=user.role,
            department_id=None,
            preferred_language="en",
        )
    finally:
        db.close()

    client.app.dependency_overrides[get_current_user] = lambda: actor
    response = client.post("/api/v1/communications/whatsapp/link-code")
    assert response.status_code == 200
    body = response.json()
    assert body["phone_number"] == "919876543210"
    assert body["command"].startswith("LINK ")
    assert len(body["command"].split(" ")[1]) == 8

    second_response = client.post("/api/v1/communications/whatsapp/link-code")
    assert second_response.status_code == 429


def test_whatsapp_interactive_reply_buttons_and_long_text_fallback(
    db_session_factory,
    monkeypatch,
) -> None:
    from app.services import notification_service
    from database.schema import NotificationDelivery

    settings = BackendSettings(
        app_env="test",
        sync_database_url="sqlite:///:memory:",
        whatsapp_access_token="mock-access-token",
        whatsapp_phone_number_id="999888777",
        whatsapp_graph_api_version="v23.0",
    )

    sent_payloads: list[dict] = []

    class _FakeResponse:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"messages": [{"id": "wamid.out-1"}]}

    class _FakeClient:
        def __init__(self, timeout: int = 15) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url: str, headers: dict, json: dict):
            sent_payloads.append(json)
            return _FakeResponse()

    monkeypatch.setattr(notification_service.httpx, "Client", _FakeClient)

    db = db_session_factory()
    try:
        notification_service.queue_whatsapp_reply(
            db,
            event_id="evt-btn-1",
            recipient="919876543210",
            text="Please confirm your complaint submission.",
            buttons=[
                {"id": "Yes", "title": "Yes"},
                {"id": "Edit", "title": "Edit"},
                {"id": "CANCEL", "title": "CANCEL"},
                {"id": "EXTRA", "title": "Ignored"},
            ],
        )
        notification_service.queue_whatsapp_reply(
            db,
            event_id="evt-long-1",
            recipient="919876543210",
            text="x" * 1200,
            buttons=[{"id": "STATUS", "title": "STATUS"}],
        )
        db.commit()

        d_btn = db.query(NotificationDelivery).filter_by(event_key="whatsapp-reply:evt-btn-1").one()
        d_long = db.query(NotificationDelivery).filter_by(event_key="whatsapp-reply:evt-long-1").one()

        assert len(d_btn.payload["buttons"]) == 3
        assert "buttons" not in d_long.payload

        notification_service._send_whatsapp(settings, d_btn)
        notification_service._send_whatsapp(settings, d_long)
    finally:
        db.close()

    assert sent_payloads[0]["type"] == "interactive"
    assert sent_payloads[0]["interactive"]["type"] == "button"
    assert len(sent_payloads[0]["interactive"]["action"]["buttons"]) == 3
    assert sent_payloads[1]["type"] == "text"


def test_staff_contact_adopts_unlinked_phone_and_citizen_fallback_text(
    db_session_factory,
    monkeypatch,
) -> None:
    from app.services import notification_service
    from database.schema import Department, Grievance, NotificationDelivery

    settings = BackendSettings(
        app_env="test",
        sync_database_url="sqlite:///:memory:",
        whatsapp_access_token="mock-access-token",
        whatsapp_phone_number_id="999888777",
        whatsapp_graph_api_version="v23.0",
    )

    sent_payloads: list[dict] = []

    class _FakeResponse:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"messages": [{"id": "wamid.out-2"}]}

    class _FakeClient:
        def __init__(self, timeout: int = 15) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url: str, headers: dict, json: dict):
            sent_payloads.append(json)
            return _FakeResponse()

    monkeypatch.setattr(notification_service.httpx, "Client", _FakeClient)

    db = db_session_factory()
    try:
        dept = db.get(Department, "D002")
        if dept is None:
            dept = Department(
                department_id="D002",
                department_name="Water Supply Department",
                service_scope="Water supply",
                jurisdiction_type="District",
                jurisdiction_mapping="Nanded",
                contact_email_demo="water@example.com",
                contact_channel="WHATSAPP",
                mock_webhook_id="hook-d002",
            )
            db.add(dept)
        dept_head = User(
            email="head@example.com",
            password_hash="unused",
            full_name="Rekha Neuro",
            role="DEPARTMENT",
            department_id="D002",
            phone_number="8378823581",
            account_status="APPROVED",
        )
        officer = User(
            email="officer@example.com",
            password_hash="unused",
            full_name="vedika jadhav",
            role="OFFICER",
            department_id="D002",
            phone_number="8668536391",
            account_status="APPROVED",
        )
        citizen = User(
            email="samay@example.com",
            password_hash="unused",
            full_name="Samay Powade",
            role="CITIZEN",
            phone_number="9764096358",
            account_status="APPROVED",
        )
        guest = User(
            email="whatsapp-guest@noemail.invalid",
            password_hash="unused",
            full_name="samay powade",
            role="CITIZEN",
            phone_number="9764096358",
            account_status="APPROVED",
            is_whatsapp_guest=True,
        )
        db.add_all([dept_head, officer, citizen, guest])
        db.flush()

        # Simulate stale old phone for dept_head + unlinked new phone row + guest-linked citizen contact
        db.add_all([
            WhatsAppContact(
                phone_number="918459445148",
                user_id=dept_head.id,
                display_name=dept_head.full_name,
                onboarding_state="ACTIVE",
                whatsapp_opted_in=True,
            ),
            WhatsAppContact(
                phone_number="918378823581",
                user_id=None,
                onboarding_state="NAME",
                whatsapp_opted_in=True,
            ),
            WhatsAppContact(
                phone_number="919764096358",
                user_id=guest.id,
                display_name=guest.full_name,
                onboarding_state="ACTIVE",
                whatsapp_opted_in=True,
            ),
        ])
        db.flush()

        grievance = Grievance(
            tracking_code="GRV-TEST-WATER",
            citizen_id=citizen.id,
            department_id="D002",
            category_id="C004",
            complaint_text="No water supply in Aamba Nager BK for 3 days.",
            detected_language="en",
            broad_location_locality="Aamba Nager BK",
            broad_location_taluka="Nanded",
            status="In Progress",
            priority="MEDIUM",
            assigned_officer_id=officer.id,
            assigned_to_label=officer.full_name,
            submission_date=datetime.now(timezone.utc).date(),
            sla_days=5,
            due_at=datetime.now(timezone.utc) + timedelta(days=5),
            ai_confidence=0.95,
        )
        db.add(grievance)
        db.flush()

        notification_service.queue_grievance_notifications(
            db,
            grievance,
            settings,
            event="submitted",
            event_id="submitted:idem-water-1",
        )
        db.commit()

        wa_deliveries = (
            db.query(NotificationDelivery)
            .filter_by(channel="WHATSAPP")
            .all()
        )
        recipients = {d.recipient_address: d for d in wa_deliveries}
        assert set(recipients.keys()) == {"919764096358", "918378823581", "918668536391"}

        for d in wa_deliveries:
            notification_service._send_whatsapp(settings, d)
    finally:
        db.close()

    by_to = {}
    for p in sent_payloads:
        if p["type"] == "interactive":
            by_to[p["to"]] = (p["interactive"]["body"]["text"], p["interactive"]["action"]["buttons"])
        else:
            by_to[p["to"]] = (p["text"]["body"], [])

    citizen_body, _ = by_to["919764096358"]
    assert "GRV-TEST-WATER" in citizen_body
    assert "Aamba Nager BK, Nanded" in citizen_body
    assert "registered" in citizen_body.lower()
    assert "Water Supply Department Officer" in citizen_body
    assert "vedika jadhav" not in citizen_body.lower()

    officer_body, officer_buttons = by_to["918668536391"]
    assert "assigned to you" in officer_body.lower()
    assert [b["reply"]["title"] for b in officer_buttons] == ["Accept Case", "Check Status"]

    dept_body, dept_buttons = by_to["918378823581"]
    assert "new complaint received for water supply department" in dept_body.lower()
    assert "Aamba Nager BK, Nanded" in dept_body
    assert [b["reply"]["title"] for b in dept_buttons] == ["Acknowledge", "Check Status"]
    assert "reply ack " not in dept_body.lower()
