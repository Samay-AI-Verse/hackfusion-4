"""Hybrid RAG retrieval and configurable spatio-temporal duplicate detection."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Protocol, Sequence

import numpy as np

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import DuplicateCandidate, SimilarCaseMatch
from samadhan_ai.ports import VectorSearchPort

logger = logging.getLogger(__name__)


class TextEncoderPort(Protocol):
    def encode_one(self, text: str) -> list[float]: ...


class LocalMultilingualEncoder:
    """Lazy-loaded SentenceTransformer matching pgvector dimension configuration.

    Loads from local Hugging Face cache first (`local_files_only=True`) to avoid slow
    unauthenticated HF Hub network checks on every restart.
    """

    def __init__(self, model_name: str, expected_dim: int) -> None:
        import threading

        self.model_name = model_name
        self.expected_dim = expected_dim
        self._model = None
        self._lock = threading.Lock()

    def _ensure_model(self):
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is not None:
                return self._model
            from sentence_transformers import SentenceTransformer

            try:
                self._model = SentenceTransformer(self.model_name, local_files_only=True)
            except Exception as exc:
                # First run on a fresh machine without local cache: download once
                logger.info(
                    "Local cache miss for embedding model '%s' (%s); downloading from HF Hub.",
                    self.model_name,
                    type(exc).__name__,
                )
                self._model = SentenceTransformer(self.model_name)
        return self._model

    def warmup(self) -> None:
        """Pre-load embedding weights into memory (safe to call in a background startup thread)."""
        self._ensure_model()

    def encode_batch(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        model = self._ensure_model()
        vectors = model.encode(
            texts,
            convert_to_numpy=True,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        arr = np.asarray(vectors, dtype=np.float32)
        if arr.shape != (len(texts), self.expected_dim):
            raise ValueError(
                f"Embedding dim mismatch for '{self.model_name}': expected "
                f"({len(texts)}, {self.expected_dim}), got {arr.shape}"
            )
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        arr = np.divide(arr, norms, out=arr, where=norms > 0)
        return arr.tolist()

    def encode_one(self, text: str) -> list[float]:
        return self.encode_batch([text])[0]


def _normalize_vectors(vectors: list[list[float]], expected_dim: int, model_name: str) -> list[list[float]]:
    arr = np.asarray(vectors, dtype=np.float32)
    if arr.shape != (len(vectors), expected_dim):
        raise ValueError(
            f"Embedding dim mismatch for '{model_name}': expected "
            f"({len(vectors)}, {expected_dim}), got {arr.shape}"
        )
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    arr = np.divide(arr, norms, out=arr, where=norms > 0)
    return arr.tolist()


class GeminiEmbeddingEncoder:
    """Zero-RAM API encoder via Google Gemini Embedding API (supports outputDimensionality=768)."""

    def __init__(
        self,
        api_key: str,
        model_name: str = "gemini-embedding-001",
        expected_dim: int = 768,
        timeout_seconds: float = 20.0,
    ) -> None:
        self.api_key = api_key.strip()
        self.model_name = model_name or "gemini-embedding-001"
        self.expected_dim = expected_dim
        self.timeout_seconds = timeout_seconds

    def warmup(self) -> None:
        return None

    def encode_batch(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        if not self.api_key:
            raise RuntimeError("GEMINI_API_KEY is not configured for gemini embedding provider.")
        import json
        import urllib.request

        endpoint = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self.model_name}:batchEmbedContents?key={self.api_key}"
        )
        payload = {
            "requests": [
                {
                    "model": f"models/{self.model_name}",
                    "content": {"parts": [{"text": t}]},
                    "outputDimensionality": self.expected_dim,
                }
                for t in texts
            ]
        }
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        vectors = [item["values"] for item in body.get("embeddings", [])]
        return _normalize_vectors(vectors, self.expected_dim, self.model_name)

    def encode_one(self, text: str) -> list[float]:
        return self.encode_batch([text])[0]


class HuggingFaceEmbeddingEncoder:
    """Zero-RAM API encoder via Hugging Face Inference Router (supports open-source Indic SBERT)."""

    def __init__(
        self,
        api_token: str,
        model_name: str = "l3cube-pune/indic-sentence-similarity-sbert",
        expected_dim: int = 768,
        timeout_seconds: float = 30.0,
    ) -> None:
        self.api_token = api_token.strip()
        self.model_name = model_name
        self.expected_dim = expected_dim
        self.timeout_seconds = timeout_seconds

    def warmup(self) -> None:
        return None

    def encode_batch(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        if not self.api_token:
            raise RuntimeError("HF_TOKEN is not configured for huggingface embedding provider.")
        import json
        import urllib.request

        endpoint = f"https://router.huggingface.co/hf-inference/models/{self.model_name}/pipeline/feature-extraction"
        req = urllib.request.Request(
            endpoint,
            data=json.dumps({"inputs": texts, "options": {"wait_for_model": True}}).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        # Mean-pool token vectors if API returns 3D tensor
        vectors: list[list[float]] = []
        for item in raw:
            if item and isinstance(item[0], list):
                pooled = np.mean(np.asarray(item, dtype=np.float32), axis=0).tolist()
                vectors.append(pooled)
            else:
                vectors.append(item)
        return _normalize_vectors(vectors, self.expected_dim, self.model_name)

    def encode_one(self, text: str) -> list[float]:
        return self.encode_batch([text])[0]


class DisabledEmbeddingEncoder:
    """Safe no-op encoder for ultra-low-RAM deployments without embedding API keys."""

    def __init__(self, expected_dim: int = 768) -> None:
        self.model_name = "disabled"
        self.expected_dim = expected_dim

    def warmup(self) -> None:
        return None

    def encode_batch(self, texts: list[str]) -> list[list[float]]:
        raise RuntimeError("Embeddings disabled on low-RAM runtime (set EMBEDDING_PROVIDER=gemini or huggingface).")

    def encode_one(self, text: str) -> list[float]:
        raise RuntimeError("Embeddings disabled on low-RAM runtime (set EMBEDDING_PROVIDER=gemini or huggingface).")


def build_encoder(settings: AICoreSettings) -> TextEncoderPort:
    provider = (settings.embedding_provider or "local").strip().lower()
    if provider == "gemini" and settings.gemini_api_key:
        return GeminiEmbeddingEncoder(
            api_key=settings.gemini_api_key,
            model_name=(
                settings.embedding_model
                if "gemini" in (settings.embedding_model or "").lower()
                else "gemini-embedding-001"
            ),
            expected_dim=settings.embedding_dim,
        )
    if provider in ("huggingface", "hf") and settings.hf_token:
        return HuggingFaceEmbeddingEncoder(
            api_token=settings.hf_token,
            model_name=settings.embedding_model,
            expected_dim=settings.embedding_dim,
        )
    if provider == "disabled":
        return DisabledEmbeddingEncoder(expected_dim=settings.embedding_dim)
    if provider in ("gemini", "huggingface", "hf"):
        logger.warning(
            "EMBEDDING_PROVIDER='%s' requested but API key missing; disabling embeddings to avoid OOM.",
            provider,
        )
        return DisabledEmbeddingEncoder(expected_dim=settings.embedding_dim)
    return LocalMultilingualEncoder(
        model_name=settings.embedding_model,
        expected_dim=settings.embedding_dim,
    )


@dataclass
class RetrievalBundle:
    similar_cases: list[SimilarCaseMatch]
    duplicate_candidates: list[DuplicateCandidate]
    rag_degraded: bool = False
    error_message: str | None = None


class GrievanceRetriever:
    """Retrieves precedent cases and recent duplicate candidates without silent drops."""

    def __init__(
        self,
        vector_port: VectorSearchPort,
        settings: AICoreSettings,
        encoder: TextEncoderPort | None = None,
    ) -> None:
        self.vector_port = vector_port
        self.settings = settings
        self.encoder = encoder or LocalMultilingualEncoder(
            model_name=settings.embedding_model,
            expected_dim=settings.embedding_dim,
        )

    def retrieve(
        self,
        query_text: str,
        taluka: str | None,
        exclude_grievance_id: str | None = None,
    ) -> RetrievalBundle:
        try:
            embedding = self.encoder.encode_one(query_text)
            if len(embedding) != self.settings.embedding_dim:
                raise ValueError(
                    f"Vector dimension mismatch: expected {self.settings.embedding_dim}, got {len(embedding)}"
                )

            similar = self.vector_port.search_similar(
                query_embedding=embedding,
                top_k=self.settings.rag_top_k,
                min_similarity=self.settings.rag_min_similarity,
                taluka=None,  # Search district-wide for precedent solutions
            )

            duplicates: list[DuplicateCandidate] = []
            if taluka and taluka.strip():
                duplicates = self.vector_port.find_recent_duplicate_candidates(
                    query_embedding=embedding,
                    taluka=taluka.strip(),
                    window_days=self.settings.duplicate_time_window_days,
                    min_similarity=self.settings.duplicate_similarity_threshold,
                    exclude_grievance_id=exclude_grievance_id,
                )

            return RetrievalBundle(
                similar_cases=similar,
                duplicate_candidates=duplicates,
                rag_degraded=False,
            )
        except Exception as exc:
            logger.warning("Vector RAG retrieval degraded safely: %s", exc)
            return RetrievalBundle(
                similar_cases=[],
                duplicate_candidates=[],
                rag_degraded=True,
                error_message=str(exc),
            )
