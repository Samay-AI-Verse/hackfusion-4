"""Optional APScheduler background SLA scanner."""

from __future__ import annotations

import logging

from apscheduler.schedulers.background import BackgroundScheduler

from app.core.database import init_db_session_factory
from app.services.sla_service import scan_open_grievances

logger = logging.getLogger(__name__)


def start_sla_scheduler(interval_minutes: int = 5) -> BackgroundScheduler:
    scheduler = BackgroundScheduler()
    session_factory = init_db_session_factory()

    def _job() -> None:
        session = session_factory()
        try:
            created = scan_open_grievances(session)
            if created:
                logger.info("APScheduler SLA scan created %d alerts.", len(created))
        except Exception as exc:
            logger.warning("APScheduler SLA scan error: %s", exc)
        finally:
            session.close()

    scheduler.add_job(_job, "interval", minutes=interval_minutes, id="sla_breach_scan")
    scheduler.start()
    return scheduler
