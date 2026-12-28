"""Dynamic semantic category indexing and top-k multilingual retrieval using pgvector or in-memory fallback."""

from __future__ import annotations

import hashlib
import logging
import time
from typing import Sequence

import numpy as np

from samadhan_ai.contracts import (
    CategoryEmbeddingRecord,
    CategoryMatchCandidate,
    CategoryPolicyRecord,
    DepartmentRecord,
)
from samadhan_ai.ports import CategorySearchPort
from samadhan_ai.rag.retriever import TextEncoderPort

logger = logging.getLogger(__name__)

CATEGORY_EMBEDDING_VERSION = "v1"


def build_category_embedding_text(
    category: CategoryPolicyRecord,
    department: DepartmentRecord | None = None,
) -> str:
    """Build rich semantic text from category + department metadata without hardcoded keywords."""
    parts = [
        f"Category: {category.category}",
        f"Subcategory: {category.subcategory}",
        f"Department: {category.responsible_department}",
    ]
    if category.description:
        parts.append(f"Description: {category.description}")
    if department and department.service_scope:
        parts.append(f"Service Scope: {department.service_scope}")
    if category.policy_note:
        parts.append(f"Notes: {category.policy_note}")
    return " | ".join(parts)


def compute_content_hash(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


class SemanticCategoryClassifier:
    """Maintains incremental category embeddings and retrieves top-k active category candidates."""

    def __init__(
        self,
        encoder: TextEncoderPort,
        model_name: str,
        expected_dim: int = 768,
        category_search_port: CategorySearchPort | None = None,
        embedding_version: str = CATEGORY_EMBEDDING_VERSION,
    ) -> None:
        self.encoder = encoder
        self.model_name = model_name
        self.expected_dim = expected_dim
        self.category_search_port = category_search_port
        self.embedding_version = embedding_version
        # In-memory incremental index keyed by category_id -> (content_hash, vec, CategoryPolicyRecord)
        self._memory_cache: dict[str, tuple[str, np.ndarray, CategoryPolicyRecord]] = {}
        self._cache_version_key: tuple[str, str] = (model_name, embedding_version)

    def _encode_batch_or_one(self, texts: Sequence[str]) -> list[list[float]]:
        if hasattr(self.encoder, "encode_batch"):
            return self.encoder.encode_batch(list(texts))  # type: ignore[attr-defined]
        return [self.encoder.encode_one(t) for t in texts]

    def sync_categories(
        self,
        categories: Sequence[CategoryPolicyRecord],
        departments: Sequence[DepartmentRecord] | None = None,
    ) -> int:
        """Incrementally compute embeddings ONLY for new/changed active categories."""
        active_cats = [c for c in categories if c.is_active]
        dept_map = {d.department_id: d for d in (departments or [])}

        if self.category_search_port is not None:
            existing_meta = self.category_search_port.get_category_embedding_metadata()
            to_upsert: list[tuple[CategoryPolicyRecord, str, str]] = []
            for cat in active_cats:
                content = build_category_embedding_text(cat, dept_map.get(cat.responsible_department_id))
                c_hash = compute_content_hash(content)
                prev = existing_meta.get(cat.category_id)
                if prev != (c_hash, self.model_name, self.embedding_version):
                    to_upsert.append((cat, content, c_hash))
            if not to_upsert:
                return 0
            vectors = self._encode_batch_or_one([item[1] for item in to_upsert])
            records: list[CategoryEmbeddingRecord] = []
            for (cat, content, c_hash), vec in zip(to_upsert, vectors):
                if len(vec) != self.expected_dim:
                    raise ValueError(
                        f"Category embedding dim mismatch: expected {self.expected_dim}, got {len(vec)}"
                    )
                records.append(
                    CategoryEmbeddingRecord(
                        category_id=cat.category_id,
                        embedding=vec,
                        embedding_model=self.model_name,
                        embedding_version=self.embedding_version,
                        content_hash=c_hash,
                        content_for_embedding=content,
                    )
                )
            return self.category_search_port.upsert_category_embeddings(records)

        # In-memory incremental cache when no DB CategorySearchPort is wired
        if self._cache_version_key != (self.model_name, self.embedding_version):
            self._memory_cache.clear()
            self._cache_version_key = (self.model_name, self.embedding_version)

        active_ids = {c.category_id for c in active_cats}
        for stale_id in [k for k in self._memory_cache if k not in active_ids]:
            del self._memory_cache[stale_id]

        to_encode: list[tuple[CategoryPolicyRecord, str, str]] = []
        for cat in active_cats:
            content = build_category_embedding_text(cat, dept_map.get(cat.responsible_department_id))
            c_hash = compute_content_hash(content)
            cached = self._memory_cache.get(cat.category_id)
            if cached is None or cached[0] != c_hash:
                to_encode.append((cat, content, c_hash))
            elif cached[2] != cat:
                self._memory_cache[cat.category_id] = (cached[0], cached[1], cat)

        if not to_encode:
            return 0

        vectors = self._encode_batch_or_one([item[1] for item in to_encode])
        for (cat, _, c_hash), vec in zip(to_encode, vectors):
            arr = np.asarray(vec, dtype=np.float32)
            if arr.shape != (self.expected_dim,):
                raise ValueError(
                    f"Category embedding dim mismatch: expected {self.expected_dim}, got {arr.shape}"
                )
            norm = float(np.linalg.norm(arr))
            if norm > 0:
                arr = arr / norm
            self._memory_cache[cat.category_id] = (c_hash, arr, cat)
        return len(to_encode)

    def retrieve_candidates(
        self,
        query_text: str,
        categories: Sequence[CategoryPolicyRecord],
        departments: Sequence[DepartmentRecord] | None = None,
        top_k: int = 5,
    ) -> tuple[list[CategoryMatchCandidate], bool]:
        """Return (top_k active CategoryMatchCandidate list, semantic_degraded flag)."""
        active_cats = [c for c in categories if c.is_active]
        if not active_cats:
            return [], False

        try:
            sync_started_at = time.monotonic()
            indexed_count = self.sync_categories(active_cats, departments=departments)
            logger.info(
                "intake_phase phase=category_index_sync duration_ms=%.1f indexed=%s total=%s",
                (time.monotonic() - sync_started_at) * 1000,
                indexed_count,
                len(active_cats),
            )
            embedding_started_at = time.monotonic()
            q_vec = self.encoder.encode_one(query_text)
            logger.info(
                "intake_phase phase=category_query_embedding duration_ms=%.1f",
                (time.monotonic() - embedding_started_at) * 1000,
            )
            if len(q_vec) != self.expected_dim:
                raise ValueError(
                    f"Query embedding dim mismatch: expected {self.expected_dim}, got {len(q_vec)}"
                )

            if self.category_search_port is not None:
                search_started_at = time.monotonic()
                matches = self.category_search_port.search_categories(
                    query_embedding=q_vec,
                    top_k=top_k,
                    active_only=True,
                )
                logger.info(
                    "intake_phase phase=category_vector_search duration_ms=%.1f",
                    (time.monotonic() - search_started_at) * 1000,
                )
                return matches[:top_k], False

            q = np.asarray(q_vec, dtype=np.float32)
            q_norm = float(np.linalg.norm(q))
            if q_norm > 0:
                q = q / q_norm

            scored: list[tuple[CategoryPolicyRecord, float]] = []
            for cat in active_cats:
                cached = self._memory_cache.get(cat.category_id)
                if cached is None:
                    continue
                sim = float(np.dot(q, cached[1]))
                scored.append((cat, sim))

            scored.sort(key=lambda item: item[1], reverse=True)
            results = [
                CategoryMatchCandidate(
                    category_id=cat.category_id,
                    category=cat.category,
                    subcategory=cat.subcategory,
                    responsible_department=cat.responsible_department,
                    description=cat.description,
                    sensitive=cat.sensitive,
                    identity_hiding=cat.identity_hiding,
                    similarity_score=round(float(sim), 4),
                )
                for cat, sim in scored[:top_k]
            ]
            return results, False
        except Exception as exc:
            logger.warning("Semantic category retrieval degraded: %s", exc)
            return [], True
