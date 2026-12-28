"""Durable outbound/inbound communication worker."""

from __future__ import annotations

from apscheduler.schedulers.background import BackgroundScheduler

from app.core.config import get_settings
from app.core.database import init_db_session_factory
from app.services.notification_service import process_pending_communications


def start_communication_scheduler(interval_seconds: int = 20) -> BackgroundScheduler:
    settings = get_settings()
    session_factory = init_db_session_factory()
    scheduler = BackgroundScheduler()

    def _job() -> None:
        session = session_factory()
        try:
            process_pending_communications(session, settings)
        finally:
            session.close()

    scheduler.add_job(
        _job,
        "interval",
        seconds=interval_seconds,
        id="communication_delivery",
        max_instances=1,
        coalesce=True,
    )
    scheduler.start()
    return scheduler
