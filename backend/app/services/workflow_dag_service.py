"""Extension 03: Department Dependency DAG & Hand-off Loop Detector (A -> B -> A)."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from database.schema import AuditLog, Grievance, GrievanceTask, TaskTransferLog


def _serialize_task(task: GrievanceTask, logs: Sequence[TaskTransferLog]) -> dict[str, Any]:
    return {
        "id": str(task.id),
        "grievance_id": str(task.grievance_id),
        "task_code": task.task_code,
        "title": task.title,
        "department_id": task.department_id,
        "owner_label": task.owner_label,
        "depends_on_task_id": str(task.depends_on_task_id) if task.depends_on_task_id else None,
        "status": task.status,
        "deadline_at": task.deadline_at.isoformat(),
        "transfer_count": task.transfer_count,
        "loop_detected": task.loop_detected,
        "senior_officer_alerted": task.senior_officer_alerted,
        "transfer_history": [
            {
                "id": str(l.id),
                "from_department_id": l.from_department_id,
                "to_department_id": l.to_department_id,
                "progress_changed": l.progress_changed,
                "blocked_as_loop": l.blocked_as_loop,
                "note": l.note,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ],
    }


def create_burst_pipe_workflow(
    session: Session,
    grievance_id: uuid.UUID,
    *,
    commit: bool = True,
) -> dict[str, Any]:
    """Create the canonical PDF Extension 03 DAG: Water + Electricity (parallel) -> Road (blocked)."""
    grv = session.get(Grievance, grievance_id)
    if grv is None:
        raise ValueError("Grievance not found.")

    existing = session.scalars(select(GrievanceTask).where(GrievanceTask.grievance_id == grievance_id)).all()
    if existing:
        return get_grievance_tasks(session, grievance_id)

    now = datetime.now(timezone.utc)
    water_task = GrievanceTask(
        grievance_id=grievance_id,
        task_code="T-WATER",
        title="Repair burst water pipeline",
        department_id="D002",
        owner_label="Water Supply Department - Duty Officer (Demo)",
        status="READY",
        deadline_at=now + timedelta(days=2),
    )
    elec_task = GrievanceTask(
        grievance_id=grievance_id,
        task_code="T-ELEC",
        title="Inspect affected streetlight (parallel)",
        department_id="D005",
        owner_label="Electricity Distribution Department - Duty Officer (Demo)",
        status="READY",
        deadline_at=now + timedelta(days=2),
    )
    session.add_all([water_task, elec_task])
    session.flush()

    road_task = GrievanceTask(
        grievance_id=grievance_id,
        task_code="T-ROAD",
        title="Resurface damaged road (blocked until pipe fixed)",
        department_id="D021",
        owner_label="Road Inspection Cell - Duty Officer (Demo)",
        depends_on_task_id=water_task.id,
        status="BLOCKED",
        deadline_at=now + timedelta(days=4),
    )
    session.add(road_task)
    session.add(
        AuditLog(
            grievance_id=grievance_id,
            actor="SYSTEM",
            action_type="TASK_DAG_CREATED",
            policy_rule="EXT03_PARALLEL_AND_DEPENDENT_TASKS",
            affected_record=grv.tracking_code,
            reasoning_summary="Created linked tasks: T-WATER & T-ELEC READY in parallel; T-ROAD BLOCKED until T-WATER completes.",
        )
    )
    if commit:
        session.commit()
    else:
        session.flush()
    return get_grievance_tasks(session, grievance_id)


def get_grievance_tasks(session: Session, grievance_id: uuid.UUID) -> dict[str, Any]:
    grv = session.execute(
        select(Grievance.id, Grievance.tracking_code).where(Grievance.id == grievance_id)
    ).first()
    if grv is None:
        raise ValueError("Grievance not found.")
    tasks = session.scalars(
        select(GrievanceTask).where(GrievanceTask.grievance_id == grievance_id).order_by(GrievanceTask.created_at)
    ).all()
    all_done = bool(tasks) and all(t.status == "DONE" for t in tasks)
    logs_by_task: dict[uuid.UUID, list[TaskTransferLog]] = {}
    if tasks:
        task_ids = [t.id for t in tasks]
        all_logs = session.scalars(
            select(TaskTransferLog)
            .where(TaskTransferLog.task_id.in_(task_ids))
            .order_by(TaskTransferLog.created_at)
        ).all()
        for lg in all_logs:
            logs_by_task.setdefault(lg.task_id, []).append(lg)
    result = [_serialize_task(t, logs_by_task.get(t.id, [])) for t in tasks]
    return {
        "grievance_id": str(grievance_id),
        "tracking_code": grv.tracking_code,
        "all_tasks_complete": all_done,
        "can_close_grievance": all_done if tasks else True,
        "tasks": result,
    }


def complete_task(session: Session, task_id: uuid.UUID) -> dict[str, Any]:
    """Mark task DONE and automatically unblock any dependent task whose prerequisite is now DONE."""
    task = session.get(GrievanceTask, task_id)
    if task is None:
        raise ValueError("Task not found.")
    if task.status == "BLOCKED" and task.depends_on_task_id:
        dep = session.get(GrievanceTask, task.depends_on_task_id)
        if dep and dep.status != "DONE":
            raise ValueError(f"Task {task.task_code} is BLOCKED until {dep.task_code} is DONE.")
    task.status = "DONE"
    task.progress_fingerprint = f"done-{datetime.now(timezone.utc).isoformat()}"

    # Unblock dependents
    dependents = session.scalars(
        select(GrievanceTask).where(GrievanceTask.depends_on_task_id == task.id)
    ).all()
    unblocked: list[str] = []
    for d in dependents:
        if d.status == "BLOCKED":
            d.status = "READY"
            unblocked.append(d.task_code)

    session.add(
        AuditLog(
            grievance_id=task.grievance_id,
            actor="HUMAN_OFFICER",
            action_type="TASK_COMPLETED",
            policy_rule="EXT03_DEPENDENCY_UNLOCK",
            affected_record=task.task_code,
            reasoning_summary=f"Completed {task.task_code}. Unblocked: {unblocked or 'none'}.",
        )
    )
    session.commit()
    return {
        "completed_task": task.task_code,
        "unblocked_tasks": unblocked,
        "workflow": get_grievance_tasks(session, task.grievance_id),
    }


def transfer_task(
    session: Session,
    task_id: uuid.UUID,
    to_department_id: str,
    *,
    progress_changed: bool = False,
    note: str = "",
) -> dict[str, Any]:
    """Transfer a task and detect unchanged A -> B -> A ping-pong loops."""
    task = session.get(GrievanceTask, task_id)
    if task is None:
        raise ValueError("Task not found.")

    if task.status == "ESCALATED_LOOP":
        return {
            "loop_detected": True,
            "transfer_blocked": True,
            "assigned_owner": task.owner_label,
            "message": f"Task {task.task_code} is already frozen under {task.owner_label} after a previous hand-off loop.",
            "workflow": get_grievance_tasks(session, task.grievance_id),
        }

    from_dept = task.department_id
    history = session.scalars(
        select(TaskTransferLog).where(TaskTransferLog.task_id == task.id).order_by(desc(TaskTransferLog.created_at))
    ).all()

    # Check if this unchanged task is bouncing back to a department that already handled it with no progress
    visited_depts_no_progress = {h.from_department_id for h in history if not h.progress_changed}
    is_loop = (not progress_changed) and (to_department_id in visited_depts_no_progress or (history and history[0].from_department_id == to_department_id and not history[0].progress_changed))

    if is_loop:
        log = TaskTransferLog(
            task_id=task.id,
            from_department_id=from_dept,
            to_department_id=to_department_id,
            progress_changed=False,
            blocked_as_loop=True,
            note=note or f"LOOP STOPPED: {from_dept} -> {to_department_id} returned unchanged.",
        )
        task.loop_detected = True
        task.senior_officer_alerted = True
        task.status = "ESCALATED_LOOP"
        task.owner_label = "District Senior Officer (Loop Resolution Owner)"
        session.add(log)
        session.add(
            AuditLog(
                grievance_id=task.grievance_id,
                actor="SYSTEM",
                action_type="HANDOFF_LOOP_BLOCKED",
                policy_rule="EXT03_LOOP_BREAKER",
                affected_record=task.task_code,
                reasoning_summary=(
                    f"Blocked unchanged transfer loop returning {task.task_code} to {to_department_id}. "
                    "Transfers halted; Senior Officer alerted and assigned responsibility."
                ),
            )
        )
        session.commit()
        return {
            "loop_detected": True,
            "transfer_blocked": True,
            "assigned_owner": task.owner_label,
            "message": f"Hand-off loop detected ({from_dept} -> {to_department_id} unchanged). Stopped transfer and assigned District Senior Officer.",
            "workflow": get_grievance_tasks(session, task.grievance_id),
        }

    if progress_changed:
        task.progress_fingerprint = f"prog-{uuid.uuid4().hex[:10]}"
    task.department_id = to_department_id
    task.owner_label = f"{to_department_id} - Duty Officer (Demo)"
    task.transfer_count += 1
    session.add(
        TaskTransferLog(
            task_id=task.id,
            from_department_id=from_dept,
            to_department_id=to_department_id,
            progress_changed=progress_changed,
            blocked_as_loop=False,
            note=note or f"Transferred {from_dept} -> {to_department_id}.",
        )
    )
    session.commit()
    return {
        "loop_detected": False,
        "transfer_blocked": False,
        "assigned_owner": task.owner_label,
        "message": f"Transferred {task.task_code} from {from_dept} to {to_department_id}.",
        "workflow": get_grievance_tasks(session, task.grievance_id),
    }
