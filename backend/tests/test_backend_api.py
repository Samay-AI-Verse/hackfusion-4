"""Comprehensive FastAPI lifecycle, RBAC, HITL resume, PII masking, SLA, and auth tests."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.core.config import BackendSettings, get_settings
# pyrefly: ignore[missing-import]
from database.schema import Grievance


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


def test_standard_auth_register_and_login_flow(client) -> None:
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "meera.patil@example.com",
            "password": "StrongPassword#123",
            "full_name": "Meera Patil",
            "preferred_language": "mr",
        },
    )
    assert reg.status_code == 201
    assert reg.json()["user"]["role"] == "CITIZEN"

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

    # 1. First routine ticket -> auto-routes, creates mock work-order & AI_SYSTEM auto-resolves (Scenario 1)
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
    assert g1_res.json()["triage_status"] == "ROUTED_AND_AUTO_RESOLVED"
    assert g1_res.json()["grievance"]["status"] == "Resolved"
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

    # 4. Turn 2: supply missing taluka -> ready_to_submit becomes True and photo stays attached
    t2 = client.post(
        "/api/v1/grievances/intake-draft",
        data={"draft_id": draft_id, "text": "Bhokar bus stand road"},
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

