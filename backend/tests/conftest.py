"""Pytest fixtures for SamadhanSetu FastAPI backend using real CSVs and in-memory SQLite."""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pgvector.sqlalchemy import Vector
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

_REPO_ROOT = Path(__file__).resolve().parents[3]
_BACKEND_ROOT = Path(__file__).resolve().parents[1]
_AI_CORE_ROOT = _REPO_ROOT / "samadhan-setu" / "ai-core"
for p in (str(_REPO_ROOT), str(_BACKEND_ROOT), str(_AI_CORE_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

# Map Postgres-only column types cleanly to SQLite for fast standalone API tests
@compiles(JSONB, "sqlite")
def _compile_jsonb_sqlite(element, compiler, **kw):
    return "JSON"


@compiles(UUID, "sqlite")
def _compile_uuid_sqlite(element, compiler, **kw):
    return "CHAR(36)"


@compiles(Vector, "sqlite")
def _compile_vector_sqlite(element, compiler, **kw):
    return "JSON"


from app.core.config import BackendSettings, get_settings
from app.core.database import get_db
from app.main import create_app
from app.services.engine_factory import set_shared_encoder_for_tests
from database.schema import Base, Department, GrievanceCategory


class _TestEncoder:
    def encode_one(self, text: str) -> list[float]:
        vec = np.zeros(768, dtype=np.float32)
        vec[0] = 1.0
        return vec.tolist()


def _seed_master_csvs(session: Session) -> None:
    raw_dir = _REPO_ROOT / "Data" / "raw"
    with (raw_dir / "department_directory.csv").open("r", encoding="utf-8-sig", newline="") as fh:
        for r in csv.DictReader(fh):
            mapping = r["jurisdiction_mapping"].strip()
            tail = mapping.split(":", 1)[1] if ":" in mapping else mapping
            talukas = [t.strip() for t in tail.split(";") if t.strip()]
            session.add(
                Department(
                    department_id=r["department_id"].strip(),
                    department_name=r["department_name"].strip(),
                    service_scope=r["service_scope"].strip(),
                    jurisdiction_type=r["jurisdiction_type"].strip(),
                    jurisdiction_mapping=mapping,
                    jurisdiction_talukas=talukas,
                    contact_email_demo=r["contact_email_demo"].strip(),
                    contact_channel=r["contact_channel"].strip(),
                    mock_webhook_id=r["mock_webhook_id"].strip(),
                    is_real_contact=r["is_real_contact"].strip().lower() == "true",
                    notes=r["notes"].strip(),
                )
            )

    with (raw_dir / "grievance_category_master.csv").open("r", encoding="utf-8-sig", newline="") as fh:
        for r in csv.DictReader(fh):
            session.add(
                GrievanceCategory(
                    category_id=r["category_id"].strip(),
                    category=r["category"].strip(),
                    subcategory=r["subcategory"].strip(),
                    responsible_department_id=r["responsible_department_id"].strip(),
                    responsible_department=r["responsible_department"].strip(),
                    default_assignee=r["default_assignee"].strip(),
                    sla_days=int(r["sla_days"]),
                    sensitive=r["sensitive"].strip().lower() == "true",
                    identity_hiding=r["identity_hiding"].strip().lower() == "true",
                    default_priority=r["default_priority"].strip(),
                    auto_resolution_allowed=r["auto_resolution_allowed"].strip().lower() == "true",
                    policy_note=r["policy_note"].strip(),
                )
            )
    session.commit()


@pytest.fixture()
def test_settings() -> BackendSettings:
    return BackendSettings(
        app_env="development",
        enable_demo_auth=True,
        groq_api_key="",  # Deterministic offline intake fallback
        sync_database_url="sqlite:///:memory:",
        ai_confidence_threshold=0.80,
    )


@pytest.fixture()
def db_session_factory():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    Base.metadata.create_all(engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    with TestingSessionLocal() as session:
        _seed_master_csvs(session)
    return TestingSessionLocal


@pytest.fixture()
def client(db_session_factory, test_settings: BackendSettings):
    set_shared_encoder_for_tests(_TestEncoder())
    app = create_app()

    def _override_db():
        db = db_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: test_settings

    with TestClient(app) as tc:
        yield tc
