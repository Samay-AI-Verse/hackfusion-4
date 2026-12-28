"""Constructs SamadhanAIEngine instances with persistent checkpointer and shared encoder."""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any, cast

from langgraph.checkpoint.memory import MemorySaver
from sqlalchemy.orm import Session

from app.core.config import BackendSettings
from app.repositories.ai_ports import (
    PgCategorySearchPort,
    PgVectorSearchPort,
    SqlAlchemyActionDispatcherPort,
    SqlAlchemyCategoryCatalogPort,
    SqlAlchemyDepartmentDirectoryPort,
)
from samadhan_ai.config import AICoreSettings
from samadhan_ai.engine import SamadhanAIEngine
from samadhan_ai.observability.langfuse_setup import LangfuseManager
from samadhan_ai.rag.retriever import TextEncoderPort, build_encoder

logger = logging.getLogger(__name__)

_shared_memory_checkpointer = MemorySaver()
_shared_postgres_checkpointer: Any = None
_shared_encoder: TextEncoderPort | None = None
_shared_langfuse: LangfuseManager | None = None


def get_shared_langfuse(settings: BackendSettings) -> LangfuseManager:
    global _shared_langfuse
    if _shared_langfuse is None:
        _shared_langfuse = LangfuseManager(to_ai_settings(settings))
    return _shared_langfuse


def set_shared_encoder_for_tests(encoder: TextEncoderPort | None) -> None:
    global _shared_encoder
    _shared_encoder = encoder


def get_shared_encoder(settings: BackendSettings) -> TextEncoderPort:
    global _shared_encoder
    if _shared_encoder is None:
        _shared_encoder = build_encoder(to_ai_settings(settings))
    return _shared_encoder


def get_checkpointer(settings: BackendSettings) -> Any:
    """Use PostgresSaver when Postgres is reachable; otherwise shared MemorySaver."""
    global _shared_postgres_checkpointer
    if settings.sync_database_url.startswith("sqlite"):
        return _shared_memory_checkpointer
    if _shared_postgres_checkpointer is not None:
        return _shared_postgres_checkpointer
    try:
        from langgraph.checkpoint.postgres import PostgresSaver
        from psycopg import Connection
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool

        pool = cast(
            "ConnectionPool[Connection[dict[str, Any]]]",
            ConnectionPool(
                conninfo=settings.checkpointer_database_url,
                max_size=10,
                kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
            ),
        )
        saver = PostgresSaver(pool)
        saver.setup()
        _shared_postgres_checkpointer = saver
        return saver
    except Exception as exc:
        logger.warning("PostgresSaver unavailable (%s); using shared MemorySaver.", exc)
        return _shared_memory_checkpointer


def to_ai_settings(settings: BackendSettings) -> AICoreSettings:
    return AICoreSettings(
        groq_api_key=settings.groq_api_key,
        groq_llm_model=settings.groq_llm_model,
        groq_stt_model=settings.groq_stt_model,
        embedding_provider=settings.embedding_provider,
        embedding_model=settings.embedding_model,
        embedding_dim=settings.embedding_dim,
        gemini_api_key=settings.gemini_api_key,
        hf_token=settings.hf_token,
        ai_confidence_threshold=settings.ai_confidence_threshold,
        rag_min_similarity=settings.rag_min_similarity,
        duplicate_similarity_threshold=settings.duplicate_similarity_threshold,
        duplicate_time_window_days=settings.duplicate_time_window_days,
        langfuse_public_key=settings.langfuse_public_key,
        langfuse_secret_key=settings.langfuse_secret_key,
        langfuse_host=settings.langfuse_host,
        langfuse_project_id=settings.langfuse_project_id,
        checkpointer_database_url=settings.checkpointer_database_url,
    )


def build_ai_engine(session: Session, settings: BackendSettings) -> SamadhanAIEngine:
    return SamadhanAIEngine(
        settings=to_ai_settings(settings),
        catalog_port=SqlAlchemyCategoryCatalogPort(session),
        department_port=SqlAlchemyDepartmentDirectoryPort(session),
        vector_port=PgVectorSearchPort(session),
        dispatcher_port=SqlAlchemyActionDispatcherPort(
            session, allow_real_external_dispatch=settings.allow_real_external_dispatch
        ),
        encoder=get_shared_encoder(settings),
        category_search_port=PgCategorySearchPort(session, commit_on_upsert=False),
        checkpointer=get_checkpointer(settings),
        langfuse=get_shared_langfuse(settings),
    )
