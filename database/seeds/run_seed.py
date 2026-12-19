"""CLI seed runner: loads CSVs, pgvector embeddings, and synthetic demo accounts."""

from __future__ import annotations

import os
from pathlib import Path

import bcrypt
from sqlalchemy import create_engine, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from Data.ingestion.loader import ingest_csvs_and_vectors
from database.schema import User

DEMO_USERS = [
    {
        "email": "citizen.demo@samadhansetu.invalid",
        "password": "DemoCitizen#2026",
        "full_name": "Aarav Deshmukh (Demo Citizen)",
        "role": "CITIZEN",
        "department_id": None,
        "preferred_language": "mr",
    },
    {
        "email": "officer.pwd@samadhansetu.invalid",
        "password": "DemoOfficer#2026",
        "full_name": "PWD Duty Officer (Demo)",
        "role": "OFFICER",
        "department_id": "D001",
        "preferred_language": "en",
    },
    {
        "email": "officer.women@samadhansetu.invalid",
        "password": "DemoOfficer#2026",
        "full_name": "Women Support Cell Officer (Demo)",
        "role": "OFFICER",
        "department_id": "D017",
        "preferred_language": "mr",
    },
    {
        "email": "admin.district@samadhansetu.invalid",
        "password": "DemoAdmin#2026",
        "full_name": "District Grievance Coordinator (Demo)",
        "role": "ADMIN",
        "department_id": "D020",
        "preferred_language": "en",
    },
]


def _hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def seed_demo_users(session: Session) -> int:
    for item in DEMO_USERS:
        stmt = (
            pg_insert(User)
            .values(
                email=item["email"],
                password_hash=_hash_password(item["password"]),
                full_name=item["full_name"],
                role=item["role"],
                department_id=item["department_id"],
                preferred_language=item["preferred_language"],
                is_demo_account=True,
            )
            .on_conflict_do_nothing(index_elements=[User.email])
        )
        session.execute(stmt)
    session.commit()
    return len(session.scalars(select(User.id)).all())


def main() -> None:
    sync_url = os.getenv(
        "SYNC_DATABASE_URL",
        "postgresql+psycopg://samadhan:samadhan_dev_password@localhost:5432/samadhan_setu",
    )
    raw_dir = Path(os.getenv("RAW_DATA_DIR", "Data/raw"))
    engine = create_engine(sync_url, future=True)

    with Session(engine) as session:
        counts = ingest_csvs_and_vectors(session=session, raw_dir=raw_dir)
        user_count = seed_demo_users(session=session)
        counts["users"] = user_count

    print("Seed completed:", counts)


if __name__ == "__main__":
    main()
