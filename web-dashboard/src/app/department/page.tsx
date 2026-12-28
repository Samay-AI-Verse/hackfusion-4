"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  FolderOpen,
  LockKeyhole,
  RefreshCw,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { AdminShell } from "@/components/AdminShell";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { OfficialAccountItem, OfficerRosterItem } from "@/types/api";

const STATUS_STYLES: Record<string, string> = {
  Resolved: "bg-emerald-100 text-emerald-800 border-emerald-200",
  Closed: "bg-slate-100 text-slate-700 border-slate-200",
  Open: "bg-amber-100 text-amber-800 border-amber-200",
  "In Progress": "bg-blue-100 text-blue-800 border-blue-200",
  Pending: "bg-orange-100 text-orange-800 border-orange-200",
};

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
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e0d9cc] bg-white p-5 shadow-sm">
      <div className="flex items-center gap-4 min-w-0">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f0ebe2] text-sm font-bold text-[#44403c]">
          {request.full_name
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0]?.toUpperCase() || "")
            .join("")}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-[#161614]">{request.full_name}</p>
          <p className="mt-0.5 text-xs text-[#78716c]">{request.email}</p>
          {(request.designation || request.employee_id) && (
            <p className="mt-0.5 text-xs text-[#57534e]">
              {request.designation || "No designation"}
              {request.employee_id ? ` · ID: ${request.employee_id}` : ""}
            </p>
          )}
        </div>
      </div>
      <div className="flex gap-2 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(request.id, "APPROVE")}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-600 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" /> Approve
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(request.id, "REJECT")}
          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" /> Reject
        </button>
      </div>
    </div>
  );
}

function OfficerRosterCard({ officer }: { officer: OfficerRosterItem }) {
  return (
    <div className="rounded-2xl border border-[#e0d9cc] bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#edf2ff] text-xs font-bold text-[#315caa]">
          {officer.full_name
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase() || "")
            .join("")}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-[#161614]">{officer.full_name}</p>
          <p className="mt-0.5 truncate text-xs text-[#78716c]">{officer.email}</p>
          <p className="mt-1 text-xs text-[#57534e]">
            {officer.designation || "Duty Officer"}
            {officer.employee_id ? ` · ${officer.employee_id}` : ""}
          </p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-blue-50 px-3 py-2">
          <p className="text-[10px] font-medium text-blue-700">Active cases</p>
          <p className="mt-0.5 font-mono text-lg font-bold text-blue-950">{officer.active_cases}</p>
        </div>
        <div className="rounded-xl bg-emerald-50 px-3 py-2">
          <p className="text-[10px] font-medium text-emerald-700">Resolved</p>
          <p className="mt-0.5 font-mono text-lg font-bold text-emerald-950">{officer.resolved_cases}</p>
        </div>
      </div>
    </div>
  );
}

