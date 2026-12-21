"""In-memory port implementations backed by the real CSV files for fast standalone ai-core tests."""

from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

import numpy as np

from samadhan_ai.contracts import (
    ActionExecutionReceipt,
    CategoryPolicyRecord,
    DepartmentRecord,
    DuplicateCandidate,
    SimilarCaseMatch,
)

RAW_DIR = Path(__file__).resolve().parents[3] / "Data" / "raw"
EVAL_FILE = Path(__file__).resolve().parents[3] / "Data" / "eval" / "unseen_multilingual_eval.json"


def _parse_bool(v: str) -> bool:
    return v.strip().lower() == "true"


class CsvCategoryCatalog:
    def __init__(self, csv_path: Path = RAW_DIR / "grievance_category_master.csv") -> None:
        self._items: dict[str, CategoryPolicyRecord] = {}
        desc_path = csv_path.parent / "category_descriptions.json"
        desc_map: dict[str, str] = json.loads(desc_path.read_text(encoding="utf-8")) if desc_path.exists() else {}
        with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                cid = row["category_id"].strip()
                rec = CategoryPolicyRecord(
                    category_id=cid,
                    category=row["category"].strip(),
                    subcategory=row["subcategory"].strip(),
                    responsible_department_id=row["responsible_department_id"].strip(),
                    responsible_department=row["responsible_department"].strip(),
                    default_assignee=row["default_assignee"].strip(),
                    sla_days=int(row["sla_days"]),
                    sensitive=_parse_bool(row["sensitive"]),
                    identity_hiding=_parse_bool(row["identity_hiding"]),
                    default_priority=row["default_priority"].strip(),  # type: ignore[arg-type]
                    auto_resolution_allowed=_parse_bool(row["auto_resolution_allowed"]),
                    policy_note=row["policy_note"].strip(),
                    description=desc_map.get(cid),
                )
                self._items[rec.category_id] = rec

    def get_category(self, category_id: str) -> CategoryPolicyRecord | None:
        return self._items.get(category_id)

    def list_categories(self) -> list[CategoryPolicyRecord]:
        return list(self._items.values())


class CsvDepartmentDirectory:
    def __init__(self, csv_path: Path = RAW_DIR / "department_directory.csv") -> None:
        self._items: dict[str, DepartmentRecord] = {}
        with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                mapping = row["jurisdiction_mapping"].strip()
                tail = mapping.split(":", 1)[1] if ":" in mapping else mapping
                talukas = [t.strip() for t in tail.split(";") if t.strip()]
                rec = DepartmentRecord(
                    department_id=row["department_id"].strip(),
                    department_name=row["department_name"].strip(),
                    service_scope=row["service_scope"].strip(),
                    jurisdiction_type=row["jurisdiction_type"].strip(),
                    jurisdiction_talukas=talukas,
                    contact_email_demo=row["contact_email_demo"].strip(),
                    mock_webhook_id=row["mock_webhook_id"].strip(),
                    is_real_contact=_parse_bool(row["is_real_contact"]),
                )
                self._items[rec.department_id] = rec

    def get_department(self, department_id: str) -> DepartmentRecord | None:
        return self._items.get(department_id)

    def list_departments(self) -> list[DepartmentRecord]:
        return list(self._items.values())


class Fake768Encoder:
    def encode_one(self, text: str) -> list[float]:
        vec = np.zeros(768, dtype=np.float32)
        vec[0] = 1.0
        return vec.tolist()


class FakeVectorSearchPort:
    def __init__(
        self,
        similar: list[SimilarCaseMatch] | None = None,
        duplicates: list[DuplicateCandidate] | None = None,
        raise_on_search: bool = False,
    ) -> None:
        self.similar = similar or []
        self.duplicates = duplicates or []
        self.raise_on_search = raise_on_search

    def search_similar(
        self,
        query_embedding: list[float],
        top_k: int,
        min_similarity: float,
        taluka: str | None = None,
    ) -> list[SimilarCaseMatch]:
        if self.raise_on_search:
            raise ConnectionError("Simulated pgvector outage")
        return self.similar[:top_k]

    def find_recent_duplicate_candidates(
        self,
        query_embedding: list[float],
        taluka: str,
        window_days: int,
        min_similarity: float,
        exclude_grievance_id: str | None = None,
    ) -> list[DuplicateCandidate]:
        if self.raise_on_search:
            raise ConnectionError("Simulated pgvector outage")
        return self.duplicates

    def get_category_sla_stats(self, category_id: str) -> tuple[float, float]:
        return (0.45, 4.0)


class InMemoryActionDispatcher:
    def __init__(self) -> None:
        self.seen_keys: dict[str, ActionExecutionReceipt] = {}
        self.executed_records: list[dict[str, Any]] = []

    def execute_action(
        self,
        grievance_id: str,
        action_type: str,
        payload: dict[str, Any],
        idempotency_key: str,
    ) -> ActionExecutionReceipt:
        if idempotency_key in self.seen_keys:
            prior = self.seen_keys[idempotency_key]
            return prior.model_copy(update={"status": "DEDUPLICATED_SKIP"})

        receipt = ActionExecutionReceipt(
            action_type=action_type,  # type: ignore[arg-type]
            idempotency_key=idempotency_key,
            status="EXECUTED",
            reference_id=f"ref-{len(self.executed_records) + 1}",
            details=payload,
        )
        self.seen_keys[idempotency_key] = receipt
        self.executed_records.append(
            {
                "grievance_id": grievance_id,
                "action_type": action_type,
                "payload": payload,
                "idempotency_key": idempotency_key,
            }
        )
        return receipt
