"""Configuration for SamadhanSetu AI Core with externalized tunable evaluation thresholds."""

from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

_INFRA_ENV = Path(__file__).resolve().parents[2] / "infrastructure" / ".env"


class AICoreSettings(BaseSettings):
    """Independent settings for AI Core; zero dependencies on backend settings."""

    model_config = SettingsConfigDict(
        env_file=(str(_INFRA_ENV), ".env"),
        extra="ignore",
    )

    # Groq LLM + Whisper STT
    groq_api_key: str = ""
    groq_llm_model: str = "openai/gpt-oss-120b"
    groq_stt_model: str = "whisper-large-v3"
    llm_temperature: float = 0.1
    llm_max_retries: int = 2
    llm_timeout_seconds: float = 25.0

    # Multilingual Embeddings: "local" (Indic SBERT), "gemini" (free API, 768-dim), "huggingface" (HF Inference API), or "disabled"
    embedding_provider: str = "local"
    embedding_model: str = "l3cube-pune/indic-sentence-similarity-sbert"
    embedding_dim: int = 768
    gemini_api_key: str = ""
    hf_token: str = ""

    # Configurable, uncalibrated initial evaluation thresholds (tuned during Day 4 eval)
    ai_confidence_threshold: float = 0.80
    # Only digital/advisory/coordination categories may be auto-resolved by AI_SYSTEM;
    # physical field complaints (roads, water, drainage, electricity) auto-route to 'In Progress'
    # with a dispatched work-order so an officer verifies ground resolution.
    auto_close_categories: tuple[str, ...] = ("C013", "C014", "C019", "C022", "C028")
    rag_min_similarity: float = 0.75
    rag_top_k: int = 5
    duplicate_similarity_threshold: float = 0.85
    duplicate_time_window_days: int = 14

    # Langfuse Observability
    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_host: str = "https://cloud.langfuse.com"
    langfuse_project_id: str = ""

    # Persistence for LangGraph PostgresSaver (optional in standalone unit tests)
    checkpointer_database_url: str = ""
