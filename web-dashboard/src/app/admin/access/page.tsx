"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Building2, Check, LockKeyhole, Phone, RefreshCw, Users, X } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { api } from "@/lib/api";
import type { OfficialAccountItem, OfficerRosterItem } from "@/types/api";

function RequestCard({
  request,
  busy,
  approveLabel,
  onDecision,
}: {
  request: OfficialAccountItem;
  busy: boolean;
  approveLabel: string;
  onDecision: (id: string, decision: "APPROVE" | "REJECT") => void;
}) {
  return (
    <article className="rounded-xl border border-[#e0d9cc] bg-[#faf8f4] p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-[#161614]">{request.full_name}</p>
          <p className="mt-1 text-xs text-[#78716c]">
            {request.email}
            {request.phone_number ? ` · WhatsApp: +91 ${request.phone_number}` : ""}
          </p>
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
        <span
          className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${
            request.role === "OFFICER"
              ? "bg-emerald-100 text-emerald-900"
              : "bg-amber-100 text-amber-900"
          }`}
        >
          {request.role} · Pending
        </span>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(request.id, "APPROVE")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" /> {approveLabel}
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

function RosterCard({ officer }: { officer: OfficerRosterItem }) {
  return (
    <div className="rounded-xl border border-[#e0d9cc] bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold text-[#161614]">{officer.full_name}</p>
          <p className="mt-0.5 truncate text-xs text-[#78716c]">{officer.email}</p>
          {officer.phone_number && (
            <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-800">
              <Phone className="h-3 w-3" /> +91 {officer.phone_number}
            </p>
          )}
          <p className="mt-1 text-xs text-[#57534e]">
            {officer.department_name} <span className="font-mono">({officer.department_id})</span>
            {officer.employee_id ? ` · ${officer.employee_id}` : ""}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
          <BadgeCheck className="h-3 w-3" /> Active
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-blue-50 px-3 py-2">
          <p className="text-[10px] font-medium uppercase text-blue-700">Active Assigned</p>
          <p className="mt-0.5 font-mono text-lg font-bold text-blue-950">{officer.active_cases}</p>
        </div>
        <div className="rounded-lg bg-emerald-50 px-3 py-2">
          <p className="text-[10px] font-medium uppercase text-emerald-700">Resolved</p>
          <p className="mt-0.5 font-mono text-lg font-bold text-emerald-950">{officer.resolved_cases}</p>
        </div>
      </div>
    </div>
  );
}

type AccessTab = "officers" | "departments" | "roster";

export default function AccessRequestsPage() {
  const [tab, setTab] = useState<AccessTab>("officers");
  const queryClient = useQueryClient();

  const departmentRequests = useQuery({
    queryKey: ["department-access-requests"],
    queryFn: api.pendingDepartmentRequests,
  });

  const officerRequests = useQuery({
    queryKey: ["admin-officer-access-requests"],
    queryFn: () => api.pendingOfficerRequests(),
  });

  const officerRoster = useQuery({
    queryKey: ["admin-officer-roster"],
    queryFn: () => api.departmentOfficers(),
  });

  const deptDecision = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "APPROVE" | "REJECT" }) =>
      api.decideDepartmentRequest(id, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["department-access-requests"] });
    },
  });

  const officerDecision = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "APPROVE" | "REJECT" }) =>
      api.decideOfficerRequest(id, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-officer-access-requests"] });
      queryClient.invalidateQueries({ queryKey: ["admin-officer-roster"] });
    },
  });

  const pendingOfficerCount = officerRequests.data?.length ?? 0;
  const pendingDeptCount = departmentRequests.data?.length ?? 0;
  const approvedOfficerCount = officerRoster.data?.length ?? 0;

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="Official Access & Officers"
      subtitle="Approve department heads and field officers, send WhatsApp activation alerts, and monitor officer workload"
    >
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="flex gap-3">
            <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Approving an Officer or Department automatically enables their WhatsApp alerts and unlocks live
              complaint routing. New grievances are auto-assigned to the officer with the fewest active cases.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ["department-access-requests"] });
              queryClient.invalidateQueries({ queryKey: ["admin-officer-access-requests"] });
              queryClient.invalidateQueries({ queryKey: ["admin-officer-roster"] });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-[#e0d9cc] pb-3">
          <button
            type="button"
            onClick={() => setTab("officers")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              tab === "officers"
                ? "bg-[#161614] text-white"
                : "border border-[#e0d9cc] bg-white text-[#57534e] hover:bg-[#f5f2eb]"
            }`}
          >
            <Users className="h-3.5 w-3.5" /> Officer Requests
            <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {pendingOfficerCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab("departments")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              tab === "departments"
                ? "bg-[#161614] text-white"
                : "border border-[#e0d9cc] bg-white text-[#57534e] hover:bg-[#f5f2eb]"
            }`}
          >
            <Building2 className="h-3.5 w-3.5" /> Department Requests
            <span className="rounded-full bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {pendingDeptCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab("roster")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              tab === "roster"
                ? "bg-[#161614] text-white"
                : "border border-[#e0d9cc] bg-white text-[#57534e] hover:bg-[#f5f2eb]"
            }`}
          >
            <BadgeCheck className="h-3.5 w-3.5" /> Approved Officers ({approvedOfficerCount})
          </button>
        </div>

        {(deptDecision.isError || officerDecision.isError) && (
          <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
            {deptDecision.error?.message || officerDecision.error?.message}
          </p>
        )}

        {tab === "officers" && (
          <div className="space-y-3">
            {officerRequests.isLoading && <p className="text-sm text-[#78716c]">Loading officer requests…</p>}
            {officerRequests.isError && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                {officerRequests.error.message}
              </p>
            )}
            {!officerRequests.isLoading && pendingOfficerCount === 0 && (
              <p className="rounded-xl border border-dashed border-[#d6cfc2] p-8 text-center text-sm text-[#78716c]">
                No officer access requests are waiting for review.
              </p>
            )}
            {officerRequests.data?.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                busy={officerDecision.isPending}
                approveLabel="Approve officer"
                onDecision={(id, action) => officerDecision.mutate({ id, action })}
              />
            ))}
          </div>
        )}

        {tab === "departments" && (
          <div className="space-y-3">
            {departmentRequests.isLoading && <p className="text-sm text-[#78716c]">Loading department requests…</p>}
            {departmentRequests.isError && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                {departmentRequests.error.message}
              </p>
            )}
            {!departmentRequests.isLoading && pendingDeptCount === 0 && (
              <p className="rounded-xl border border-dashed border-[#d6cfc2] p-8 text-center text-sm text-[#78716c]">
                No department access requests are waiting for review.
              </p>
            )}
            {departmentRequests.data?.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                busy={deptDecision.isPending}
                approveLabel="Approve department"
                onDecision={(id, action) => deptDecision.mutate({ id, action })}
              />
            ))}
          </div>
        )}

        {tab === "roster" && (
          <div>
            {officerRoster.isLoading && <p className="text-sm text-[#78716c]">Loading approved officers…</p>}
            {officerRoster.isError && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                {officerRoster.error.message}
              </p>
            )}
            {!officerRoster.isLoading && approvedOfficerCount === 0 && (
              <p className="rounded-xl border border-dashed border-[#d6cfc2] p-8 text-center text-sm text-[#78716c]">
                No approved officers found yet. Approve an officer request to start auto-assignment.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {officerRoster.data?.map((officer) => (
                <RosterCard key={officer.id} officer={officer} />
              ))}
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
