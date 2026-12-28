"""Comprehensive FastAPI lifecycle, RBAC, HITL resume, PII masking, SLA, and auth tests."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.core.config import BackendSettings, get_settings
# pyrefly: ignore[missing-import]
from database.schema import Grievance, User


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_demo_login_blocked_in_production_and_when_disabled(client, test_settings) -> None:
    app = client.app
    # Case 1: Disabled flag
    app.dependency_overrides[get_settings] = lambda: BackendSettings(
        app_env="development",
        enable_demo_auth=False,
        sync_database_url="sqlite:///:memory:",
    )
    res1 = client.post("/api/v1/auth/demo-login", json={"demo_persona": "ADMIN"})
    assert res1.status_code == 403

    # Case 2: Production environment even if flag accidentally true
    app.dependency_overrides[get_settings] = lambda: BackendSettings(
        app_env="production",
        enable_demo_auth=True,
        sync_database_url="sqlite:///:memory:",
    )
    res2 = client.post("/api/v1/auth/demo-login", json={"demo_persona": "ADMIN"})
    assert res2.status_code == 403

    # Restore test settings
    app.dependency_overrides[get_settings] = lambda: test_settings


def test_standard_auth_register_and_login_flow(client, db_session_factory) -> None:
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "meera.patil@example.com",
            "password": "StrongPassword#123",
            "full_name": "Meera Patil",
            "phone_number": "9876543210",
            "preferred_language": "mr",
        },
    )
    assert reg.status_code == 201
    assert reg.json()["user"]["role"] == "CITIZEN"
    with db_session_factory() as session:
        user = session.query(User).filter_by(email="meera.patil@example.com").one()
        assert user.phone_number == "9876543210"

    invalid_mobile = client.post(
        "/api/v1/auth/register",
        json={
            "email": "invalid.mobile@example.com",
            "password": "StrongPassword#123",
            "full_name": "Invalid Mobile",
            "phone_number": "123",
        },
    )
    assert invalid_mobile.status_code == 422

    bad = client.post(
        "/api/v1/auth/login",
        json={"email": "meera.patil@example.com", "password": "WrongPassword"},
    )
    assert bad.status_code == 401

    ok = client.post(
        "/api/v1/auth/login",
        json={"email": "meera.patil@example.com", "password": "StrongPassword#123"},
    )
    assert ok.status_code == 200
    token = ok.json()["access_token"]

    # Citizen cannot view admin analytics
    forbidden = client.get("/api/v1/analytics/overview", headers=_auth_headers(token))
    assert forbidden.status_code == 403


def test_citizen_can_request_official_access_and_switch_back(client) -> None:
    registered = client.post(
        "/api/v1/auth/register",
        json={
            "email": "citizen.upgrade@example.com",
            "password": "StrongPassword#123",
            "full_name": "Citizen Upgrade",
            "preferred_language": "en",
        },
    )
    assert registered.status_code == 201, registered.text
    citizen_token = registered.json()["access_token"]

    request = client.post(
        "/api/v1/auth/request-official-upgrade",
        json={"role": "OFFICER", "department_id": "D001"},
        headers=_auth_headers(citizen_token),
    )
    assert request.status_code == 200, request.text
    assert request.json()["user"]["role"] == "OFFICER"
    assert request.json()["user"]["account_status"] == "PENDING"
    assert client.post(
        "/api/v1/auth/login",
        json={"email": "citizen.upgrade@example.com", "password": "StrongPassword#123"},
    ).status_code == 403

    switched = client.post(
        "/api/v1/auth/switch-to-citizen",
        json={"email": "citizen.upgrade@example.com", "password": "StrongPassword#123"},
    )
    assert switched.status_code == 200, switched.text
    assert switched.json()["user"]["role"] == "CITIZEN"
    assert switched.json()["user"]["account_status"] == "APPROVED"


def test_sensitive_hitl_pii_masking_rbac_and_dispute_reopen_lifecycle(client, db_session_factory) -> None:
    citizen_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}).json()["access_token"]
    pwd_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "OFFICER_PWD"}).json()["access_token"]
    women_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "OFFICER_WOMEN"}).json()["access_token"]
    admin_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "ADMIN"}).json()["access_token"]

    # Phase A: Marathi women-safety complaint
    draft_res = client.post(
        "/api/v1/grievances/intake-draft",
        data={
            "text": "वजिराबाद, नांदेड येथे महिलांची छेडछाड होत आहे. कृपया माझी ओळख गुप्त ठेवा.",
            "language_hint": "mr",
        },
        headers=_auth_headers(citizen_token),
    )
    assert draft_res.status_code == 200
    draft_id = draft_res.json()["draft_id"]

    # Phase B: Submit with idempotency key
    sub_payload = {
        "draft_id": draft_id,
        "idempotency_key": "idem-sensitive-case-0001",
        "confirmed_category_id": "C017",
        "confirmed_taluka": "Nanded",
        "confirmed_locality": "Vazirabad",
    }
    sub_res = client.post("/api/v1/grievances", json=sub_payload, headers=_auth_headers(citizen_token))
    assert sub_res.status_code == 201
    body = sub_res.json()
    assert body["triage_status"] == "AWAITING_HUMAN_REVIEW"
    assert body["policy_decision"]["sensitive"] is True
    assert body["policy_decision"]["allow_auto_close"] is False
    assert body["grievance"]["citizen_display_name"].startswith("Protected Reporter")
    assert body["grievance"]["broad_location_locality"] == "Protected Locality"

    grv_id = body["grievance"]["id"]
    tracking_code = body["grievance"]["tracking_code"]

    # Idempotent replay returns same ticket without creating a second record
    replay = client.post("/api/v1/grievances", json=sub_payload, headers=_auth_headers(citizen_token))
    assert replay.status_code == 201
    assert replay.json()["grievance"]["id"] == grv_id

    # Public tracking protects identity & locality
    pub = client.get(f"/api/v1/grievances/track/{tracking_code}")
    assert pub.status_code == 200
    assert pub.json()["identity_protected"] is True
    assert pub.json()["broad_location_taluka"] == "Protected"

    # Cross-department officer (PWD D001) cannot view D017 sensitive grievance
    cross_res = client.get(f"/api/v1/grievances/{grv_id}", headers=_auth_headers(pwd_token))
    assert cross_res.status_code == 403

    # Authorized Women Support Cell officer (D017) sees pending HITL approval and approves it
    pending = client.get("/api/v1/approvals/pending", headers=_auth_headers(women_token))
    assert pending.status_code == 200
    assert len(pending.json()) == 1
    approval_id = pending.json()[0]["id"]

    decide = client.post(
        f"/api/v1/approvals/{approval_id}/decide",
        json={"decision": "APPROVE", "notes": "Approved confidential dispatch"},
        headers=_auth_headers(women_token),
    )
    assert decide.status_code == 200
    assert decide.json()["triage_status"] == "ROUTED_AND_WORK_ORDER_CREATED"

    # Officer submits resolution evidence
    resolve = client.patch(
        f"/api/v1/grievances/{grv_id}/status",
        json={"new_status": "Resolved", "resolution_text": "Patrol team deployed and survivor contacted safely."},
        headers=_auth_headers(women_token),
    )
    assert resolve.status_code == 200
    assert resolve.json()["status"] == "Resolved"

    # Citizen disputes resolution -> automatically reopens ticket!
    dispute = client.post(
        f"/api/v1/grievances/{grv_id}/feedback",
        json={"outcome": "DISPUTED", "comment": "Issue recurred near evening hours."},
        headers=_auth_headers(citizen_token),
    )
    assert dispute.status_code == 200
    assert dispute.json()["status"] == "Reopened"

    # Admin policy invariant prevents enabling auto_resolution on sensitive category
    bad_policy = client.patch(
        "/api/v1/categories/C017",
        json={"auto_resolution_allowed": True},
        headers=_auth_headers(admin_token),
    )
    assert bad_policy.status_code == 422

    # Force overdue due_at and verify SLA scan creates BREACHED alert
    import uuid

    with db_session_factory() as s:
        row = s.get(Grievance, uuid.UUID(grv_id))
        assert row is not None
        row.due_at = datetime.now(timezone.utc) - timedelta(hours=6)
        s.commit()

    scan = client.post("/api/v1/sla/scan", headers=_auth_headers(admin_token))
    assert scan.status_code == 200
    assert scan.json()["alerts_created"] >= 1

    alerts = client.get("/api/v1/sla/alerts", headers=_auth_headers(admin_token))
    assert alerts.status_code == 200
    assert any(a["alert_type"] == "BREACHED" for a in alerts.json())

    overview = client.get("/api/v1/analytics/overview", headers=_auth_headers(admin_token))
    assert overview.status_code == 200
    assert overview.json()["live_grievances"] == 1

    ready = client.get("/api/v1/health/ready")
    assert ready.status_code == 200
    assert ready.json()["categories_count"] == 30
    assert ready.json()["departments_count"] == 20


def test_routine_auto_route_duplicate_cluster_notifications_and_work_order_idempotency(
    client, db_session_factory, monkeypatch
) -> None:
    # pyrefly: ignore[missing-import]
    from samadhan_ai.contracts import IntakeDraftOutput, IntakeExtraction
    # pyrefly: ignore[missing-import]
    from samadhan_ai.nodes.intake_node import IntakeAgent

    citizen_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}).json()["access_token"]
    pwd_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "OFFICER_PWD"}).json()["access_token"]
    admin_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "ADMIN"}).json()["access_token"]

    # Simulate high-confidence Groq extraction for routine C001 complaint
    def _mock_high_conf_extract(self, draft_input, categories):
        return IntakeDraftOutput(
            model_used="llama-3.3-70b-versatile",
            extraction=IntakeExtraction(
                detected_language="en",
                original_text=draft_input.raw_text or "",
                normalized_text_en="Large potholes near Bhokar Bus Stand main road.",
                ai_summary="Potholes near Bhokar Bus Stand.",
                suggested_category_id="C001",
                suggested_category_name="Roads and Infrastructure",
                suggested_subcategory="Potholes / damaged roads",
                broad_location_taluka="Bhokar",
                broad_location_locality="Bhokar Town",
                urgency="HIGH",
                sentiment="CONCERNED",
                confidence=0.94,
                missing_fields=[],
                confirmation_prompt_localized="Confirm pothole complaint in Bhokar?",
                used_fallback=False,
            ),
        )

    monkeypatch.setattr(IntakeAgent, "extract_draft", _mock_high_conf_extract)

    # 1. Routine physical C001 pothole complaint auto-routes and creates a work order.
    d1 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Large potholes near Bhokar Bus Stand main road.", "language_hint": "en"},
        headers=_auth_headers(citizen_token),
    )
    assert d1.status_code == 200
    g1_res = client.post(
        "/api/v1/grievances",
        json={"draft_id": d1.json()["draft_id"], "idempotency_key": "idem-routine-1"},
        headers=_auth_headers(citizen_token),
    )
    assert g1_res.status_code == 201
    assert g1_res.json()["triage_status"] == "ROUTED_AND_WORK_ORDER_CREATED"
    assert g1_res.json()["grievance"]["status"] == "In Progress"
    g1_id = g1_res.json()["grievance"]["id"]
    g1_code = g1_res.json()["grievance"]["tracking_code"]

    # Citizen notification created and readable
    notifs = client.get("/api/v1/notifications", headers=_auth_headers(citizen_token))
    assert notifs.status_code == 200
    assert len(notifs.json()) >= 1
    nid = notifs.json()[0]["id"]
    mark = client.patch(f"/api/v1/notifications/{nid}/read", headers=_auth_headers(citizen_token))
    assert mark.status_code == 200
    assert mark.json()["is_read"] is True

    # 2. Second similar ticket in Bhokar -> detects duplicate candidate (HITL pause), preserves unique tracking code
    d2 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Deep potholes at Bhokar Bus Stand causing traffic jams.", "language_hint": "en"},
        headers=_auth_headers(citizen_token),
    )
    g2_res = client.post(
        "/api/v1/grievances",
        json={"draft_id": d2.json()["draft_id"], "idempotency_key": "idem-routine-2"},
        headers=_auth_headers(citizen_token),
    )
    assert g2_res.status_code == 201
    assert g2_res.json()["triage_status"] == "AWAITING_HUMAN_REVIEW"
    assert len(g2_res.json()["duplicate_candidates"]) >= 1
    g2_id = g2_res.json()["grievance"]["id"]
    g2_code = g2_res.json()["grievance"]["tracking_code"]
    assert g1_code != g2_code  # Zero silent drops: distinct tracking codes preserved

    # Approve duplicate-flagged ticket so cluster proposal persists & officer detail hydrates sibling
    pending = client.get("/api/v1/approvals/pending", headers=_auth_headers(pwd_token)).json()
    app_row = next(a for a in pending if a["grievance_id"] == g2_id)
    resumed = client.post(
        f"/api/v1/approvals/{app_row['id']}/decide",
        json={"decision": "APPROVE", "notes": "Confirmed incident cluster"},
        headers=_auth_headers(pwd_token),
    )
    assert resumed.status_code == 200

    detail2 = client.get(f"/api/v1/grievances/{g2_id}", headers=_auth_headers(pwd_token))
    assert detail2.status_code == 200
    assert any(c["tracking_code"] == g1_code for c in detail2.json()["duplicate_candidates"])

    # Manual work-order idempotency check
    wo1 = client.post(
        "/api/v1/work-orders",
        json={
            "grievance_id": g1_id,
            "department_id": "D001",
            "idempotency_key": "manual-wo-unique-1",
            "summary": "Dispatch asphalt crew",
        },
        headers=_auth_headers(pwd_token),
    )
    wo2 = client.post(
        "/api/v1/work-orders",
        json={
            "grievance_id": g1_id,
            "department_id": "D001",
            "idempotency_key": "manual-wo-unique-1",
            "summary": "Dispatch asphalt crew",
        },
        headers=_auth_headers(pwd_token),
    )
    assert wo1.status_code == 201 and wo2.status_code == 201
    assert wo1.json()["id"] == wo2.json()["id"]

    # History search, assign, resolve, citizen CONFIRMED closure & audit log
    search = client.get("/api/v1/grievances/history/search?q=Bhokar", headers=_auth_headers(pwd_token))
    assert search.status_code == 200
    assert len(search.json()) >= 1

    reassign = client.patch(
        f"/api/v1/grievances/{g1_id}/assign",
        json={"department_id": "D001", "reason": "Confirmed PWD jurisdiction"},
        headers=_auth_headers(pwd_token),
    )
    assert reassign.status_code == 200

    client.patch(
        f"/api/v1/grievances/{g1_id}/status",
        json={"new_status": "Resolved", "resolution_text": "Potholes filled with hot-mix asphalt."},
        headers=_auth_headers(pwd_token),
    )
    closed = client.post(
        f"/api/v1/grievances/{g1_id}/feedback",
        json={"outcome": "CONFIRMED", "comment": "Road repaired cleanly."},
        headers=_auth_headers(citizen_token),
    )
    assert closed.status_code == 200
    assert closed.json()["status"] == "Closed"

    audits = client.get("/api/v1/audit-logs", headers=_auth_headers(admin_token))
    assert audits.status_code == 200
    ai_logs = [a for a in audits.json() if a["actor"] == "AI_SYSTEM"]
    assert len(ai_logs) >= 1
    assert {"actor", "model", "confidence", "timestamp", "reasoning"}.issubset(ai_logs[0].keys())


def test_multiturn_chat_guardrail_and_photo_evidence_flow(client, tmp_path, monkeypatch) -> None:
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "groq_api_key", "")

    citizen_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}
    ).json()["access_token"]
    pwd_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "OFFICER_PWD"}
    ).json()["access_token"]

    # 1. Off-topic ChatGPT prompt must be blocked without creating a draft
    off_topic = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Write Python code to reverse a string"},
        headers=_auth_headers(citizen_token),
    )
    assert off_topic.status_code == 200
    off_json = off_topic.json()
    assert off_json["draft_id"] is None
    assert off_json["extraction"]["intent_scope"] == "OUT_OF_SCOPE"
    assert off_json["extraction"]["ready_to_submit"] is False

    # 2. Turn 1: incomplete pothole report missing taluka -> CLARIFY state
    t1 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Large potholes on main road causing accidents"},
        headers=_auth_headers(citizen_token),
    )
    assert t1.status_code == 200
    t1_json = t1.json()
    draft_id = t1_json["draft_id"]
    assert draft_id is not None
    assert t1_json["turn_number"] == 1
    assert t1_json["extraction"]["ready_to_submit"] is False

    # 3. Upload citizen photo evidence onto draft (non-image rejected, PNG accepted)
    bad_file = client.post(
        "/api/v1/grievances/attachments",
        data={"draft_id": draft_id},
        files={"file": ("note.txt", b"not an image", "text/plain")},
        headers=_auth_headers(citizen_token),
    )
    assert bad_file.status_code == 415

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    up_res = client.post(
        "/api/v1/grievances/attachments",
        data={"draft_id": draft_id},
        files={"file": ("road_damage.png", png_bytes, "image/png")},
        headers=_auth_headers(citizen_token),
    )
    assert up_res.status_code == 201
    att_id = up_res.json()["id"]

    # 4. Turn 2: supply missing taluka & duration -> ready_to_submit becomes True and photo stays attached
    t2 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Bhokar bus stand road since 10 days"},
        headers=_auth_headers(citizen_token),
    )
    assert t2.status_code == 200
    t2_json = t2.json()
    assert t2_json["turn_number"] == 2
    assert t2_json["extraction"]["ready_to_submit"] is True
    assert t2_json["extraction"]["broad_location_taluka"] == "Bhokar"
    assert len(t2_json["attachments"]) == 1

    # 5. Confirm & submit -> Officer detail exposes the attached citizen photo
    sub = client.post(
        "/api/v1/grievances",
        json={"draft_id": draft_id, "idempotency_key": "idem-multiturn-photo-1"},
        headers=_auth_headers(citizen_token),
    )
    assert sub.status_code == 201
    grv_id = sub.json()["grievance"]["id"]

    detail = client.get(f"/api/v1/grievances/{grv_id}", headers=_auth_headers(pwd_token))
    assert detail.status_code == 200
    assert len(detail.json()["attachments"]) == 1
    assert detail.json()["attachments"][0]["id"] == att_id

    dl = client.get(f"/api/v1/grievances/attachments/{att_id}", headers=_auth_headers(pwd_token))
    assert dl.status_code == 200
    assert dl.content == png_bytes


def test_phase1_chat_confirmation_and_hinglish_preservation(client, monkeypatch) -> None:
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "groq_api_key", "")

    citizen_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}
    ).json()["access_token"]

    # Turn 1: Hinglish water report in Nanded -> asks water nature clarification, keeps Hinglish
    t1 = client.post(
        "/api/v1/grievances/intake-draft",
        data={
            "text": "in nanded airport road sangvi water suppy kii problm he and 5 din see pani nai aaya he",
            "language_mode": "auto",
        },
        headers=_auth_headers(citizen_token),
    )
    assert t1.status_code == 200
    b1 = t1.json()
    draft_id = b1["draft_id"]
    assert b1["extraction"]["response_style"] == "hinglish"
    assert b1["extraction"]["ready_to_submit"] is False
    assert b1["extraction"]["draft_stage"] == "CLARIFYING"

    # Turn 2: Citizen answers "poori tarah band hai" -> READY_FOR_REVIEW, preserves Nanded
    t2 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "paani poori tarah band hai"},
        headers=_auth_headers(citizen_token),
    )
    assert t2.status_code == 200
    b2 = t2.json()
    assert b2["extraction"]["ready_to_submit"] is True
    assert b2["extraction"]["draft_stage"] == "READY_FOR_REVIEW"
    assert b2["extraction"]["broad_location_taluka"] == "Nanded"

    # Turn 3: Citizen replies "No" -> transitions back to CLARIFYING without submitting
    t3 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "No"},
        headers=_auth_headers(citizen_token),
    )
    assert t3.status_code == 200
    assert t3.json()["extraction"]["draft_stage"] == "CLARIFYING"
    assert t3.json()["submitted_grievance"] is None

    # Turn 4: Provide locality/extra note -> returns to READY_FOR_REVIEW
    t4 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Airport Road Sangvi, water completely stopped"},
        headers=_auth_headers(citizen_token),
    )
    assert t4.status_code == 200
    assert t4.json()["extraction"]["draft_stage"] == "READY_FOR_REVIEW"

    # Turn 5: Citizen types "Yes" -> authoritative backend submission creates grievance
    t5 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Yes"},
        headers=_auth_headers(citizen_token),
    )
    assert t5.status_code == 200
    b5 = t5.json()
    assert b5["extraction"]["draft_stage"] == "CONFIRMED"
    assert b5["submitted_grievance"] is not None
    assert b5["submitted_grievance"]["grievance"]["tracking_code"].startswith("GRV-LIVE-")


def test_phase3_image_only_draft_recovery_and_cancellation(client, monkeypatch) -> None:
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "groq_api_key", "")

    citizen_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}
    ).json()["access_token"]

    # 1. Image-only intake saves PNG attachment and asks for description/location
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
    img_res = client.post(
        "/api/v1/grievances/intake-draft",
        files={"image_file": ("site.png", png_bytes, "image/png")},
        headers=_auth_headers(citizen_token),
    )
    assert img_res.status_code == 200
    img_body = img_res.json()
    draft_id = img_body["draft_id"]
    assert draft_id is not None
    assert len(img_body["attachments"]) == 1
    assert img_body["extraction"]["ready_to_submit"] is False
    assert img_body["extraction"]["draft_stage"] == "COLLECTING"

    # 2. Interrupted draft recovery returns the active unfinished draft
    active_res = client.get("/api/v1/grievances/drafts/active", headers=_auth_headers(citizen_token))
    assert active_res.status_code == 200
    assert active_res.json()["draft_id"] == draft_id
    assert len(active_res.json()["attachments"]) == 1

    # 3. Cancel via chat cancels the active draft cleanly
    cancel_chat = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "cancel my complaint"},
        headers=_auth_headers(citizen_token),
    )
    assert cancel_chat.status_code == 200
    assert cancel_chat.json()["extraction"]["intent_scope"] == "CANCEL_GRIEVANCE"
    assert cancel_chat.json()["draft_id"] is None

    # No active draft remains after cancellation
    after_cancel = client.get("/api/v1/grievances/drafts/active", headers=_auth_headers(citizen_token))
    assert after_cancel.status_code == 200
    assert after_cancel.json() is None

    # 4. Explicit POST /drafts/{draft_id}/cancel endpoint works as well
    new_draft = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Potholes in Bhokar main road"},
        headers=_auth_headers(citizen_token),
    ).json()["draft_id"]
    cancel_btn = client.post(
        f"/api/v1/grievances/drafts/{new_draft}/cancel",
        headers=_auth_headers(citizen_token),
    )
    assert cancel_btn.status_code == 200
    assert cancel_btn.json()["status"] == "CANCELLED"


def test_department_and_officer_access_requires_two_level_approval(
    client, db_session_factory, monkeypatch
) -> None:
    phone_counter = [0]

    def register_official(
        email: str,
        role: str,
        department_id: str,
        designation: str | None = None,
        employee_id: str | None = None,
    ) -> dict:
        phone = f"98765432{10 + phone_counter[0]:02d}"
        phone_counter[0] += 1
        response = client.post(
            "/api/v1/auth/register-official",
            json={
                "email": email,
                "password": "StrongPassword#123",
                "full_name": "Access Applicant",
                "phone_number": phone,
                "role": role,
                "department_id": department_id,
                "designation": designation,
                "employee_id": employee_id,
            },
        )
        assert response.status_code == 201, response.text
        assert response.json()["user"]["account_status"] == "PENDING"
        return response.json()

    def login(email: str):
        return client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "StrongPassword#123"},
        )

    departments = client.get("/api/v1/auth/departments")
    assert departments.status_code == 200
    assert any(item["department_id"] == "D001" for item in departments.json())

    admin_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "ADMIN"}
    ).json()["access_token"]
    citizen_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}
    ).json()["access_token"]

    dept_one = register_official("dept.one@example.com", "DEPARTMENT", "D001")
    dept_two = register_official("dept.two@example.com", "DEPARTMENT", "D017")
    assert login("dept.one@example.com").status_code == 403
    assert "pending approval" in login("dept.one@example.com").json()["detail"].lower()

    assert client.get(
        "/api/v1/auth/department-requests", headers=_auth_headers(citizen_token)
    ).status_code == 403
    dept_requests = client.get(
        "/api/v1/auth/department-requests", headers=_auth_headers(admin_token)
    )
    assert dept_requests.status_code == 200
    assert {item["id"] for item in dept_requests.json()} >= {
        dept_one["user"]["id"],
        dept_two["user"]["id"],
    }

    for account in (dept_one, dept_two):
        approved = client.patch(
            f"/api/v1/auth/department-requests/{account['user']['id']}",
            json={"decision": "APPROVE"},
            headers=_auth_headers(admin_token),
        )
        assert approved.status_code == 200
        assert approved.json()["account_status"] == "APPROVED"

    dept_one_token = login("dept.one@example.com").json()["access_token"]
    dept_two_token = login("dept.two@example.com").json()["access_token"]
    officer_one = register_official(
        "officer.one@example.com",
        "OFFICER",
        "D001",
        designation="Junior Engineer",
        employee_id="PWD-1042",
    )
    officer_two = register_official("officer.two@example.com", "OFFICER", "D017")
    assert login("officer.one@example.com").status_code == 403

    visible_requests = client.get(
        "/api/v1/auth/officer-requests", headers=_auth_headers(dept_one_token)
    )
    assert visible_requests.status_code == 200
    assert [item["id"] for item in visible_requests.json()] == [officer_one["user"]["id"]]
    assert visible_requests.json()[0]["designation"] == "Junior Engineer"
    assert visible_requests.json()[0]["employee_id"] == "PWD-1042"
    assert client.patch(
        f"/api/v1/auth/officer-requests/{officer_two['user']['id']}",
        json={"decision": "APPROVE"},
        headers=_auth_headers(dept_one_token),
    ).status_code == 403
    assert client.get(
        "/api/v1/auth/officer-requests", headers=_auth_headers(dept_two_token)
    ).json()[0]["id"] == officer_two["user"]["id"]

    approved_officer = client.patch(
        f"/api/v1/auth/officer-requests/{officer_one['user']['id']}",
        json={"decision": "APPROVE"},
        headers=_auth_headers(dept_one_token),
    )
    assert approved_officer.status_code == 200
    officer_session = login("officer.one@example.com")
    assert officer_session.json()["user"]["role"] == "OFFICER"
    officer_token = officer_session.json()["access_token"]
    assert client.get(
        "/api/v1/auth/department-requests", headers=_auth_headers(dept_one_token)
    ).status_code == 403
    roster = client.get(
        "/api/v1/auth/officers", headers=_auth_headers(dept_one_token)
    )
    assert roster.status_code == 200
    assert len(roster.json()) == 1
    assert roster.json()[0]["id"] == officer_one["user"]["id"]
    assert roster.json()[0]["designation"] == "Junior Engineer"
    assert roster.json()[0]["employee_id"] == "PWD-1042"
    assert roster.json()[0]["active_cases"] == 0
    assert roster.json()[0]["resolved_cases"] == 0

    from samadhan_ai.contracts import IntakeDraftOutput, IntakeExtraction
    from samadhan_ai.nodes.intake_node import IntakeAgent

    def _mock_pothole_extract(self, draft_input, categories):
        return IntakeDraftOutput(
            model_used="test-model",
            extraction=IntakeExtraction(
                detected_language="en",
                original_text=draft_input.raw_text or "",
                normalized_text_en="Potholes near Bhokar Bus Stand.",
                ai_summary="Potholes near Bhokar Bus Stand.",
                suggested_category_id="C001",
                suggested_category_name="Roads and Infrastructure",
                suggested_subcategory="Potholes / damaged roads",
                broad_location_taluka="Bhokar",
                broad_location_locality="Bhokar Town",
                urgency="HIGH",
                sentiment="CONCERNED",
                confidence=0.94,
                missing_fields=[],
                confirmation_prompt_localized="Confirm pothole complaint in Bhokar?",
                used_fallback=False,
            ),
        )

    monkeypatch.setattr(IntakeAgent, "extract_draft", _mock_pothole_extract)
    citizen_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}
    ).json()["access_token"]
    draft = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Potholes near Bhokar Bus Stand.", "language_hint": "en"},
        headers=_auth_headers(citizen_token),
    )
    assert draft.status_code == 200
    submitted = client.post(
        "/api/v1/grievances",
        json={
            "draft_id": draft.json()["draft_id"],
            "idempotency_key": "approved-officer-routing-1",
            "confirmed_category_id": "C001",
            "confirmed_taluka": "Bhokar",
            "confirmed_locality": "Bhokar Town",
        },
        headers=_auth_headers(citizen_token),
    )
    assert submitted.status_code == 201, submitted.text
    assigned = submitted.json()["grievance"]
    assert assigned["department_id"] == "D001"
    assert assigned["assigned_officer_id"] == officer_one["user"]["id"]
    assert assigned["assigned_to_label"] == "Access Applicant"
    department_queue = client.get(
        "/api/v1/grievances", headers=_auth_headers(dept_one_token)
    )
    assert department_queue.status_code == 200
    assert [item["id"] for item in department_queue.json()] == [assigned["id"]]
    assert client.get(
        "/api/v1/grievances", headers=_auth_headers(dept_two_token)
    ).json() == []

    officer_draft = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Potholes near my home in Bhokar.", "language_hint": "en"},
        headers=_auth_headers(officer_token),
    )
    assert officer_draft.status_code == 200, officer_draft.text
    officer_submission = client.post(
        "/api/v1/grievances",
        json={
            "draft_id": officer_draft.json()["draft_id"],
            "idempotency_key": "officer-own-citizen-complaint",
            "confirmed_category_id": "C001",
            "confirmed_taluka": "Bhokar",
            "confirmed_locality": "Bhokar Town",
        },
        headers=_auth_headers(officer_token),
    )
    assert officer_submission.status_code == 201, officer_submission.text
    officer_grievance_id = officer_submission.json()["grievance"]["id"]
    assert [
        item["id"]
        for item in client.get(
            "/api/v1/grievances/my", headers=_auth_headers(officer_token)
        ).json()
    ] == [officer_grievance_id]
    assert client.get(
        f"/api/v1/grievances/{officer_grievance_id}", headers=_auth_headers(officer_token)
    ).status_code == 200

    department_draft = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Broken streetlight near my home in Bhokar.", "language_hint": "en"},
        headers=_auth_headers(dept_one_token),
    )
    assert department_draft.status_code == 200, department_draft.text
    department_submission = client.post(
        "/api/v1/grievances",
        json={
            "draft_id": department_draft.json()["draft_id"],
            "idempotency_key": "department-own-citizen-complaint",
            "confirmed_category_id": "C001",
            "confirmed_taluka": "Bhokar",
            "confirmed_locality": "Bhokar Town",
        },
        headers=_auth_headers(dept_one_token),
    )
    assert department_submission.status_code == 201, department_submission.text
    department_grievance_id = department_submission.json()["grievance"]["id"]
    assert [
        item["id"]
        for item in client.get(
            "/api/v1/grievances/my", headers=_auth_headers(dept_one_token)
        ).json()
    ] == [department_grievance_id]

    from database.schema import Notification, User
    import uuid

    notification_id = uuid.uuid4()
    with db_session_factory() as session:
        approved_user = session.get(User, uuid.UUID(officer_one["user"]["id"]))
        assert approved_user is not None
        approved_user.account_status = "REJECTED"
        session.add(
            Notification(
                id=notification_id,
                grievance_id=uuid.UUID(assigned["id"]),
                user_id=None,
                recipient_role="OFFICER",
                channel="IN_APP",
                language="en",
                message="Department case needs a follow-up.",
                is_read=False,
            )
        )
        session.commit()
    assert client.get(
        "/api/v1/auth/me", headers=_auth_headers(officer_token)
    ).status_code == 403
    own_notifications = client.get(
        "/api/v1/notifications", headers=_auth_headers(dept_one_token)
    )
    assert [item["id"] for item in own_notifications.json()] == [str(notification_id)]
    assert client.get(
        "/api/v1/notifications", headers=_auth_headers(dept_two_token)
    ).json() == []
    assert client.patch(
        f"/api/v1/notifications/{notification_id}/read",
        headers=_auth_headers(dept_two_token),
    ).status_code == 403
    after_btn = client.get("/api/v1/grievances/drafts/active", headers=_auth_headers(citizen_token))
    assert after_btn.status_code == 200
    assert after_btn.json() is None


def test_water_complaint_e2e_subtype_duration_households_photo_decline_summary_confirm(
    client, monkeypatch
) -> None:
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "groq_api_key", "")

    citizen_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}
    ).json()["access_token"]

    # Turn 1: Water complaint with Airport Road, Sangvi, Nanded
    r1 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Water supply issue in Nanded Airport Road, Sangvi"},
        headers=_auth_headers(citizen_token),
    )
    assert r1.status_code == 200
    b1 = r1.json()
    draft_id = b1["draft_id"]
    assert b1["extraction"]["ready_to_submit"] is False
    assert "sorry" not in b1["extraction"]["assistant_reply_localized"].lower()
    assert "nanded taluka" not in b1["extraction"]["assistant_reply_localized"].lower()

    # Turn 2: Complete outage -> must NOT say Irregular water supply; asks duration
    r2 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Completely stopped. No water is coming at all."},
        headers=_auth_headers(citizen_token),
    )
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["extraction"]["issue_subtype"] == "complete_water_outage"
    assert b2["extraction"]["suggested_subcategory"] == "Irregular water supply"
    assert b2["extraction"]["ready_to_submit"] is False

    # Turn 3: Duration
    r3 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "From 5 days"},
        headers=_auth_headers(citizen_token),
    )
    assert r3.status_code == 200
    b3 = r3.json()
    assert b3["extraction"]["duration_text"] == "5 days"

    # Turn 4: Affected households
    r4 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Around 20 families on my street"},
        headers=_auth_headers(citizen_token),
    )
    assert r4.status_code == 200
    b4 = r4.json()
    assert "20 families" in b4["extraction"]["affected_scope"].lower()

    # Turn 5: Decline photo -> records unavailable without repeating full summary
    r5 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "I don't have any photo right now."},
        headers=_auth_headers(citizen_token),
    )
    assert r5.status_code == 200
    b5 = r5.json()
    assert b5["extraction"]["evidence_status"] == "unavailable"
    assert "optional" in b5["extraction"]["assistant_reply_localized"].lower()
    assert "category:" not in b5["extraction"]["assistant_reply_localized"].lower()

    # Turn 6: Request complete complaint details
    r6 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Show complete complaint details"},
        headers=_auth_headers(citizen_token),
    )
    assert r6.status_code == 200
    summary = r6.json()["extraction"]["assistant_reply_localized"]
    assert "Issue: Complete water supply outage" in summary
    assert "Duration: 5 days" in summary
    assert "Evidence: Not provided" in summary
    assert "nanded taluka" not in summary.lower()

    # Turn 7: Confirm submission
    r7 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Yes"},
        headers=_auth_headers(citizen_token),
    )
    assert r7.status_code == 200
    b7 = r7.json()
    assert b7["extraction"]["draft_stage"] == "CONFIRMED"
    assert b7["submitted_grievance"] is not None
    assert b7["submitted_grievance"]["grievance"]["category_id"] == "C004"
    assert b7["submitted_grievance"]["grievance"]["tracking_code"].startswith("GRV-LIVE-")


def test_second_round_audit_rejection_correction_location_and_no_false_submit(
    client, monkeypatch
) -> None:
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "groq_api_key", "")

    citizen_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}
    ).json()["access_token"]

    r1 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "There is no water supply in Nanded Airport Road, Sangvi. We have not received water for 5 days."},
        headers=_auth_headers(citizen_token),
    )
    assert r1.status_code == 200
    draft_id = r1.json()["draft_id"]
    assert r1.json()["extraction"]["citizen_provided_location"] == "Nanded Airport Road, Sangvi"

    r2 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Completely stopped. No water is coming at all."},
        headers=_auth_headers(citizen_token),
    )
    assert r2.status_code == 200
    assert "complete water outage" in r2.json()["extraction"]["assistant_reply_localized"].lower()

    r3 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "It is affecting our entire street. Around 20 families are facing this issue."},
        headers=_auth_headers(citizen_token),
    )
    assert r3.status_code == 200

    r4 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "I don't have any photo right now."},
        headers=_auth_headers(citizen_token),
    )
    assert r4.status_code == 200

    # Meta question ("aapka nam kya he") keeps draft intact without submitting
    r_id = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "aapka nam kya he"},
        headers=_auth_headers(citizen_token),
    )
    assert r_id.status_code == 200
    assert r_id.json()["submitted_grievance"] is None
    assert "samadhansetu" in r_id.json()["extraction"]["assistant_reply_localized"].lower()

    # Rejection with inline corrections must NOT submit, must preserve 5 days & 20 families
    r_rej = client.post(
        "/api/v1/grievances/intake-draft",
        data={
            "draft_id": draft_id,
            "text": "No. The location is specifically Nanded Airport Road, Sangvi, not just Nanded. Also, this is a complete water outage, not irregular water supply.",
        },
        headers=_auth_headers(citizen_token),
    )
    assert r_rej.status_code == 200
    b_rej = r_rej.json()
    assert b_rej["submitted_grievance"] is None
    assert b_rej["extraction"]["draft_stage"] == "READY_FOR_REVIEW"
    assert b_rej["extraction"]["citizen_provided_location"] == "Nanded Airport Road, Sangvi"
    assert b_rej["extraction"]["duration_text"] == "5 days"
    assert "20 families" in b_rej["extraction"]["affected_scope"].lower()
    assert b_rej["extraction"]["evidence_status"] == "unavailable"
    assert "Category: Water Supply\n" in b_rej["extraction"]["assistant_reply_localized"]
    assert "Location: Nanded Airport Road, Sangvi" in b_rej["extraction"]["assistant_reply_localized"]

    # Explicit Yes submits cleanly
    r_yes = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Yes"},
        headers=_auth_headers(citizen_token),
    )
    assert r_yes.status_code == 200
    assert r_yes.json()["submitted_grievance"]["grievance"]["broad_location_locality"] == "Airport Road, Sangvi"
    assert r_yes.json()["submitted_grievance"]["grievance"]["tracking_code"].startswith("GRV-LIVE-")


def test_dynamic_category_creation_indexes_pgvector_and_enforces_policy(client, db_session_factory) -> None:
    admin_token = client.post(
        "/api/v1/auth/demo-login", json={"demo_persona": "ADMIN"}
    ).json()["access_token"]

    # 1. Sensitive + auto_resolution_allowed=True must be rejected cleanly
    bad = client.post(
        "/api/v1/categories",
        json={
            "category_id": "C098",
            "category": "Test Sensitive",
            "subcategory": "Test",
            "responsible_department_id": "D008",
            "sensitive": True,
            "auto_resolution_allowed": True,
        },
        headers=_auth_headers(admin_token),
    )
    assert bad.status_code == 422

    # 2. Admin adds a brand-new active category without touching any Python keyword files
    created = client.post(
        "/api/v1/categories",
        json={
            "category_id": "C099",
            "category": "Municipal Civic Services",
            "subcategory": "Stray animal and dog bite menace",
            "responsible_department_id": "D008",
            "sla_days": 2,
            "default_priority": "HIGH",
            "description": "Complaints about aggressive stray dogs, cattle on roads, or animal bites in residential wards.",
        },
        headers=_auth_headers(admin_token),
    )
    assert created.status_code == 201
    body = created.json()
    assert body["category_id"] == "C099"
    assert body["is_active"] is True

    # 3. Verify embedding row was incrementally created via PgCategorySearchPort
    from app.repositories.ai_ports import PgCategorySearchPort

    with db_session_factory() as sess:
        meta = PgCategorySearchPort(sess).get_category_embedding_metadata()
        assert "C099" in meta

    # 4. Deactivate C099 -> excluded from default GET /categories list
    deact = client.patch(
        "/api/v1/categories/C099",
        json={"is_active": False},
        headers=_auth_headers(admin_token),
    )
    assert deact.status_code == 200
    assert deact.json()["is_active"] is False

    active_ids = {c["category_id"] for c in client.get("/api/v1/categories", headers=_auth_headers(admin_token)).json()}
    assert "C099" not in active_ids


def test_intake_reuses_persisted_category_embeddings_across_engine_instances(
    db_session_factory, test_settings
) -> None:
    from app.services.engine_factory import build_ai_engine, set_shared_encoder_for_tests

    class CountingEncoder:
        def __init__(self) -> None:
            self.calls = 0

        def encode_one(self, text: str) -> list[float]:
            self.calls += 1
            vector = [0.0] * 768
            vector[0] = 1.0
            return vector

    encoder = CountingEncoder()
    set_shared_encoder_for_tests(encoder)

    with db_session_factory() as session:
        first_engine = build_ai_engine(session, test_settings)
        categories = first_engine.catalog_port.list_categories()
        departments = first_engine.department_port.list_departments()
        first_engine.category_classifier.retrieve_candidates(
            "water supply issue",
            categories,
            departments=departments,
        )
        category_embedding_calls = encoder.calls - 1
        assert category_embedding_calls == len([category for category in categories if category.is_active])
        session.commit()

    with db_session_factory() as session:
        next_engine = build_ai_engine(session, test_settings)
        next_engine.category_classifier.retrieve_candidates(
            "water supply is interrupted",
            next_engine.catalog_port.list_categories(),
            departments=next_engine.department_port.list_departments(),
        )

    assert encoder.calls == category_embedding_calls + 2


def test_multi_issue_submit_creates_prepopulated_follow_up_draft(client, monkeypatch) -> None:
    from samadhan_ai.contracts import ExtractedIssueItem, IntakeDraftOutput, IntakeExtraction
    from samadhan_ai.nodes.intake_node import IntakeAgent

    def _mock_multi_extract(self, draft_input, categories):
        return IntakeDraftOutput(
            extraction=IntakeExtraction(
                intent_scope="NEW_GRIEVANCE",
                draft_stage="READY_FOR_REVIEW",
                detected_language="en",
                response_style="en",
                original_text=draft_input.raw_text or "",
                normalized_text_en="Complete water outage at Degloor Main Bazaar for 5 days.",
                ai_summary="Water outage at Degloor Main Bazaar.",
                suggested_category_id="C004",
                suggested_category_name="Water Supply",
                suggested_subcategory="Irregular water supply",
                broad_location_taluka="Degloor",
                broad_location_locality="Main Bazaar",
                duration_text="5 days",
                confidence=0.95,
                missing_fields=[],
                additional_issues=["Roads and Infrastructure (Potholes / damaged roads)"],
                additional_issue_records=[
                    ExtractedIssueItem(
                        category_id="C001",
                        category_name="Roads and Infrastructure",
                        subcategory="Potholes / damaged roads",
                        description="Large pothole at Degloor Main Bazaar",
                        location="Degloor Main Bazaar",
                        duration_text="5 days",
                        missing_fields=[],
                        ready=True,
                    )
                ],
                confirmation_prompt_localized="Ready to submit.",
                assistant_reply_localized="Ready to submit.",
                ready_to_submit=True,
                used_fallback=False,
            ),
            model_used="mock-multi",
        )

    monkeypatch.setattr(IntakeAgent, "extract_draft", _mock_multi_extract)

    citizen_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}).json()["access_token"]
    draft_res = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "5 days no water and large pothole at Degloor Main Bazaar"},
        headers=_auth_headers(citizen_token),
    )
    assert draft_res.status_code == 200
    draft_id = draft_res.json()["draft_id"]

    sub_res = client.post(
        "/api/v1/grievances",
        json={"draft_id": draft_id, "idempotency_key": "idem-multi-followup-1"},
        headers=_auth_headers(citizen_token),
    )
    assert sub_res.status_code == 201
    sub_body = sub_res.json()
    assert sub_body["grievance"]["category_id"] == "C004"
    assert sub_body["follow_up_draft_id"] is not None

    active_res = client.get("/api/v1/grievances/drafts/active", headers=_auth_headers(citizen_token))
    assert active_res.status_code == 200
    active_body = active_res.json()
    assert active_body["draft_id"] == sub_body["follow_up_draft_id"]
    assert active_body["extraction"]["suggested_category_id"] == "C001"
    assert active_body["extraction"]["broad_location_taluka"] == "Degloor"


def test_multi_issue_unified_submit_creates_dedicated_linked_grievances(client, monkeypatch) -> None:
    from samadhan_ai.contracts import ExtractedIssueItem, IntakeDraftOutput, IntakeExtraction
    from samadhan_ai.nodes.intake_node import IntakeAgent

    def _mock_multi_extract(self, draft_input, categories):
        return IntakeDraftOutput(
            extraction=IntakeExtraction(
                intent_scope="NEW_GRIEVANCE",
                draft_stage="READY_FOR_REVIEW",
                detected_language="en",
                response_style="en",
                original_text=draft_input.raw_text or "",
                normalized_text_en="Complete water outage and large pothole at Degloor Main Bazaar.",
                ai_summary="Water outage at Degloor Main Bazaar.",
                suggested_category_id="C004",
                suggested_category_name="Water Supply",
                suggested_subcategory="Irregular water supply",
                broad_location_taluka="Degloor",
                broad_location_locality="Main Bazaar",
                duration_text="5 days",
                confidence=0.95,
                missing_fields=[],
                additional_issues=["Roads and Infrastructure (Potholes / damaged roads)"],
                additional_issue_records=[
                    ExtractedIssueItem(
                        category_id="C001",
                        category_name="Roads and Infrastructure",
                        subcategory="Potholes / damaged roads",
                        description="Large pothole on the main road",
                        location="Wrong Other Place",
                        duration_text="5 days",
                        missing_fields=[],
                        ready=True,
                    )
                ],
                confirmation_prompt_localized="Ready to submit.",
                assistant_reply_localized="Ready to submit.",
                ready_to_submit=True,
                used_fallback=False,
            ),
            model_used="mock-multi",
        )

    monkeypatch.setattr(IntakeAgent, "extract_draft", _mock_multi_extract)

    citizen_token = client.post("/api/v1/auth/demo-login", json={"demo_persona": "CITIZEN"}).json()["access_token"]
    draft_res = client.post(
        "/api/v1/grievances/intake-draft",
        data={"text": "Amchya area madhe 5 divas pani nahi yet ani road var motha khadda aahe"},
        headers=_auth_headers(citizen_token),
    )
    assert draft_res.status_code == 200
    draft_id = draft_res.json()["draft_id"]

    sub_res = client.post(
        "/api/v1/grievances",
        json={
            "draft_id": draft_id,
            "idempotency_key": "idem-multi-unified-1",
            "confirmed_taluka": "Degloor",
            "confirmed_locality": "Main Bazaar",
            "submit_additional_issues": True,
        },
        headers=_auth_headers(citizen_token),
    )
    assert sub_res.status_code == 201
    body = sub_res.json()
    assert body["grievance"]["category_id"] == "C004"
    assert len(body["additional_grievances"]) == 1
    sec = body["additional_grievances"][0]
    assert sec["category_id"] == "C001"
    assert sec["tracking_code"] != body["grievance"]["tracking_code"]
    assert sec["department_id"] != body["grievance"]["department_id"]
    # Strictly shares verified primary location so admin/officers never see mismatched location
    assert sec["broad_location_taluka"] == "Degloor"
    assert sec["broad_location_locality"] == "Main Bazaar"
    assert body["follow_up_draft_id"] is None

