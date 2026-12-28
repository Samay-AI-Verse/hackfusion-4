"""Backfill & re-embed `category_embeddings` and `grievance_embeddings` using the active embedding provider.

Inserts missing embedding rows AND updates any rows whose `embedding_model` differs
from the active provider (e.g. migrating from local Indic SBERT to Gemini `gemini-embedding-001`).

Usage (from `samadhan-setu/`):
    # Uses EMBEDDING_PROVIDER / GEMINI_API_KEY / DATABASE_URL from infrastructure/.env
    python scripts/reembed_db.py

    # Dry-run (prints counts only, no API calls or writes)
    python scripts/reembed_db.py --dry-run

    # Target a remote Neon/Postgres database directly
    python scripts/reembed_db.py --database-url "postgresql://..."
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
import time
from pathlib import Path
from urllib.parse import urlparse, urlunparse

_REPO_DIR = Path(__file__).resolve().parents[1]
_WORKSPACE_ROOT = _REPO_DIR.parent
for _p in (str(_WORKSPACE_ROOT), str(_REPO_DIR), str(_REPO_DIR / "backend"), str(_REPO_DIR / "ai-core")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from samadhan_ai.config import AICoreSettings
from samadhan_ai.rag.retriever import build_encoder
from database.schema import (
    CategoryEmbedding,
    Grievance,
    GrievanceCategory,
    GrievanceEmbedding,
)


def _normalize_sync_url(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        raise ValueError("Database URL is empty.")
    if raw.startswith("postgres://"):
        raw = "postgresql://" + raw[len("postgres://"):]
    if raw.startswith("postgresql+asyncpg://"):
        raw = "postgresql+psycopg://" + raw[len("postgresql+asyncpg://"):]
    elif raw.startswith("postgresql://"):
        raw = "postgresql+psycopg://" + raw[len("postgresql://"):]
    return raw


def _build_category_content(cat: GrievanceCategory) -> str:
    parts = [
        f"Category: {cat.category}",
        f"Subcategory: {cat.subcategory}",
        f"Department: {cat.responsible_department}",
    ]
    if cat.description:
        parts.append(f"Description: {cat.description}")
    if cat.policy_note:
        parts.append(f"Policy: {cat.policy_note}")
    return "\n".join(parts)


def _build_grievance_content(grv: Grievance) -> str:
    text_body = (grv.normalized_text_en or grv.complaint_text or "").strip()
    parts = [
        f"Issue: {text_body}",
        f"Category: {grv.category_id}",
        f"Location: {grv.broad_location_locality}, {grv.broad_location_taluka}",
    ]
    if grv.ai_summary:
        parts.append(f"Summary: {grv.ai_summary.strip()}")
    return "\n".join(parts)


def _encode_with_retry(encoder, texts: list[str], max_retries: int = 5) -> list[list[float]]:
    last_err: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            return encoder.encode_batch(texts)
        except Exception as exc:
            last_err = exc
            wait = min(2.0 ** attempt * 1.5, 25.0)
            print(f"  [retry {attempt + 1}/{max_retries}] batch failed ({exc}); waiting {wait:.1f}s...", flush=True)
            time.sleep(wait)
    raise RuntimeError(f"Embedding batch failed after {max_retries + 1} attempts: {last_err}")


def _sync_category_embeddings(
    session,
    encoder,
    batch_size: int,
    dry_run: bool,
    force_all: bool,
    delay_seconds: float,
) -> int:
    categories = list(session.scalars(select(GrievanceCategory)).all())
    existing = {e.category_id: e for e in session.scalars(select(CategoryEmbedding)).all()}

    todo: list[tuple[GrievanceCategory, CategoryEmbedding | None, str]] = []
    for cat in categories:
        emb_row = existing.get(cat.category_id)
        if emb_row is None or force_all or emb_row.embedding_model != encoder.model_name:
            todo.append((cat, emb_row, _build_category_content(cat)))

    print(
        f"[category_embeddings] total={len(categories)}, existing={len(existing)}, "
        f"to_upsert={len(todo)} (model={encoder.model_name})",
        flush=True,
    )
    if dry_run or not todo:
        return 0

    done = 0
    for i in range(0, len(todo), batch_size):
        chunk = todo[i : i + batch_size]
        texts = [item[2] for item in chunk]
        vectors = _encode_with_retry(encoder, texts)
        for (cat, emb_row, content), vec in zip(chunk, vectors):
            content_hash = hashlib.sha256(content.encode("utf-8")).hexdigest()
            if emb_row is None:
                session.add(
                    CategoryEmbedding(
                        category_id=cat.category_id,
                        embedding=vec,
                        embedding_model=encoder.model_name,
                        embedding_version="v1",
                        content_hash=content_hash,
                        content_for_embedding=content,
                    )
                )
            else:
                emb_row.embedding = vec
                emb_row.embedding_model = encoder.model_name
                emb_row.content_hash = content_hash
                emb_row.content_for_embedding = content
        session.commit()
        done += len(chunk)
        print(f"  [category_embeddings] {done}/{len(todo)} synced", flush=True)
        if delay_seconds > 0 and i + batch_size < len(todo):
            time.sleep(delay_seconds)
    return done


def _sync_grievance_embeddings(
    session,
    encoder,
    batch_size: int,
    dry_run: bool,
    force_all: bool,
    delay_seconds: float,
) -> int:
    grievances = list(session.scalars(select(Grievance)).all())
    existing = {e.grievance_id: e for e in session.scalars(select(GrievanceEmbedding)).all()}

    todo: list[tuple[Grievance, GrievanceEmbedding | None, str]] = []
    for grv in grievances:
        emb_row = existing.get(grv.id)
        if emb_row is None or force_all or emb_row.embedding_model != encoder.model_name:
            todo.append((grv, emb_row, _build_grievance_content(grv)))

    print(
        f"[grievance_embeddings] total={len(grievances)}, existing={len(existing)}, "
        f"to_upsert={len(todo)} (model={encoder.model_name})",
        flush=True,
    )
    if dry_run or not todo:
        return 0

    done = 0
    for i in range(0, len(todo), batch_size):
        chunk = todo[i : i + batch_size]
        texts = [item[2] for item in chunk]
        vectors = _encode_with_retry(encoder, texts)
        for (grv, emb_row, content), vec in zip(chunk, vectors):
            if emb_row is None:
                session.add(
                    GrievanceEmbedding(
                        grievance_id=grv.id,
                        embedding=vec,
                        embedding_model=encoder.model_name,
                        content_for_embedding=content,
                        broad_location_taluka=grv.broad_location_taluka,
                        category_id=grv.category_id,
                    )
                )
            else:
                emb_row.embedding = vec
                emb_row.embedding_model = encoder.model_name
                emb_row.content_for_embedding = content
                emb_row.broad_location_taluka = grv.broad_location_taluka
                emb_row.category_id = grv.category_id
        session.commit()
        done += len(chunk)
        print(f"  [grievance_embeddings] {done}/{len(todo)} synced", flush=True)
        if delay_seconds > 0 and i + batch_size < len(todo):
            time.sleep(delay_seconds)
    return done


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill and re-embed pgvector tables with active provider.")
    parser.add_argument("--database-url", default="", help="Override Postgres URL (e.g. Neon connection string).")
    parser.add_argument("--batch-size", type=int, default=40, help="Texts per embedding API request (default: 40).")
    parser.add_argument("--delay", type=float, default=0.5, help="Pause between batches in seconds (default: 0.5).")
    parser.add_argument("--all", action="store_true", help="Re-embed all rows even if embedding_model already matches.")
    parser.add_argument("--dry-run", action="store_true", help="Print counts without calling the API or writing.")
    args = parser.parse_args()

    from app.core.config import get_settings

    backend_settings = get_settings()
    ai_settings = AICoreSettings(
        embedding_provider=backend_settings.embedding_provider,
        embedding_model=backend_settings.embedding_model,
        embedding_dim=backend_settings.embedding_dim,
        gemini_api_key=backend_settings.gemini_api_key,
        hf_token=backend_settings.hf_token,
    )
    encoder = build_encoder(ai_settings)
    if encoder.model_name == "disabled":
        print("ERROR: Embedding encoder is disabled. Set EMBEDDING_PROVIDER=gemini and GEMINI_API_KEY first.")
        return 1

    db_url = _normalize_sync_url(
        args.database_url or os.getenv("DATABASE_URL_UNPOOLED") or backend_settings.sync_database_url
    )
    parsed = urlparse(db_url)
    safe_target = urlunparse(parsed._replace(netloc=f"{parsed.hostname}:{parsed.port or 5432}"))
    print(f"Target DB: {safe_target}{parsed.path}", flush=True)
    print(f"Encoder: {type(encoder).__name__} ({encoder.model_name}, dim={encoder.expected_dim})", flush=True)

    engine = create_engine(db_url, pool_pre_ping=True)
    SessionLocal = sessionmaker(bind=engine)
    with SessionLocal() as session:
        total = 0
        total += _sync_category_embeddings(
            session,
            encoder,
            batch_size=args.batch_size,
            dry_run=args.dry_run,
            force_all=args.all,
            delay_seconds=args.delay,
        )
        total += _sync_grievance_embeddings(
            session,
            encoder,
            batch_size=args.batch_size,
            dry_run=args.dry_run,
            force_all=args.all,
            delay_seconds=args.delay,
        )
    print(f"Done. Total rows synced: {total}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
