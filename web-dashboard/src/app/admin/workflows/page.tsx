"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Droplets, GitBranch, Lock, RefreshCw, Route, Zap } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { extFetch, type RecentCaseItem } from "@/lib/extensions-api";

export default function WorkflowsPage() {
  const [cases, setCases] = useState<RecentCaseItem[]>([]);
  const [caseId, setCaseId] = useState("");
  const [dag, setDag] = useState<any>(null);
  const [msg, setMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);

  async function loadCases() {
    const c = await extFetch<RecentCaseItem[]>("/cases/recent?limit=30");
    setCases(c);
    if (!caseId && c[0]) setCaseId(c[0].id);
  }

  useEffect(() => {
    void loadCases();
  }, []);

  useEffect(() => {
    if (!caseId) return;
    extFetch(`/tasks/${caseId}`).then(setDag).catch(() => setDag(null));
  }, [caseId]);

  const byCode = Object.fromEntries((dag?.tasks || []).map((t: any) => [t.task_code, t]));
  const water = byCode["T-WATER"];
  const elec = byCode["T-ELEC"];
  const road = byCode["T-ROAD"];
  const waterDone = water?.status === "DONE";

  const renderCanvasNode = (t: any, Icon: React.ComponentType<{ className?: string }>, accent: string) => {
    if (!t) return null;
    const isLoop = t.loop_detected;
    const isBlocked = t.status === "BLOCKED";
    const isDone = t.status === "DONE";
    return (
      <div
        className={`relative w-80 rounded-2xl border-2 bg-white p-4 shadow-md transition ${
          isLoop
            ? "border-rose-500 ring-4 ring-rose-100"
            : isBlocked
            ? "border-amber-400 ring-4 ring-amber-50"
            : isDone
            ? "border-emerald-500 ring-4 ring-emerald-50"
            : "border-sky-400 ring-4 ring-sky-50"
        }`}
      >
        {/* Top port dot */}
        <span className="absolute -top-2 left-1/2 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-white bg-slate-500 shadow" />
        {/* Bottom port dot */}
        <span className="absolute -bottom-2 left-1/2 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-white bg-slate-500 shadow" />

        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${accent}`}>
              <Icon className="h-4 w-4" />
            </span>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                {t.task_code} · {t.department_id}
              </div>
              <div className="text-xs font-bold text-slate-900">{t.title}</div>
            </div>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
              isLoop
                ? "bg-rose-600 text-white"
                : isBlocked
                ? "bg-amber-500 text-white"
                : isDone
                ? "bg-emerald-600 text-white"
                : "bg-sky-600 text-white"
            }`}
          >
            {t.status}
          </span>
        </div>

        <div className="mt-3 space-y-0.5 border-t border-slate-100 pt-2.5 text-[11px] text-slate-600">
          <div>Owner: <strong className="text-slate-800">{t.owner_label}</strong></div>
          <div>Deadline: {new Date(t.deadline_at).toLocaleDateString()} · Transfers: {t.transfer_count}</div>
        </div>

        {t.transfer_history && t.transfer_history.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1 rounded-xl bg-slate-50 p-2 text-[10px] font-bold">
            {t.transfer_history.map((h: any, idx: number) => (
              <span key={h.id} className="inline-flex items-center gap-1">
                {idx === 0 && <span className="rounded bg-slate-200 px-1.5 py-0.5">{h.from_department_id}</span>}
                <span className={h.blocked_as_loop ? "text-rose-600" : "text-slate-400"}>→</span>
                <span
                  className={`rounded px-1.5 py-0.5 ${
                    h.blocked_as_loop ? "bg-rose-600 text-white" : "bg-slate-200 text-slate-800"
                  }`}
                >
                  {h.to_department_id}
                  {h.blocked_as_loop ? " LOOP STOPPED" : ""}
                </span>
              </span>
            ))}
          </div>
        )}

        <div className="mt-3 flex gap-2">
          {!isDone && (
            <button
              disabled={busy || isBlocked}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await extFetch(`/tasks/item/${t.id}/complete`, { method: "POST" });
                  setDag(r.workflow);
                  setMsg(`Completed ${t.task_code}. Unblocked: ${r.unblocked_tasks.join(", ") || "none"}.`);
                } finally {
                  setBusy(false);
                }
              }}
              className="flex-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {isBlocked ? "Locked" : "Mark Done"}
            </button>
          )}
          {!isDone && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const nextDept = t.department_id === "D002" ? "D021" : "D002";
                  const r = await extFetch(`/tasks/item/${t.id}/transfer`, {
                    method: "POST",
                    body: JSON.stringify({ to_department_id: nextDept, progress_changed: false }),
                  });
                  setDag(r.workflow);
                  setMsg(r.message);
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              Bounce {t.department_id === "D002" ? "→ D021" : "→ D002"}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <AdminShell
      requiredRoles={["ADMIN", "OFFICER"]}
      title="Task Workflows"
      subtitle="Full-page dependency graph for multi-department complaints with automatic deadlock & hand-off loop detection."
      fullBleed
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={caseId}
            onChange={(e) => setCaseId(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
          >
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.tracking_code} · {c.category_id} · {c.taluka}
              </option>
            ))}
          </select>
          <button
            disabled={busy || !caseId}
            onClick={async () => {
              setBusy(true);
              try {
                setDag(await extFetch(`/tasks/${caseId}/init-burst-pipe`, { method: "POST" }));
                setMsg("Initialized burst-pipe workflow: Water & Electricity run in parallel; Road waits for Water.");
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <GitBranch className="h-3.5 w-3.5" /> Init Burst-Pipe Graph
          </button>
          <button
            onClick={() => void loadCases()}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      }
    >
      {/* n8n-style full-page dotted workflow canvas */}
      <div
        className="min-h-[calc(100vh-140px)] w-full overflow-auto px-6 py-8"
        style={{
          backgroundColor: "#f8fafc",
          backgroundImage: "radial-gradient(#cbd5e1 1.2px, transparent 1.2px)",
          backgroundSize: "24px 24px",
        }}
      >
        {msg && (
          <div className="mx-auto mb-6 max-w-2xl rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-center text-xs font-semibold text-slate-800 shadow-sm">
            {msg}
          </div>
        )}

        {!dag || !dag.tasks || dag.tasks.length === 0 ? (
          <div className="mx-auto mt-16 max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <GitBranch className="mx-auto h-10 w-10 text-slate-400" />
            <h3 className="mt-3 text-base font-bold text-slate-900">No workflow graph for this grievance yet</h3>
            <p className="mt-1 text-xs text-slate-500">
              Submit a burst-pipe complaint in the citizen chatbot or click <strong>Init Burst-Pipe Graph</strong> above to visualize parallel & blocked department tasks.
            </p>
          </div>
        ) : (
          <div className="mx-auto flex min-w-[760px] max-w-5xl flex-col items-center">
            {/* Root trigger node */}
            <div className="relative w-96 rounded-2xl border-2 border-slate-900 bg-slate-900 p-5 text-center text-white shadow-xl">
              <span className="absolute -bottom-2 left-1/2 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-white bg-emerald-400 shadow" />
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-300">
                Main Grievance Trigger
              </div>
              <div className="mt-1 text-lg font-bold">{dag.tracking_code}</div>
              <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
                {dag.can_close_grievance ? (
                  <><CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" /> Ready to Close</>
                ) : (
                  <><Lock className="h-3.5 w-3.5 text-amber-300" /> Close-Guard Active (Tasks Open)</>
                )}
              </div>
            </div>

            {/* Curved SVG fan-out connector */}
            <svg width="560" height="72" viewBox="0 0 560 72" className="overflow-visible">
              <path d="M 280 0 C 280 36, 110 36, 110 72" fill="none" stroke="#64748b" strokeWidth="2.5" />
              <path d="M 280 0 C 280 36, 450 36, 450 72" fill="none" stroke="#64748b" strokeWidth="2.5" />
            </svg>

            {/* Parallel layer */}
            <div className="flex w-full items-start justify-center gap-16">
              <div className="flex flex-col items-center gap-2">
                <span className="rounded-full bg-sky-100 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-800">
                  Parallel Branch 1
                </span>
                {renderCanvasNode(water, Droplets, "bg-sky-100 text-sky-700")}
              </div>
              <div className="flex flex-col items-center gap-2">
                <span className="rounded-full bg-indigo-100 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-800">
                  Parallel Branch 2
                </span>
                {renderCanvasNode(elec, Zap, "bg-indigo-100 text-indigo-700")}
              </div>
            </div>

            {/* Dependency SVG edge from Water -> Road */}
            {road && (
              <div className="flex w-full flex-col items-center">
                <svg width="560" height="90" viewBox="0 0 560 90" className="overflow-visible">
                  <path
                    d="M 110 0 C 110 48, 280 42, 280 90"
                    fill="none"
                    stroke={waterDone ? "#10b981" : "#f59e0b"}
                    strokeWidth="3"
                    strokeDasharray={waterDone ? undefined : "7 6"}
                  />
                </svg>
                <div
                  className={`-mt-14 mb-8 inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-[11px] font-bold shadow-sm ${
                    waterDone
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : "border-amber-300 bg-amber-50 text-amber-800"
                  }`}
                >
                  {waterDone ? (
                    <><CheckCircle2 className="h-3.5 w-3.5" /> Pipe Fixed — Unlocked</>
                  ) : (
                    <><AlertTriangle className="h-3.5 w-3.5" /> Pipe repair must finish first</>
                  )}
                </div>
                {renderCanvasNode(road, Route, "bg-amber-100 text-amber-700")}
              </div>
            )}
          </div>
        )}
      </div>
    </AdminShell>
  );
}
