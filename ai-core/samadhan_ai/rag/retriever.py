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

    def encode_one(self, text: str) -> list[float]:
        model = self._ensure_model()
        vec = model.encode([text], convert_to_numpy=True, normalize_embeddings=True, show_progress_bar=False)[0]
        arr = np.asarray(vec, dtype=np.float32)
        if arr.shape != (self.expected_dim,):
            raise ValueError(
                f"Embedding dim mismatch for '{self.model_name}': expected {self.expected_dim}, got {arr.shape}"
            )
        norm = float(np.linalg.norm(arr))
        if norm > 0:
            arr = arr / norm
        return arr.tolist()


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
