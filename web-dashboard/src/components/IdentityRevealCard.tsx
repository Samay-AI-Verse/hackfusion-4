"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Eye, EyeOff, Lock, ShieldCheck, ShieldAlert } from "lucide-react";
import { extFetch } from "@/lib/extensions-api";

interface IdentityApprovalItem {
  user_id: string;
  email: string;
  full_name?: string;
  role: string;
  department_id?: string | null;
  note?: string;
  at?: string;
}

interface IdentityState {
  grievance_id: string;
  tracking_code: string;
  is_masked: boolean;
  display_name: string;
  status: "HIDDEN" | "PENDING" | "APPROVED" | "REJECTED" | "REVOKED";
  approvals_count: number;
  required_approvals: number;
  approvals: IdentityApprovalItem[];
  reason: string | null;
  can_request: boolean;
  can_approve: boolean;
  revealed_identity: {
    full_name: string | null;
    email: string | null;
    phone_number: string | null;
  } | null;
}

export function IdentityRevealCard({
  grievanceId,
  fallbackDisplayName,
}: {
  grievanceId: string;
  fallbackDisplayName: string;
}) {
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["identity-reveal", grievanceId],
    queryFn: () => extFetch<IdentityState>(`/identity/${grievanceId}`),
    staleTime: 10_000,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["identity-reveal", grievanceId] });
    qc.invalidateQueries({ queryKey: ["complaint-drawer-detail", grievanceId] });
    qc.invalidateQueries({ queryKey: ["officer-detail", grievanceId] });
  };

  const requestMut = useMutation({
    mutationFn: () =>
      extFetch<IdentityState>(`/identity/${grievanceId}/request`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() }),
      }),
    onSuccess: (data) => {
      qc.setQueryData(["identity-reveal", grievanceId], data);
      setReason("");
      setShowForm(false);
      setErr(null);
      invalidate();
    },
    onError: (e: any) => setErr(e?.message || "Failed to request identity reveal."),
  });

  const approveMut = useMutation({
    mutationFn: () =>
      extFetch<IdentityState>(`/identity/${grievanceId}/approve`, {
        method: "POST",
        body: JSON.stringify({ note: "Authority verified & approved break-glass identity reveal." }),
      }),
    onSuccess: (data) => {
      qc.setQueryData(["identity-reveal", grievanceId], data);
      setErr(null);
      invalidate();
    },
    onError: (e: any) => setErr(e?.message || "Failed to approve reveal."),
  });

  const revokeMut = useMutation({
    mutationFn: () =>
      extFetch<IdentityState>(`/identity/${grievanceId}/revoke`, {
        method: "POST",
      }),
    onSuccess: (data) => {
      qc.setQueryData(["identity-reveal", grievanceId], data);
      setErr(null);
      invalidate();
    },
    onError: (e: any) => setErr(e?.message || "Failed to revoke reveal."),
  });

  const state = q.data;
  const isUnlocked = Boolean(state && !state.is_masked && state.revealed_identity);
  const busy = requestMut.isPending || approveMut.isPending || revokeMut.isPending;

  return (
    <div className="col-span-2 space-y-2 border-b border-[#eef2f7] pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-medium text-[#6e7682]">Reported By (Privacy Protected)</p>
          <p className="mt-0.5 flex items-center gap-1.5 font-semibold text-[#14161a]">
            {isUnlocked ? (
              <Eye className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            )}
            <span className="truncate">{state?.display_name || fallbackDisplayName}</span>
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
            isUnlocked
              ? "bg-emerald-50 text-emerald-700"
              : state?.status === "PENDING"
              ? "bg-amber-50 text-amber-700"
              : "bg-slate-100 text-slate-700"
          }`}
        >
          {isUnlocked ? (
            <>
              <ShieldCheck className="h-3 w-3" /> Revealed ({state?.approvals_count || 3}/{state?.required_approvals || 3})
            </>
          ) : state?.status === "PENDING" ? (
            <>
              <ShieldAlert className="h-3 w-3" /> Locked ({state.approvals_count}/{state.required_approvals})
            </>
          ) : (
            <>
              <EyeOff className="h-3 w-3" /> Anonymous (0/3)
            </>
          )}
        </span>
      </div>

      {isUnlocked && state?.revealed_identity && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-[11px] text-emerald-950">
          <div className="font-semibold">{state.revealed_identity.full_name || "Citizen"}</div>
          {state.revealed_identity.email && <div>Email: {state.revealed_identity.email}</div>}
          {state.revealed_identity.phone_number && <div>Phone: {state.revealed_identity.phone_number}</div>}
        </div>
      )}

      {state && state.approvals.length > 0 && (
        <div className="space-y-1 rounded-xl bg-slate-50 p-2 text-[10px] text-slate-600">
          {state.approvals.map((a, idx) => (
            <div key={`${a.user_id}-${idx}`} className="flex items-start justify-between gap-2">
              <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                Authority {idx + 1}: {a.role} ({a.email})
              </span>
            </div>
          ))}
          {state.reason && <div className="pl-4 italic text-slate-500">Reason: &ldquo;{state.reason}&rdquo;</div>}
        </div>
      )}

      {err && <p className="text-[11px] font-medium text-rose-600">{err}</p>}

      <div className="flex flex-wrap gap-1.5">
        {state?.can_request && !showForm && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setShowForm(true)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Request Identity Reveal (3 Approvals)
          </button>
        )}

        {state?.status === "PENDING" && state.can_approve && (
          <button
            type="button"
            disabled={busy}
            onClick={() => approveMut.mutate()}
            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {approveMut.isPending
              ? "Approving..."
              : `Approve Reveal (${state.approvals_count + 1}/${state.required_approvals})`}
          </button>
        )}

        {state?.status === "PENDING" && !state.can_approve && (
          <span className="inline-flex items-center rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
            Waiting for {Math.max(1, state.required_approvals - state.approvals_count)} more different authority approval(s) (self-approval blocked).
          </span>
        )}

        {(state?.status === "PENDING" || isUnlocked) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => revokeMut.mutate()}
            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
          >
            {isUnlocked ? "Re-mask Identity" : "Cancel Request"}
          </button>
        )}
      </div>

      {showForm && (
        <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Justification reason (min 8 chars, logged in Audit Trail)"
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] text-slate-800 focus:outline-none"
          />
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={busy || reason.trim().length < 8}
              onClick={() => requestMut.mutate()}
              className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              {requestMut.isPending ? "Submitting..." : "Submit Request (1/3)"}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setReason("");
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
