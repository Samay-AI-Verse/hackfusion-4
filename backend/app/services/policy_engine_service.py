"""Extension 01: Live Policy & Schema Engine (V1 -> V2 -> V3 -> V4, atomic validation, rollback, batch eval)."""

from __future__ import annotations

import csv
import hashlib
import json
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import delete, desc, insert, select, update
from sqlalchemy.orm import Session

from database.schema import (
    AuditLog,
    Department,
    Grievance,
    GrievanceCategory,
    LocalPolicyRule,
    PolicyChangeLog,
    PolicyFieldDef,
    PolicyVersion,
    WorkOrder,
)

import os

REPO_ROOT = Path(__file__).resolve().parents[4]
_BUNDLED_POLICY_DIR = Path(__file__).resolve().parents[2] / "data" / "HackFusion_Policy_Updates"
_ENV_POLICY_DIR = os.getenv("POLICY_UPDATES_DIR", "").strip()
POLICY_UPDATES_DIR = (
    Path(_ENV_POLICY_DIR)
    if _ENV_POLICY_DIR
    else (_BUNDLED_POLICY_DIR if _BUNDLED_POLICY_DIR.exists() else REPO_ROOT / "Data" / "HackFusion_Policy_Updates")
)
DEMO_DATE = date(2026, 12, 29)
OPEN_STATUSES = {"Submitted", "In Progress", "Pending Human Review", "Reopened"}
VALID_FIELD_TYPES = {"text", "integer", "boolean", "enum"}


