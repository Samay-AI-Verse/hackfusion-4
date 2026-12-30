"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Clock,
  Droplets,
  FolderOpen,
  HeartPulse,
  MapPin,
  Plus,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Users,
  Wheat,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { MonthlyDailyLineChart } from "@/components/MonthlyDailyLineChart";
import { PriorityBadge, StatusBadge } from "@/components/Badges";
import type { DepartmentManagementSummary } from "@/types/api";

function getDeptIcon(name: string) {
  const low = name.toLowerCase();
  if (low.includes("water")) return { Icon: Droplets, tone: "border-sky-400/50 text-sky-400" };
  if (low.includes("sanitation") || low.includes("clean")) return { Icon: Trash2, tone: "border-emerald-400/50 text-emerald-400" };
  if (low.includes("electric") || low.includes("light") || low.includes("power")) return { Icon: Zap, tone: "border-amber-400/50 text-amber-400" };
  if (low.includes("health")) return { Icon: HeartPulse, tone: "border-rose-400/50 text-rose-400" };
  if (low.includes("public works") || low.includes("road")) return { Icon: Wrench, tone: "border-orange-400/50 text-orange-400" };
  if (low.includes("police") || low.includes("safety") || low.includes("women") || low.includes("child")) return { Icon: Shield, tone: "border-indigo-400/50 text-indigo-400" };
  if (low.includes("agri")) return { Icon: Wheat, tone: "border-lime-400/50 text-lime-400" };
  if (low.includes("disaster")) return { Icon: Sparkles, tone: "border-red-400/50 text-red-400" };
  return { Icon: Building2, tone: "border-white/20 text-[#d6d1c8]" };
}

