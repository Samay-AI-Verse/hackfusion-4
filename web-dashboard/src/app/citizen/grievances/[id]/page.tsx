"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";

export default function CitizenGrievanceDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id || "";
  const qc = useQueryClient();
  const [comment, setComment] = useState("");
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const detailQ = useQuery({
    queryKey: ["grievance-detail", id],
    queryFn: () => api.getGrievance(id),
    enabled: Boolean(id),
  });

  const feedbackMut = useMutation({
    mutationFn: (outcome: "CONFIRMED" | "DISPUTED") => api.submitFeedback(id, { outcome, comment }),
    onSuccess: () => {
      setComment("");
      setFeedbackError(null);
      qc.invalidateQueries({ queryKey: ["grievance-detail", id] });
    },
    onError: (err) => setFeedbackError(err instanceof Error ? err.message : "Action failed"),
  });

  const d = detailQ.data;

  return (
    <AppShell requiredRoles={["CITIZEN", "ADMIN"]}>
      <Link href="/citizen" className="text-sm font-medium text-blue-900 hover:underline">
        ← Back to My Grievances
      </Link>

      {detailQ.isLoading && <p className="mt-4 text-sm text-slate-500">Loading grievance details...</p>}
      {detailQ.error && (
        <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          {detailQ.error.message}
        </div>
      )}

      {d && (
        <div className="mt-4 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h1 className="font-mono text-xl font-bold text-slate-900">{d.grievance.tracking_code}</h1>
                <p className="text-xs text-slate-500">
                  Dept: {d.grievance.department_id} · Category: {d.grievance.category_id} · Taluka:{" "}
                  {d.grievance.broad_location_taluka} · Due: {new Date(d.grievance.due_at).toLocaleDateString()}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <PriorityBadge priority={d.grievance.priority} />
                <PolicyGateBadge sensitive={d.grievance.sensitive} identityHiding={d.grievance.identity_hiding} />
                <StatusBadge status={d.grievance.status} />
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Complaint Text</h2>
                <p className="mt-1 text-sm text-slate-800">{d.complaint_text}</p>
              </div>
              {d.grievance.policy_gate_reason && (
                <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                  <strong>Policy Decision:</strong> {d.grievance.policy_gate_reason}
                </div>
              )}
              <AttachmentGallery attachments={d.attachments} />
              {d.resolution_text && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                  <strong>Officer Resolution:</strong> {d.resolution_text}
                </div>
              )}
            </div>

            {d.grievance.status === "Resolved" && (
              <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <h3 className="text-sm font-semibold text-slate-900">Verify Resolution</h3>
                <p className="mt-1 text-xs text-slate-600">
                  Confirm if your issue was resolved, or dispute to automatically reopen this grievance.
                </p>
                {feedbackError && <p className="mt-2 text-xs text-rose-700">{feedbackError}</p>}
                <textarea
                  rows={2}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Optional feedback comment..."
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
                />
                <div className="mt-3 flex gap-3">
                  <button
                    disabled={feedbackMut.isPending}
                    onClick={() => feedbackMut.mutate("CONFIRMED")}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800"
                  >
                    Confirm Resolved (Close)
                  </button>
                  <button
                    disabled={feedbackMut.isPending}
                    onClick={() => feedbackMut.mutate("DISPUTED")}
                    className="rounded-lg bg-rose-700 px-4 py-2 text-xs font-medium text-white hover:bg-rose-800"
                  >
                    Dispute & Reopen
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">Status History</h2>
            <div className="mt-3 space-y-2">
              {d.status_history.map((h) => (
                <div key={h.id} className="flex items-start justify-between rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900">
                      {h.old_status ? `${h.old_status} → ${h.new_status}` : h.new_status}
                    </span>
                    <span className="ml-2 text-slate-500">({h.changed_by_actor})</span>
                    {h.notes && <p className="mt-1 text-slate-700">{h.notes}</p>}
                  </div>
                  <span className="text-slate-500">{new Date(h.created_at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
