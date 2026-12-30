"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Building2,
  MapPin,
  Settings,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { AdminShell } from "@/components/AdminShell";

type Tab = "overview" | "staff" | "talukas" | "analytics" | "config";

export default function DepartmentDetailPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const params = useParams<{ departmentId: string }>();
  const departmentId = params?.departmentId || "";
  const qc = useQueryClient();

  const [tab, setTab] = useState<Tab>("overview");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showAddOfficer, setShowAddOfficer] = useState(false);
  const [officerForm, setOfficerForm] = useState({
    full_name: "",
    email: "",
    phone_number: "",
    password: "",
    designation: "",
    employee_id: "",
  });

  const detailQ = useQuery({
    queryKey: ["department-management-detail", departmentId],
    queryFn: () => api.getDepartmentManagement(departmentId),
    enabled: Boolean(departmentId),
    staleTime: 20_000,
  });

  // Config form state
  const [cfgName, setCfgName] = useState("");
  const [cfgScope, setCfgScope] = useState("");
  const [cfgEmail, setCfgEmail] = useState("");
  const [cfgChannel, setCfgChannel] = useState("");
  const [cfgTalukas, setCfgTalukas] = useState("");
  const [cfgNotes, setCfgNotes] = useState("");

  useEffect(() => {
    const d = detailQ.data;
    if (!d) return;
    setCfgName(d.department_name);
    setCfgScope(d.service_scope);
    setCfgEmail(d.contact_email_demo);
    setCfgChannel(d.contact_channel);
    setCfgTalukas(d.jurisdiction_talukas.join(", "));
    setCfgNotes(d.notes || "");
  }, [detailQ.data]);

  const configMut = useMutation({
    mutationFn: () =>
      api.updateDepartmentConfig(departmentId, {
        department_name: isAdmin ? cfgName : undefined,
        service_scope: cfgScope,
        contact_email_demo: cfgEmail,
        contact_channel: cfgChannel,
        jurisdiction_talukas: isAdmin
          ? cfgTalukas
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean)
          : undefined,
        notes: cfgNotes,
      }),
    onSuccess: () => {
      setErr(null);
      setMsg("Department configuration saved.");
      qc.invalidateQueries({ queryKey: ["department-management-detail", departmentId] });
      qc.invalidateQueries({ queryKey: ["departments-management"] });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "Could not save configuration."),
  });

  const staffMut = useMutation({
    mutationFn: ({
      userId,
      account_status,
      role,
    }: {
      userId: string;
      account_status?: "APPROVED" | "PENDING" | "REJECTED";
      role?: "DEPARTMENT" | "OFFICER";
    }) => api.updateDepartmentStaff(departmentId, userId, { account_status, role }),
    onSuccess: () => {
      setErr(null);
      setMsg("Staff record updated.");
      qc.invalidateQueries({ queryKey: ["department-management-detail", departmentId] });
      qc.invalidateQueries({ queryKey: ["departments-management"] });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "Could not update staff member."),
  });

  const addOfficerMut = useMutation({
    mutationFn: () =>
      api.createOfficer({
        full_name: officerForm.full_name.trim(),
        email: officerForm.email.trim(),
        phone_number: officerForm.phone_number.trim(),
        password: officerForm.password,
        department_id: departmentId,
        designation: officerForm.designation.trim() || undefined,
        employee_id: officerForm.employee_id.trim() || undefined,
      }),
    onSuccess: (created) => {
      setErr(null);
      setMsg(`Officer ${created.full_name} added to ${departmentId} and activated.`);
      setShowAddOfficer(false);
      setOfficerForm({
        full_name: "",
        email: "",
        phone_number: "",
        password: "",
        designation: "",
        employee_id: "",
      });
      qc.invalidateQueries({ queryKey: ["department-management-detail", departmentId] });
      qc.invalidateQueries({ queryKey: ["departments-management"] });
      qc.invalidateQueries({ queryKey: ["admin-officer-roster"] });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "Could not add officer."),
  });

  const d = detailQ.data;
  const maxMonth = Math.max(
    1,
    ...(d?.monthly_trends.map((m) => Math.max(m.assigned, m.resolved)) || [1])
  );

  return (
    <AdminShell requiredRoles={["ADMIN", "DEPARTMENT"]} hideHeader>
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Top Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/admin/departments"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#e2e8f0] bg-white text-[#374151] hover:border-[#5a8bd6]"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-2xl font-bold tracking-tight text-[#14161a]">
                  {d ? d.department_name : departmentId}
                </h1>
                <span className="rounded-full bg-[#edf1f7] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#374151]">
                  {departmentId}
                </span>
              </div>
              {d && <p className="mt-0.5 truncate text-xs text-[#6e7682]">{d.service_scope}</p>}
            </div>
          </div>

          <Link
            href={`/officer/queue?dept=${encodeURIComponent(departmentId)}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#121316] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5a8bd6]"
          >
            Complaints Queue <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {([
            { id: "overview", label: "Overview", Icon: Building2 },
            { id: "staff", label: "Leadership & Staff", Icon: Users },
            { id: "talukas", label: "Taluka Coverage", Icon: MapPin },
            { id: "analytics", label: "Performance", Icon: BarChart3 },
            { id: "config", label: "Configuration", Icon: Settings },
          ] as const).map(({ id, label, Icon }) => (
            <button
              key={id}
              suppressHydrationWarning
              type="button"
              onClick={() => {
                setTab(id);
                setMsg(null);
                setErr(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition ${
                tab === id
                  ? "bg-[#121316] text-white"
                  : "border border-[#e2e8f0] bg-white text-[#374151] hover:border-[#5a8bd6]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {msg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
            {msg}
          </div>
        )}
        {err && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900">
            {err}
          </div>
        )}

        {detailQ.isLoading && (
          <div className="h-64 animate-pulse rounded-2xl bg-[#ebe4d8]" />
        )}

        {d && tab === "overview" && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: "Total Assigned", value: d.total_cases, sub: `${d.pending_review_cases} in review` },
                { label: "Active Cases", value: d.active_cases, sub: `${d.in_progress_cases} in progress` },
                { label: "Overdue Cases", value: d.overdue_cases, sub: `${d.critical_cases} high/critical`, danger: d.overdue_cases > 0 },
                { label: "SLA Compliance", value: `${d.sla_compliance_rate}%`, sub: `${d.resolution_rate}% resolved` },
              ].map((k) => (
                <div
                  key={k.label}
                  className={`rounded-2xl border p-4 ${
                    k.danger ? "border-rose-200 bg-rose-50/70" : "border-[#e3dcd0] bg-[#f7f9fc]"
                  }`}
                >
                  <p className="text-xs font-medium text-[#6e7682]">{k.label}</p>
                  <p className="mt-1.5 font-mono text-3xl font-bold text-[#14161a]">{k.value}</p>
                  <p className="mt-1 text-xs text-[#6e7682]">{k.sub}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-5">
                <h2 className="text-sm font-bold text-[#14161a]">Department Head</h2>
                {d.department_head ? (
                  <div className="mt-3 space-y-1 text-xs">
                    <p className="text-base font-bold text-[#14161a]">{d.department_head.full_name}</p>
                    <p className="text-[#5f6773]">{d.department_head.email}</p>
                    {d.department_head.designation && (
                      <p className="text-[#6e7682]">{d.department_head.designation}</p>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-[#6e7682]">
                    No Department Head appointed yet. Appoint one under Leadership &amp; Staff.
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-5">
                <h2 className="text-sm font-bold text-[#14161a]">Handled Categories &amp; SLAs</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {d.categories.map((c) => (
                    <span
                      key={c.category_id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#e3dcd0] bg-white px-3 py-1 text-[11px] text-[#1f2937]"
                    >
                      <span className="font-semibold">{c.subcategory}</span>
                      <span className="font-mono text-[#6e7682]">{c.sla_days}d</span>
                    </span>
                  ))}
                  {d.categories.length === 0 && (
                    <p className="text-xs text-[#6e7682]">No categories mapped yet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {d && tab === "staff" && (
          <div className="space-y-4 rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#14161a]">
                  Leadership &amp; Officers ({d.staff.length})
                </h2>
                <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[#6e7682]">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                  {isAdmin ? "Admin can add officers, appoint Head & manage staff" : "Department Head can add and manage officers"}
                </p>
              </div>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => {
                  setErr(null);
                  setShowAddOfficer((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#121316] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5a8bd6]"
              >
                {showAddOfficer ? <X className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
                {showAddOfficer ? "Cancel" : "Add Officer"}
              </button>
            </div>

            {showAddOfficer && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addOfficerMut.mutate();
                }}
                className="grid gap-3 rounded-xl border border-[#e3dcd0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                <input
                  suppressHydrationWarning
                  required
                  minLength={2}
                  placeholder="Officer full name"
                  value={officerForm.full_name}
                  onChange={(e) => setOfficerForm((p) => ({ ...p, full_name: e.target.value }))}
                  className="rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 text-xs text-[#14161a] outline-none focus:border-[#5a8bd6]"
                />
                <input
                  suppressHydrationWarning
                  required
                  type="email"
                  placeholder="Email address"
                  value={officerForm.email}
                  onChange={(e) => setOfficerForm((p) => ({ ...p, email: e.target.value }))}
                  className="rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 text-xs text-[#14161a] outline-none focus:border-[#5a8bd6]"
                />
                <input
                  suppressHydrationWarning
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
                  className="rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 text-xs text-[#14161a] outline-none focus:border-[#5a8bd6]"
                />
                <input
                  suppressHydrationWarning
                  required
                  minLength={8}
                  type="password"
                  placeholder="Temporary password (min 8 chars)"
                  value={officerForm.password}
                  onChange={(e) => setOfficerForm((p) => ({ ...p, password: e.target.value }))}
                  className="rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 text-xs text-[#14161a] outline-none focus:border-[#5a8bd6]"
                />
                <input
                  suppressHydrationWarning
                  placeholder="Designation (optional)"
                  value={officerForm.designation}
                  onChange={(e) => setOfficerForm((p) => ({ ...p, designation: e.target.value }))}
                  className="rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 text-xs text-[#14161a] outline-none focus:border-[#5a8bd6]"
                />
                <input
                  suppressHydrationWarning
                  placeholder="Employee ID (optional)"
                  value={officerForm.employee_id}
                  onChange={(e) => setOfficerForm((p) => ({ ...p, employee_id: e.target.value }))}
                  className="rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-2 text-xs text-[#14161a] outline-none focus:border-[#5a8bd6]"
                />
                <div className="sm:col-span-2 lg:col-span-3">
                  <button
                    suppressHydrationWarning
                    type="submit"
                    disabled={addOfficerMut.isPending}
                    className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {addOfficerMut.isPending ? "Adding..." : `Create Officer in ${d.department_name}`}
                  </button>
                </div>
              </form>
            )}

            {d.staff.length === 0 ? (
              <p className="mt-6 rounded-xl border border-dashed border-[#e2e8f0] bg-white p-8 text-center text-xs text-[#6e7682]">
                No staff accounts registered for this department yet.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#e6dfd4] text-[11px] font-semibold uppercase tracking-wider text-[#6e7682]">
                      <th className="py-2.5 pr-4">Name</th>
                      <th className="py-2.5 pr-4">Role</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4">Active / Done / Overdue</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf1f7]">
                    {d.staff.map((u) => (
                      <tr key={u.id}>
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-[#14161a]">{u.full_name}</p>
                          <p className="text-[11px] text-[#6e7682]">{u.email}</p>
                        </td>
                        <td className="py-3 pr-4">
                          <span className="rounded-full bg-[#efe9de] px-2.5 py-0.5 text-[10px] font-bold text-[#374151]">
                            {u.role === "DEPARTMENT" ? "Department Head" : "Officer"}
                          </span>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              u.account_status === "APPROVED"
                                ? "bg-emerald-100 text-emerald-800"
                                : u.account_status === "PENDING"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {u.account_status}
                          </span>
                        </td>
                        <td className="py-3 pr-4 font-mono text-[11px]">
                          {u.active_cases} / {u.resolved_cases} /{" "}
                          <span className={u.overdue_cases > 0 ? "font-bold text-rose-700" : ""}>
                            {u.overdue_cases}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {isAdmin && u.role === "OFFICER" && (
                              <button
                                suppressHydrationWarning
                                type="button"
                                disabled={staffMut.isPending}
                                onClick={() => staffMut.mutate({ userId: u.id, role: "DEPARTMENT" })}
                                className="rounded-full border border-[#e2e8f0] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#1f2937] hover:border-[#5a8bd6]"
                              >
                                Make Head
                              </button>
                            )}
                            {u.account_status !== "APPROVED" && (isAdmin || u.role === "OFFICER") && (
                              <button
                                suppressHydrationWarning
                                type="button"
                                disabled={staffMut.isPending}
                                onClick={() =>
                                  staffMut.mutate({ userId: u.id, account_status: "APPROVED" })
                                }
                                className="rounded-full bg-emerald-700 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-emerald-800"
                              >
                                Activate
                              </button>
                            )}
                            {u.account_status === "APPROVED" && (isAdmin || u.role === "OFFICER") && (
                              <button
                                suppressHydrationWarning
                                type="button"
                                disabled={staffMut.isPending}
                                onClick={() =>
                                  staffMut.mutate({ userId: u.id, account_status: "REJECTED" })
                                }
                                className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10px] font-semibold text-rose-800 hover:bg-rose-100"
                              >
                                Deactivate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {d && tab === "talukas" && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {d.taluka_workload.map((t) => (
              <Link
                key={t.taluka}
                href={`/officer/queue?dept=${encodeURIComponent(d.department_id)}`}
                className="rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-4 transition hover:border-[#5a8bd6]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#14161a]">
                    <MapPin className="h-3.5 w-3.5 text-[#5a8bd6]" />
                    {t.taluka}
                  </span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#374151] ring-1 ring-[#e3dcd0]">
                    {t.total}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
                  <div className="rounded-lg bg-white p-2">
                    <p className="font-mono font-bold text-[#4273be]">{t.active}</p>
                    <p className="text-[10px] text-[#6e7682]">Active</p>
                  </div>
                  <div className="rounded-lg bg-white p-2">
                    <p className="font-mono font-bold text-emerald-700">{t.resolved}</p>
                    <p className="text-[10px] text-[#6e7682]">Resolved</p>
                  </div>
                  <div className="rounded-lg bg-white p-2">
                    <p className={`font-mono font-bold ${t.overdue > 0 ? "text-rose-700" : "text-[#14161a]"}`}>
                      {t.overdue}
                    </p>
                    <p className="text-[10px] text-[#6e7682]">Overdue</p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}

        {d && tab === "analytics" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-5">
              <h2 className="text-sm font-bold text-[#14161a]">Monthly Workload Trend</h2>
              {d.monthly_trends.length === 0 ? (
                <p className="mt-4 text-xs text-[#6e7682]">No monthly history yet.</p>
              ) : (
                <div className="mt-4 space-y-3">
                  {d.monthly_trends.map((m) => (
                    <div key={m.month} className="space-y-1 text-xs">
                      <div className="flex justify-between font-mono text-[11px]">
                        <span className="font-semibold text-[#14161a]">{m.month}</span>
                        <span className="text-[#6e7682]">
                          {m.assigned} assigned · {m.resolved} resolved
                        </span>
                      </div>
                      <div className="flex gap-1">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#e6dfd4]">
                          <div
                            className="h-full rounded-full bg-[#121316]"
                            style={{ width: `${Math.round((m.assigned / maxMonth) * 100)}%` }}
                          />
                        </div>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#e6dfd4]">
                          <div
                            className="h-full rounded-full bg-emerald-600"
                            style={{ width: `${Math.round((m.resolved / maxMonth) * 100)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-5">
              <h2 className="text-sm font-bold text-[#14161a]">Status Breakdown</h2>
              <dl className="mt-4 space-y-2.5 text-xs">
                {[
                  { label: "Total Assigned", value: d.total_cases },
                  { label: "Currently Active", value: d.active_cases },
                  { label: "Pending Human Review", value: d.pending_review_cases },
                  { label: "In Progress", value: d.in_progress_cases },
                  { label: "Resolved / Closed", value: d.resolved_cases },
                  { label: "Overdue", value: d.overdue_cases },
                  {
                    label: "Avg Resolution Time",
                    value: d.avg_resolution_hours !== null ? `${d.avg_resolution_hours} hrs` : "N/A",
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between border-b border-[#edf1f7] pb-2"
                  >
                    <dt className="text-[#5f6773]">{row.label}</dt>
                    <dd className="font-mono font-bold text-[#14161a]">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        )}

        {d && tab === "config" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              configMut.mutate();
            }}
            className="space-y-4 rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-6"
          >
            <h2 className="text-sm font-bold text-[#14161a]">Department Configuration</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                  Department Name
                </label>
                <input
                  suppressHydrationWarning
                  disabled={!isAdmin}
                  value={cfgName}
                  onChange={(e) => setCfgName(e.target.value)}
                  className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2 text-xs text-[#14161a] disabled:bg-[#eef2f7]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                  Official Email
                </label>
                <input
                  suppressHydrationWarning
                  value={cfgEmail}
                  onChange={(e) => setCfgEmail(e.target.value)}
                  className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2 text-xs text-[#14161a]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                  Contact Channel
                </label>
                <input
                  suppressHydrationWarning
                  value={cfgChannel}
                  onChange={(e) => setCfgChannel(e.target.value)}
                  className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2 text-xs text-[#14161a]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                  Taluka Coverage (comma separated)
                </label>
                <input
                  suppressHydrationWarning
                  disabled={!isAdmin}
                  value={cfgTalukas}
                  onChange={(e) => setCfgTalukas(e.target.value)}
                  className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2 text-xs text-[#14161a] disabled:bg-[#eef2f7]"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                Responsibilities / Service Scope
              </label>
              <textarea
                suppressHydrationWarning
                rows={3}
                value={cfgScope}
                onChange={(e) => setCfgScope(e.target.value)}
                className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2 text-xs text-[#14161a]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                Operational Notes
              </label>
              <textarea
                suppressHydrationWarning
                rows={2}
                value={cfgNotes}
                onChange={(e) => setCfgNotes(e.target.value)}
                className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2 text-xs text-[#14161a]"
              />
            </div>
            <div className="flex justify-end">
              <button
                suppressHydrationWarning
                type="submit"
                disabled={configMut.isPending}
                className="rounded-full bg-[#121316] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#5a8bd6] disabled:opacity-50"
              >
                {configMut.isPending ? "Saving..." : "Save Configuration"}
              </button>
            </div>
          </form>
        )}
      </div>
    </AdminShell>
  );
}
