"""Backend runtime configuration via Pydantic BaseSettings."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

# pyrefly: ignore[missing-import]
from pydantic_settings import BaseSettings, SettingsConfigDict

_INFRA_ENV = Path(__file__).resolve().parents[3] / "infrastructure" / ".env"


class BackendSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(_INFRA_ENV), ".env"),
        extra="ignore",
    )

    app_name: str = "SamadhanSetu API"
    app_env: str = "development"  # development | demo | production
    api_v1_prefix: str = "/api/v1"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Security & Auth
    jwt_secret_key: str = "dev-insecure-change-me-in-production-32chars"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 480
    enable_demo_auth: bool = False
    allow_real_external_dispatch: bool = False

    # Google OAuth 2.0 / OIDC
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/api/v1/auth/google/callback"
    google_frontend_redirect_uri: str = "http://localhost:3000/login"
    google_pending_registration_expire_minutes: int = 15
    refresh_token_expire_days: int = 30
    password_reset_expire_minutes: int = 30
    password_reset_frontend_url: str = "http://localhost:3000/reset-password"

    # SMTP for password-reset email
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_starttls: bool = True
    smtp_use_ssl: bool = False

    # Meta WhatsApp Cloud API
    whatsapp_verify_token: str = ""
    whatsapp_app_secret: str = ""
    whatsapp_access_token: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_graph_api_version: str = "v23.0"
    whatsapp_template_citizen_submitted: str = ""
    whatsapp_template_citizen_status: str = ""
    whatsapp_template_staff_assignment: str = ""
    whatsapp_template_staff_status: str = ""
    whatsapp_template_language: str = "en_US"

    # Databases
    database_url: str = "postgresql+asyncpg://samadhan:samadhan_dev_password@localhost:5432/samadhan_setu"
    sync_database_url: str = "postgresql+psycopg://samadhan:samadhan_dev_password@localhost:5432/samadhan_setu"
    checkpointer_database_url: str = "postgresql://samadhan:samadhan_dev_password@localhost:5432/samadhan_setu"

    # AI Core settings pass-through
    groq_api_key: str = ""
    groq_llm_model: str = "openai/gpt-oss-120b"
    groq_stt_model: str = "whisper-large-v3"
    embedding_model: str = "l3cube-pune/indic-sentence-similarity-sbert"
    embedding_dim: int = 768
    ai_confidence_threshold: float = 0.80
    rag_min_similarity: float = 0.75
    duplicate_similarity_threshold: float = 0.85
    duplicate_time_window_days: int = 14

    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_host: str = "https://cloud.langfuse.com"
    langfuse_project_id: str = ""

    enable_sla_scheduler: bool = False
    sla_scan_interval_minutes: int = 5
    upload_dir: str = str(Path(__file__).resolve().parents[4] / "uploads")
    max_attachment_bytes: int = 5 * 1024 * 1024

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_demo_auth_allowed(self) -> bool:
        return self.enable_demo_auth and self.app_env.lower() in {"development", "demo"}


@lru_cache(maxsize=1)
def get_settings() -> BackendSettings:
    return BackendSettings()