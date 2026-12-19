"""FastAPI application entrypoint for SamadhanSetu."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.api.v1 import auth, catalog, grievances, operations
from app.core.config import get_settings
from app.core.database import init_db_session_factory
from app.jobs.sla_scheduler import start_sla_scheduler


def create_app() -> FastAPI:
    settings = get_settings()
    limiter = Limiter(key_func=get_remote_address, default_limits=["120/minute"])

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        init_db_session_factory(settings.sync_database_url)
        scheduler = start_sla_scheduler(settings.sla_scan_interval_minutes) if settings.enable_sla_scheduler else None
        try:
            yield
        finally:
            if scheduler is not None:
                scheduler.shutdown(wait=False)

    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        openapi_url=f"{settings.api_v1_prefix}/openapi.json",
        docs_url="/docs",
        lifespan=lifespan,
    )
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(auth.router, prefix=settings.api_v1_prefix)
    app.include_router(catalog.router, prefix=settings.api_v1_prefix)
    app.include_router(grievances.router, prefix=settings.api_v1_prefix)
    app.include_router(operations.router, prefix=settings.api_v1_prefix)

    return app


app = create_app()
