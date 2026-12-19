"""Langfuse v3+ initialization with export-stage PII redaction and scoring helpers."""

from __future__ import annotations

import logging
from typing import Any

from samadhan_ai.config import AICoreSettings
from samadhan_ai.observability.pii_redactor import mask_otel_spans

logger = logging.getLogger(__name__)


class LangfuseManager:
    """Creates PII-safe Langfuse clients, LangChain CallbackHandlers, and public trace links."""

    def __init__(self, settings: AICoreSettings) -> None:
        self.settings = settings
        self._client: Any = None
        self.enabled = bool(settings.langfuse_public_key and settings.langfuse_secret_key)
        if self.enabled:
            self._init_client()

    def _init_client(self) -> None:
        try:
            from langfuse import Langfuse

            self._client = Langfuse(
                public_key=self.settings.langfuse_public_key,
                secret_key=self.settings.langfuse_secret_key,
                host=self.settings.langfuse_host,
                mask_otel_spans=mask_otel_spans,
            )
        except Exception as exc:
            logger.warning("Langfuse initialization failed; tracing disabled: %s", exc)
            self.enabled = False
            self._client = None

    def create_callback_handler(self) -> Any | None:
        if not self.enabled:
            return None
        try:
            from langfuse.langchain import CallbackHandler

            return CallbackHandler()
        except Exception as exc:
            logger.warning("Failed to construct Langfuse CallbackHandler: %s", exc)
            return None

    def build_trace_url(self, trace_id: str | None) -> str | None:
        if not trace_id:
            return None
        host = self.settings.langfuse_host.rstrip("/")
        if self.settings.langfuse_project_id:
            return f"{host}/project/{self.settings.langfuse_project_id}/traces/{trace_id}"
        return f"{host}/trace/{trace_id}"

    def record_score(self, trace_id: str | None, name: str, value: float, comment: str = "") -> None:
        if not self.enabled or not self._client or not trace_id:
            return
        try:
            self._client.create_score(
                trace_id=trace_id,
                name=name,
                value=value,
                comment=comment,
            )
        except Exception as exc:
            logger.warning("Langfuse create_score failed: %s", exc)

    def flush(self) -> None:
        if self._client is not None:
            try:
                self._client.flush()
            except Exception:
                pass

    def shutdown(self) -> None:
        if self._client is not None:
            try:
                self._client.flush()
                if hasattr(self._client, "shutdown"):
                    self._client.shutdown()
            except Exception:
                pass
