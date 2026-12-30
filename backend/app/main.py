"""FastAPI application entrypoint for SamadhanSetu."""

from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.api.v1 import auth, catalog, communications, extensions, grievances, operations
from app.core.config import BackendSettings, get_settings
from app.core.database import init_db_session_factory
from app.jobs.sla_scheduler import start_sla_scheduler
from app.jobs.communication_scheduler import start_communication_scheduler

logger = logging.getLogger(__name__)


def _upgrade_database(settings: BackendSettings) -> None:
    repo_root = Path(__file__).resolve().parents[2]
    config = Config(str(repo_root / "database" / "alembic.ini"))
    config.set_main_option("script_location", str(repo_root / "database" / "migrations"))
    command.upgrade(config, "head")


def create_app() -> FastAPI:
    settings = get_settings()
    limiter = Limiter(key_func=get_remote_address, default_limits=["120/minute"])

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        settings_provider = app.dependency_overrides.get(get_settings)
        runtime_settings = settings_provider() if settings_provider else settings
        if runtime_settings.app_env.lower() in {"development", "demo"}:
            _upgrade_database(runtime_settings)
        init_db_session_factory(runtime_settings.sync_database_url)
        scheduler = (
            start_sla_scheduler(runtime_settings.sla_scan_interval_minutes)
            if runtime_settings.enable_sla_scheduler
            else None
        )
        communication_scheduler = start_communication_scheduler()
        should_warmup = (
            runtime_settings.app_env != "test"
            and runtime_settings.enable_encoder_warmup
            and not (
                runtime_settings.app_env.lower() == "production"
                and runtime_settings.embedding_provider.lower() == "local"
            )
        )
        if should_warmup:
            import threading

            from app.services.engine_factory import get_shared_encoder

            def _warmup_encoder() -> None:
                warmup_started_at = time.monotonic()
                try:
                    enc = get_shared_encoder(runtime_settings)
                    if hasattr(enc, "warmup"):
                        enc.warmup()
                    logger.info(
                        "embedding_model_warmup duration_ms=%.1f",
                        (time.monotonic() - warmup_started_at) * 1000,
                    )
                except Exception:
                    logger.exception("Embedding model warmup failed; first intake may incur model-load delay.")

            threading.Thread(target=_warmup_encoder, daemon=True, name="encoder-warmup").start()
        try:
            yield
        finally:
            if scheduler is not None:
                scheduler.shutdown(wait=False)
            communication_scheduler.shutdown(wait=False)

    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        openapi_url=f"{settings.api_v1_prefix}/openapi.json",
        docs_url="/docs",
        lifespan=lifespan,
    )
    app.state.limiter = limiter
    # pyrefly: ignore[bad-argument-type]
    app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(Exception)
    async def _unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error on %s %s: %s", request.method, request.url.path, exc)
        origin = request.headers.get("origin", "")
        headers: dict[str, str] = {}
        if origin and origin in settings.cors_origin_list:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Access-Control-Allow-Credentials"] = "true"
        return JSONResponse(
            status_code=500,
            content={"detail": f"Internal server error: {type(exc).__name__}"},
            headers=headers,
        )

    app.include_router(auth.router, prefix=settings.api_v1_prefix)
    app.include_router(catalog.router, prefix=settings.api_v1_prefix)
    app.include_router(grievances.router, prefix=settings.api_v1_prefix)
    app.include_router(operations.router, prefix=settings.api_v1_prefix)
    app.include_router(communications.router, prefix=settings.api_v1_prefix)
    app.include_router(extensions.router, prefix=settings.api_v1_prefix)

    return app


app = create_app()
