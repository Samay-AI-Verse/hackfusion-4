"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, Calendar, Clock, MapPin, ShieldAlert, User } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { AdminShell } from "@/components/AdminShell";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";

export default function OfficerGrievanceDetailPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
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
    staleTime: 15_000,
  });
  const deptsQ = useQuery({
    queryKey: ["departments-list"],
    queryFn: api.listDepartments,
    staleTime: 5 * 60_000,
  });

  const deptNameMap = useMemo(() => {
    const m = new Map<string, string>();
    (deptsQ.data || []).forEach((dept) => m.set(dept.department_id, dept.department_name));
    return m;
  }, [deptsQ.data]);

  const decideMut = useMutation({
    mutationFn: (payload: { approvalId: string; decision: "APPROVE" | "REASSIGN" | "ESCALATE" }) =>
      api.decideApproval(payload.approvalId, {
        decision: payload.decision,
        override_department_id: overrideDept || undefined,
        notes: hitlNotes,
      }),
    onSuccess: () => {
      setActionErr(null);
      setActionMsg("Decision saved and complaint routed.");
      qc.invalidateQueries({ queryKey: ["officer-detail", id] });
    },
    onError: (e) => setActionErr(e instanceof Error ? e.message : "Action failed"),
  });

  const statusMut = useMutation({
    mutationFn: (newStatus: "In Progress" | "Resolved" | "Closed") =>
      api.updateStatus(id, {
        new_status: newStatus,
        resolution_text: resolutionText || undefined,
      }),
    onSuccess: () => {
      setActionErr(null);
      setActionMsg("Status updated and recorded.");
      qc.invalidateQueries({ queryKey: ["officer-detail", id] });
    },
    onError: (e) => setActionErr(e instanceof Error ? e.message : "Status update failed"),
  });

  const d = detailQ.data;
  const deptName = d
    ? deptNameMap.get(d.grievance.department_id) || d.grievance.department_id
    : "";

  return (
    <AdminShell
      requiredRoles={["OFFICER", "ADMIN", "DEPARTMENT"]}
      title={d ? d.grievance.tracking_code : "Complaint Details"}
      headerActions={
        <Link
          href="/officer/queue"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6cfc2] bg-[#faf8f4] px-3 py-1.5 text-xs font-semibold text-[#292524] hover:bg-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </Link>
      }
    >
      {detailQ.isLoading && (
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-xl bg-[#ebe4d8]" />
          <div className="h-32 animate-pulse rounded-xl bg-[#ebe4d8]" />
        </div>
      )}
      {detailQ.error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
          {detailQ.error.message}
        </div>
      )}

      {d && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Primary Column — Big Clear Problem Statement First */}
          <div className="space-y-5 lg:col-span-8">
            {d.grievance.identity_hiding && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <strong>Confidential Case:</strong> Reporter identity and exact location are
                  protected ({d.grievance.citizen_display_name}). Auto-closure is blocked.
                </div>
              </div>
            )}

            <section className="rounded-xl border border-[#e3dcd0] bg-[#faf8f4] p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={d.grievance.status} />
                  <PriorityBadge priority={d.grievance.priority} />
                  <PolicyGateBadge
                    sensitive={d.grievance.sensitive}
                    identityHiding={d.grievance.identity_hiding}
                  />
                </div>
                <span className="font-mono text-xs text-[#78716c]">
                  {d.grievance.tracking_code}
                </span>
              </div>

              {/* Big clear problem heading for non-technical readers */}
              <h2 className="mt-4 text-xl font-bold leading-snug tracking-tight text-[#161614] sm:text-2xl">
                {d.grievance.ai_summary || d.complaint_text}
              </h2>

              {/* Clean key details row */}
              <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[#e8e1d5] pt-4 text-sm sm:grid-cols-3">
                <div className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#cf6d39]" />
                  <div>
                    <p className="text-[11px] text-[#78716c]">Location</p>
                    <p className="font-semibold text-[#161614]">
                      {d.grievance.broad_location_taluka}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#57534e]" />
                  <div>
                    <p className="text-[11px] text-[#78716c]">Department</p>
                    <p className="font-semibold text-[#161614]">{deptName}</p>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <User className="mt-0.5 h-4 w-4 shrink-0 text-[#57534e]" />
                  <div>
                    <p className="text-[11px] text-[#78716c]">Reported by</p>
                    <p className="truncate font-semibold text-[#161614]">
                      {d.grievance.citizen_display_name}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[#78716c]">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" />
                  Submitted{" "}
                  {new Date(d.submission_date || d.grievance.created_at).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  Due{" "}
                  {new Date(d.grievance.due_at).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </div>

              {/* Citizen's original statement if different */}
              {d.complaint_text && d.complaint_text !== d.grievance.ai_summary && (
                <div className="mt-5 rounded-lg border border-[#e6dfd4] bg-white p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#78716c]">
                    Original Message
                  </p>
                  <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[#292524]">
                    {d.complaint_text}
                  </p>
                </div>
              )}

              {/* Photo Evidence */}
              <div className="mt-5">
                {d.attachments && d.attachments.length > 0 ? (
                  <AttachmentGallery attachments={d.attachments} />
                ) : (
                  <div className="rounded-lg border border-dashed border-[#d6cfc2] bg-[#f3efe8]/60 px-4 py-3 text-xs text-[#78716c]">
                    No photo evidence attached.
                  </div>
                )}
              </div>
            </section>

            {actionMsg && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                {actionMsg}
              </div>
            )}
            {actionErr && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs font-medium text-rose-900">
                {actionErr}
              </div>
            )}

            {/* Admin Review & Routing Gate */}
            {d.pending_approval && (
              <section className="rounded-xl border border-[#e3c7b5] bg-[#f8efe7] p-5">
                <h2 className="text-sm font-bold text-[#3b2113]">
                  Review Required — Assign Department
                </h2>
                <p className="mt-1 text-xs text-[#5c3520]">
                  Approve the recommended department or reassign before work begins.
                </p>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  <select
                    suppressHydrationWarning
                    value={overrideDept}
                    onChange={(e) => setOverrideDept(e.target.value)}
                    className="rounded-lg border border-[#dcc3b2] bg-white px-3 py-2 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                  >
                    <option value="">Keep {deptName}</option>
                    {deptsQ.data?.map((dept) => (
                      <option key={dept.department_id} value={dept.department_id}>
                        {dept.department_name}
                      </option>
                    ))}
                  </select>
                  <input
                    suppressHydrationWarning
                    value={hitlNotes}
                    onChange={(e) => setHitlNotes(e.target.value)}
                    placeholder="Optional note for department..."
                    className="rounded-lg border border-[#dcc3b2] bg-white px-3 py-2 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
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
                    className="rounded-lg bg-[#24221f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#cf6d39] disabled:opacity-50"
                  >
                    Approve &amp; Send to Department
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    disabled={decideMut.isPending || !overrideDept}
                    onClick={() =>
                      decideMut.mutate({ approvalId: d.pending_approval!.id, decision: "REASSIGN" })
                    }
                    className="rounded-lg border border-[#d6cfc2] bg-white px-4 py-2 text-xs font-semibold text-[#292524] disabled:opacity-50"
                  >
                    Reassign Department
                  </button>
                </div>
              </section>
            )}

            {/* Resolution box ONLY for Department / Officer (not Admin oversight view) */}
            {!isAdmin && (
              <section className="rounded-xl border border-[#e3dcd0] bg-[#faf8f4] p-5">
                <h2 className="text-sm font-bold text-[#161614]">Resolution Update</h2>
                <textarea
                  suppressHydrationWarning
                  rows={3}
                  value={resolutionText}
                  onChange={(e) => setResolutionText(e.target.value)}
                  placeholder="Add field inspection notes or proof of resolution..."
                  className="mt-2.5 w-full rounded-lg border border-[#d6cfc2] bg-white p-3 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    suppressHydrationWarning
                    type="button"
                    disabled={statusMut.isPending}
                    onClick={() => statusMut.mutate("Resolved")}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Mark Resolved
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    disabled={statusMut.isPending}
                    onClick={() => statusMut.mutate("In Progress")}
                    className="rounded-lg border border-[#d6cfc2] bg-white px-4 py-2 text-xs font-semibold text-[#292524] hover:border-[#cf6d39] disabled:opacity-50"
                  >
                    Keep In Progress
                  </button>
                </div>
              </section>
            )}
          </div>

          {/* Right Sidebar — Clean, Non-Technical History & Related Cases */}
          <aside className="space-y-4 lg:col-span-4">
            {d.duplicate_candidates.length > 0 && (
              <div className="rounded-xl border border-[#e3c7b5] bg-[#f8efe7] p-4">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#7c3d1e]">
                  Similar Nearby Complaints ({d.duplicate_candidates.length})
                </h2>
                <div className="mt-3 space-y-2">
                  {d.duplicate_candidates.map((dup) => (
                    <Link
                      key={dup.grievance_id}
                      href={`/officer/grievances/${dup.grievance_id}`}
                      className="block rounded-lg border border-[#e3d3c6] bg-white p-3 text-xs transition hover:border-[#cf6d39]"
                    >
                      <div className="flex justify-between font-semibold text-[#161614]">
                        <span className="font-mono">{dup.tracking_code}</span>
                        <span className="text-[#b95c2b]">
                          {Math.round(dup.similarity_score * 100)}% match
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

            <div className="rounded-xl border border-[#e3dcd0] bg-[#faf8f4] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#78716c]">
                Work Orders
              </h2>
              <div className="mt-3 space-y-2">
                {d.work_orders.length === 0 && (
                  <p className="text-xs text-[#78716c]">No work orders assigned yet.</p>
                )}
                {d.work_orders.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-lg border border-[#e5ded2] bg-white p-3 text-xs"
                  >
                    <div className="font-mono font-semibold text-[#161614]">{w.mock_webhook_id}</div>
                    <div className="mt-0.5 text-[11px] text-[#78716c]">
                      Status: {w.dispatch_status}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#e3dcd0] bg-[#faf8f4] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#78716c]">
                Activity Timeline
              </h2>
              <div className="mt-3 space-y-2.5">
                {d.audit_logs.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-lg border border-[#e5ded2] bg-white p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold text-[#161614]">
                      <span>{a.actor.replaceAll("_", " ")}</span>
                      <span className="truncate text-[10px] font-medium text-[#b95c2b]">
                        {a.action_type.replaceAll("_", " ")}
                      </span>
                    </div>
                    <p className="mt-1 text-[#44403c]">{a.reasoning_summary}</p>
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
