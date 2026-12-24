"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FolderOpen,
  MapPin,
  Search,
  Settings,
  ShieldAlert,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { PriorityBadge, StatusBadge } from "@/components/Badges";
import type { DepartmentManagementSummary } from "@/types/api";

function deptInitials(name: string): string {
  const words = name
    .replace(/department|cell|unit|administration|liaison|\//gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function statusDotClass(s: DepartmentManagementSummary["operational_status"]): string {
  if (s === "CRITICAL") return "bg-rose-500";
  if (s === "ATTENTION") return "bg-amber-400";
  return "bg-emerald-500";
}

function SemiGauge({
  total,
  segments,
}: {
  total: number;
  segments: { label: string; value: number; color: string }[];
}) {
  const radius = 64;
  const circumference = Math.PI * radius;
  const sum = Math.max(
    1,
    segments.reduce((acc, s) => acc + s.value, 0)
  );
  let offset = 0;

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 180 105" className="h-[118px] w-full max-w-[220px]">
        <path
          d="M 26 90 A 64 64 0 0 1 154 90"
          fill="none"
          stroke="#ece5d8"
          strokeWidth="14"
          strokeLinecap="round"
        />
        {segments.map((seg) => {
          if (seg.value <= 0) return null;
          const len = (seg.value / sum) * circumference;
          const el = (
            <path
              key={seg.label}
              d="M 26 90 A 64 64 0 0 1 154 90"
              fill="none"
              stroke={seg.color}
              strokeWidth="14"
              strokeDasharray={`${len} ${circumference}`}
              strokeDashoffset={-offset}
              className="transition-all duration-500"
            />
          );
          offset += len;
          return el;
        })}
        <text
          x="90"
          y="74"
          textAnchor="middle"
          fill="#161614"
          className="font-mono text-[26px] font-bold"
        >
          {total}
        </text>
        <text x="90" y="92" textAnchor="middle" fill="#78716c" fontSize="11">
          Total cases
        </text>
      </svg>

      <div className="mt-3 w-full space-y-1.5 text-xs">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[#57534e]">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: seg.color }} />
              {seg.label}
            </span>
            <span className="font-mono font-bold text-[#161614]">{seg.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DepartmentsManagementPage() {
  const [search, setSearch] = useState("");
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null);
  const [activeMonthIdx, setActiveMonthIdx] = useState<number | null>(null);
  const [chartMetric, setChartMetric] = useState<"assigned" | "resolved">("assigned");
  const [tableTab, setTableTab] = useState<"complaints" | "talukas" | "staff">("complaints");
  const [complaintStatus, setComplaintStatus] = useState("");

  const listQ = useQuery({
    queryKey: ["departments-management"],
    queryFn: api.listDepartmentsManagement,
    staleTime: 30_000,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (listQ.data || []).filter((d) => {
      if (!q) return true;
      return (
        d.department_name.toLowerCase().includes(q) ||
        d.department_id.toLowerCase().includes(q) ||
        (d.department_head?.full_name || "").toLowerCase().includes(q)
      );
    });
    return [...list].sort(
      (a, b) => b.active_cases - a.active_cases || b.total_cases - a.total_cases
    );
  }, [listQ.data, search]);

  const activeId =
    selectedDeptId && filtered.some((d) => d.department_id === selectedDeptId)
      ? selectedDeptId
      : filtered[0]?.department_id || null;

  const detailQ = useQuery({
    queryKey: ["department-management-detail", activeId],
    queryFn: () => api.getDepartmentManagement(activeId!),
    enabled: Boolean(activeId),
    staleTime: 20_000,
  });

  const deptComplaintsQ = useQuery({
    queryKey: ["department-inline-complaints", activeId],
    queryFn: () => {
      const p = new URLSearchParams();
      if (activeId) p.set("department_id", activeId);
      return api.listGrievances(p);
    },
    enabled: Boolean(activeId),
    staleTime: 20_000,
  });

  const d = detailQ.data;
  const trends = d?.monthly_trends || [];
  const maxTrend = Math.max(
    1,
    ...trends.map((m) => (chartMetric === "assigned" ? m.assigned : m.resolved))
  );
  const selectedBarIdx =
    activeMonthIdx !== null && trends[activeMonthIdx]
      ? activeMonthIdx
      : Math.max(0, trends.length - 1);

  const visibleComplaints = useMemo(() => {
    const all = (deptComplaintsQ.data || []).filter((g) => g.department_id === activeId);
    if (!complaintStatus) return all;
    return all.filter((g) => g.status === complaintStatus);
  }, [deptComplaintsQ.data, activeId, complaintStatus]);

  // Unified Inner Sidebar Extension (lives INSIDE the single dark rounded sidebar!)
  const deptSidebarPanel = (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="p-3.5 pb-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8e887f]" />
          <input
            suppressHydrationWarning
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search department..."
            className="w-full rounded-full border border-white/10 bg-[#2a2824] py-2 pl-9 pr-3 text-xs text-white placeholder:text-[#8e887f] focus:border-[#cf6d39] focus:outline-none"
          />
        </div>

        <div className="mt-2.5 flex items-center justify-between rounded-xl bg-[#2a2824] px-3 py-2">
          <span className="text-xs font-medium text-[#d6d1c8]">
            <span className="mr-1.5 font-mono text-sm font-bold text-[#f2aa82]">
              {filtered.length}
            </span>
            Departments
          </span>
          <span className="text-[10px] uppercase tracking-wider text-[#8e887f]">Load</span>
        </div>
      </div>

      <div className="no-scrollbar flex-1 space-y-1 overflow-y-auto px-2 pb-3">
        {listQ.isLoading && (
          <div className="space-y-2 p-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-white/5" />
            ))}
          </div>
        )}

        {filtered.map((item) => {
          const isAct = item.department_id === activeId;
          return (
            <button
              key={item.department_id}
              suppressHydrationWarning
              type="button"
              onClick={() => {
                setSelectedDeptId(item.department_id);
                setActiveMonthIdx(null);
              }}
              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition ${
                isAct ? "bg-[#352f29] ring-1 ring-[#cf6d39]/60" : "hover:bg-white/[0.05]"
              }`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                  isAct ? "bg-[#cf6d39] text-white" : "bg-[#2e2c28] text-[#d6d1c8]"
                }`}
              >
                {deptInitials(item.department_name)}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`truncate text-xs font-semibold ${
                    isAct ? "text-white" : "text-[#e8e3da]"
                  }`}
                >
                  {item.department_name}
                </p>
                <p className="truncate text-[10px] text-[#9c958c]">
                  {item.department_head?.full_name || `${item.active_cases} active · ${item.overdue_cases} overdue`}
                </p>
              </div>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className={`h-2 w-2 rounded-full ${statusDotClass(item.operational_status)}`} />
                <span className="font-mono text-[10px] text-[#a8a29e]">{item.active_cases}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <AdminShell
      requiredRoles={["ADMIN", "DEPARTMENT"]}
      hideHeader
      sidebarExtension={deptSidebarPanel}
    >
      <div className="space-y-4 pb-4">
        {/* Mobile department selector */}
        <div className="lg:hidden">
          <select
            suppressHydrationWarning
            value={activeId || ""}
            onChange={(e) => {
              setSelectedDeptId(e.target.value);
              setActiveMonthIdx(null);
            }}
            className="w-full rounded-full border border-[#d6cfc2] bg-white px-4 py-2 text-xs font-semibold text-[#161614]"
          >
            {filtered.map((item) => (
              <option key={item.department_id} value={item.department_id}>
                {item.department_name} ({item.active_cases} active)
              </option>
            ))}
          </select>
        </div>

        {listQ.isError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            {listQ.error.message}
          </div>
        )}

        {!d && (detailQ.isLoading || listQ.isLoading) && (
          <div className="space-y-4">
            <div className="h-12 w-64 animate-pulse rounded-xl bg-[#e6dfd4]" />
            <div className="grid gap-4 md:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-28 animate-pulse rounded-2xl bg-[#e6dfd4]" />
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="h-72 animate-pulse rounded-2xl bg-[#e6dfd4] lg:col-span-8" />
              <div className="h-72 animate-pulse rounded-2xl bg-[#e6dfd4] lg:col-span-4" />
            </div>
          </div>
        )}

        {d && (
          <>
            {/* Clean Top Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-2xl font-bold tracking-tight text-[#161614]">
                    {d.department_name}
                  </h1>
                  <span className="rounded-full bg-[#e6dfd4] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#57534e]">
                    {d.department_id}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-[#78716c]">
                  Head:{" "}
                  <strong className="text-[#1c1917]">
                    {d.department_head?.full_name || "Unassigned"}
                  </strong>
                  {" · "}
                  {d.approved_officers} officers · {d.jurisdiction_talukas.length} talukas
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/admin/graph?dept=${encodeURIComponent(d.department_id)}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#cf6d39]/40 bg-[#fdf3ec] px-4 py-2 text-xs font-semibold text-[#b95c2b] transition hover:border-[#cf6d39] hover:bg-[#cf6d39] hover:text-white"
                >
                  Open in Incident Graph <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href={`/admin/departments/${encodeURIComponent(d.department_id)}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#24221f] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#cf6d39]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Manage &amp; Configure
                </Link>
              </div>
            </div>

            {/* 3 Clean KPI Cards */}
            <div className="grid gap-3.5 md:grid-cols-3">
              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between text-xs font-medium text-[#78716c]">
                  <span>Total Workload</span>
                  <ArrowUpRight className="h-4 w-4 text-[#a8a29e]" />
                </div>
                <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-3xl font-bold text-[#161614]">
                    {d.total_cases}
                  </span>
                  <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                    {d.resolution_rate}% done
                  </span>
                </div>
                <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-[#ece5d8]">
                  <div
                    className="h-full bg-[#cf6d39]"
                    style={{
                      width: `${d.total_cases ? (d.active_cases / d.total_cases) * 100 : 0}%`,
                    }}
                  />
                  <div
                    className="h-full bg-emerald-600"
                    style={{
                      width: `${d.total_cases ? (d.resolved_cases / d.total_cases) * 100 : 0}%`,
                    }}
                  />
                </div>
                <div className="mt-2 flex items-center gap-4 text-[11px] text-[#78716c]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#cf6d39]" /> {d.active_cases} active
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-600" /> {d.resolved_cases} resolved
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between text-xs font-medium text-[#78716c]">
                  <span>Overdue Cases</span>
                  <Clock className="h-4 w-4 text-rose-500" />
                </div>
                <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
                  <span
                    className={`font-mono text-3xl font-bold ${
                      d.overdue_cases > 0 ? "text-rose-700" : "text-[#161614]"
                    }`}
                  >
                    {d.overdue_cases}
                  </span>
                  <span className="whitespace-nowrap text-xs text-[#78716c]">
                    {d.critical_cases} high/critical
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#78716c]">
                  {d.avg_resolution_hours !== null
                    ? `Avg resolution: ${Math.round(d.avg_resolution_hours)} hrs`
                    : "No resolved cases yet"}
                </p>
              </div>

              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between text-xs font-medium text-[#78716c]">
                  <span>SLA Compliance</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-3xl font-bold text-[#cf6d39]">
                    {d.sla_compliance_rate}%
                  </span>
                  <span className="whitespace-nowrap rounded-full bg-[#fdf3ec] px-2.5 py-0.5 text-[11px] font-semibold text-[#b95c2b]">
                    {d.pending_staff_requests} pending
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#78716c]">
                  {d.total_staff} total staff ({d.approved_officers} active)
                </p>
              </div>
            </div>

            {/* Charts Row */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#161614]">Monthly Cases</h2>
                  <div className="inline-flex rounded-full border border-[#e5ded2] bg-[#faf8f4] p-0.5 text-[11px]">
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setChartMetric("assigned")}
                      className={`rounded-full px-3 py-1 font-semibold transition ${
                        chartMetric === "assigned" ? "bg-[#24221f] text-white" : "text-[#78716c]"
                      }`}
                    >
                      Assigned
                    </button>
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setChartMetric("resolved")}
                      className={`rounded-full px-3 py-1 font-semibold transition ${
                        chartMetric === "resolved" ? "bg-[#24221f] text-white" : "text-[#78716c]"
                      }`}
                    >
                      Resolved
                    </button>
                  </div>
                </div>

                {trends.length === 0 ? (
                  <div className="flex h-48 items-center justify-center text-xs text-[#78716c]">
                    No monthly trend data yet.
                  </div>
                ) : (
                  <div className="mt-5 flex h-48 items-end justify-around gap-3 px-2 pt-8">
                    {trends.map((m, idx) => {
                      const val = chartMetric === "assigned" ? m.assigned : m.resolved;
                      const pct = Math.max(val > 0 ? 12 : 4, Math.round((val / maxTrend) * 100));
                      const isSel = idx === selectedBarIdx;
                      return (
                        <button
                          key={m.month}
                          suppressHydrationWarning
                          type="button"
                          onClick={() => setActiveMonthIdx(idx)}
                          className="group relative flex h-full flex-1 flex-col items-center justify-end gap-2 focus:outline-none"
                        >
                          {isSel && (
                            <span className="absolute -top-7 whitespace-nowrap rounded-full bg-[#1e1d1a] px-2.5 py-1 font-mono text-[10px] font-bold text-white shadow-sm">
                              {val} {chartMetric}
                            </span>
                          )}
                          <div className="flex h-full w-full max-w-[44px] items-end rounded-xl bg-[#f3efe8] p-0.5">
                            <div
                              className={`w-full rounded-[10px] transition-all duration-300 ${
                                isSel
                                  ? "bg-[#1e1d1a]"
                                  : chartMetric === "resolved"
                                    ? "bg-emerald-500/80 group-hover:bg-emerald-600"
                                    : "bg-[#cf6d39]/75 group-hover:bg-[#cf6d39]"
                              }`}
                              style={{ height: `${pct}%` }}
                            />
                          </div>
                          <span className="font-mono text-[10px] text-[#78716c]">
                            {m.month.slice(2)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs lg:col-span-4">
                <h2 className="text-sm font-bold text-[#161614]">Case Breakdown</h2>
                <div className="mt-2">
                  <SemiGauge
                    total={d.total_cases}
                    segments={[
                      { label: "Resolved", value: d.resolved_cases, color: "#15803d" },
                      { label: "In Progress", value: d.in_progress_cases, color: "#cf6d39" },
                      { label: "In Review", value: d.pending_review_cases, color: "#64748b" },
                      { label: "Overdue", value: d.overdue_cases, color: "#e11d48" },
                    ]}
                  />
                </div>
              </div>
            </div>

            {/* Bottom Unified Table: Complaints (direct!) | Taluka Coverage | Staff */}
            <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5">
                <div className="inline-flex flex-wrap rounded-full border border-[#e5ded2] bg-[#faf8f4] p-0.5 text-xs">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setTableTab("complaints")}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                      tableTab === "complaints" ? "bg-[#24221f] text-white" : "text-[#78716c]"
                    }`}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Complaints ({visibleComplaints.length})
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setTableTab("talukas")}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                      tableTab === "talukas" ? "bg-[#24221f] text-white" : "text-[#78716c]"
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    Talukas ({d.taluka_workload.length})
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setTableTab("staff")}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                      tableTab === "staff" ? "bg-[#24221f] text-white" : "text-[#78716c]"
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Staff ({d.staff.length})
                  </button>
                </div>

                {tableTab === "complaints" && (
                  <select
                    suppressHydrationWarning
                    value={complaintStatus}
                    onChange={(e) => setComplaintStatus(e.target.value)}
                    className="rounded-full border border-[#d6cfc2] bg-[#faf8f4] px-3 py-1.5 text-xs font-medium text-[#292524] focus:border-[#cf6d39] focus:outline-none"
                  >
                    <option value="">All Status</option>
                    <option value="Pending Human Review">In Review</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Reopened">Reopened</option>
                    <option value="Resolved">Resolved</option>
                    <option value="Closed">Closed</option>
                  </select>
                )}
              </div>

              {tableTab === "complaints" && (
                <div className="overflow-x-auto">
                  {deptComplaintsQ.isLoading ? (
                    <div className="h-28 animate-pulse rounded-xl bg-[#f3efe8]" />
                  ) : visibleComplaints.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#78716c]">
                      No complaints found for this department.
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#ece5d8] text-[11px] font-semibold text-[#78716c]">
                          <th className="py-2.5 pr-4">Ticket</th>
                          <th className="py-2.5 pr-4">Summary</th>
                          <th className="py-2.5 pr-4">Location</th>
                          <th className="py-2.5 pr-4">Priority</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 text-right">Open</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2ece2]">
                        {visibleComplaints.map((g) => (
                          <tr key={g.id} className="hover:bg-[#faf8f4]">
                            <td className="whitespace-nowrap py-2.5 pr-4 font-mono font-bold text-[#161614]">
                              <span className="inline-flex items-center gap-1.5">
                                {g.tracking_code}
                                {(g.sensitive || g.identity_hiding) && (
                                  <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
                                )}
                              </span>
                            </td>
                            <td className="max-w-[280px] truncate py-2.5 pr-4 text-[#292524]">
                              {g.ai_summary || g.category_id}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-4 text-[#57534e]">
                              {g.broad_location_taluka}
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-4">
                              <PriorityBadge priority={g.priority} />
                            </td>
                            <td className="whitespace-nowrap py-2.5 pr-4">
                              <StatusBadge status={g.status} />
                            </td>
                            <td className="whitespace-nowrap py-2.5 text-right">
                              <Link
                                href={`/officer/grievances/${g.id}`}
                                className="inline-flex items-center gap-1 font-semibold text-[#b95c2b] hover:underline"
                              >
                                View <ArrowRight className="h-3 w-3" />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {tableTab === "talukas" && (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#ece5d8] text-[11px] font-semibold text-[#78716c]">
                        <th className="py-2.5 pr-4">Taluka</th>
                        <th className="py-2.5 pr-4">Total</th>
                        <th className="py-2.5 pr-4">Active</th>
                        <th className="py-2.5 pr-4">Resolved</th>
                        <th className="py-2.5 text-right">Overdue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f2ece2]">
                      {d.taluka_workload.slice(0, 12).map((t) => (
                        <tr key={t.taluka} className="hover:bg-[#faf8f4]">
                          <td className="py-2.5 pr-4 font-semibold text-[#161614]">{t.taluka}</td>
                          <td className="py-2.5 pr-4 font-mono text-[#57534e]">{t.total}</td>
                          <td className="py-2.5 pr-4">
                            <span className="rounded-full bg-[#fdf3ec] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#b95c2b]">
                              {t.active} active
                            </span>
                          </td>
                          <td className="py-2.5 pr-4">
                            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                              {t.resolved} done
                            </span>
                          </td>
                          <td className="py-2.5 text-right font-mono font-semibold text-rose-700">
                            {t.overdue > 0 ? t.overdue : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tableTab === "staff" && (
                <div className="overflow-x-auto">
                  {d.staff.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[#78716c]">
                      No staff accounts linked to this department yet.
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#ece5d8] text-[11px] font-semibold text-[#78716c]">
                          <th className="py-2.5 pr-4">Name</th>
                          <th className="py-2.5 pr-4">Role</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 text-right">Active / Resolved</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2ece2]">
                        {d.staff.map((u) => (
                          <tr key={u.id} className="hover:bg-[#faf8f4]">
                            <td className="py-2.5 pr-4">
                              <p className="font-semibold text-[#161614]">{u.full_name}</p>
                              <p className="text-[11px] text-[#78716c]">{u.email}</p>
                            </td>
                            <td className="py-2.5 pr-4">
                              <span className="rounded-full bg-[#f3efe8] px-2.5 py-0.5 text-[10px] font-semibold text-[#44403c]">
                                {u.role === "DEPARTMENT" ? "Department Head" : "Officer"}
                              </span>
                            </td>
                            <td className="py-2.5 pr-4">
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                                  u.account_status === "APPROVED"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                {u.account_status}
                              </span>
                            </td>
                            <td className="py-2.5 text-right font-mono font-semibold text-[#161614]">
                              {u.active_cases} / {u.resolved_cases}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </AdminShell>
  );
}
