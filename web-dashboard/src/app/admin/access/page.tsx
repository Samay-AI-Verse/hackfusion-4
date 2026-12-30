"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  Check,
  LockKeyhole,
  Pencil,
  Phone,
  RefreshCw,
  Users,
  X,
} from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { api } from "@/lib/api";
import type { DepartmentRecord, OfficialAccountItem, OfficerRosterItem } from "@/types/api";

function DepartmentBadges({
  item,
}: {
  item: {
    department_id: string;
    department_name: string;
    department_ids?: string[];
    department_names?: string[];
  };
}) {
  const depts =
    item.department_names && item.department_names.length > 0
      ? item.department_names.map((name, idx) => ({
          id: item.department_ids?.[idx] || item.department_id,
          name,
        }))
      : [{ id: item.department_id, name: item.department_name }];

  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {depts.map((d) => (
        <span
          key={`${d.id}-${d.name}`}
          className="inline-flex items-center gap-1 rounded-full border border-[#e3e8f0] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#374151]"
        >
          <Building2 className="h-3 w-3 text-[#5a8bd6]" />
          {d.name} <span className="font-mono text-[10px] text-[#6e7682]">({d.id})</span>
        </span>
      ))}
    </div>
  );
}

function EditOfficialModal({
  official,
  departments,
  busy,
  errorMsg,
  onClose,
  onSave,
}: {
  official: OfficialAccountItem;
  departments: DepartmentRecord[];
  busy: boolean;
  errorMsg: string | null;
  onClose: () => void;
  onSave: (payload: {
    id: string;
    full_name: string;
    phone_number: string;
    designation: string;
    employee_id: string;
    role: "DEPARTMENT" | "OFFICER";
    account_status: "PENDING" | "APPROVED" | "REJECTED";
    department_id: string;
    department_ids: string[];
  }) => void;
}) {
  const [fullName, setFullName] = useState(official.full_name || "");
  const [phone, setPhone] = useState((official.phone_number || "").replace(/\D/g, "").slice(-10));
  const [designation, setDesignation] = useState(official.designation || "");
  const [employeeId, setEmployeeId] = useState(
    official.employee_id && !/^n\/?a$/i.test(official.employee_id.trim())
      ? official.employee_id
      : ""
  );
  const [role, setRole] = useState<"DEPARTMENT" | "OFFICER">(official.role);
  const [status, setStatus] = useState<"PENDING" | "APPROVED" | "REJECTED">(official.account_status);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>(() => {
    const base =
      official.department_ids && official.department_ids.length > 0
        ? official.department_ids
        : official.department_id
          ? [official.department_id]
          : [];
    return Array.from(new Set(base));
  });

  const toggleDept = (id: string) => {
    setSelectedDeptIds((prev) => {
      if (role === "DEPARTMENT") return [id];
      return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#e3e8f0] bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#edf1f7] pb-3.5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#4273be]">
              Manual Update
            </p>
            <h2 className="mt-0.5 text-lg font-bold text-[#14161a]">Edit Official Details</h2>
            <p className="text-xs text-[#6e7682]">{official.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6e7682] hover:bg-[#f4f6f9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          className="mt-4 space-y-3.5 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            const deptList = selectedDeptIds.length > 0 ? selectedDeptIds : [official.department_id];
            onSave({
              id: official.id,
              full_name: fullName.trim(),
              phone_number: phone.trim(),
              designation: designation.trim(),
              employee_id: employeeId.trim(),
              role,
              account_status: status,
              department_id: deptList[0],
              department_ids: role === "OFFICER" ? deptList : [deptList[0]],
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold text-[#3f3b36]">Full Name</label>
              <input
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-xl border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 outline-none focus:border-[#5a8bd6] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#3f3b36]">
                WhatsApp Number (10 digits)
              </label>
              <input
                pattern="[6-9][0-9]{9}"
                title="Enter a valid 10-digit Indian mobile number"
                placeholder="98XXXXXXXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                className="w-full rounded-xl border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 outline-none focus:border-[#5a8bd6] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#3f3b36]">Designation</label>
              <input
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="e.g. Junior Engineer"
                className="w-full rounded-xl border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 outline-none focus:border-[#5a8bd6] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#3f3b36]">Employee ID</label>
              <input
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                placeholder="e.g. PWD-102"
                className="w-full rounded-xl border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 outline-none focus:border-[#5a8bd6] focus:bg-white"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#3f3b36]">Role</label>
              <select
                value={role}
                onChange={(e) => {
                  const nextRole = e.target.value as "DEPARTMENT" | "OFFICER";
                  setRole(nextRole);
                  if (nextRole === "DEPARTMENT" && selectedDeptIds.length > 1) {
                    setSelectedDeptIds([selectedDeptIds[0]]);
                  }
                }}
                className="w-full rounded-xl border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 outline-none focus:border-[#5a8bd6]"
              >
                <option value="OFFICER">Officer</option>
                <option value="DEPARTMENT">Department Head</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#3f3b36]">Account Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as "PENDING" | "APPROVED" | "REJECTED")}
                className="w-full rounded-xl border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 outline-none focus:border-[#5a8bd6]"
              >
                <option value="APPROVED">Approved</option>
                <option value="PENDING">Pending</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block font-semibold text-[#3f3b36]">
              {role === "OFFICER"
                ? `Assigned Departments (${selectedDeptIds.length} selected)`
                : "Assigned Department"}
            </label>
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-[#edf1f7] bg-[#f7f9fc] p-2.5">
              {departments.map((d) => {
                const active = selectedDeptIds.includes(d.department_id);
                return (
                  <button
                    key={d.department_id}
                    type="button"
                    onClick={() => toggleDept(d.department_id)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? "border-[#121316] bg-[#121316] text-white"
                        : "border-[#e2e8f0] bg-white text-[#374151] hover:border-[#5a8bd6]"
                    }`}
                  >
                    {active && <Check className="h-3 w-3" />}
                    {d.department_name} ({d.department_id})
                  </button>
                );
              })}
            </div>
          </div>

          {errorMsg && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-800">{errorMsg}</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-[#e2e8f0] bg-white px-4 py-2 font-semibold text-[#374151]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || selectedDeptIds.length === 0}
              className="rounded-full bg-[#121316] px-5 py-2 font-semibold text-white transition hover:bg-[#5a8bd6] disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RequestCard({
  request,
  busy,
  approveLabel,
  onDecision,
  onEdit,
}: {
  request: OfficialAccountItem;
  busy: boolean;
  approveLabel: string;
  onDecision: (id: string, decision: "APPROVE" | "REJECT") => void;
  onEdit: (item: OfficialAccountItem) => void;
}) {
  return (
    <article className="rounded-xl border border-[#edf1f7] bg-[#f7f9fc] p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-[#14161a]">{request.full_name}</p>
          <p className="mt-1 text-xs text-[#6e7682]">
            {request.email}
            {request.phone_number ? ` · WhatsApp: +91 ${request.phone_number}` : ""}
          </p>
          {(request.designation || request.employee_id) && (
            <p className="mt-1 text-xs text-[#5f6773]">
              {request.designation || "Designation not provided"}
              {request.employee_id && !/^n\/?a$/i.test(request.employee_id.trim())
                ? ` · Employee ID: ${request.employee_id}`
                : ""}
            </p>
          )}
          <DepartmentBadges item={request} />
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
          onClick={() => onEdit(request)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-xs font-semibold text-[#1f2937] hover:border-[#5a8bd6]"
        >
          <Pencil className="h-3.5 w-3.5" /> Edit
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

function RosterCard({
  officer,
  onEdit,
}: {
  officer: OfficerRosterItem;
  onEdit: (item: OfficialAccountItem) => void;
}) {
  const empId = (officer.employee_id || "").trim();
  const showEmpId = Boolean(empId) && !/^n\/?a$/i.test(empId);

  return (
    <div className="rounded-xl border border-[#edf1f7] bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold text-[#14161a]">{officer.full_name}</p>
          <p className="mt-0.5 truncate text-xs text-[#6e7682]">{officer.email}</p>
          {officer.phone_number && (
            <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-800">
              <Phone className="h-3 w-3" /> +91 {officer.phone_number}
            </p>
          )}
          <p className="mt-1 text-[11px] text-[#5f6773]">
            {officer.designation || "Duty Officer"}
            {showEmpId ? ` · ${empId}` : ""}
          </p>
          <DepartmentBadges item={officer} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
            <BadgeCheck className="h-3 w-3" /> Active
          </span>
          <button
            type="button"
            onClick={() => onEdit(officer)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-2.5 py-1 text-[11px] font-semibold text-[#1f2937] hover:border-[#5a8bd6]"
          >
            <Pencil className="h-3 w-3" /> Edit
          </button>
        </div>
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

type AccessTab = "officers" | "departments" | "roster" | "all-depts";

export default function AccessRequestsPage() {
  const [tab, setTab] = useState<AccessTab>("roster");
  const [editingOfficial, setEditingOfficial] = useState<OfficialAccountItem | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);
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

  const departmentsList = useQuery({
    queryKey: ["departments-list"],
    queryFn: api.listDepartments,
    staleTime: 5 * 60_000,
  });

  const allDeptsMgmt = useQuery({
    queryKey: ["departments-management"],
    queryFn: api.listDepartmentsManagement,
    staleTime: 30_000,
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

  const editMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      full_name: string;
      phone_number: string;
      designation: string;
      employee_id: string;
      role: "DEPARTMENT" | "OFFICER";
      account_status: "PENDING" | "APPROVED" | "REJECTED";
      department_id: string;
      department_ids: string[];
    }) =>
      api.updateOfficialAccount(payload.id, {
        full_name: payload.full_name,
        phone_number: payload.phone_number || undefined,
        designation: payload.designation || undefined,
        employee_id: payload.employee_id || undefined,
        role: payload.role,
        account_status: payload.account_status,
        department_id: payload.department_id,
        department_ids: payload.department_ids,
      }),
    onSuccess: (updated) => {
      setEditingOfficial(null);
      setEditSuccess(`Updated ${updated.full_name} and synced WhatsApp contact.`);
      queryClient.invalidateQueries({ queryKey: ["admin-officer-roster"] });
      queryClient.invalidateQueries({ queryKey: ["admin-officer-access-requests"] });
      queryClient.invalidateQueries({ queryKey: ["department-access-requests"] });
      queryClient.invalidateQueries({ queryKey: ["departments-management"] });
    },
  });

  const pendingOfficerCount = officerRequests.data?.length ?? 0;
  const pendingDeptCount = departmentRequests.data?.length ?? 0;
  const approvedOfficerCount = officerRoster.data?.length ?? 0;
  const totalDeptCount = allDeptsMgmt.data?.length ?? departmentsList.data?.length ?? 0;

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="Official Access & Directory"
      subtitle="View & edit all officers and departments, approve requests, and keep WhatsApp numbers up to date"
    >
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <div className="flex gap-3">
            <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Use <strong>Edit</strong> on any officer to manually update their WhatsApp number, designation,
              or assign multiple departments. Changes sync immediately.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ["department-access-requests"] });
              queryClient.invalidateQueries({ queryKey: ["admin-officer-access-requests"] });
              queryClient.invalidateQueries({ queryKey: ["admin-officer-roster"] });
              queryClient.invalidateQueries({ queryKey: ["departments-management"] });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>

        {editSuccess && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
            <span>{editSuccess}</span>
            <button type="button" onClick={() => setEditSuccess(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex flex-wrap gap-2 border-b border-[#edf1f7] pb-3">
          <button
            type="button"
            onClick={() => setTab("roster")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              tab === "roster"
                ? "bg-[#14161a] text-white"
                : "border border-[#edf1f7] bg-white text-[#5f6773] hover:bg-[#f5f2eb]"
            }`}
          >
            <BadgeCheck className="h-3.5 w-3.5" /> All Officers ({approvedOfficerCount})
          </button>
          <button
            type="button"
            onClick={() => setTab("all-depts")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              tab === "all-depts"
                ? "bg-[#14161a] text-white"
                : "border border-[#edf1f7] bg-white text-[#5f6773] hover:bg-[#f5f2eb]"
            }`}
          >
            <Building2 className="h-3.5 w-3.5" /> All Departments ({totalDeptCount})
          </button>
          <button
            type="button"
            onClick={() => setTab("officers")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              tab === "officers"
                ? "bg-[#14161a] text-white"
                : "border border-[#edf1f7] bg-white text-[#5f6773] hover:bg-[#f5f2eb]"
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
                ? "bg-[#14161a] text-white"
                : "border border-[#edf1f7] bg-white text-[#5f6773] hover:bg-[#f5f2eb]"
            }`}
          >
            <Building2 className="h-3.5 w-3.5" /> Dept Requests
            <span className="rounded-full bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {pendingDeptCount}
            </span>
          </button>
        </div>

        {(deptDecision.isError || officerDecision.isError) && (
          <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
            {deptDecision.error?.message || officerDecision.error?.message}
          </p>
        )}

        {tab === "roster" && (
          <div className="space-y-3">
            {officerRoster.isLoading && <p className="text-sm text-[#6e7682]">Loading officers…</p>}
            {officerRoster.isError && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                {officerRoster.error.message}
              </p>
            )}
            {!officerRoster.isLoading && approvedOfficerCount === 0 && (
              <p className="rounded-xl border border-dashed border-[#e2e8f0] p-8 text-center text-sm text-[#6e7682]">
                No approved officers found yet.
              </p>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {officerRoster.data?.map((officer) => (
                <RosterCard
                  key={officer.id}
                  officer={officer}
                  onEdit={(item) => {
                    editMutation.reset();
                    setEditingOfficial(item);
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {tab === "all-depts" && (
          <div className="grid gap-3 md:grid-cols-2">
            {allDeptsMgmt.isLoading && (
              <p className="text-sm text-[#6e7682]">Loading departments…</p>
            )}
            {allDeptsMgmt.data?.map((dept) => (
              <article
                key={dept.department_id}
                className="flex flex-col justify-between rounded-xl border border-[#edf1f7] bg-white p-4 shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-[#14161a]">{dept.department_name}</p>
                      <p className="font-mono text-[11px] text-[#6e7682]">{dept.department_id}</p>
                    </div>
                    <span className="rounded-full bg-[#f4f6f9] px-2.5 py-0.5 text-[10px] font-bold text-[#374151]">
                      {dept.approved_officers} officers
                    </span>
                  </div>
                  {dept.department_head ? (
                    <p className="mt-2 text-xs text-[#5f6773]">
                      Head: <strong>{dept.department_head.full_name}</strong> ({dept.department_head.email})
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-[#6e7682]">No department head assigned yet.</p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
                    <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-semibold text-blue-800">
                      {dept.active_cases} active
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-800">
                      {dept.resolved_cases} resolved
                    </span>
                    {dept.overdue_cases > 0 && (
                      <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-800">
                        {dept.overdue_cases} overdue
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-3.5 border-t border-[#eef2f7] pt-3 text-right">
                  <Link
                    href={`/admin/departments/${encodeURIComponent(dept.department_id)}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#5a8bd6] hover:underline"
                  >
                    Manage Department <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}

        {tab === "officers" && (
          <div className="space-y-3">
            {officerRequests.isLoading && <p className="text-sm text-[#6e7682]">Loading officer requests…</p>}
            {officerRequests.isError && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                {officerRequests.error.message}
              </p>
            )}
            {!officerRequests.isLoading && pendingOfficerCount === 0 && (
              <p className="rounded-xl border border-dashed border-[#e2e8f0] p-8 text-center text-sm text-[#6e7682]">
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
                onEdit={(item) => {
                  editMutation.reset();
                  setEditingOfficial(item);
                }}
              />
            ))}
          </div>
        )}

        {tab === "departments" && (
          <div className="space-y-3">
            {departmentRequests.isLoading && <p className="text-sm text-[#6e7682]">Loading department requests…</p>}
            {departmentRequests.isError && (
              <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                {departmentRequests.error.message}
              </p>
            )}
            {!departmentRequests.isLoading && pendingDeptCount === 0 && (
              <p className="rounded-xl border border-dashed border-[#e2e8f0] p-8 text-center text-sm text-[#6e7682]">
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
                onEdit={(item) => {
                  editMutation.reset();
                  setEditingOfficial(item);
                }}
              />
            ))}
          </div>
        )}
      </div>

      {editingOfficial && (
        <EditOfficialModal
          official={editingOfficial}
          departments={departmentsList.data || []}
          busy={editMutation.isPending}
          errorMsg={editMutation.error instanceof Error ? editMutation.error.message : null}
          onClose={() => setEditingOfficial(null)}
          onSave={(payload) => editMutation.mutate(payload)}
        />
      )}
    </AdminShell>
  );
}
