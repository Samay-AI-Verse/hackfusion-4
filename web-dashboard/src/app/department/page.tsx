"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, LockKeyhole, X } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { OfficialAccountItem } from "@/types/api";

function OfficerRequest({
  request,
  busy,
  onDecision,
}: {
  request: OfficialAccountItem;
  busy: boolean;
  onDecision: (id: string, decision: "APPROVE" | "REJECT") => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e0d9cc] bg-[#faf8f4] p-4">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-[#161614]">{request.full_name}</p>
        <p className="mt-1 text-xs text-[#78716c]">{request.email} · {request.phone_number}</p>
        {(request.designation || request.employee_id) && (
          <p className="mt-1 text-xs text-[#57534e]">
            {request.designation || "Designation not provided"}
            {request.employee_id ? ` · Employee ID: ${request.employee_id}` : ""}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(request.id, "APPROVE")}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" /> Approve
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(request.id, "REJECT")}
          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" /> Reject
        </button>
      </div>
    </div>
  );
}

export default function DepartmentDashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const officers = useQuery({
    queryKey: ["pending-officers"],
    queryFn: api.pendingOfficerRequests,
  });
  const grievances = useQuery({
    queryKey: ["department-grievances", user?.department_id],
    queryFn: () => api.listGrievances(),
    enabled: Boolean(user?.department_id),
  });
  const decision = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "APPROVE" | "REJECT" }) =>
      api.decideOfficerRequest(id, action),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["pending-officers"] }),
  });
  const openCases = (grievances.data || []).filter(
    (grievance) => grievance.status !== "Resolved" && grievance.status !== "Closed"
  ).length;

  return (
    <AdminShell
      requiredRoles={["DEPARTMENT"]}
      title="Department Dashboard"
      subtitle={`Department ${user?.department_id || ""} · officer access and assigned grievances`}
    >
      <div className="space-y-5">
        <section className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[#e0d9cc] bg-[#faf8f4] p-5">
            <p className="text-xs text-[#78716c]">Department grievance queue</p>
            <p className="mt-2 font-mono text-3xl font-bold text-[#161614]">
              {grievances.isLoading ? "—" : openCases}
            </p>
            <p className="mt-1 text-xs text-[#78716c]">Open cases routed to this department</p>
          </div>
          <div className="rounded-xl border border-[#e0d9cc] bg-[#faf8f4] p-5">
            <p className="text-xs text-[#78716c]">Officer access requests</p>
            <p className="mt-2 font-mono text-3xl font-bold text-[#161614]">
              {officers.data?.length ?? "—"}
            </p>
            <p className="mt-1 text-xs text-[#78716c]">Approve only officers belonging to your department</p>
          </div>
        </section>

        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex gap-2 text-sm font-semibold text-amber-950">
            <LockKeyhole className="h-4 w-4 shrink-0" />
            Officers remain locked out until you approve their request.
          </div>
        </section>

        <section className="space-y-3">
          <div>
            <h2 className="text-sm font-bold text-[#161614]">Pending officer registrations</h2>
            <p className="mt-1 text-xs text-[#78716c]">Approval grants access to the officer workbench.</p>
          </div>
          {officers.isError && <p role="alert" className="text-sm text-rose-800">{officers.error.message}</p>}
          {decision.isError && <p role="alert" className="text-sm text-rose-800">{decision.error.message}</p>}
          {officers.isLoading && <p className="text-sm text-[#78716c]">Loading requests…</p>}
          {!officers.isLoading && officers.data?.length === 0 && (
            <p className="rounded-xl border border-dashed border-[#d6cfc2] p-7 text-center text-sm text-[#78716c]">
              No officer registrations are waiting for approval.
            </p>
          )}
          {officers.data?.map((request) => (
            <OfficerRequest
              key={request.id}
              request={request}
              busy={decision.isPending}
              onDecision={(id, action) => decision.mutate({ id, action })}
            />
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="text-sm font-bold text-[#161614]">Recent department cases</h2>
          {grievances.isError && <p role="alert" className="text-sm text-rose-800">{grievances.error.message}</p>}
          {(grievances.data || []).slice(0, 8).map((item) => (
            <article key={item.id} className="rounded-xl border border-[#e0d9cc] bg-[#faf8f4] p-3.5">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-mono text-xs font-bold text-[#161614]">{item.tracking_code}</span>
                <span className="rounded bg-[#ede8de] px-2 py-0.5 text-[10px] font-semibold text-[#57534e]">{item.status}</span>
              </div>
              <p className="mt-1 text-sm text-[#292524]">{item.ai_summary || item.category_id}</p>
              <p className="mt-1 text-xs text-[#78716c]">
                {item.broad_location_taluka} · Assigned to {item.assigned_to_label || "department queue"}
              </p>
            </article>
          ))}
        </section>
      </div>
    </AdminShell>
  );
}
