"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";

export default function OfficerGrievanceDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const qc = useQueryClient();

  const [hitlNotes, setHitlNotes] = useState("");
  const [overrideDept, setOverrideDept] = useState("");
  const [resolutionText, setResolutionText] = useState("");
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const detailQ = useQuery({
    queryKey: ["officer-detail", id],
    queryFn: () => api.getGrievance(id),
    enabled: Boolean(id),
  });
  const deptsQ = useQuery({ queryKey: ["departments"], queryFn: api.listDepartments });

  const decideMut = useMutation({
    mutationFn: (payload: { approvalId: string; decision: "APPROVE" | "REASSIGN" | "ESCALATE" }) =>
      api.decideApproval(payload.approvalId, {
        decision: payload.decision,
        override_department_id: overrideDept || undefined,
        notes: hitlNotes,
      }),
    onSuccess: () => {
      setActionErr(null);
      setActionMsg("HITL decision applied and LangGraph checkpoint resumed.");
      qc.invalidateQueries({ queryKey: ["officer-detail", id] });
    },
    onError: (e) => setActionErr(e instanceof Error ? e.message : "HITL decision failed"),
  });

  const statusMut = useMutation({
    mutationFn: (newStatus: "In Progress" | "Resolved" | "Closed") =>
      api.updateStatus(id, {
        new_status: newStatus,
        resolution_text: resolutionText || undefined,
      }),
    onSuccess: () => {
      setActionErr(null);
      setActionMsg("Status updated and recorded in audit log.");
      qc.invalidateQueries({ queryKey: ["officer-detail", id] });
    },
    onError: (e) => setActionErr(e instanceof Error ? e.message : "Status update failed"),
  });

  const d = detailQ.data;

  return (
    <AppShell requiredRoles={["OFFICER", "ADMIN"]}>
      <Link href="/officer/queue" className="text-sm font-medium text-blue-900 hover:underline">
        ← Back to Officer Queue
      </Link>

      {detailQ.isLoading && <p className="mt-4 text-sm text-slate-500">Loading workbench...</p>}
      {detailQ.error && (
        <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {detailQ.error.message}
        </div>
      )}

      {d && (
        <div className="mt-4 grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {d.grievance.identity_hiding && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <strong>Identity-Hiding & Sensitive Policy Active:</strong> Reporter PII and precise locality are
                  masked ({d.grievance.citizen_display_name}). Auto-closure is strictly prohibited.
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h1 className="font-mono text-xl font-bold text-slate-900">{d.grievance.tracking_code}</h1>
                  <p className="text-xs text-slate-500">
                    Dept: {d.grievance.department_id} · Category: {d.grievance.category_id} · Taluka:{" "}
                    {d.grievance.broad_location_taluka} · Reporter: {d.grievance.citizen_display_name}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <PriorityBadge priority={d.grievance.priority} />
                  <PolicyGateBadge sensitive={d.grievance.sensitive} identityHiding={d.grievance.identity_hiding} />
                  <StatusBadge status={d.grievance.status} />
                </div>
              </div>

              <div className="mt-4 space-y-3 text-sm">
                <div>
                  <span className="text-xs font-semibold uppercase text-slate-500">Original Complaint</span>
                  <p className="mt-1 text-slate-900">{d.complaint_text}</p>
                </div>
                {d.grievance.ai_summary && (
                  <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                    <strong>AI Recommendation Summary:</strong> {d.grievance.ai_summary} (Advisory only · Confidence:{" "}
                    {d.grievance.ai_confidence !== null ? `${(d.grievance.ai_confidence * 100).toFixed(0)}%` : "N/A"})
                  </div>
                )}
                {d.grievance.policy_gate_reason && (
                  <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                    <strong>Policy Gate Applied:</strong> {d.grievance.policy_gate_reason}
                  </div>
                )}
                <AttachmentGallery attachments={d.attachments} />
                {d.langfuse_trace_url && (
                  <a
                    href={d.langfuse_trace_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 hover:underline"
                  >
                    Inspect Redacted Langfuse Trace <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>

            {actionMsg && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                {actionMsg}
              </div>
            )}
            {actionErr && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                {actionErr}
              </div>
            )}

            {d.pending_approval && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6">
                <h2 className="text-base font-bold text-amber-950">
                  HITL Approval Gate ({d.pending_approval.reason_code})
                </h2>
                <p className="mt-1 text-xs text-amber-900">
                  LangGraph execution is paused at checkpoint. Approving or reassigning will resume routing and dispatch
                  the mock department work-order.
                </p>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  <select
                    value={overrideDept}
                    onChange={(e) => setOverrideDept(e.target.value)}
                    className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Keep Recommended Dept ({d.grievance.department_id})</option>
                    {deptsQ.data?.map((dept) => (
                      <option key={dept.department_id} value={dept.department_id}>
                        {dept.department_id} · {dept.department_name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={hitlNotes}
                    onChange={(e) => setHitlNotes(e.target.value)}
                    placeholder="Officer review notes..."
                    className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    disabled={decideMut.isPending}
                    onClick={() =>
                      decideMut.mutate({ approvalId: d.pending_approval!.id, decision: "APPROVE" })
                    }
                    className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    Approve & Dispatch Work-Order
                  </button>
                  <button
                    disabled={decideMut.isPending || !overrideDept}
                    onClick={() =>
                      decideMut.mutate({ approvalId: d.pending_approval!.id, decision: "REASSIGN" })
                    }
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 disabled:opacity-50"
                  >
                    Reassign Department
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">Officer Resolution Evidence</h2>
              <textarea
                rows={3}
                value={resolutionText}
                onChange={(e) => setResolutionText(e.target.value)}
                placeholder="Enter field inspection or resolution evidence required before marking Resolved..."
                className="mt-2 w-full rounded-lg border border-slate-300 p-2.5 text-sm"
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  disabled={statusMut.isPending}
                  onClick={() => statusMut.mutate("Resolved")}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800"
                >
                  Mark Resolved (Await Citizen Confirmation)
                </button>
                <button
                  disabled={statusMut.isPending}
                  onClick={() => statusMut.mutate("In Progress")}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800"
                >
                  Keep In Progress
                </button>
              </div>
            </div>
          </div>

          <aside className="space-y-6">
            {d.duplicate_candidates.length > 0 && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-amber-950">
                  Duplicate Incident Cluster ({d.duplicate_candidates.length} related)
                </h2>
                <p className="mt-1 text-[11px] text-amber-900">
                  Zero silent drops: every linked citizen grievance keeps its own tracking ID.
                </p>
                <div className="mt-3 space-y-2">
                  {d.duplicate_candidates.map((dup) => (
                    <Link
                      key={dup.grievance_id}
                      href={`/officer/grievances/${dup.grievance_id}`}
                      className="block rounded-lg border border-amber-200 bg-white p-2.5 text-xs hover:border-amber-500"
                    >
                      <div className="flex justify-between font-semibold text-slate-900">
                        <span className="font-mono">{dup.tracking_code}</span>
                        <span>{(dup.similarity_score * 100).toFixed(0)}% sim</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {dup.broad_location_taluka} · {dup.days_apart}d apart
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">
                Historical Precedents (RAG · Advisory Only)
              </h2>
              <div className="mt-3 space-y-2.5">
                {d.similar_cases.length === 0 && (
                  <p className="text-xs text-slate-500">No historical precedents matched above threshold.</p>
                )}
                {d.similar_cases.map((s) => (
                  <div key={s.grievance_id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="flex justify-between font-semibold text-slate-800">
                      <span>{s.tracking_code}</span>
                      <span>{(s.similarity_score * 100).toFixed(0)}% match</span>
                    </div>
                    <p className="mt-1 text-slate-600">{s.resolution_text || s.status}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Actor: {s.resolution_actor} · Feedback: {s.citizen_feedback}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">Mock Work-Orders</h2>
              <div className="mt-3 space-y-2">
                {d.work_orders.length === 0 && (
                  <p className="text-xs text-slate-500">No work-orders dispatched yet.</p>
                )}
                {d.work_orders.map((w) => (
                  <div key={w.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                    <div className="font-mono font-semibold text-slate-900">{w.mock_webhook_id}</div>
                    <div className="text-slate-600">Status: {w.dispatch_status}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">Audit Trail (AI_SYSTEM & Human)</h2>
              <div className="mt-3 space-y-2">
                {d.audit_logs.map((a) => (
                  <div key={a.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                    <div className="flex items-center justify-between font-semibold text-slate-900">
                      <span>{a.actor}</span>
                      <span>{a.action_type}</span>
                    </div>
                    <p className="mt-1 text-slate-700">{a.reasoning_summary}</p>
                    {a.model_name && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Model: {a.model_name}
                        {a.confidence !== null ? ` · Conf: ${a.confidence.toFixed(2)}` : ""}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}
    </AppShell>
  );
}
