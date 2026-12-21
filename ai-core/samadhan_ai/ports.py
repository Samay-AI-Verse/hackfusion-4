"""Narrow Protocol ports implemented by backend/ (keeps ai-core independent)."""

from __future__ import annotations

from typing import Any, Protocol

from samadhan_ai.contracts import (
    ActionExecutionReceipt,
    CategoryEmbeddingRecord,
    CategoryMatchCandidate,
    CategoryPolicyRecord,
    DepartmentRecord,
    DuplicateCandidate,
    SimilarCaseMatch,
)


class CategoryCatalogPort(Protocol):
    def get_category(self, category_id: str) -> CategoryPolicyRecord | None: ...

    def list_categories(self) -> list[CategoryPolicyRecord]: ...


class DepartmentDirectoryPort(Protocol):
    def get_department(self, department_id: str) -> DepartmentRecord | None: ...

    def list_departments(self) -> list[DepartmentRecord]: ...


class CategorySearchPort(Protocol):
    def get_category_embedding_metadata(self) -> dict[str, tuple[str, str, str]]:
        """Return {category_id: (content_hash, embedding_model, embedding_version)} for incremental sync."""
        ...

    def upsert_category_embeddings(self, records: list[CategoryEmbeddingRecord]) -> int: ...

    def search_categories(
        self,
        query_embedding: list[float],
        top_k: int = 5,
        active_only: bool = True,
    ) -> list[CategoryMatchCandidate]: ...


class VectorSearchPort(Protocol):
    def search_similar(
        self,
        query_embedding: list[float],
        top_k: int,
        min_similarity: float,
        taluka: str | None = None,
    ) -> list[SimilarCaseMatch]: ...

    def find_recent_duplicate_candidates(
        self,
        query_embedding: list[float],
        taluka: str,
        window_days: int,
        min_similarity: float,
        exclude_grievance_id: str | None = None,
    ) -> list[DuplicateCandidate]: ...

    def get_category_sla_stats(self, category_id: str) -> tuple[float, float]:
        """Return (historical_breach_rate_0_to_1, historical_p75_days)."""
        ...


class ActionDispatcherPort(Protocol):
    def execute_action(
        self,
        grievance_id: str,
        action_type: str,
        payload: dict[str, Any],
        idempotency_key: str,
    ) -> ActionExecutionReceipt: ...
