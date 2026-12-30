"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Clock, RotateCcw } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { extFetch, type RecentCaseItem } from "@/lib/extensions-api";

export default function EscalationsPage() {
  const [clock, setClock] = useState<{ offset_hours: number; effective_now: string } | null>(null);
  const [cases, setCases] = useState<RecentCaseItem[]>([]);
  const [caseId, setCaseId] = useState("");
  const [timeline, setTimeline] = useState<any>(null);
  const [scanMsg, setScanMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const [cl, cs] = await Promise.all([
      extFetch<any>("/clock"),
      extFetch<RecentCaseItem[]>("/cases/recent?limit=30"),
    ]);
    setClock(cl);
    setCases(cs);
    if (!caseId && cs[0]) setCaseId(cs[0].id);
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (!caseId) return;
    extFetch(`/escalations/${caseId}/timeline`).then(setTimeline).catch(() => setTimeline(null));
  }, [caseId]);

  return (
    <AdminShell
      requiredRoles={["ADMIN", "OFFICER"]}
      title="SLA & Escalations"
      subtitle="Simulated clock, single-fire SLA breach escalations (Duty Officer → Supervisor → Senior Officer → Human Intervention), and dispute reopening under one ID."
      headerActions={
        clock && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800">
            <Clock className="h-3.5 w-3.5 text-indigo-600" />
            Simulated Offset: +{clock.offset_hours}h
          </span>
        )
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center gap-2">
            {[12, 24, 48].map((h) => (
              <button
                key={h}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const cl = await extFetch("/clock/advance", { method: "POST", body: JSON.stringify({ hours: h }) });
                    setClock(cl);
                    setScanMsg(`Advanced clock by +${h}h (total offset +${cl.offset_hours}h).`);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                +{h}h
              </button>
            ))}
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const cl = await extFetch("/clock/reset", { method: "POST" });
                  setClock(cl);
                  setScanMsg("Clock reset to live time (+0h).");
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={caseId}
              onChange={(e) => setCaseId(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
            >
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.tracking_code} · {c.escalation_level} · {c.taluka}
                </option>
              ))}
            </select>
            <button
              disabled={busy || !caseId}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await extFetch(`/escalations/${caseId}/dispute`, {
                    method: "POST",
                    body: JSON.stringify({ reason: "Citizen disputed resolution — issue persists." }),
                  });
                  setTimeline(r.timeline);
                  setScanMsg(r.deduplicated ? "Trigger already processed once (deduplicated)." : "Reopened & escalated under the same case ID.");
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Dispute & Reopen
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await extFetch("/escalations/scan", { method: "POST" });
                  setScanMsg(`Live scan triggered ${r.escalations_triggered} escalation(s) (synthetic demo rows excluded).`);
                  if (caseId) setTimeline(await extFetch(`/escalations/${caseId}/timeline`));
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700"
            >
              Run SLA Scan
            </button>
          </div>
        </div>

        {scanMsg && (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs font-semibold text-indigo-900">
            {scanMsg}
          </div>
        )}

        {timeline && (
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <div className="text-lg font-bold text-slate-900">{timeline.tracking_code}</div>
                <div className="text-xs text-slate-500">
                  Original Due Preserved: {new Date(timeline.original_due_at).toLocaleString()} · Escalation Windows: {timeline.escalation_hours}h
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-bold text-white">
                  {timeline.current_escalation_level}
                </span>
                {timeline.human_intervention_required && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white">
                    <AlertTriangle className="h-3.5 w-3.5" /> HUMAN INTERVENTION
                  </span>
                )}
              </div>
            </div>
            <div className="mt-4 space-y-2.5">
              {(timeline.events || []).map((ev: any) => (
                <div key={ev.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="flex items-center justify-between font-bold text-slate-900">
                    <span>{ev.from_level} → {ev.to_level} ({ev.trigger_type})</span>
                    <span className="text-[11px] font-normal text-slate-500">{new Date(ev.created_at).toLocaleString()}</span>
                  </div>
                  <div className="mt-1 text-slate-600">{ev.reason}</div>
                </div>
              ))}
              {(timeline.events || []).length === 0 && (
                <p className="text-xs text-slate-500">No escalation events recorded for this case yet.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
