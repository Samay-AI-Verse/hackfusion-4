"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, Calendar, Clock, MapPin, ShieldAlert, User } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { AdminShell } from "@/components/AdminShell";
import { AiCaseSummaryCard } from "@/components/AiCaseSummaryCard";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";
import { formatReasoningSummary, formatReviewReason, formatTimelineActor, formatTimelineTitle } from "@/lib/format-timeline";

function formatSafeDate(raw: string | null | undefined): string {
  if (!raw) return "—";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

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
    staleTime: 60_000,
  });
  const deptsQ = useQuery({
    queryKey: ["departments-list"],
    queryFn: api.listDepartments,
    staleTime: 5 * 60_000,
  });
  const categoriesQ = useQuery({
    queryKey: ["categories-list"],
    queryFn: api.listCategories,
    staleTime: 10 * 60_000,
  });

  const deptNameMap = useMemo(() => {
    const m = new Map<string, string>();
    (deptsQ.data || []).forEach((dept) => m.set(dept.department_id, dept.department_name));
    return m;
  }, [deptsQ.data]);

  const categoryMap = useMemo(() => {
    const m = new Map<string, { category: string; subcategory: string }>();
    (categoriesQ.data || []).forEach((c) =>
      m.set(c.category_id, { category: c.category, subcategory: c.subcategory })
    );
    return m;
  }, [categoriesQ.data]);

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
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1f2937] hover:bg-white"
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
          {detailQ.error instanceof Error ? detailQ.error.message : "Could not load complaint details."}
        </div>
      )}

      {d && d.grievance && (() => {
        const g = d.grievance;
        const duplicates = Array.isArray(d.duplicate_candidates) ? d.duplicate_candidates : [];
        const attachments = Array.isArray(d.attachments) ? d.attachments : [];
        const audits = Array.isArray(d.audit_logs) ? d.audit_logs : [];
        const hasDuplicates = duplicates.length > 0;
        const reviewReason = formatReviewReason(g.policy_gate_reason);

        return (
        <div className={`mx-auto max-w-5xl grid gap-5 ${hasDuplicates ? "lg:grid-cols-12" : ""}`}>
          {/* Primary Column — Clean Big AI Summary First */}
          <div className={`space-y-5 ${hasDuplicates ? "lg:col-span-8" : ""}`}>
            {g.identity_hiding && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <strong>Confidential Case:</strong> Reporter identity and exact location are
                  protected ({g.citizen_display_name || "Protected Citizen"}). Auto-closure is blocked.
                </div>
              </div>
            )}

            <section className="rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-6 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={g.status} />
                  <PriorityBadge priority={g.priority} />
                  <PolicyGateBadge
                    sensitive={Boolean(g.sensitive)}
                    identityHiding={Boolean(g.identity_hiding)}
                  />
                </div>
                <span className="font-mono text-xs text-[#6e7682]">
                  {g.tracking_code}
                </span>
              </div>

              {/* Big clear AI executive summary with Department / Category title header */}
              <AiCaseSummaryCard
                grievanceId={g.id}
                title={categoryMap.get(g.category_id)?.subcategory || g.category_id}
                categoryLabel={categoryMap.get(g.category_id)?.category || null}
                departmentLabel={deptName || g.department_id}
                initialSummary={g.ai_summary}
                normalizedTextEn={d.normalized_text_en}
                complaintText={d.complaint_text}
                reviewReason={reviewReason}
                large
              />

              {/* Clean key details row */}
              <div className="mt-6 grid grid-cols-1 gap-4 border-t border-[#edf1f7] pt-5 text-sm sm:grid-cols-3">
                <div className="flex items-start gap-2.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#5a8bd6]" />
                  <div>
                    <p className="text-xs text-[#6e7682]">Location</p>
                    <p className="font-semibold text-[#14161a]">
                      {g.broad_location_taluka || "—"}
                    </p>
                    {g.broad_location_locality &&
                      g.broad_location_locality !== "Protected Locality" && (
                        <p className="text-xs text-[#5f6773]">
                          {g.broad_location_locality}
                        </p>
                      )}
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#5f6773]" />
                  <div>
                    <p className="text-xs text-[#6e7682]">Department</p>
                    <p className="font-semibold text-[#14161a]">{deptName || "—"}</p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <User className="mt-0.5 h-4 w-4 shrink-0 text-[#5f6773]" />
                  <div>
                    <p className="text-xs text-[#6e7682]">Reported by</p>
                    <p className="truncate font-semibold text-[#14161a]">
                      {g.citizen_display_name || "Citizen"}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-5 text-xs text-[#6e7682]">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5" />
                  Submitted {formatSafeDate(d.submission_date || g.created_at)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  Due {formatSafeDate(g.due_at)}
                </span>
              </div>

              {/* Photo Evidence */}
              <div className="mt-5">
                {attachments.length > 0 ? (
                  <AttachmentGallery attachments={attachments} />
                ) : (
                  <div className="rounded-lg border border-dashed border-[#e2e8f0] bg-[#f4f6f9]/60 px-4 py-3 text-xs text-[#6e7682]">
                    No photo evidence attached.
                  </div>
                )}
              </div>
            </section>

            {/* Clean Activity History */}
            {audits.length > 0 && (
              <section className="rounded-2xl border border-[#e3dcd0] bg-white p-5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#6e7682]">
                  Activity History
                </h2>
                <div className="mt-3 space-y-2.5">
                  {audits.map((a) => (
                    <div
                      key={a.id}
                      className="rounded-xl border border-[#edf1f7] bg-[#f7f9fc] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-[#14161a]">
                        <span>{formatTimelineTitle(a.action_type)}</span>
                        <span className="text-[10px] font-medium text-[#6e7682]">
                          {formatTimelineActor(a.actor)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#5f6773]">
                        {formatReasoningSummary(a.reasoning_summary)}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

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
                    className="rounded-lg border border-[#dcc3b2] bg-white px-3 py-2 text-xs text-[#14161a] focus:border-[#5a8bd6] focus:outline-none"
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
                    className="rounded-lg border border-[#dcc3b2] bg-white px-3 py-2 text-xs text-[#14161a] focus:border-[#5a8bd6] focus:outline-none"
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
                    className="rounded-lg bg-[#121316] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5a8bd6] disabled:opacity-50"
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
                    className="rounded-lg border border-[#e2e8f0] bg-white px-4 py-2 text-xs font-semibold text-[#1f2937] disabled:opacity-50"
                  >
                    Reassign Department
                  </button>
                </div>
              </section>
            )}

            {/* Resolution box ONLY for Department / Officer (not Admin oversight view) */}
            {!isAdmin && (
              <section className="rounded-xl border border-[#e3dcd0] bg-[#f7f9fc] p-5">
                <h2 className="text-sm font-bold text-[#14161a]">Resolution Update</h2>
                <textarea
                  suppressHydrationWarning
                  rows={3}
                  value={resolutionText}
                  onChange={(e) => setResolutionText(e.target.value)}
                  placeholder="Add field inspection notes or proof of resolution..."
                  className="mt-2.5 w-full rounded-lg border border-[#e2e8f0] bg-white p-3 text-xs text-[#14161a] focus:border-[#5a8bd6] focus:outline-none"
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
                    className="rounded-lg border border-[#e2e8f0] bg-white px-4 py-2 text-xs font-semibold text-[#1f2937] hover:border-[#5a8bd6] disabled:opacity-50"
                  >
                    Keep In Progress
                  </button>
                </div>
              </section>
            )}
          </div>

          {/* Right Sidebar — Shown ONLY when similar nearby complaints exist */}
          {hasDuplicates && (
            <aside className="space-y-4 lg:col-span-4">
              <div className="rounded-xl border border-[#e3c7b5] bg-[#f8efe7] p-4">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#7c3d1e]">
                  Similar Nearby Complaints ({duplicates.length})
                </h2>
                <div className="mt-3 space-y-2">
                  {duplicates.map((dup) => (
                    <Link
                      key={dup.grievance_id}
                      href={`/officer/grievances/${dup.grievance_id}`}
                      className="block rounded-lg border border-[#e3d3c6] bg-white p-3 text-xs transition hover:border-[#5a8bd6]"
                    >
                      <div className="flex justify-between font-semibold text-[#14161a]">
                        <span className="font-mono">{dup.tracking_code}</span>
                        <span className="text-[#4273be]">
                          {Math.round(dup.similarity_score * 100)}% match
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#6e7682]">
                        {dup.broad_location_taluka} · {dup.days_apart}d apart
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            </aside>
          )}
        </div>
        );
      })()}
    </AdminShell>
  );
}
