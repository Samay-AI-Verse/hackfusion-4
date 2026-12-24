"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, LockKeyhole, X } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { api } from "@/lib/api";
import type { OfficialAccountItem } from "@/types/api";

function RequestCard({
  request,
  busy,
  onDecision,
}: {
  request: OfficialAccountItem;
  busy: boolean;
  onDecision: (id: string, decision: "APPROVE" | "REJECT") => void;
}) {
  return (
    <article className="rounded-xl border border-[#e0d9cc] bg-[#faf8f4] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-[#161614]">{request.full_name}</p>
          <p className="mt-1 text-xs text-[#78716c]">{request.email} · {request.phone_number}</p>
          {(request.designation || request.employee_id) && (
            <p className="mt-1 text-xs text-[#57534e]">
              {request.designation || "Designation not provided"}
              {request.employee_id ? ` · Employee ID: ${request.employee_id}` : ""}
            </p>
          )}
          <p className="mt-2 text-xs font-medium text-[#57534e]">
            {request.department_name} <span className="font-mono">({request.department_id})</span>
          </p>
        </div>
        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-900">
          {request.role} · Pending
        </span>
      </div>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(request.id, "APPROVE")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" /> Approve department
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(request.id, "REJECT")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" /> Reject
        </button>
      </div>
    </article>
  );
}

export default function AccessRequestsPage() {
  const queryClient = useQueryClient();
  const requests = useQuery({
    queryKey: ["department-access-requests"],
    queryFn: api.pendingDepartmentRequests,
  });
  const decision = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "APPROVE" | "REJECT" }) =>
      api.decideDepartmentRequest(id, action),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["department-access-requests"] }),
  });

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="Official Access Requests"
      subtitle="Approve department workspaces before they can authorize officers"
    >
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
          <p>Only approved department accounts can access their dashboard and approve officers.</p>
        </div>
        {requests.isLoading && <p className="text-sm text-[#78716c]">Loading requests…</p>}
        {requests.isError && (
          <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
            {requests.error.message}
          </p>
        )}
        {decision.isError && (
          <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
            {decision.error.message}
          </p>
        )}
        {!requests.isLoading && requests.data?.length === 0 && (
          <p className="rounded-xl border border-dashed border-[#d6cfc2] p-8 text-center text-sm text-[#78716c]">
            No department access requests are waiting for review.
          </p>
        )}
        {requests.data?.map((request) => (
          <RequestCard
            key={request.id}
            request={request}
            busy={decision.isPending}
            onDecision={(id, action) => decision.mutate({ id, action })}
          />
        ))}
      </div>
    </AdminShell>
  );
}