export default function DepartmentDashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [showAddOfficer, setShowAddOfficer] = useState(false);
  const [officerForm, setOfficerForm] = useState({
    full_name: "",
    email: "",
    phone_number: "",
    password: "",
    designation: "",
    employee_id: "",
  });
  const [officerFormMsg, setOfficerFormMsg] = useState<string | null>(null);

  const addOfficer = useMutation({
    mutationFn: () =>
      api.createOfficer({
        full_name: officerForm.full_name.trim(),
        email: officerForm.email.trim(),
        phone_number: officerForm.phone_number.trim(),
        password: officerForm.password,
        designation: officerForm.designation.trim() || undefined,
        employee_id: officerForm.employee_id.trim() || undefined,
      }),
    onSuccess: (created) => {
      setOfficerFormMsg(`Officer ${created.full_name} added & activated! WhatsApp alert queued.`);
      setOfficerForm({
        full_name: "",
        email: "",
        phone_number: "",
        password: "",
        designation: "",
        employee_id: "",
      });
      queryClient.invalidateQueries({ queryKey: ["department-officers"] });
    },
  });

  const officers = useQuery({
    queryKey: ["pending-officers"],
    queryFn: () => api.pendingOfficerRequests(),
    refetchInterval: 30_000,
  });

  const officerRoster = useQuery({
    queryKey: ["department-officers"],
    queryFn: () => api.departmentOfficers(),
    refetchInterval: 30_000,
  });

  const grievances = useQuery({
    queryKey: ["department-grievances", user?.department_id],
    queryFn: () => api.listGrievances(),
    enabled: Boolean(user?.department_id),
    refetchInterval: 30_000,
  });

  // Department name lookup
  const deptQ = useQuery({
    queryKey: ["departments-list"],
    queryFn: api.listDepartments,
    enabled: !!user?.department_id,
    staleTime: 5 * 60 * 1000,
  });
  const deptName = deptQ.data?.find((d) => d.department_id === user?.department_id)?.department_name ?? null;

  const decision = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "APPROVE" | "REJECT" }) =>
      api.decideOfficerRequest(id, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pending-officers"] });
      queryClient.invalidateQueries({ queryKey: ["department-officers"] });
    },
  });

  const allCases = grievances.data || [];
  const openCases = allCases.filter(
    (g) => g.status !== "Resolved" && g.status !== "Closed"
  ).length;
  const inProgressCases = allCases.filter((g) => g.status === "In Progress").length;
  const resolvedCases = allCases.filter(
    (g) => g.status === "Resolved" || g.status === "Closed"
  ).length;
  const pendingOfficers = officers.data?.length ?? 0;

  const deptLabel = deptName
    ? `${user?.department_id} · ${deptName}`
    : (user?.department_id ?? "");

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ["department-grievances"] });
    queryClient.invalidateQueries({ queryKey: ["pending-officers"] });
    queryClient.invalidateQueries({ queryKey: ["department-officers"] });
  };

  return (
    <AdminShell
      requiredRoles={["DEPARTMENT"]}
      title="Department Dashboard"
      subtitle={
        deptLabel
          ? `${deptLabel} · officer access and assigned grievances`
          : "Officer access and assigned grievances"
      }
      headerActions={
        <div className="flex items-center gap-2">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              setOfficerFormMsg(null);
              addOfficer.reset();
              setShowAddOfficer((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#161614] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#cf6d39]"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add Officer
          </button>
          <button
            suppressHydrationWarning
            type="button"
            onClick={handleRefresh}
            disabled={grievances.isFetching || officers.isFetching}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3 py-1.5 text-xs font-semibold text-[#292524] transition hover:border-[#cf6d39] hover:text-[#cf6d39] disabled:opacity-50"
            title="Refresh cases and officer requests"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${grievances.isFetching || officers.isFetching ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {showAddOfficer && (
          <section className="rounded-2xl border border-[#e0d9cc] bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#161614]">Add New Field Officer</h2>
                <p className="mt-0.5 text-xs text-[#78716c]">
                  Creates an approved officer under {deptLabel || "your department"} and enables WhatsApp assignment alerts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddOfficer(false)}
                className="rounded-lg p-1 text-[#78716c] hover:bg-[#f0ebe2]"
                aria-label="Close form"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                setOfficerFormMsg(null);
                addOfficer.mutate();
              }}
            >
              <input
                required
                minLength={2}
                placeholder="Full name"
                value={officerForm.full_name}
                onChange={(e) => setOfficerForm((p) => ({ ...p, full_name: e.target.value }))}
                className="rounded-xl border border-[#d6cfc2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] outline-none focus:border-[#cf6d39]"
              />
              <input
                required
                type="email"
                placeholder="Email address"
                value={officerForm.email}
                onChange={(e) => setOfficerForm((p) => ({ ...p, email: e.target.value }))}
                className="rounded-xl border border-[#d6cfc2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] outline-none focus:border-[#cf6d39]"
              />
              <input
                required
                pattern="[6-9][0-9]{9}"
                title="Enter a valid 10-digit Indian mobile number"
                placeholder="WhatsApp mobile (10 digits)"
                value={officerForm.phone_number}
                onChange={(e) =>
                  setOfficerForm((p) => ({
                    ...p,
                    phone_number: e.target.value.replace(/\D/g, "").slice(0, 10),
                  }))
                }
                className="rounded-xl border border-[#d6cfc2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] outline-none focus:border-[#cf6d39]"
              />
              <input
                required
                minLength={8}
                type="password"
                placeholder="Temporary password (min 8 chars)"
                value={officerForm.password}
                onChange={(e) => setOfficerForm((p) => ({ ...p, password: e.target.value }))}
                className="rounded-xl border border-[#d6cfc2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] outline-none focus:border-[#cf6d39]"
              />
              <input
                placeholder="Designation (optional)"
                value={officerForm.designation}
                onChange={(e) => setOfficerForm((p) => ({ ...p, designation: e.target.value }))}
                className="rounded-xl border border-[#d6cfc2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] outline-none focus:border-[#cf6d39]"
              />
              <input
                placeholder="Employee ID (optional)"
                value={officerForm.employee_id}
                onChange={(e) => setOfficerForm((p) => ({ ...p, employee_id: e.target.value }))}
                className="rounded-xl border border-[#d6cfc2] bg-[#faf8f4] px-3 py-2 text-xs text-[#161614] outline-none focus:border-[#cf6d39]"
              />
              <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={addOfficer.isPending}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-600 disabled:opacity-50"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {addOfficer.isPending ? "Adding..." : "Create & Activate Officer"}
                </button>
                {officerFormMsg && (
                  <p className="text-xs font-medium text-emerald-700">{officerFormMsg}</p>
                )}
                {addOfficer.isError && (
                  <p className="text-xs font-medium text-rose-700">{addOfficer.error.message}</p>
                )}
              </div>
            </form>
          </section>
        )}
        {/* KPI Cards */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#e0d9cc] bg-[#faf8f4] p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#78716c]">Open Cases</p>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100">
                <FolderOpen className="h-4 w-4 text-amber-700" />
              </span>
            </div>
            <p className="mt-3 font-mono text-4xl font-bold text-[#161614]">
              {grievances.isLoading ? "—" : openCases}
            </p>
            <p className="mt-1.5 text-xs text-[#78716c]">Routed to this department</p>
          </div>

          <div className="rounded-2xl border border-[#e0d9cc] bg-[#faf8f4] p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#78716c]">In Progress</p>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-100">
                <Clock className="h-4 w-4 text-blue-700" />
              </span>
            </div>
            <p className="mt-3 font-mono text-4xl font-bold text-[#161614]">
              {grievances.isLoading ? "—" : inProgressCases}
            </p>
            <p className="mt-1.5 text-xs text-[#78716c]">Actively being handled</p>
          </div>

          <div className="rounded-2xl border border-[#e0d9cc] bg-[#faf8f4] p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#78716c]">Resolved / Closed</p>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              </span>
            </div>
            <p className="mt-3 font-mono text-4xl font-bold text-[#161614]">
              {grievances.isLoading ? "—" : resolvedCases}
            </p>
            <p className="mt-1.5 text-xs text-[#78716c]">Total cases closed</p>
          </div>

          <div
            className={`rounded-2xl border p-5 ${
              pendingOfficers > 0
                ? "border-amber-200 bg-amber-50"
                : "border-[#e0d9cc] bg-[#faf8f4]"
            }`}
          >
            <div className="flex items-center justify-between">
              <p className={`text-xs font-medium ${pendingOfficers > 0 ? "text-amber-800" : "text-[#78716c]"}`}>
                Officer Requests
              </p>
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                  pendingOfficers > 0 ? "bg-amber-200" : "bg-[#e8e1d5]"
                }`}
              >
                <Users
                  className={`h-4 w-4 ${pendingOfficers > 0 ? "text-amber-800" : "text-[#78716c]"}`}
                />
              </span>
            </div>
            <p
              className={`mt-3 font-mono text-4xl font-bold ${
                pendingOfficers > 0 ? "text-amber-900" : "text-[#161614]"
              }`}
            >
              {officers.isLoading ? "—" : pendingOfficers}
            </p>
            <p className={`mt-1.5 text-xs ${pendingOfficers > 0 ? "text-amber-700" : "text-[#78716c]"}`}>
              {pendingOfficers > 0 ? "Awaiting your approval" : "No pending requests"}
            </p>
          </div>
        </section>

        {/* Lock-out notice — only when there are pending officers */}
        {pendingOfficers > 0 && (
          <section className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <LockKeyhole className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="text-sm font-semibold text-amber-900">
                {pendingOfficers} officer{pendingOfficers > 1 ? "s" : ""} waiting for approval
              </p>
              <p className="mt-0.5 text-xs text-amber-800">
                Officers remain locked out of the workbench until you approve their request below.
              </p>
            </div>
          </section>
        )}

        {/* Two-column layout: officer approvals + recent cases */}
        <div className="grid gap-6 lg:grid-cols-5">
          {/* Officer registrations */}
          <section className="space-y-4 lg:col-span-2">
            <div>
              <h2 className="text-base font-bold text-[#161614]">Officer Registrations</h2>
              <p className="mt-0.5 text-xs text-[#78716c]">
                Approval grants access to the officer workbench.
              </p>
            </div>

            {officers.isError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {officers.error.message}
              </div>
            )}
            {decision.isError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {decision.error.message}
              </div>
            )}

            {officers.isLoading && (
              <div className="space-y-3">
                {[1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-20 animate-pulse rounded-2xl border border-[#e0d9cc] bg-[#f0ebe2]"
                  />
                ))}
              </div>
            )}

            {!officers.isLoading && officers.data?.length === 0 && (
              <div className="rounded-2xl border border-dashed border-[#d6cfc2] bg-[#faf8f4] p-8 text-center">
                <Users className="mx-auto h-8 w-8 text-[#c8c0b4]" />
                <p className="mt-3 text-sm font-medium text-[#78716c]">No pending registrations</p>
                <p className="mt-1 text-xs text-[#a8a29e]">
                  New officer requests will appear here for approval.
                </p>
              </div>
            )}

            <div className="space-y-3">
              {officers.data?.map((request) => (
                <OfficerRequest
                  key={request.id}
                  request={request}
                  busy={decision.isPending}
                  onDecision={(id, action) => decision.mutate({ id, action })}
                />
              ))}
            </div>

            <div className="pt-2">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-[#161614]">Approved Officers</h3>
                <p className="mt-0.5 text-xs text-[#78716c]">
                  Workload is used for automatic least-loaded assignment.
                </p>
              </div>

              {officerRoster.isError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  {officerRoster.error.message}
                </div>
              )}

              {officerRoster.isLoading && (
                <div className="h-24 animate-pulse rounded-2xl border border-[#e0d9cc] bg-[#f0ebe2]" />
              )}

              {!officerRoster.isLoading && officerRoster.data?.length === 0 && (
                <div className="rounded-2xl border border-dashed border-[#d6cfc2] bg-[#faf8f4] p-6 text-center">
                  <Users className="mx-auto h-7 w-7 text-[#c8c0b4]" />
                  <p className="mt-2 text-xs font-medium text-[#78716c]">No approved officers</p>
                </div>
              )}

              <div className="space-y-3">
                {officerRoster.data?.map((officer) => (
                  <OfficerRosterCard key={officer.id} officer={officer} />
                ))}
              </div>
            </div>
          </section>

          {/* Case cards */}
          <section className="space-y-4 lg:col-span-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#161614]">Department Cases</h2>
                <p className="mt-0.5 text-xs text-[#78716c]">
                  All grievances routed to your department
                </p>
              </div>
              {allCases.length > 8 && (
                <Link
                  href="/officer/queue"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#cf6d39] hover:underline"
                >
                  View all <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>

            {/* New / Pending cases banner */}
            {(() => {
              const newCases = allCases.filter(
                (g) => g.status === "Open" || g.status === "Pending"
              );
              return newCases.length > 0 ? (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-200">
                      <FolderOpen className="h-3.5 w-3.5 text-amber-800" />
                    </span>
                    <div>
                      <p className="text-xs font-bold text-amber-900">
                        {newCases.length} new complaint{newCases.length > 1 ? "s" : ""} pending action
                      </p>
                      <p className="text-[11px] text-amber-700">
                        These have not been picked up by an officer yet.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/officer/queue"
                    className="shrink-0 rounded-xl bg-amber-700 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-amber-600"
                  >
                    View Queue
                  </Link>
                </div>
              ) : null;
            })()}

            {grievances.isError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {grievances.error.message}
              </div>
            )}

            {grievances.isLoading && (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-20 animate-pulse rounded-2xl border border-[#e0d9cc] bg-[#f0ebe2]"
                  />
                ))}
              </div>
            )}

            {!grievances.isLoading && allCases.length === 0 && (
              <div className="rounded-2xl border border-dashed border-[#d6cfc2] bg-[#faf8f4] p-8 text-center">
                <FolderOpen className="mx-auto h-8 w-8 text-[#c8c0b4]" />
                <p className="mt-3 text-sm font-medium text-[#78716c]">No cases yet</p>
                <p className="mt-1 text-xs text-[#a8a29e]">
                  Cases assigned to this department will appear here.
                </p>
              </div>
            )}

            <div className="space-y-3">
              {allCases.slice(0, 8).map((item) => {
                const statusClass =
                  STATUS_STYLES[item.status] || "bg-[#ede8de] text-[#57534e] border-[#dfd8cc]";
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-[#e0d9cc] bg-white p-4 shadow-sm transition-colors hover:border-[#cf6d39]/40"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-[#161614]">
                        {item.tracking_code}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusClass}`}
                      >
                        {item.status === "Pending Human Review" ? "Specialist Review" : item.status}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-[#292524] line-clamp-2">
                      {item.ai_summary || item.category_id}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#78716c]">
                      {item.broad_location_taluka && (
                        <span>{item.broad_location_taluka}</span>
                      )}
                      <span>
                        Assigned to{" "}
                        <span className="font-medium text-[#44403c]">
                          {item.assigned_to_label || "department queue"}
                        </span>
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </AdminShell>
  );
}
