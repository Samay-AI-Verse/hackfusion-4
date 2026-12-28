"""SQLAlchemy / pgvector implementations of ai-core Protocol ports."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from dataclasses import dataclass
from typing import Any

import numpy as np
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from database.schema import (
    CategoryEmbedding,
    ClusterMember,
    Department,
    Grievance,
    GrievanceCategory,
    GrievanceEmbedding,
    IncidentCluster,
    Notification,
    WorkOrder,
)
from samadhan_ai.contracts import (
    ActionExecutionReceipt,
    CategoryPolicyRecord,
    DepartmentRecord,
    DuplicateCandidate,
    SimilarCaseMatch,
)


@dataclass(frozen=True)
class CategoryEmbeddingRecord:
    category_id: str
    embedding: list[float]
    embedding_model: str
    embedding_version: str
    content_hash: str
    content_for_embedding: str


@dataclass(frozen=True)
class CategoryMatchCandidate:
    category_id: str
    category: str
    subcategory: str
    responsible_department: str
    description: str | None
    sensitive: bool
    identity_hiding: bool
    similarity_score: float


class SqlAlchemyCategoryCatalogPort:
    def __init__(self, session: Session) -> None:
        self.session = session

    @staticmethod
    def _to_record(row: GrievanceCategory) -> CategoryPolicyRecord:
        return CategoryPolicyRecord(
            category_id=row.category_id,
            category=row.category,
            subcategory=row.subcategory,
            responsible_department_id=row.responsible_department_id,
            responsible_department=row.responsible_department,
            default_assignee=row.default_assignee,
            sla_days=row.sla_days,
            sensitive=row.sensitive,
            identity_hiding=row.identity_hiding,
            default_priority=row.default_priority,  # type: ignore[arg-type]
            auto_resolution_allowed=row.auto_resolution_allowed,
            policy_note=row.policy_note,
            description=row.description,
            is_active=row.is_active,
        )

    def get_category(self, category_id: str) -> CategoryPolicyRecord | None:
        row = self.session.get(GrievanceCategory, category_id)
        return self._to_record(row) if row else None

    def list_categories(self, active_only: bool = True) -> list[CategoryPolicyRecord]:
        stmt = select(GrievanceCategory).order_by(GrievanceCategory.category_id)
        if active_only:
            stmt = stmt.where(GrievanceCategory.is_active.is_(True))
        rows = self.session.scalars(stmt).all()
        return [self._to_record(r) for r in rows]


class SqlAlchemyDepartmentDirectoryPort:
    def __init__(self, session: Session) -> None:
        self.session = session

    @staticmethod
    def _to_record(row: Department) -> DepartmentRecord:
        return DepartmentRecord(
            department_id=row.department_id,
            department_name=row.department_name,
            service_scope=row.service_scope,
            jurisdiction_type=row.jurisdiction_type,
            jurisdiction_talukas=list(row.jurisdiction_talukas or []),
            contact_email_demo=row.contact_email_demo,
            mock_webhook_id=row.mock_webhook_id,
            is_real_contact=row.is_real_contact,
        )

    def get_department(self, department_id: str) -> DepartmentRecord | None:
        row = self.session.get(Department, department_id)
        return self._to_record(row) if row else None

    def list_departments(self) -> list[DepartmentRecord]:
        rows = self.session.scalars(select(Department).order_by(Department.department_id)).all()
        return [self._to_record(r) for r in rows]


class PgVectorSearchPort:
    """Runs pgvector HNSW cosine retrieval in Postgres (and NumPy fallback in SQLite tests)."""

    def __init__(self, session: Session) -> None:
        self.session = session

    def _is_postgres(self) -> bool:
        bind = self.session.get_bind()
        return bind is not None and bind.dialect.name == "postgresql"

    def search_similar(
        self,
        query_embedding: list[float],
        top_k: int,
        min_similarity: float,
        taluka: str | None = None,
    ) -> list[SimilarCaseMatch]:
        if self._is_postgres():
            distance_expr = GrievanceEmbedding.embedding.cosine_distance(query_embedding)
            sim_expr = (1.0 - distance_expr).label("similarity")
            stmt = (
                select(Grievance, sim_expr)
                .join(GrievanceEmbedding, Grievance.id == GrievanceEmbedding.grievance_id)
                .where((1.0 - distance_expr) >= min_similarity)
            )
            if taluka:
                stmt = stmt.where(Grievance.broad_location_taluka == taluka)
            stmt = stmt.order_by(distance_expr.asc()).limit(top_k)
            rows = self.session.execute(stmt).all()
            return [
                SimilarCaseMatch(
                    grievance_id=str(grv.id),
                    tracking_code=grv.tracking_code,
                    category_id=grv.category_id,
                    broad_location_taluka=grv.broad_location_taluka,
                    broad_location_locality=grv.broad_location_locality,
                    status=grv.status,
                    resolution_text=grv.resolution_text,
                    resolution_actor=grv.resolution_actor,
                    citizen_feedback=grv.citizen_feedback,
                    similarity_score=round(float(sim), 4),
                    submission_date=grv.submission_date.isoformat(),
                )
                for grv, sim in rows
            ]

        # SQLite/non-Postgres exact NumPy fallback for automated tests
        q = np.asarray(query_embedding, dtype=np.float32)
        q_norm = np.linalg.norm(q)
        if q_norm > 0:
            q = q / q_norm
        rows = self.session.execute(
            select(Grievance, GrievanceEmbedding).join(
                GrievanceEmbedding, Grievance.id == GrievanceEmbedding.grievance_id
            )
        ).all()
        scored: list[tuple[Grievance, float]] = []
        for grv, emb in rows:
            if taluka and grv.broad_location_taluka != taluka:
                continue
            v = np.asarray(emb.embedding, dtype=np.float32)
            v_norm = np.linalg.norm(v)
            sim = float(np.dot(q, v / v_norm)) if v_norm > 0 else 0.0
            if sim >= min_similarity:
                scored.append((grv, sim))
        scored.sort(key=lambda item: item[1], reverse=True)
        return [
            SimilarCaseMatch(
                grievance_id=str(grv.id),
                tracking_code=grv.tracking_code,
                category_id=grv.category_id,
                broad_location_taluka=grv.broad_location_taluka,
                broad_location_locality=grv.broad_location_locality,
                status=grv.status,
                resolution_text=grv.resolution_text,
                resolution_actor=grv.resolution_actor,
                citizen_feedback=grv.citizen_feedback,
                similarity_score=round(sim, 4),
                submission_date=grv.submission_date.isoformat(),
            )
            for grv, sim in scored[:top_k]
        ]

    def find_recent_duplicate_candidates(
        self,
        query_embedding: list[float],
        taluka: str,
        window_days: int,
        min_similarity: float,
        exclude_grievance_id: str | None = None,
    ) -> list[DuplicateCandidate]:
        cutoff = datetime.now(timezone.utc) - timedelta(days=window_days)
        matches = self.search_similar(
            query_embedding=query_embedding,
            top_k=5,
            min_similarity=min_similarity,
            taluka=taluka,
        )
        results: list[DuplicateCandidate] = []
        for m in matches:
            if exclude_grievance_id and m.grievance_id == exclude_grievance_id:
                continue
            sub_dt = datetime.fromisoformat(f"{m.submission_date}T00:00:00+00:00")
            if sub_dt < cutoff:
                continue
            days_apart = max(0, (datetime.now(timezone.utc) - sub_dt).days)
            results.append(
                DuplicateCandidate(
                    grievance_id=m.grievance_id,
                    tracking_code=m.tracking_code,
                    broad_location_taluka=m.broad_location_taluka,
                    broad_location_locality=m.broad_location_locality,
                    similarity_score=m.similarity_score,
                    days_apart=days_apart,
                    rationale=f"Same taluka ({taluka}) within {window_days}d window (sim={m.similarity_score:.2f})",
                )
            )
        return results

    def get_category_sla_stats(self, category_id: str) -> tuple[float, float]:
        rows = self.session.execute(
            select(
                Grievance.submission_date,
                Grievance.resolution_date,
                Grievance.sla_days,
            ).where(
                Grievance.category_id == category_id,
                Grievance.resolution_date.is_not(None),
            )
        ).all()
        if not rows:
            cat = self.session.get(GrievanceCategory, category_id)
            return (0.35, float(cat.sla_days if cat else 5))
        durations: list[int] = []
        breaches = 0
        for sub_d, res_d, sla in rows:
            if res_d is None:
                continue
            dur = max(0, (res_d - sub_d).days)
            durations.append(dur)
            if dur > sla:
                breaches += 1
        if not durations:
            cat = self.session.get(GrievanceCategory, category_id)
            return (0.35, float(cat.sla_days if cat else 5))
        breach_rate = breaches / len(durations)
        p75 = float(np.percentile(durations, 75))
        return (breach_rate, p75)


class SqlAlchemyActionDispatcherPort:
    """Idempotent persistence for routing, mock work-orders, duplicate clusters, and simulated alerts."""

    def __init__(self, session: Session, allow_real_external_dispatch: bool = False) -> None:
        self.session = session
        self.allow_real_external_dispatch = allow_real_external_dispatch

    def execute_action(
        self,
        grievance_id: str,
        action_type: str,
        payload: dict[str, Any],
        idempotency_key: str,
    ) -> ActionExecutionReceipt:
        gid = uuid.UUID(grievance_id)
        grv = self.session.get(Grievance, gid)
        if grv is None:
            raise ValueError(f"Grievance {grievance_id} not found for action {action_type}")

        if action_type == "ASSIGN_DEPARTMENT":
            grv.department_id = payload["department_id"]
            grv.assigned_to_label = payload.get("assignee_label")
            grv.priority = payload.get("priority", grv.priority)
            grv.status = "In Progress"
            self.session.flush()
            return ActionExecutionReceipt(
                action_type="ASSIGN_DEPARTMENT",
                idempotency_key=idempotency_key,
                status="EXECUTED",
                reference_id=str(grv.id),
                details=payload,
            )

        if action_type == "CREATE_MOCK_WORK_ORDER":
            existing = self.session.scalar(
                select(WorkOrder).where(WorkOrder.idempotency_key == idempotency_key)
            )
            if existing is not None:
                return ActionExecutionReceipt(
                    action_type="CREATE_MOCK_WORK_ORDER",
                    idempotency_key=idempotency_key,
                    status="DEDUPLICATED_SKIP",
                    reference_id=str(existing.id),
                    details={"mock_webhook_id": existing.mock_webhook_id},
                )
            # Mock-only guarantee: never invoke external HTTP/SMTP
            wo = WorkOrder(
                grievance_id=gid,
                department_id=payload["department_id"],
                mock_webhook_id=payload["mock_webhook_id"],
                idempotency_key=idempotency_key,
                payload=payload,
                dispatch_status="SIMULATED_SENT",
            )
            self.session.add(wo)
            self.session.flush()
            return ActionExecutionReceipt(
                action_type="CREATE_MOCK_WORK_ORDER",
                idempotency_key=idempotency_key,
                status="EXECUTED",
                reference_id=str(wo.id),
                details={"mock_webhook_id": wo.mock_webhook_id, "dispatch_status": wo.dispatch_status},
            )

        if action_type == "PROPOSE_DUPLICATE_CLUSTER":
            cluster_code = f"CLU-{payload['category_id']}-{str(gid)[:8].upper()}"
            existing_cluster = self.session.scalar(
                select(IncidentCluster).where(IncidentCluster.cluster_code == cluster_code)
            )
            if existing_cluster is None:
                existing_cluster = IncidentCluster(
                    cluster_code=cluster_code,
                    category_id=payload["category_id"],
                    broad_location_taluka=payload["broad_location_taluka"],
                    root_summary=f"Potential cluster of {len(payload.get('candidate_grievance_ids', [])) + 1} related complaints",
                    status="PROPOSED",
                )
                self.session.add(existing_cluster)
                self.session.flush()

            all_ids = [gid] + [uuid.UUID(cid) for cid in payload.get("candidate_grievance_ids", [])]
            for member_gid in all_ids:
                exists_member = self.session.scalar(
                    select(ClusterMember).where(
                        ClusterMember.cluster_id == existing_cluster.id,
                        ClusterMember.grievance_id == member_gid,
                    )
                )
                if exists_member is None:
                    self.session.add(
                        ClusterMember(
                            cluster_id=existing_cluster.id,
                            grievance_id=member_gid,
                            similarity_score=float(payload.get("top_similarity", 0.85)),
                            rationale="Multi-factor semantic + taluka + 14-day window match",
                            confirmed_by_officer=False,
                        )
                    )
            self.session.flush()
            return ActionExecutionReceipt(
                action_type="PROPOSE_DUPLICATE_CLUSTER",
                idempotency_key=idempotency_key,
                status="EXECUTED",
                reference_id=str(existing_cluster.id),
                details={"cluster_code": cluster_code, "preserve_individual_tracking": True},
            )

        if action_type == "AUTO_RESOLVE_ROUTINE":
            if grv.sensitive or grv.identity_hiding:
                raise PermissionError("Sensitive or identity-hiding grievance can NEVER be auto-resolved.")
            grv.status = "Resolved"
            grv.resolution_actor = payload.get("resolution_actor", "AI_SYSTEM")
            grv.ai_auto_closed = True
            grv.resolution_date = datetime.now(timezone.utc).date()
            grv.resolution_text = payload["resolution_text"]
            self.session.flush()
            return ActionExecutionReceipt(
                action_type="AUTO_RESOLVE_ROUTINE",
                idempotency_key=idempotency_key,
                status="EXECUTED",
                reference_id=str(grv.id),
                details={"status": "Resolved", "resolution_actor": grv.resolution_actor},
            )

        if action_type == "SEND_SIMULATED_NOTIFICATION":
            notif = Notification(
                grievance_id=gid,
                user_id=grv.citizen_id,
                recipient_role=payload.get("recipient_role", "CITIZEN"),
                channel="EMAIL_MOCK",
                language=payload.get("language", "en"),
                message=payload["message"],
                is_read=False,
            )
            self.session.add(notif)
            self.session.flush()
            return ActionExecutionReceipt(
                action_type="SEND_SIMULATED_NOTIFICATION",
                idempotency_key=idempotency_key,
                status="EXECUTED",
                reference_id=str(notif.id),
                details={"channel": notif.channel},
            )

        raise ValueError(f"Unsupported action_type: {action_type}")


class PgCategorySearchPort:
    """Pgvector (and SQLite NumPy fallback) adapter for dynamic category embedding storage & lookup."""

    def __init__(self, session: Session, *, commit_on_upsert: bool = True) -> None:
        self.session = session
        self.commit_on_upsert = commit_on_upsert

    def _is_postgres(self) -> bool:
        bind = self.session.get_bind()
        return bind is not None and bind.dialect.name == "postgresql"

    def get_category_embedding_metadata(self) -> dict[str, tuple[str, str, str]]:
        rows = self.session.execute(
            select(
                CategoryEmbedding.category_id,
                CategoryEmbedding.content_hash,
                CategoryEmbedding.embedding_model,
                CategoryEmbedding.embedding_version,
            )
        ).all()
        return {r[0]: (r[1], r[2], r[3]) for r in rows}

    def upsert_category_embeddings(self, records: list[CategoryEmbeddingRecord]) -> int:
        if not records:
            return 0
        if self._is_postgres():
            from sqlalchemy.dialects.postgresql import insert as pg_insert

            for rec in records:
                stmt = (
                    pg_insert(CategoryEmbedding)
                    .values(
                        category_id=rec.category_id,
                        embedding=rec.embedding,
                        embedding_model=rec.embedding_model,
                        embedding_version=rec.embedding_version,
                        content_hash=rec.content_hash,
                        content_for_embedding=rec.content_for_embedding,
                    )
                    .on_conflict_do_update(
                        index_elements=[CategoryEmbedding.category_id],
                        set_={
                            "embedding": rec.embedding,
                            "embedding_model": rec.embedding_model,
                            "embedding_version": rec.embedding_version,
                            "content_hash": rec.content_hash,
                            "content_for_embedding": rec.content_for_embedding,
                        },
                    )
                )
                self.session.execute(stmt)
        else:
            for rec in records:
                existing = self.session.get(CategoryEmbedding, rec.category_id)
                if existing is not None:
                    existing.embedding = rec.embedding
                    existing.embedding_model = rec.embedding_model
                    existing.embedding_version = rec.embedding_version
                    existing.content_hash = rec.content_hash
                    existing.content_for_embedding = rec.content_for_embedding
                else:
                    self.session.add(
                        CategoryEmbedding(
                            category_id=rec.category_id,
                            embedding=rec.embedding,
                            embedding_model=rec.embedding_model,
                            embedding_version=rec.embedding_version,
                            content_hash=rec.content_hash,
                            content_for_embedding=rec.content_for_embedding,
                        )
                    )
        if self.commit_on_upsert:
            self.session.commit()
        else:
            self.session.flush()
        return len(records)

    def search_categories(
        self,
        query_embedding: list[float],
        top_k: int = 5,
        active_only: bool = True,
    ) -> list[CategoryMatchCandidate]:
        if self._is_postgres():
            distance_expr = CategoryEmbedding.embedding.cosine_distance(query_embedding)
            sim_expr = (1.0 - distance_expr).label("similarity")
            stmt = (
                select(GrievanceCategory, sim_expr)
                .join(CategoryEmbedding, GrievanceCategory.category_id == CategoryEmbedding.category_id)
            )
            if active_only:
                stmt = stmt.where(GrievanceCategory.is_active.is_(True))
            stmt = stmt.order_by(distance_expr.asc()).limit(top_k)
            rows = self.session.execute(stmt).all()
            return [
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
                for cat, sim in rows
            ]

        q = np.asarray(query_embedding, dtype=np.float32)
        q_norm = np.linalg.norm(q)
        if q_norm > 0:
            q = q / q_norm
        stmt = select(GrievanceCategory, CategoryEmbedding).join(
            CategoryEmbedding, GrievanceCategory.category_id == CategoryEmbedding.category_id
        )
        if active_only:
            stmt = stmt.where(GrievanceCategory.is_active.is_(True))
        rows = self.session.execute(stmt).all()
        scored: list[tuple[GrievanceCategory, float]] = []
        for cat, emb in rows:
            v = np.asarray(emb.embedding, dtype=np.float32)
            v_norm = np.linalg.norm(v)
            sim = float(np.dot(q, v / v_norm)) if v_norm > 0 else 0.0
            scored.append((cat, sim))
        scored.sort(key=lambda item: item[1], reverse=True)
        return [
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