function formatMonthLabel(ym: string): string {
  const parts = ym.split("-");
  if (parts.length !== 2) return ym;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  if (Number.isNaN(year) || Number.isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) return ym;
  return new Date(year, monthIdx, 1).toLocaleDateString("en-IN", {
    month: "short",
    year: "numeric",
  });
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
          stroke="#edf1f7"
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
          fill="#14161a"
          className="font-mono text-[26px] font-bold"
        >
          {total}
        </text>
        <text x="90" y="92" textAnchor="middle" fill="#6e7682" fontSize="11">
          Total cases
        </text>
      </svg>

      <div className="mt-3 w-full space-y-1.5 text-xs">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[#5f6773]">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: seg.color }} />
              {seg.label}
            </span>
            <span className="font-mono font-bold text-[#14161a]">{seg.value}</span>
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
  const [drilledMonthKey, setDrilledMonthKey] = useState<string | null>(null);
  const [chartMetric, setChartMetric] = useState<"assigned" | "resolved">("assigned");
  const [tableTab, setTableTab] = useState<"complaints" | "talukas" | "staff">("complaints");
  const [showCreate, setShowCreate] = useState(false);
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [newScope, setNewScope] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newTalukas, setNewTalukas] = useState("Nanded");
  const [createErr, setCreateErr] = useState<string | null>(null);
  const qc = useQueryClient();

  const createDeptMut = useMutation({
    mutationFn: () =>
      api.createDepartment({
        department_id: newId.trim().toUpperCase(),
        department_name: newName.trim(),
        service_scope: newScope.trim(),
        contact_email_demo: newEmail.trim(),
        jurisdiction_talukas: newTalukas
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      }),
    onSuccess: (created) => {
      setCreateErr(null);
      setShowCreate(false);
      setNewId("");
      setNewName("");
      setNewScope("");
      setNewEmail("");
      setSelectedDeptId(created.department_id);
      qc.invalidateQueries({ queryKey: ["departments-management"] });
      qc.invalidateQueries({ queryKey: ["departments-list"] });
    },
    onError: (e) => setCreateErr(e instanceof Error ? e.message : "Could not create department."),
  });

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
    staleTime: 60_000,
  });

  const deptGrievancesQ = useQuery({
    queryKey: ["department-grievances-trend", activeId],
    queryFn: () => {
      const p = new URLSearchParams();
      if (activeId) p.set("department_id", activeId);
      p.set("limit", "200");
      return api.listGrievances(p);
    },
    enabled: Boolean(activeId && drilledMonthKey),
    staleTime: 60_000,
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

  // Unified Inner Sidebar Extension (lives INSIDE the single dark rounded sidebar!)
  const deptSidebarPanel = (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="p-3.5 pb-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8b93a1]" />
          <input
            suppressHydrationWarning
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search department..."
            className="w-full rounded-full bg-white/[0.07] py-2 pl-9 pr-3 text-xs text-white placeholder:text-[#8b93a1] transition focus:bg-white/[0.11] focus:outline-none"
          />
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex flex-1 items-center justify-between rounded-xl bg-white/[0.06] px-3 py-2">
            <span className="text-xs font-medium text-[#c5cbd6]">
              <span className="mr-1.5 font-mono text-sm font-bold text-[#8fb3e8]">
                {filtered.length}
              </span>
              Depts
            </span>
          </div>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              setCreateErr(null);
              setShowCreate(true);
            }}
            className="inline-flex h-[36px] shrink-0 items-center gap-1 rounded-xl bg-[#8fb3e8] px-3 text-xs font-semibold text-[#121316] transition hover:bg-[#a6c4ee]"
          >
            <Plus className="h-3.5 w-3.5" />
            New
          </button>
        </div>
      </div>

      {/* Seamless borderless list (matching reference dark sidebar — no bottom dividers, no blue box outline) */}
      <div className="dark-scrollbar flex-1 space-y-1 overflow-y-auto px-2.5 pb-3 pt-1">
        {listQ.isLoading && (
          <div className="space-y-2 p-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-white/[0.06]" />
            ))}
          </div>
        )}

        {filtered.map((item) => {
          const isAct = item.department_id === activeId;
          const { Icon: DeptIcon, tone } = getDeptIcon(item.department_name);
          return (
            <button
              key={item.department_id}
              suppressHydrationWarning
              type="button"
              title={item.department_name}
              onClick={() => {
                setSelectedDeptId(item.department_id);
                setDrilledMonthKey(null);
                setActiveMonthIdx(null);
              }}
              className={`flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition-all duration-200 ${
                isAct
                  ? "bg-white/[0.11] text-white"
                  : "hover:bg-white/[0.05]"
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
                  isAct
                    ? "bg-[#8fb3e8]/20 text-[#8fb3e8]"
                    : `bg-white/[0.05] ${tone.replace(/border-\S+/g, "")}`
                }`}
              >
                <DeptIcon className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={`line-clamp-2 text-[12.5px] font-semibold leading-snug ${
                    isAct ? "text-white" : "text-[#d4d8e0]"
                  }`}
                >
                  {item.department_name}
                </p>
                <p className={`mt-0.5 truncate text-[10.5px] ${isAct ? "text-[#9ca3af]" : "text-[#7c8491]"}`}>
                  {item.department_head?.full_name || "No head assigned"}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold transition ${
                  isAct
                    ? "bg-[#8fb3e8] text-[#121316]"
                    : "bg-white/[0.08] text-[#c5cbd6]"
                }`}
              >
                {item.active_cases}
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
              setDrilledMonthKey(null);
              setActiveMonthIdx(null);
            }}
            className="w-full rounded-full border border-[#e2e8f0] bg-white px-4 py-2 text-xs font-semibold text-[#14161a]"
          >
            {filtered.map((item) => (
              <option key={item.department_id} value={item.department_id}>
                {item.department_name} ({item.active_cases} active)
              </option>
            ))}
          </select>
        </div>

        {listQ.isError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            <span>{listQ.error.message}</span>
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => listQ.refetch()}
              className="rounded-full bg-[#121316] px-3 py-1 font-semibold text-white hover:bg-[#5a8bd6]"
            >
              Retry
            </button>
          </div>
        )}

        {detailQ.isError && !d && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            <span>{detailQ.error.message}</span>
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => detailQ.refetch()}
              className="rounded-full bg-[#121316] px-3 py-1 font-semibold text-white hover:bg-[#5a8bd6]"
            >
              Retry
            </button>
          </div>
        )}

        {!d && (detailQ.isLoading || listQ.isLoading) && (
          <div className="space-y-4">
            <div className="h-12 w-64 animate-pulse rounded-xl bg-white/80" />
            <div className="grid gap-4 md:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-28 animate-pulse rounded-[22px] bg-white/80" />
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="h-72 animate-pulse rounded-[22px] bg-white/80 lg:col-span-8" />
              <div className="h-72 animate-pulse rounded-[22px] bg-white/80 lg:col-span-4" />
            </div>
          </div>
        )}

        {d && (
          <>
            {/* Clean Top Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-2xl font-bold tracking-tight text-[#14161a]">
                    {d.department_name}
                  </h1>
                  <span className="rounded-full bg-[#eaf1fb] px-2.5 py-0.5 text-[10.5px] font-bold text-[#3b6eb5]">
                    {d.department_id}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-[#6e7682]">
                  Head:{" "}
                  <strong className="text-[#14161a]">
                    {d.department_head?.full_name || "Unassigned"}
                  </strong>
                  {" · "}
                  {d.approved_officers} officers · {d.jurisdiction_talukas.length} talukas
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/admin/graph?dept=${encodeURIComponent(d.department_id)}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#eaf1fb] px-4 py-2 text-xs font-semibold text-[#3b6eb5] transition hover:bg-[#dce8fa]"
                >
                  Open in Incident Graph <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href={`/admin/departments/${encodeURIComponent(d.department_id)}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#121316] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5a8bd6]"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Manage &amp; Configure
                </Link>
              </div>
            </div>

            {/* 3 Clean KPI Cards */}
            <div className="grid gap-3.5 md:grid-cols-3">
              <div className="rounded-2xl border border-[#edf1f7] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between text-xs font-medium text-[#6e7682]">
                  <span>Total Workload</span>
                  <ArrowUpRight className="h-4 w-4 text-[#9aa2ae]" />
                </div>
                <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-3xl font-bold text-[#14161a]">
                    {d.total_cases}
                  </span>
                  <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                    {d.resolution_rate}% done
                  </span>
                </div>
                <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-[#edf1f7]">
                  <div
                    className="h-full bg-[#5a8bd6]"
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
                <div className="mt-2 flex items-center gap-4 text-[11px] text-[#6e7682]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#5a8bd6]" /> {d.active_cases} active
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-600" /> {d.resolved_cases} resolved
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-[#edf1f7] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between text-xs font-medium text-[#6e7682]">
                  <span>Overdue Cases</span>
                  <Clock className="h-4 w-4 text-rose-500" />
                </div>
                <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
                  <span
                    className={`font-mono text-3xl font-bold ${
                      d.overdue_cases > 0 ? "text-rose-700" : "text-[#14161a]"
                    }`}
                  >
                    {d.overdue_cases}
                  </span>
                  <span className="whitespace-nowrap text-xs text-[#6e7682]">
                    {d.critical_cases} high/critical
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#6e7682]">
                  {d.avg_resolution_hours !== null
                    ? `Avg resolution: ${Math.round(d.avg_resolution_hours)} hrs`
                    : "No resolved cases yet"}
                </p>
              </div>

              <div className="rounded-2xl border border-[#edf1f7] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between text-xs font-medium text-[#6e7682]">
                  <span>SLA Compliance</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-3xl font-bold text-[#5a8bd6]">
                    {d.sla_compliance_rate}%
                  </span>
                  <span className="whitespace-nowrap rounded-full bg-[#fdf3ec] px-2.5 py-0.5 text-[11px] font-semibold text-[#4273be]">
                    {d.pending_staff_requests} pending
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#6e7682]">
                  {d.total_staff} total staff ({d.approved_officers} active)
                </p>
              </div>
            </div>

            {/* Charts Row */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-[#edf1f7] bg-white p-5 shadow-xs lg:col-span-8">
                {drilledMonthKey ? (
                  <MonthlyDailyLineChart
                    monthKey={drilledMonthKey}
                    monthLabel={formatMonthLabel(drilledMonthKey)}
                    metric={chartMetric}
                    grievances={deptGrievancesQ.data || []}
                    loading={deptGrievancesQ.isLoading}
                    onBack={() => setDrilledMonthKey(null)}
                    onChangeMetric={setChartMetric}
                  />
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-[#14161a]">Monthly Cases</h2>
                        <p className="text-[10px] text-[#8b93a1]">Click a month bar to view daily line chart</p>
                      </div>
                      <div className="inline-flex rounded-full border border-[#edf1f7] bg-[#f7f9fc] p-0.5 text-[11px]">
                        <button
                          suppressHydrationWarning
                          type="button"
                          onClick={() => setChartMetric("assigned")}
                          className={`rounded-full px-3 py-1 font-semibold transition ${
                            chartMetric === "assigned" ? "bg-[#121316] text-white" : "text-[#6e7682]"
                          }`}
                        >
                          Assigned
                        </button>
                        <button
                          suppressHydrationWarning
                          type="button"
                          onClick={() => setChartMetric("resolved")}
                          className={`rounded-full px-3 py-1 font-semibold transition ${
                            chartMetric === "resolved" ? "bg-[#121316] text-white" : "text-[#6e7682]"
                          }`}
                        >
                          Resolved
                        </button>
                      </div>
                    </div>

                    {trends.length === 0 ? (
                      <div className="flex h-48 items-center justify-center text-xs text-[#6e7682]">
                        No monthly trend data yet.
                      </div>
                    ) : (
                      <div className="mt-5 flex h-48 items-end justify-around gap-3 border-b border-[#edf1f7] px-2 pb-2 pt-8">
                        {trends.map((m, idx) => {
                          const val = chartMetric === "assigned" ? m.assigned : m.resolved;
                          const pct = Math.max(val > 0 ? 12 : 4, Math.round((val / maxTrend) * 100));
                          const isSel = idx === selectedBarIdx;
                          const monthLabel = formatMonthLabel(m.month);
                          return (
                            <button
                              key={m.month}
                              suppressHydrationWarning
                              type="button"
                              onClick={() => {
                                setActiveMonthIdx(idx);
                                setDrilledMonthKey(m.month);
                              }}
                              className="group relative flex h-full flex-1 flex-col items-center justify-end gap-2 focus:outline-none"
                            >
                              <span
                                className={`pointer-events-none absolute -top-7 whitespace-nowrap rounded-full bg-[#121316] px-2.5 py-1 text-[10px] font-bold text-white shadow-sm transition-opacity ${
                                  isSel ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                                }`}
                              >
                                {monthLabel} · {val} {chartMetric} · View daily →
                              </span>
                              <div className="flex h-full w-full max-w-[56px] items-end rounded-xl bg-[#f4f6f9] p-0.5 transition group-hover:ring-2 group-hover:ring-[#5a8bd6]/30">
                                <div
                                  className={`w-full rounded-[10px] transition-all duration-300 ${
                                    isSel
                                      ? "bg-[#5a8bd6]"
                                      : chartMetric === "resolved"
                                        ? "bg-emerald-500/80 group-hover:bg-emerald-600"
                                        : "bg-[#64748b]/75 group-hover:bg-[#5a8bd6]"
                                  }`}
                                  style={{ height: `${pct}%` }}
                                />
                              </div>
                              <span className="whitespace-nowrap text-[11px] font-medium text-[#5f6773]">
                                {monthLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="rounded-2xl border border-[#edf1f7] bg-white p-5 shadow-xs lg:col-span-4">
                <h2 className="text-sm font-bold text-[#14161a]">Case Breakdown</h2>
                <div className="mt-2">
                  <SemiGauge
                    total={d.total_cases}
                    segments={[
                      { label: "Resolved", value: d.resolved_cases, color: "#15803d" },
                      { label: "In Progress", value: d.in_progress_cases, color: "#5a8bd6" },
                      { label: "In Review", value: d.pending_review_cases, color: "#64748b" },
                      { label: "Overdue", value: d.overdue_cases, color: "#e11d48" },
                    ]}
                  />
                </div>
              </div>
            </div>

            {/* Bottom Section: Compact Shortcuts + Talukas | Staff */}
            <div className="rounded-2xl border border-[#edf1f7] bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
                <div className="inline-flex flex-wrap rounded-full border border-[#edf1f7] bg-[#f7f9fc] p-0.5 text-xs">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setTableTab("complaints")}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                      tableTab === "complaints" ? "bg-[#121316] text-white" : "text-[#6e7682]"
                    }`}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Complaints ({d.total_cases})
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setTableTab("talukas")}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                      tableTab === "talukas" ? "bg-[#121316] text-white" : "text-[#6e7682]"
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
                      tableTab === "staff" ? "bg-[#121316] text-white" : "text-[#6e7682]"
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" />
                    Staff ({d.staff.length})
                  </button>
                </div>
              </div>

              {tableTab === "complaints" && (
                <div className="grid gap-3 md:grid-cols-2">
                  <Link
                    href={`/admin/graph?dept=${encodeURIComponent(d.department_id)}`}
                    className="group flex flex-col justify-between rounded-2xl border border-[#e3c7b5] bg-[#fdf6f0] p-5 transition hover:border-[#5a8bd6]"
                  >
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#4273be]">
                        Visual Flow
                      </p>
                      <h3 className="mt-1.5 text-base font-bold text-[#14161a]">
                        Open in Incident Graph
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[#5f6773]">
                        Explore all <strong>{d.total_cases}</strong> complaints for{" "}
                        <strong>{d.department_name}</strong> grouped by taluka and status.
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#4273be] group-hover:underline">
                      Launch Incident Graph <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </Link>

                  <Link
                    href={`/officer/queue?dept=${encodeURIComponent(d.department_id)}`}
                    className="group flex flex-col justify-between rounded-2xl border border-[#edf1f7] bg-[#f7f9fc] p-5 transition hover:border-[#121316]"
                  >
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#6e7682]">
                        Operations Table
                      </p>
                      <h3 className="mt-1.5 text-base font-bold text-[#14161a]">
                        Open in All Complaints
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[#5f6773]">
                        Filter, search, sort, review, or reassign{" "}
                        <strong>{d.active_cases}</strong> active cases ({d.overdue_cases} overdue).
                      </p>
                    </div>
                    <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold text-[#121316] group-hover:underline">
                      Go to All Complaints <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </Link>
                </div>
              )}

              {tableTab === "talukas" && (
                <div className="overflow-x-auto">
                  <p className="mb-2 text-[11px] text-[#6e7682]">
                    Click any taluka to view its complaints in {d.department_name}.
                  </p>
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#edf1f7] text-[11px] font-semibold text-[#6e7682]">
                        <th className="py-2.5 pr-4">Taluka</th>
                        <th className="py-2.5 pr-4">Total</th>
                        <th className="py-2.5 pr-4">Active</th>
                        <th className="py-2.5 pr-4">Resolved</th>
                        <th className="py-2.5 pr-4 text-right">Overdue</th>
                        <th className="py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f2ece2]">
                      {d.taluka_workload.map((t) => (
                        <tr key={t.taluka} className="transition hover:bg-[#f7f9fc]">
                          <td className="py-2.5 pr-4 font-semibold text-[#14161a]">{t.taluka}</td>
                          <td className="py-2.5 pr-4 font-mono text-[#5f6773]">{t.total}</td>
                          <td className="py-2.5 pr-4">
                            <span
                              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                                t.active > 0
                                  ? "bg-[#fdf3ec] text-[#4273be]"
                                  : "bg-[#f4f6f9] text-[#8b93a1]"
                              }`}
                            >
                              {t.active} active
                            </span>
                          </td>
                          <td className="py-2.5 pr-4">
                            <span
                              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                                t.resolved > 0
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-[#f4f6f9] text-[#8b93a1]"
                              }`}
                            >
                              {t.resolved} done
                            </span>
                          </td>
                          <td className="py-2.5 pr-4 text-right font-mono font-semibold text-rose-700">
                            {t.overdue > 0 ? t.overdue : "—"}
                          </td>
                          <td className="py-2.5 text-right">
                            <Link
                              href={`/officer/queue?dept=${encodeURIComponent(d.department_id)}&taluka=${encodeURIComponent(t.taluka)}`}
                              className="inline-flex items-center gap-1 rounded-full border border-[#e0d8c8] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1f2937] transition hover:border-[#5a8bd6] hover:text-[#4273be]"
                            >
                              View <ArrowRight className="h-3 w-3" />
                            </Link>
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
                    <p className="py-6 text-center text-xs text-[#6e7682]">
                      No staff accounts linked to this department yet.
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#edf1f7] text-[11px] font-semibold text-[#6e7682]">
                          <th className="py-2.5 pr-4">Name</th>
                          <th className="py-2.5 pr-4">Role</th>
                          <th className="py-2.5 pr-4">Status</th>
                          <th className="py-2.5 text-right">Active / Resolved</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2ece2]">
                        {d.staff.map((u) => (
                          <tr key={u.id} className="hover:bg-[#f7f9fc]">
                            <td className="py-2.5 pr-4">
                              <p className="font-semibold text-[#14161a]">{u.full_name}</p>
                              <p className="text-[11px] text-[#6e7682]">{u.email}</p>
                            </td>
                            <td className="py-2.5 pr-4">
                              <span className="rounded-full bg-[#f4f6f9] px-2.5 py-0.5 text-[10px] font-semibold text-[#374151]">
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
                            <td className="py-2.5 text-right font-mono font-semibold text-[#14161a]">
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

      {/* Create New Department Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          onClick={() => setShowCreate(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createDeptMut.mutate();
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-[#e3dcd0] bg-[#f7f9fc] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#14161a]">Create New Department</h2>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg p-1 text-[#6e7682] hover:bg-[#ebe4d8]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {createErr && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {createErr}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">ID</label>
                <input
                  suppressHydrationWarning
                  required
                  placeholder="D021"
                  value={newId}
                  onChange={(e) => setNewId(e.target.value)}
                  className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">Name</label>
                <input
                  suppressHydrationWarning
                  required
                  placeholder="Transport Department"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                Responsibilities / Scope
              </label>
              <textarea
                suppressHydrationWarning
                required
                rows={2}
                placeholder="Public transport, bus routes, and transit complaints."
                value={newScope}
                onChange={(e) => setNewScope(e.target.value)}
                className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                Official Email
              </label>
              <input
                suppressHydrationWarning
                required
                type="email"
                placeholder="transport@nanded.gov.in"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#3f3b36]">
                Talukas (comma separated)
              </label>
              <input
                suppressHydrationWarning
                placeholder="Nanded, Bhokar, Degloor"
                value={newTalukas}
                onChange={(e) => setNewTalukas(e.target.value)}
                className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-full border border-[#e2e8f0] bg-white px-4 py-2 text-xs font-semibold text-[#5f6773]"
              >
                Cancel
              </button>
              <button
                suppressHydrationWarning
                type="submit"
                disabled={createDeptMut.isPending}
                className="rounded-full bg-[#121316] px-5 py-2 text-xs font-semibold text-white hover:bg-[#5a8bd6] disabled:opacity-50"
              >
                {createDeptMut.isPending ? "Creating..." : "Create Department"}
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminShell>
  );
}
