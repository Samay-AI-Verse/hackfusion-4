"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Calendar, Clock, ExternalLink, MapPin, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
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
    <AdminShell
      requiredRoles={["OFFICER", "ADMIN"]}
      title={d ? d.grievance.tracking_code : "Case Workbench"}
      subtitle={
        d
          ? `${d.grievance.department_id} · ${d.grievance.category_id} · ${d.grievance.broad_location_taluka}`
          : "Inspect evidence, policy gate, RAG precedents, and audit trail"
      }
      headerActions={
        <Link
          href="/officer/queue"
          className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3 py-1.5 text-xs font-semibold text-[#292524] hover:border-[#cf6d39] hover:text-[#cf6d39]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Queue
        </Link>
      }
    >
      {detailQ.isLoading && (
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4]" />
          <div className="h-32 animate-pulse rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4]" />
        </div>
      )}
      {detailQ.error && (
        <div className="rounded-[12px] border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
          {detailQ.error.message}
        </div>
      )}

      {d && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left Primary Case Column */}
          <div className="space-y-5 lg:col-span-8">
            {d.grievance.identity_hiding && (
              <div className="flex items-start gap-2.5 rounded-[14px] border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <strong>Identity-Hiding &amp; Sensitive Policy Active:</strong> Reporter PII and
                  precise locality are masked ({d.grievance.citizen_display_name}). Auto-closure is
                  strictly prohibited.
                </div>
              </div>
            )}

            <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#dfd9ce] pb-4">
                <div>
                  <h2 className="font-mono text-lg font-bold text-[#161614]">
                    {d.grievance.tracking_code}
                  </h2>
                  <p className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#78716c]">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {new Date(d.submission_date || d.grievance.created_at).toLocaleString("en-IN")}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      Due: {new Date(d.grievance.due_at).toLocaleDateString("en-IN")}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <PriorityBadge priority={d.grievance.priority} />
                  <PolicyGateBadge
                    sensitive={d.grievance.sensitive}
                    identityHiding={d.grievance.identity_hiding}
                  />
                  <StatusBadge status={d.grievance.status} />
                </div>
              </div>

              {/* Clean Metadata Strip */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                  <p className="font-mono text-[10px] text-[#78716c]">Department</p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-[#161614]">
                    {d.grievance.department_id}
                  </p>
                </div>
                <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                  <p className="font-mono text-[10px] text-[#78716c]">Location</p>
                  <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-[#161614]">
                    <MapPin className="h-3 w-3 text-[#cf6d39]" />
                    {d.grievance.broad_location_taluka}
                  </p>
                </div>
                <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                  <p className="font-mono text-[10px] text-[#78716c]">Reporter</p>
                  <p className="mt-0.5 truncate text-xs font-semibold text-[#161614]">
                    {d.grievance.citizen_display_name}
                  </p>
                </div>
                <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                  <p className="font-mono text-[10px] text-[#78716c]">AI Confidence</p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-[#161614]">
                    {d.grievance.ai_confidence !== null
                      ? `${Math.round(d.grievance.ai_confidence * 100)}%`
                      : "N/A"}
                  </p>
                </div>
              </div>

              <div className="mt-5 space-y-3 text-sm">
                <div>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#78716c]">
                    Original Complaint
                  </span>
                  <p className="mt-1.5 whitespace-pre-line font-mono text-[13px] leading-relaxed text-[#1c1917]">
                    {d.complaint_text}
                  </p>
                </div>

                {d.grievance.ai_summary && (
                  <div className="rounded-[10px] border border-[#e0d9cc] bg-[#f3efe8] p-3 text-xs text-[#292524]">
                    <strong>AI Summary (Advisory):</strong> {d.grievance.ai_summary}
                  </div>
                )}

                {d.grievance.policy_gate_reason && (
                  <div className="rounded-[10px] border border-[#e0d9cc] bg-[#f3efe8] p-3 text-xs text-[#44403c]">
                    <strong className="text-[#161614]">Policy Gate Applied:</strong>{" "}
                    {d.grievance.policy_gate_reason}
                  </div>
                )}

                {/* Upgraded Photo Evidence Viewer + Full-Screen Lightbox */}
                {d.attachments && d.attachments.length > 0 ? (
                  <AttachmentGallery attachments={d.attachments} />
                ) : (
                  <div className="rounded-[12px] border border-dashed border-[#d6cfc2] bg-[#f3efe8]/60 px-4 py-3 text-xs text-[#78716c]">
                    No photo evidence attached by the citizen for this complaint.
                  </div>
                )}

                {d.langfuse_trace_url && (
                  <a
                    href={d.langfuse_trace_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#cf6d39] hover:underline"
                  >
                    Inspect Redacted Langfuse Trace <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>

            {actionMsg && (
              <div className="rounded-[12px] border border-emerald-300 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                {actionMsg}
              </div>
            )}
            {actionErr && (
              <div className="rounded-[12px] border border-rose-300 bg-rose-50 p-3 text-xs font-medium text-rose-900">
                {actionErr}
              </div>
            )}

            {/* HITL Approval Gate */}
            {d.pending_approval && (
              <div className="rounded-[16px] border border-[#e3c7b5] bg-[#f7ece4] p-5">
                <h2 className="text-sm font-bold text-[#3b2113]">
                  HITL Approval Gate ({d.pending_approval.reason_code})
                </h2>
                <p className="mt-1 text-xs text-[#5c3520]">
                  LangGraph execution is paused at checkpoint. Approving or reassigning will resume
                  routing and dispatch the mock department work-order.
                </p>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  <select
                    suppressHydrationWarning
                    value={overrideDept}
                    onChange={(e) => setOverrideDept(e.target.value)}
                    className="rounded-[10px] border border-[#dcc3b2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                  >
                    <option value="">Keep Recommended Dept ({d.grievance.department_id})</option>
                    {deptsQ.data?.map((dept) => (
                      <option key={dept.department_id} value={dept.department_id}>
                        {dept.department_id} · {dept.department_name}
                      </option>
                    ))}
                  </select>
                  <input
                    suppressHydrationWarning
                    value={hitlNotes}
                    onChange={(e) => setHitlNotes(e.target.value)}
                    placeholder="Officer review notes..."
                    className="rounded-[10px] border border-[#dcc3b2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                  />
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    suppressHydrationWarning
                    type="button"
                    disabled={decideMut.isPending}
                    onClick={() =>
                      decideMut.mutate({ approvalId: d.pending_approval!.id, decision: "APPROVE" })
                    }
                    className="rounded-[10px] bg-[#23211e] px-4 py-2 text-xs font-semibold text-white hover:bg-[#cf6d39] disabled:opacity-50"
                  >
                    Approve &amp; Dispatch Work-Order
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    disabled={decideMut.isPending || !overrideDept}
                    onClick={() =>
                      decideMut.mutate({ approvalId: d.pending_approval!.id, decision: "REASSIGN" })
                    }
                    className="rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-4 py-2 text-xs font-semibold text-[#292524] disabled:opacity-50"
                  >
                    Reassign Department
                  </button>
                </div>
              </div>
            )}

            {/* Resolution Evidence Box */}
            <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-5 sm:p-6">
              <h2 className="text-sm font-semibold text-[#161614]">Officer Resolution Evidence</h2>
              <textarea
                suppressHydrationWarning
                rows={3}
                value={resolutionText}
                onChange={(e) => setResolutionText(e.target.value)}
                placeholder="Enter field inspection or resolution evidence required before marking Resolved..."
                className="mt-2.5 w-full rounded-[10px] border border-[#d6cfc2] bg-[#f3efe8] p-3 font-mono text-xs text-[#161614] focus:border-[#cf6d39] focus:bg-white focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={statusMut.isPending}
                  onClick={() => statusMut.mutate("Resolved")}
                  className="rounded-[10px] bg-[#15803d] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                >
                  Mark Resolved (Await Citizen Confirmation)
                </button>
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={statusMut.isPending}
                  onClick={() => statusMut.mutate("In Progress")}
                  className="rounded-[10px] border border-[#d6cfc2] bg-white px-4 py-2 text-xs font-semibold text-[#292524] hover:border-[#cf6d39] disabled:opacity-50"
                >
                  Keep In Progress
                </button>
              </div>
            </div>
          </div>

          {/* Right Intelligence Column */}
          <aside className="space-y-4 lg:col-span-4">
            {d.duplicate_candidates.length > 0 && (
              <div className="rounded-[16px] border border-[#e3c7b5] bg-[#f7ece4] p-4">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#9a3f15]">
                  Duplicate Cluster ({d.duplicate_candidates.length})
                </h2>
                <p className="mt-1 text-[11px] text-[#5c3520]">
                  Zero silent drops: every linked grievance keeps its own tracking ID.
                </p>
                <div className="mt-3 space-y-2">
                  {d.duplicate_candidates.map((dup) => (
                    <Link
                      key={dup.grievance_id}
                      href={`/officer/grievances/${dup.grievance_id}`}
                      className="block rounded-[10px] border border-[#e3d3c6] bg-[#faf8f4] p-2.5 text-xs hover:border-[#cf6d39]"
                    >
                      <div className="flex justify-between font-semibold text-[#161614]">
                        <span className="font-mono">{dup.tracking_code}</span>
                        <span className="font-mono text-[#b95c2b]">
                          {(dup.similarity_score * 100).toFixed(0)}% sim
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#78716c]">
                        {dup.broad_location_taluka} · {dup.days_apart}d apart
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#78716c]">
                RAG Precedents (Advisory)
              </h2>
              <div className="mt-3 space-y-2">
                {d.similar_cases.length === 0 && (
                  <p className="text-xs text-[#78716c]">
                    No historical precedents matched above threshold.
                  </p>
                )}
                {d.similar_cases.map((s) => (
                  <div
                    key={s.grievance_id}
                    className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3 text-xs"
                  >
                    <div className="flex justify-between font-mono font-semibold text-[#161614]">
                      <span>{s.tracking_code}</span>
                      <span>{(s.similarity_score * 100).toFixed(0)}%</span>
                    </div>
                    <p className="mt-1 text-[#44403c]">{s.resolution_text || s.status}</p>
                    <p className="mt-1 font-mono text-[10px] text-[#78716c]">
                      {s.resolution_actor} · {s.citizen_feedback}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#78716c]">
                Mock Work-Orders
              </h2>
              <div className="mt-3 space-y-2">
                {d.work_orders.length === 0 && (
                  <p className="text-xs text-[#78716c]">No work-orders dispatched yet.</p>
                )}
                {d.work_orders.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-2.5 text-xs"
                  >
                    <div className="font-mono font-semibold text-[#161614]">{w.mock_webhook_id}</div>
                    <div className="font-mono text-[11px] text-[#78716c]">
                      Status: {w.dispatch_status}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#78716c]">
                Audit Trail
              </h2>
              <div className="mt-3 space-y-2">
                {d.audit_logs.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono font-semibold text-[#161614]">
                      <span>{a.actor}</span>
                      <span className="truncate text-[10px] text-[#cf6d39]">{a.action_type}</span>
                    </div>
                    <p className="mt-1 text-[#44403c]">{a.reasoning_summary}</p>
                    {a.model_name && (
                      <p className="mt-1 font-mono text-[10px] text-[#78716c]">
                        {a.model_name}
                        {a.confidence !== null ? ` · ${(a.confidence * 100).toFixed(0)}%` : ""}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}
    </AdminShell>
  );
}