class PolicyValidationError(ValueError):
    """Raised when a policy snapshot fails strict atomic validation."""

    def __init__(self, message: str, *, row_number: int | None = None, file_name: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.row_number = row_number
        self.file_name = file_name

    def to_dict(self) -> dict[str, Any]:
        return {
            "error": self.message,
            "row_number": self.row_number,
            "file_name": self.file_name,
        }


@dataclass
class PolicySnapshot:
    version_code: str
    departments: list[dict[str, Any]]
    categories: list[dict[str, Any]]
    local_rules: list[dict[str, Any]]
    fields: list[dict[str, Any]]
    snapshot_hash: str
    source_path: str


def _parse_bool(raw: Any, *, field_name: str, row_num: int, file_name: str) -> bool:
    if isinstance(raw, bool):
        return raw
    val = str(raw or "").strip().lower()
    if val == "true":
        return True
    if val == "false":
        return False
    raise PolicyValidationError(
        f"Invalid boolean '{raw}' for {field_name} (expected True/False).",
        row_number=row_num,
        file_name=file_name,
    )


_BATCH_EVAL_CACHE: dict[tuple[str, int, int], dict[str, Any]] = {}


def _read_csv_rows(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        raise PolicyValidationError(f"Required policy file not found: {path.name}", file_name=path.name)
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        return [{k.strip(): (v or "").strip() for k, v in row.items() if k is not None} for row in csv.DictReader(fh)]


def load_snapshot_from_dir(
    version_code: str,
    folder: Path,
    *,
    override_master_path: Path | None = None,
) -> PolicySnapshot:
    """Load all 4 configuration CSVs (never policy_cases.csv!) using UTF-8-SIG."""
    departments = _read_csv_rows(folder / "department_directory.csv")
    master_path = override_master_path or (folder / "grievance_category_master.csv")
    categories = _read_csv_rows(master_path)
    local_rules = _read_csv_rows(folder / "local_rules.csv")
    fields = _read_csv_rows(folder / "fields.csv")

    canonical = json.dumps(
        {
            "version_code": version_code,
            "departments": departments,
            "categories": categories,
            "local_rules": local_rules,
            "fields": fields,
        },
        sort_keys=True,
    ).encode("utf-8")
    snap_hash = hashlib.sha256(canonical).hexdigest()

    return PolicySnapshot(
        version_code=version_code,
        departments=departments,
        categories=categories,
        local_rules=local_rules,
        fields=fields,
        snapshot_hash=snap_hash,
        source_path=str(folder),
    )


def _parse_escalation_hours(raw: str, *, row_num: int | None = None, file_name: str = "grievance_category_master.csv") -> tuple[int, int]:
    text = (raw or "24|12").strip()
    parts = [p.strip() for p in text.split("|") if p.strip()]
    if len(parts) != 2:
        raise PolicyValidationError(
            f"Invalid escalation_hours '{raw}' (expected supervisor|senior integer hours).",
            row_number=row_num,
            file_name=file_name,
        )
    try:
        sup_h, sen_h = int(parts[0]), int(parts[1])
    except ValueError as exc:
        raise PolicyValidationError(
            f"Non-integer escalation_hours '{raw}'.",
            row_number=row_num,
            file_name=file_name,
        ) from exc
    if sup_h <= 0 or sen_h <= 0:
        raise PolicyValidationError(
            f"Nonpositive escalation_hours '{raw}' (must be > 0).",
            row_number=row_num,
            file_name=file_name,
        )
    return sup_h, sen_h


def validate_snapshot(snapshot: PolicySnapshot) -> dict[str, Any]:
    """Validate snapshot atomically. Raises PolicyValidationError with exact row & cause on any error."""
    # 1. Validate departments
    dept_ids: set[str] = set()
    for idx, r in enumerate(snapshot.departments, start=2):
        did = r.get("department_id", "")
        if not did:
            raise PolicyValidationError("Missing department_id.", row_number=idx, file_name="department_directory.csv")
        if did in dept_ids:
            raise PolicyValidationError(
                f"Duplicate department_id '{did}'.", row_number=idx, file_name="department_directory.csv"
            )
        dept_ids.add(did)

    # 2. Validate fields.csv
    field_defs: dict[str, dict[str, str]] = {}
    for idx, r in enumerate(snapshot.fields, start=2):
        fid = r.get("field_id", "")
        ftype = r.get("type", "").lower()
        constraint = r.get("constraint", "")
        if not fid:
            raise PolicyValidationError("Missing field_id.", row_number=idx, file_name="fields.csv")
        if fid in field_defs:
            raise PolicyValidationError(f"Duplicate field_id '{fid}'.", row_number=idx, file_name="fields.csv")
        if ftype not in VALID_FIELD_TYPES:
            raise PolicyValidationError(
                f"Invalid field type '{ftype}' for field '{fid}'.", row_number=idx, file_name="fields.csv"
            )
        if ftype == "integer" and constraint:
            if ".." not in constraint:
                raise PolicyValidationError(
                    f"Invalid integer range constraint '{constraint}' for '{fid}'.",
                    row_number=idx,
                    file_name="fields.csv",
                )
            lo_s, hi_s = constraint.split("..", 1)
            try:
                lo, hi = int(lo_s), int(hi_s)
            except ValueError as exc:
                raise PolicyValidationError(
                    f"Non-integer bounds in '{constraint}' for '{fid}'.",
                    row_number=idx,
                    file_name="fields.csv",
                ) from exc
            if lo > hi:
                raise PolicyValidationError(
                    f"Inverted integer range '{constraint}' for '{fid}'.",
                    row_number=idx,
                    file_name="fields.csv",
                )
        if ftype == "enum" and not [c for c in constraint.split("|") if c.strip()]:
            raise PolicyValidationError(
                f"Enum field '{fid}' must specify non-empty choices separated by '|'.",
                row_number=idx,
                file_name="fields.csv",
            )
        field_defs[fid] = r

    # 3. Validate grievance_category_master.csv
    cat_ids: set[str] = set()
    for idx, r in enumerate(snapshot.categories, start=2):
        cid = r.get("category_id", "")
        if not cid:
            raise PolicyValidationError(
                "Missing category_id.", row_number=idx, file_name="grievance_category_master.csv"
            )
        if cid in cat_ids:
            raise PolicyValidationError(
                f"Duplicate category_id '{cid}' found in master table.",
                row_number=idx,
                file_name="grievance_category_master.csv",
            )
        cat_ids.add(cid)

        did = r.get("responsible_department_id", "")
        if did not in dept_ids:
            raise PolicyValidationError(
                f"Unknown department_id '{did}' referenced by category '{cid}'.",
                row_number=idx,
                file_name="grievance_category_master.csv",
            )

        try:
            sla = int(r.get("sla_days", ""))
        except ValueError as exc:
            raise PolicyValidationError(
                f"Invalid integer sla_days '{r.get('sla_days')}' for category '{cid}'.",
                row_number=idx,
                file_name="grievance_category_master.csv",
            ) from exc
        if sla <= 0:
            raise PolicyValidationError(
                f"Nonpositive sla_days ({sla}) for category '{cid}'.",
                row_number=idx,
                file_name="grievance_category_master.csv",
            )

        sensitive = _parse_bool(r.get("sensitive"), field_name="sensitive", row_num=idx, file_name="grievance_category_master.csv")
        identity_hiding = _parse_bool(
            r.get("identity_hiding"), field_name="identity_hiding", row_num=idx, file_name="grievance_category_master.csv"
        )
        auto_res = _parse_bool(
            r.get("auto_resolution_allowed"),
            field_name="auto_resolution_allowed",
            row_num=idx,
            file_name="grievance_category_master.csv",
        )
        if (sensitive or identity_hiding) and auto_res:
            raise PolicyValidationError(
                f"Unsafe closure rule: protected category '{cid}' (sensitive={sensitive}, identity_hiding={identity_hiding}) cannot have auto_resolution_allowed=True.",
                row_number=idx,
                file_name="grievance_category_master.csv",
            )

        req_raw = r.get("required_fields", "")
        if req_raw:
            for fid in [f.strip() for f in req_raw.split("|") if f.strip()]:
                if fid not in field_defs:
                    raise PolicyValidationError(
                        f"Unknown required field '{fid}' referenced by category '{cid}' (not defined in fields.csv).",
                        row_number=idx,
                        file_name="grievance_category_master.csv",
                    )

        if "escalation_hours" in r and r.get("escalation_hours"):
            _parse_escalation_hours(r["escalation_hours"], row_num=idx)

    # 4. Validate local_rules.csv
    seen_local: set[tuple[str, str]] = set()
    for idx, r in enumerate(snapshot.local_rules, start=2):
        cid = r.get("category_id", "")
        taluka = r.get("taluka", "")
        did = r.get("department_id", "")
        if (cid, taluka) in seen_local:
            raise PolicyValidationError(
                f"Duplicate local rule for ({cid}, {taluka}).",
                row_number=idx,
                file_name="local_rules.csv",
            )
        seen_local.add((cid, taluka))
        if cid not in cat_ids:
            raise PolicyValidationError(
                f"Local rule references unknown category_id '{cid}'.",
                row_number=idx,
                file_name="local_rules.csv",
            )
        if did not in dept_ids:
            raise PolicyValidationError(
                f"Local rule for ({cid}, {taluka}) references unknown department_id '{did}'.",
                row_number=idx,
                file_name="local_rules.csv",
            )
        try:
            sla = int(r.get("sla_days", ""))
        except ValueError as exc:
            raise PolicyValidationError(
                f"Invalid sla_days '{r.get('sla_days')}' for local rule ({cid}, {taluka}).",
                row_number=idx,
                file_name="local_rules.csv",
            ) from exc
        if sla <= 0:
            raise PolicyValidationError(
                f"Nonpositive sla_days ({sla}) for local rule ({cid}, {taluka}).",
                row_number=idx,
                file_name="local_rules.csv",
            )
        _parse_bool(r.get("require_review"), field_name="require_review", row_num=idx, file_name="local_rules.csv")

    return {
        "valid": True,
        "version_code": snapshot.version_code,
        "departments_count": len(snapshot.departments),
        "categories_count": len(snapshot.categories),
        "local_rules_count": len(snapshot.local_rules),
        "fields_count": len(snapshot.fields),
        "snapshot_hash": snapshot.snapshot_hash,
    }


def validate_answers_against_fields(
    required_fields_raw: str,
    answers: dict[str, Any] | str | None,
    field_defs: dict[str, dict[str, str]],
) -> tuple[list[str], list[str]]:
    """Return (missing_fields, invalid_fields) following README.txt strict JSON rules."""
    if isinstance(answers, str):
        try:
            parsed = json.loads(answers) if answers.strip() else {}
        except json.JSONDecodeError:
            parsed = {}
    elif isinstance(answers, dict):
        parsed = answers
    else:
        parsed = {}

    if not isinstance(parsed, dict):
        parsed = {}

    required = [f.strip() for f in (required_fields_raw or "").split("|") if f.strip()]
    missing: list[str] = []
    invalid: list[str] = []

    for fid in required:
        if fid not in parsed or parsed[fid] is None:
            missing.append(fid)
            continue
        val = parsed[fid]
        fdef = field_defs.get(fid)
        if not fdef:
            continue
        ftype = fdef.get("type", fdef.get("field_type", "text")).lower()
        constraint = fdef.get("constraint", fdef.get("constraint_spec", ""))

        if ftype == "text":
            if not isinstance(val, str) or not val.strip():
                invalid.append(fid)
        elif ftype == "boolean":
            if not isinstance(val, bool):
                invalid.append(fid)
        elif ftype == "integer":
            if isinstance(val, bool) or not isinstance(val, int):
                invalid.append(fid)
            elif ".." in constraint:
                lo, hi = (int(x) for x in constraint.split("..", 1))
                if not (lo <= val <= hi):
                    invalid.append(fid)
        elif ftype == "enum":
            choices = [c.strip() for c in constraint.split("|") if c.strip()]
            if not isinstance(val, str) or val not in choices:
                invalid.append(fid)

    return missing, invalid


def resolve_effective_policy(
    category_row: dict[str, Any],
    local_rule_row: dict[str, Any] | None,
    dept_map: dict[str, dict[str, Any]],
    submitted_on: date,
) -> dict[str, Any]:
    """Resolve effective dept, SLA, due date, review flag, identity mask, evidence & escalation."""
    dept_id = category_row["responsible_department_id"]
    sla_days = int(category_row["sla_days"])
    sensitive = str(category_row["sensitive"]).lower() == "true"
    identity_hiding = str(category_row["identity_hiding"]).lower() == "true"
    auto_res = str(category_row["auto_resolution_allowed"]).lower() == "true"
    local_require_review = False
    rule_source = "master"

    if local_rule_row is not None:
        dept_id = local_rule_row["department_id"]
        sla_days = int(local_rule_row["sla_days"])
        local_require_review = str(local_rule_row["require_review"]).lower() == "true"
        rule_source = "local_rule"

    # Master protections can NEVER be removed by local_rules.require_review=False
    requires_human_review = sensitive or identity_hiding or (not auto_res) or local_require_review
    dept_info = dept_map.get(dept_id, {})
    due_date = submitted_on + timedelta(days=sla_days)

    return {
        "department_id": dept_id,
        "department_name": dept_info.get("department_name", dept_id),
        "sla_days": sla_days,
        "due_date": due_date.isoformat(),
        "requires_human_review": requires_human_review,
        "identity_protected": identity_hiding or sensitive,
        "evidence_mode": category_row.get("evidence_mode") or "default",
        "escalation_hours": category_row.get("escalation_hours") or "24|12",
        "required_fields": category_row.get("required_fields") or "",
        "rule_source": rule_source,
    }


def _get_snapshot_maps(snapshot: PolicySnapshot) -> tuple[dict[str, dict], dict[str, dict], dict[tuple[str, str], dict], dict[str, dict]]:
    dept_map = {r["department_id"]: r for r in snapshot.departments}
    cat_map = {r["category_id"]: r for r in snapshot.categories}
    local_map = {(r["category_id"], r["taluka"]): r for r in snapshot.local_rules}
    field_map = {r["field_id"]: r for r in snapshot.fields}
    return dept_map, cat_map, local_map, field_map


def preview_policy_impact(session: Session, version_code: str, folder: Path | None = None) -> dict[str, Any]:
    """Dry-run impact preview showing blast radius on open cases BEFORE activating."""
    target_dir = folder or (POLICY_UPDATES_DIR / version_code)
    snapshot = load_snapshot_from_dir(version_code, target_dir)
    validation = validate_snapshot(snapshot)
    dept_map, cat_map, local_map, field_map = _get_snapshot_maps(snapshot)

    open_rows = session.execute(
        select(
            Grievance.tracking_code,
            Grievance.category_id,
            Grievance.broad_location_taluka,
            Grievance.department_id,
            Grievance.sla_days,
            Grievance.due_at,
            Grievance.submission_date,
            Grievance.answers_json,
        ).where(Grievance.status.in_(OPEN_STATUSES))
    ).all()
    dept_changes = 0
    overdue_after = 0
    missing_fields_cases = 0
    deadline_changes = 0
    samples: list[dict[str, Any]] = []
    now_dt = datetime.combine(DEMO_DATE, time(12, 0, 0, tzinfo=timezone.utc))

    for g in open_rows:
        cat_row = cat_map.get(g.category_id)
        if not cat_row:
            continue
        lr_row = local_map.get((g.category_id, g.broad_location_taluka))
        eff = resolve_effective_policy(cat_row, lr_row, dept_map, g.submission_date)
        missing, invalid = validate_answers_against_fields(eff["required_fields"], g.answers_json or {}, field_map)
        new_due = datetime.combine(date.fromisoformat(eff["due_date"]), time(23, 59, 59, tzinfo=timezone.utc))
        old_due = g.due_at if g.due_at.tzinfo else g.due_at.replace(tzinfo=timezone.utc)

        d_changed = eff["department_id"] != g.department_id
        s_changed = eff["sla_days"] != g.sla_days
        if d_changed:
            dept_changes += 1
        if s_changed:
            deadline_changes += 1
        if new_due < now_dt:
            overdue_after += 1
        if missing or invalid:
            missing_fields_cases += 1

        if len(samples) < 8:
            samples.append(
                {
                    "tracking_code": g.tracking_code,
                    "category_id": g.category_id,
                    "taluka": g.broad_location_taluka,
                    "old_department_id": g.department_id,
                    "new_department_id": eff["department_id"],
                    "old_sla_days": g.sla_days,
                    "new_sla_days": eff["sla_days"],
                    "new_due_date": eff["due_date"],
                    "missing_fields": missing,
                    "invalid_fields": invalid,
                    "rule_source": eff["rule_source"],
                    "old_due_preserved": old_due.isoformat(),
                }
            )

    return {
        "validation": validation,
        "open_cases_checked": len(open_rows),
        "department_changes": dept_changes,
        "deadline_changes": deadline_changes,
        "overdue_after_activation": overdue_after,
        "cases_needing_followup_fields": missing_fields_cases,
        "sample_impacts": samples,
    }


def _apply_snapshot_to_db(
    session: Session,
    snapshot: PolicySnapshot,
    *,
    actor_user_id: uuid.UUID | None = None,
    action: str = "ACTIVATE",
) -> dict[str, Any]:
    dept_map, cat_map, local_map, field_map = _get_snapshot_maps(snapshot)

    # Check idempotency without loading huge snapshot_payload JSON
    existing_active = session.execute(
        select(PolicyVersion.version_code, PolicyVersion.snapshot_hash).where(PolicyVersion.is_active.is_(True))
    ).first()
    if (
        existing_active is not None
        and existing_active.version_code == snapshot.version_code
        and existing_active.snapshot_hash == snapshot.snapshot_hash
    ):
        log = PolicyChangeLog(
            policy_version=snapshot.version_code,
            action="NOOP_IDEMPOTENT",
            status="NOOP",
            details_json={"message": f"{snapshot.version_code} already active with identical hash; skipped."},
            created_by=actor_user_id,
        )
        session.add(log)
        session.commit()
        return {
            "status": "NOOP_IDEMPOTENT",
            "active_version": snapshot.version_code,
            "message": f"{snapshot.version_code} is already active; zero duplicate work orders created.",
            "open_cases_reevaluated": 0,
            "work_orders_created": 0,
        }

    # Prefetch all existing departments in 1 query (no N+1)
    existing_depts: dict[str, Department] = {
        d.department_id: d for d in session.scalars(select(Department)).all()
    }
    dept_webhooks: dict[str, str] = {}
    for r in snapshot.departments:
        did = r["department_id"]
        mapping = r.get("jurisdiction_mapping", "")
        tail = mapping.split(":", 1)[1] if ":" in mapping else mapping
        talukas = [t.strip() for t in tail.split(";") if t.strip()]
        webhook_id = r.get("mock_webhook_id", f"MOCK-WEBHOOK-{did}")
        dept = existing_depts.get(did)
        if dept is None:
            dept = Department(
                department_id=did,
                department_name=r["department_name"],
                service_scope=r.get("service_scope", ""),
                jurisdiction_type=r.get("jurisdiction_type", "District-wide"),
                jurisdiction_mapping=mapping,
                jurisdiction_talukas=talukas,
                contact_email_demo=r.get("contact_email_demo", f"demo-{did.lower()}@example.invalid"),
                contact_channel=r.get("contact_channel", "Mock email + mock webhook"),
                mock_webhook_id=webhook_id,
                is_real_contact=r.get("is_real_contact", "False").lower() == "true",
                notes=r.get("notes"),
            )
            session.add(dept)
            existing_depts[did] = dept
            dept_webhooks[did] = webhook_id
        else:
            dept.department_name = r["department_name"]
            dept.service_scope = r.get("service_scope", dept.service_scope)
            dept.jurisdiction_mapping = mapping or dept.jurisdiction_mapping
            if talukas:
                dept.jurisdiction_talukas = talukas
            dept_webhooks[did] = dept.mock_webhook_id or webhook_id

    session.flush()

    # Prefetch all existing categories in 1 query (no N+1)
    existing_cats: dict[str, GrievanceCategory] = {
        c.category_id: c for c in session.scalars(select(GrievanceCategory)).all()
    }
    for r in snapshot.categories:
        cid = r["category_id"]
        cat = existing_cats.get(cid)
        if cat is None:
            cat = GrievanceCategory(
                category_id=cid,
                category=r["category"],
                subcategory=r["subcategory"],
                responsible_department_id=r["responsible_department_id"],
                responsible_department=r["responsible_department"],
                default_assignee=r["default_assignee"],
                sla_days=int(r["sla_days"]),
                sensitive=r["sensitive"].lower() == "true",
                identity_hiding=r["identity_hiding"].lower() == "true",
                default_priority=r["default_priority"],
                auto_resolution_allowed=r["auto_resolution_allowed"].lower() == "true",
                policy_note=r["policy_note"],
                required_fields=r.get("required_fields", ""),
                evidence_mode=r.get("evidence_mode") or "default",
                escalation_hours=r.get("escalation_hours") or "24|12",
            )
            session.add(cat)
            existing_cats[cid] = cat
        else:
            cat.category = r["category"]
            cat.subcategory = r["subcategory"]
            cat.responsible_department_id = r["responsible_department_id"]
            cat.responsible_department = r["responsible_department"]
            cat.default_assignee = r["default_assignee"]
            cat.sla_days = int(r["sla_days"])
            cat.sensitive = r["sensitive"].lower() == "true"
            cat.identity_hiding = r["identity_hiding"].lower() == "true"
            cat.default_priority = r["default_priority"]
            cat.auto_resolution_allowed = r["auto_resolution_allowed"].lower() == "true"
            cat.policy_note = r["policy_note"]
            cat.required_fields = r.get("required_fields", "")
            cat.evidence_mode = r.get("evidence_mode") or "default"
            cat.escalation_hours = r.get("escalation_hours") or "24|12"

    # Bulk replace field defs & local rules (2 INSERTs total instead of 160+)
    session.execute(delete(PolicyFieldDef).where(PolicyFieldDef.policy_version == snapshot.version_code))
    if snapshot.fields:
        session.execute(
            insert(PolicyFieldDef),
            [
                {
                    "id": uuid.uuid4(),
                    "policy_version": snapshot.version_code,
                    "field_id": r["field_id"],
                    "prompt": r.get("prompt", r["field_id"]),
                    "field_type": r["type"].lower(),
                    "constraint_spec": r.get("constraint", ""),
                }
                for r in snapshot.fields
            ],
        )

    session.execute(delete(LocalPolicyRule).where(LocalPolicyRule.policy_version == snapshot.version_code))
    if snapshot.local_rules:
        session.execute(
            insert(LocalPolicyRule),
            [
                {
                    "id": uuid.uuid4(),
                    "policy_version": snapshot.version_code,
                    "category_id": r["category_id"],
                    "taluka": r["taluka"],
                    "department_id": r["department_id"],
                    "sla_days": int(r["sla_days"]),
                    "require_review": r["require_review"].lower() == "true",
                }
                for r in snapshot.local_rules
            ],
        )

    # Mark all other versions inactive with a single UPDATE (zero JSON blob transfer!)
    session.execute(update(PolicyVersion).values(is_active=False))

    summary = {
        "departments": len(snapshot.departments),
        "categories": len(snapshot.categories),
        "local_rules": len(snapshot.local_rules),
        "fields": len(snapshot.fields),
    }
    payload = {
        "departments": snapshot.departments,
        "categories": snapshot.categories,
        "local_rules": snapshot.local_rules,
        "fields": snapshot.fields,
    }
    pv_exists = session.scalar(
        select(PolicyVersion.version_code).where(PolicyVersion.version_code == snapshot.version_code)
    )
    now_utc = datetime.now(timezone.utc)
    if pv_exists is None:
        session.add(
            PolicyVersion(
                version_code=snapshot.version_code,
                label=f"Nanded District Policy {snapshot.version_code}",
                is_active=True,
                source_path=snapshot.source_path,
                snapshot_hash=snapshot.snapshot_hash,
                snapshot_payload=payload,
                summary_json=summary,
                activated_by=actor_user_id,
                activated_at=now_utc,
            )
        )
    else:
        session.execute(
            update(PolicyVersion)
            .where(PolicyVersion.version_code == snapshot.version_code)
            .values(
                is_active=True,
                snapshot_hash=snapshot.snapshot_hash,
                snapshot_payload=payload,
                summary_json=summary,
                activated_by=actor_user_id,
                activated_at=now_utc,
            )
        )

    # Prefetch open cases (minimal columns only) + existing WorkOrder keys in 2 queries (eliminates 600+ N+1 queries!)
    open_rows = session.execute(
        select(
            Grievance.id,
            Grievance.tracking_code,
            Grievance.category_id,
            Grievance.department_id,
            Grievance.broad_location_taluka,
            Grievance.submission_date,
            Grievance.answers_json,
            Grievance.due_at,
            Grievance.original_due_at,
            Grievance.ai_summary,
        ).where(Grievance.status.in_(OPEN_STATUSES))
    ).all()

    wo_prefix = f"policy:{snapshot.version_code}:"
    existing_wo_keys: set[str] = set(
        session.scalars(
            select(WorkOrder.idempotency_key).where(WorkOrder.idempotency_key.like(f"{wo_prefix}%"))
        ).all()
    )

    grievance_updates: list[dict[str, Any]] = []
    new_work_orders: list[dict[str, Any]] = []

    for grv in open_rows:
        cat_row = cat_map.get(grv.category_id)
        if cat_row is None:
            continue
        lr_row = local_map.get((grv.category_id, grv.broad_location_taluka))
        eff = resolve_effective_policy(cat_row, lr_row, dept_map, grv.submission_date)
        missing, invalid = validate_answers_against_fields(eff["required_fields"], grv.answers_json or {}, field_map)
        followup_needed = sorted(set(missing + invalid))

        old_dept = grv.department_id
        new_due_at = datetime.combine(date.fromisoformat(eff["due_date"]), time(23, 59, 59, tzinfo=timezone.utc))
        updated_summary = grv.ai_summary
        if updated_summary and old_dept != eff["department_id"]:
            old_dept_name = existing_depts[old_dept].department_name if old_dept in existing_depts else ""
            if old_dept_name and old_dept_name in updated_summary:
                updated_summary = updated_summary.replace(old_dept_name, eff["department_name"])

        grievance_updates.append(
            {
                "id": grv.id,
                "original_due_at": grv.original_due_at if grv.original_due_at is not None else grv.due_at,
                "department_id": eff["department_id"],
                "sla_days": eff["sla_days"],
                "due_at": new_due_at,
                "policy_version": snapshot.version_code,
                "evidence_mode": eff["evidence_mode"],
                "escalation_hours": eff["escalation_hours"],
                "missing_required_fields": followup_needed,
                "sensitive": str(cat_row["sensitive"]).lower() == "true",
                "identity_hiding": str(cat_row["identity_hiding"]).lower() == "true",
                "assigned_to_label": f"{eff['department_name']} - Duty Officer (Demo)",
                "ai_summary": updated_summary,
                "policy_gate_reason": (
                    f"Live policy {snapshot.version_code} ({eff['rule_source']}): "
                    f"dept={eff['department_id']}, sla={eff['sla_days']}d, "
                    f"human_review={eff['requires_human_review']}, followup={followup_needed}"
                ),
            }
        )

        # Idempotent work order for department change (never duplicate on repeat activation)
        if old_dept != eff["department_id"]:
            idem_key = f"{wo_prefix}{grv.id}:{eff['department_id']}"
            if idem_key not in existing_wo_keys:
                existing_wo_keys.add(idem_key)
                new_work_orders.append(
                    {
                        "id": uuid.uuid4(),
                        "grievance_id": grv.id,
                        "department_id": eff["department_id"],
                        "mock_webhook_id": dept_webhooks.get(eff["department_id"], f"MOCK-WEBHOOK-{eff['department_id']}"),
                        "idempotency_key": idem_key,
                        "payload": {
                            "tracking_code": grv.tracking_code,
                            "policy_version": snapshot.version_code,
                            "old_department_id": old_dept,
                            "new_department_id": eff["department_id"],
                            "due_date": eff["due_date"],
                        },
                        "dispatch_status": "SIMULATED_SENT",
                    }
                )

    if grievance_updates:
        session.execute(update(Grievance), grievance_updates)
    if new_work_orders:
        session.execute(insert(WorkOrder), new_work_orders)

    reevaluated = len(grievance_updates)
    work_orders_created = len(new_work_orders)

    session.add(
        PolicyChangeLog(
            policy_version=snapshot.version_code,
            action=action,
            status="SUCCESS",
            details_json={
                "snapshot_hash": snapshot.snapshot_hash,
                "open_cases_reevaluated": reevaluated,
                "work_orders_created": work_orders_created,
                **summary,
            },
            created_by=actor_user_id,
        )
    )
    session.add(
        AuditLog(
            actor="SYSTEM",
            actor_user_id=actor_user_id,
            action_type=f"POLICY_{action}",
            policy_rule=f"LIVE_POLICY_{snapshot.version_code}",
            affected_record=snapshot.version_code,
            reasoning_summary=(
                f"Activated {snapshot.version_code} atomically. "
                f"Re-evaluated {reevaluated} open case(s); created {work_orders_created} idempotent work order(s)."
            ),
        )
    )
    session.commit()

    return {
        "status": "ACTIVATED",
        "active_version": snapshot.version_code,
        "snapshot_hash": snapshot.snapshot_hash,
        "summary": summary,
        "open_cases_reevaluated": reevaluated,
        "work_orders_created": work_orders_created,
    }


def activate_policy_version(
    session: Session,
    version_code: str,
    *,
    actor_user_id: uuid.UUID | None = None,
    override_master_path: Path | None = None,
    test_label: str | None = None,
) -> dict[str, Any]:
    """Validate and hot-activate a supplied version folder (V2, V3, V4). Rejects invalid snapshots atomically."""
    folder = POLICY_UPDATES_DIR / version_code
    try:
        snapshot = load_snapshot_from_dir(version_code, folder, override_master_path=override_master_path)
        validate_snapshot(snapshot)
    except PolicyValidationError as exc:
        session.add(
            PolicyChangeLog(
                policy_version=test_label or version_code,
                action="REJECTED",
                status="FAILED",
                details_json=exc.to_dict(),
                created_by=actor_user_id,
            )
        )
        session.commit()
        raise
    return _apply_snapshot_to_db(session, snapshot, actor_user_id=actor_user_id, action="ACTIVATE")


def test_invalid_v3_file(
    session: Session,
    invalid_filename: str,
    *,
    actor_user_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Safely test one file from invalid_V3 against V3 without modifying supplied folders or active policy."""
    allowed = {"duplicate_id.csv", "unknown_department.csv", "unknown_field.csv", "unsafe_closure.csv"}
    if invalid_filename not in allowed:
        raise PolicyValidationError(f"Unknown invalid_V3 test file '{invalid_filename}'.")
    active_code = session.scalar(
        select(PolicyVersion.version_code).where(PolicyVersion.is_active.is_(True))
    ) or "V1"
    bad_path = POLICY_UPDATES_DIR / "invalid_V3" / invalid_filename
    try:
        activate_policy_version(
            session,
            "V3",
            actor_user_id=actor_user_id,
            override_master_path=bad_path,
            test_label=f"invalid_V3/{invalid_filename}",
        )
        return {"rejected": False, "active_version": active_code}
    except PolicyValidationError as exc:
        return {
            "rejected": True,
            "tested_file": invalid_filename,
            "active_version_preserved": active_code,
            **exc.to_dict(),
        }


def rollback_to_version(
    session: Session,
    version_code: str,
    *,
    actor_user_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Instant rollback to a previously stored valid policy snapshot."""
    pv = session.get(PolicyVersion, version_code)
    if pv is None or not pv.snapshot_payload:
        raise PolicyValidationError(f"No stored snapshot found for version '{version_code}'.")
    payload = pv.snapshot_payload
    snapshot = PolicySnapshot(
        version_code=pv.version_code,
        departments=payload["departments"],
        categories=payload["categories"],
        local_rules=payload["local_rules"],
        fields=payload["fields"],
        snapshot_hash=pv.snapshot_hash,
        source_path=pv.source_path or "rollback",
    )
    validate_snapshot(snapshot)
    return _apply_snapshot_to_db(session, snapshot, actor_user_id=actor_user_id, action="ROLLBACK")


def get_policy_status(session: Session) -> dict[str, Any]:
    versions = session.execute(
        select(
            PolicyVersion.version_code,
            PolicyVersion.label,
            PolicyVersion.is_active,
            PolicyVersion.snapshot_hash,
            PolicyVersion.summary_json,
            PolicyVersion.activated_at,
        ).order_by(PolicyVersion.version_code)
    ).all()
    logs = session.scalars(select(PolicyChangeLog).order_by(desc(PolicyChangeLog.created_at)).limit(25)).all()
    active = next((v.version_code for v in versions if v.is_active), "V1")
    active_fields = session.scalars(select(PolicyFieldDef).where(PolicyFieldDef.policy_version == active)).all()
    return {
        "active_version": active,
        "available_folders": ["V2", "V3", "V4"],
        "invalid_test_files": [
            "duplicate_id.csv",
            "unknown_department.csv",
            "unknown_field.csv",
            "unsafe_closure.csv",
        ],
        "stored_versions": [
            {
                "version_code": v.version_code,
                "label": v.label,
                "is_active": v.is_active,
                "snapshot_hash": v.snapshot_hash[:12],
                "summary": v.summary_json,
                "activated_at": v.activated_at.isoformat() if v.activated_at else None,
            }
            for v in versions
        ],
        "active_fields": [
            {
                "field_id": f.field_id,
                "prompt": f.prompt,
                "type": f.field_type,
                "constraint": f.constraint_spec,
            }
            for f in active_fields
        ],
        "change_logs": [
            {
                "id": str(l.id),
                "policy_version": l.policy_version,
                "action": l.action,
                "status": l.status,
                "details": l.details_json,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ],
    }


def evaluate_policy_cases_batch(version_code: str, sample_limit: int = 8000) -> dict[str, Any]:
    """Deterministic zero-LLM batch evaluator over policy_cases.csv (V2/V3/V4) with mtime caching."""
    folder = POLICY_UPDATES_DIR / version_code
    cases_path = folder / "policy_cases.csv"
    limit = max(1, min(sample_limit, 8000))
    cache_key: tuple[str, int, int] | None = None
    if cases_path.exists():
        cache_key = (version_code, limit, cases_path.stat().st_mtime_ns)
        cached = _BATCH_EVAL_CACHE.get(cache_key)
        if cached is not None:
            return cached

    snapshot = load_snapshot_from_dir(version_code, folder)
    validate_snapshot(snapshot)
    dept_map, cat_map, local_map, field_map = _get_snapshot_maps(snapshot)

    rows = _read_csv_rows(cases_path)[:limit]

    new_count = 0
    open_count = 0
    local_rule_hits = 0
    human_review_count = 0
    identity_protected_count = 0
    missing_field_cases = 0
    invalid_field_cases = 0
    overdue_count = 0
    samples: list[dict[str, Any]] = []

    for r in rows:
        state = r.get("state", "NEW")
        if state == "NEW":
            new_count += 1
        else:
            open_count += 1
        cat_row = cat_map.get(r["category_id"])
        if not cat_row:
            continue
        lr_row = local_map.get((r["category_id"], r["taluka"]))
        submitted = date.fromisoformat(r["submitted_on"])
        eff = resolve_effective_policy(cat_row, lr_row, dept_map, submitted)
        if eff["rule_source"] == "local_rule":
            local_rule_hits += 1
        if eff["requires_human_review"]:
            human_review_count += 1
        if eff["identity_protected"]:
            identity_protected_count += 1
        if date.fromisoformat(eff["due_date"]) < DEMO_DATE:
            overdue_count += 1

        missing, invalid = validate_answers_against_fields(eff["required_fields"], r.get("answers_json", "{}"), field_map)
        if missing:
            missing_field_cases += 1
        if invalid:
            invalid_field_cases += 1

        if len(samples) < 5:
            samples.append(
                {
                    "test_id": r["test_id"],
                    "state": state,
                    "category_id": r["category_id"],
                    "taluka": r["taluka"],
                    "effective_department": eff["department_id"],
                    "due_date": eff["due_date"],
                    "rule_source": eff["rule_source"],
                    "missing_fields": missing,
                    "invalid_fields": invalid,
                    "evidence_mode": eff["evidence_mode"],
                    "escalation_hours": eff["escalation_hours"],
                }
            )

    result = {
        "version_code": version_code,
        "rows_evaluated": len(rows),
        "new_cases": new_count,
        "open_cases": open_count,
        "local_rule_overrides": local_rule_hits,
        "human_review_required": human_review_count,
        "identity_protected": identity_protected_count,
        "overdue_as_of_demo_date": overdue_count,
        "missing_field_cases": missing_field_cases,
        "invalid_field_cases": invalid_field_cases,
        "samples": samples,
    }
    if cache_key is not None:
        _BATCH_EVAL_CACHE[cache_key] = result
    return result
