"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  GitBranch,
  RotateCcw,
  Search,
  ShieldAlert,
  User,
  UserX,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { AdminShell } from "@/components/AdminShell";
import { AiCaseSummaryCard } from "@/components/AiCaseSummaryCard";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";
import {
  formatReasoningSummary,
  formatReviewReason,
  formatTimelineActor,
  formatTimelineTitle,
} from "@/lib/format-timeline";
import type { GrievanceSummaryItem } from "@/types/api";

const RESOLVED_STATUSES = new Set(["Resolved", "Closed"]);
const PRIORITY_RANK: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

type AttentionFilter = "" | "critical" | "review" | "unassigned" | "reopened";
type SortMode = "urgent" | "newest" | "oldest" | "priority" | "sla";

const STATUS_TABS = [
  { key: "", label: "All" },
  { key: "Pending Human Review", label: "In Review" },
  { key: "In Progress", label: "In Progress" },
  { key: "Reopened", label: "Reopened" },
  { key: "Resolved", label: "Resolved" },
  { key: "Closed", label: "Closed" },
];

const PAGE_SIZE = 20;
const SEEN_TICKETS_STORAGE_KEY = "samadhan_seen_ticket_ids_v1";

function loadSeenIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(SEEN_TICKETS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveSeenIds(ids: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SEEN_TICKETS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Ignore storage quota errors
  }
}

function formatSlaLabel(dueIso: string, status: string, nowMs: number) {
  if (RESOLVED_STATUSES.has(status)) {
    return { text: "Completed", overdue: false, cls: "bg-emerald-50 text-emerald-700" };
  }
  const diffMs = new Date(dueIso).getTime() - nowMs;
  const hrs = Math.round(Math.abs(diffMs) / 3_600_000);
  if (diffMs < 0) {
    const label = hrs >= 48 ? `${Math.round(hrs / 24)}d overdue` : `${hrs}h overdue`;
    return { text: label, overdue: true, cls: "bg-rose-100 text-rose-800" };
  }
  const label = hrs >= 48 ? `${Math.round(hrs / 24)}d left` : `${hrs}h left`;
  return {
    text: label,
    overdue: false,
    cls: hrs <= 24 ? "bg-amber-100 text-amber-800" : "bg-[#eef2f7] text-[#5f6773]",
  };
}

function AllComplaintsContent() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const searchParams = useSearchParams();
  const qc = useQueryClient();

  const [attention, setAttention] = useState<AttentionFilter>("");
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") || "");
  const [talukaFilter, setTalukaFilter] = useState(searchParams.get("taluka") || "");
  const [deptFilter, setDeptFilter] = useState(searchParams.get("dept") || "");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [assignFilter, setAssignFilter] = useState<"" | "assigned" | "unassigned">("");
  const [slaFilter, setSlaFilter] = useState<"" | "overdue" | "ontrack">("");
  const [monthFilter, setMonthFilter] = useState("");
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortMode>("newest");
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [overrideDept, setOverrideDept] = useState("");
  const [reassignReason, setReassignReason] = useState("");
  const [drawerMsg, setDrawerMsg] = useState<string | null>(null);
  const [drawerErr, setDrawerErr] = useState<string | null>(null);
  const [seenIds, setSeenIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setSeenIds(loadSeenIds());
  }, []);

  const markTicketSeen = (id: string) => {
    setSeenIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      saveSeenIds(next);
      return next;
    });
  };

  const listQ = useQuery({
    queryKey: ["grievances-list", 200],
    queryFn: () => {
      const p = new URLSearchParams();
      p.set("limit", "200");
      return api.listGrievances(p);
    },
    staleTime: 60_000,
  });

  const analyticsQ = useQuery({
    queryKey: ["admin-overview"],
    queryFn: api.getAnalytics,
    enabled: isAdmin,
    staleTime: 30_000,
  });

  const deptsQ = useQuery({
    queryKey: ["departments-list"],
    queryFn: api.listDepartments,
    staleTime: 5 * 60_000,
  });

  const categoriesQ = useQuery({
    queryKey: ["categories-list"],
    queryFn: api.listCategories,
    staleTime: 10 * 60_000,
  });

  const detailQ = useQuery({
    queryKey: ["complaint-drawer-detail", selectedId],
    queryFn: () => api.getGrievance(selectedId!),
    enabled: Boolean(selectedId),
    staleTime: 60_000,
  });

  const reassignMut = useMutation({
    mutationFn: () =>
      api.reassignGrievance(selectedId!, {
        department_id: overrideDept,
        reason: reassignReason.trim() || "Reassigned by District Admin from All Complaints.",
      }),
    onSuccess: () => {
      setDrawerErr(null);
      setDrawerMsg("Department updated and recorded in audit trail.");
      setReassignReason("");
      qc.invalidateQueries({ queryKey: ["grievances-list", 200] });
      qc.invalidateQueries({ queryKey: ["complaint-drawer-detail", selectedId] });
    },
    onError: (e) => setDrawerErr(e instanceof Error ? e.message : "Could not reassign department."),
  });

  const decideMut = useMutation({
    mutationFn: ({
      approvalId,
      decision,
    }: {
      approvalId: string;
      decision: "APPROVE" | "REASSIGN" | "ESCALATE";
    }) =>
      api.decideApproval(approvalId, {
        decision,
        override_department_id: decision === "REASSIGN" && overrideDept ? overrideDept : undefined,
        notes: reassignReason.trim() || undefined,
      }),
    onSuccess: () => {
      setDrawerErr(null);
      setDrawerMsg("Review decision saved and workflow resumed.");
      qc.invalidateQueries({ queryKey: ["grievances-list", 200] });
      qc.invalidateQueries({ queryKey: ["complaint-drawer-detail", selectedId] });
    },
    onError: (e) => setDrawerErr(e instanceof Error ? e.message : "Decision failed."),
  });

  const deptNameMap = useMemo(() => {
    const m = new Map<string, string>();
    (deptsQ.data || []).forEach((d) => m.set(d.department_id, d.department_name));
    return m;
  }, [deptsQ.data]);

  const categoryMap = useMemo(() => {
    const m = new Map<string, { category: string; subcategory: string }>();
    (categoriesQ.data || []).forEach((c) =>
      m.set(c.category_id, { category: c.category, subcategory: c.subcategory })
    );
    return m;
  }, [categoriesQ.data]);

  const nowMs = Date.now();
  const allRows = listQ.data || [];

  const selectedRow = useMemo(
    () => (selectedId ? allRows.find((r) => r.id === selectedId) || null : null),
    [selectedId, allRows]
  );

  const talukas = useMemo(() => {
    const set = new Set<string>();
    allRows.forEach((g) => {
      if (g.broad_location_taluka) set.add(g.broad_location_taluka);
    });
    return Array.from(set).sort();
  }, [allRows]);

  // Real counts for Summary & Needs Attention
  const counts = useMemo(() => {
    const isOverdue = (g: GrievanceSummaryItem) =>
      !RESOLVED_STATUSES.has(g.status) && new Date(g.due_at).getTime() < nowMs;
    const isCritical = (g: GrievanceSummaryItem) =>
      !RESOLVED_STATUSES.has(g.status) &&
      (g.priority === "CRITICAL" || g.priority === "HIGH" || isOverdue(g));

    const total = allRows.length;
    const resolved = allRows.filter((g) => RESOLVED_STATUSES.has(g.status)).length;
    const active = total - resolved;
    const critical = allRows.filter(isCritical).length;
    const review = allRows.filter((g) => g.status === "Pending Human Review").length;
    const unassigned = allRows.filter(
      (g) => !g.assigned_to_label || g.assigned_to_label.toLowerCase().includes("queue")
    ).length;
    const reopened = allRows.filter((g) => g.status === "Reopened").length;

    const byStatus: Record<string, number> = { "": total };
    allRows.forEach((g) => {
      byStatus[g.status] = (byStatus[g.status] || 0) + 1;
    });

    return { total, active, resolved, critical, review, unassigned, reopened, byStatus };
  }, [allRows, nowMs]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    allRows.forEach((g) => {
      if (g.created_at && g.created_at.length >= 7) set.add(g.created_at.slice(0, 7));
    });
    return Array.from(set).sort().reverse();
  }, [allRows]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const rows = allRows.filter((g) => {
      const overdue = !RESOLVED_STATUSES.has(g.status) && new Date(g.due_at).getTime() < nowMs;
      const isCrit =
        !RESOLVED_STATUSES.has(g.status) &&
        (g.priority === "CRITICAL" || g.priority === "HIGH" || overdue);
      const isUnassigned =
        !g.assigned_to_label || g.assigned_to_label.toLowerCase().includes("queue");

      if (attention === "critical" && !isCrit) return false;
      if (attention === "review" && g.status !== "Pending Human Review") return false;
      if (attention === "unassigned" && !isUnassigned) return false;
      if (attention === "reopened" && g.status !== "Reopened") return false;

      if (statusFilter && g.status !== statusFilter) return false;
      if (talukaFilter && g.broad_location_taluka !== talukaFilter) return false;
      if (deptFilter && g.department_id !== deptFilter) return false;
      if (priorityFilter && g.priority !== priorityFilter) return false;
      if (assignFilter === "assigned" && isUnassigned) return false;
      if (assignFilter === "unassigned" && !isUnassigned) return false;
      if (slaFilter === "overdue" && !overdue) return false;
      if (slaFilter === "ontrack" && (overdue || RESOLVED_STATUSES.has(g.status))) return false;
      if (sensitiveOnly && !(g.sensitive || g.identity_hiding)) return false;
      if (monthFilter && !(g.created_at || "").startsWith(monthFilter)) return false;

      if (q) {
        const dName = (deptNameMap.get(g.department_id) || "").toLowerCase();
        const hit =
          g.tracking_code.toLowerCase().includes(q) ||
          (g.ai_summary || "").toLowerCase().includes(q) ||
          (g.citizen_display_name || "").toLowerCase().includes(q) ||
          (g.broad_location_taluka || "").toLowerCase().includes(q) ||
          g.department_id.toLowerCase().includes(q) ||
          dName.includes(q);
        if (!hit) return false;
      }
      return true;
    });

    return [...rows].sort((a, b) => {
      if (sortBy === "newest") {
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      if (sortBy === "oldest") {
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      }
      if (sortBy === "priority") {
        return (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
      }
      if (sortBy === "sla") {
        return new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
      }
      // Default urgent sort: Critical/Overdue -> High Priority -> In Review -> Newest
      const score = (g: GrievanceSummaryItem) => {
        if (RESOLVED_STATUSES.has(g.status)) return 0;
        const ov = new Date(g.due_at).getTime() < nowMs;
        if (g.priority === "CRITICAL" || ov) return 4;
        if (g.priority === "HIGH") return 3;
        if (g.status === "Pending Human Review" || g.status === "Reopened") return 2;
        return 1;
      };
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [
    allRows,
    attention,
    statusFilter,
    talukaFilter,
    deptFilter,
    priorityFilter,
    assignFilter,
    slaFilter,
    sensitiveOnly,
    monthFilter,
    searchQuery,
    sortBy,
    deptNameMap,
    nowMs,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Subtle count of other tickets from the same citizen in the same taluka
  // (replaces the confusing file-tree folder grouping with a clean pill indicator)
  const relatedCountByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of allRows) {
      const key = `${(g.citizen_display_name || "").trim().toLowerCase()}::${(g.broad_location_taluka || "").trim().toLowerCase()}`;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [allRows]);

  const hasFilters = Boolean(
    attention ||
      statusFilter ||
      talukaFilter ||
      deptFilter ||
      priorityFilter ||
      assignFilter ||
      slaFilter ||
      monthFilter ||
      sensitiveOnly ||
      searchQuery
  );

  const clearFilters = () => {
    setAttention("");
    setStatusFilter("");
    setTalukaFilter("");
    setDeptFilter("");
    setPriorityFilter("");
    setAssignFilter("");
    setSlaFilter("");
    setMonthFilter("");
    setSensitiveOnly(false);
    setSearchQuery("");
    setPage(1);
  };

  const dbTotal = analyticsQ.data?.total_grievances;

  return (
    <AdminShell
      requiredRoles={["OFFICER", "ADMIN", "DEPARTMENT"]}
      title="All Complaints"
      headerActions={
        <div className="flex items-center gap-2">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              setSensitiveOnly((p) => !p);
              setPage(1);
            }}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              sensitiveOnly
                ? "border-rose-300 bg-rose-50 text-rose-800"
                : "border-[#e2e8f0] bg-white text-[#374151] hover:border-[#5a8bd6]"
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Sensitive Only
          </button>
          {hasFilters && (
            <button
              suppressHydrationWarning
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-3 py-1.5 text-xs font-medium text-[#5f6773] hover:border-[#5a8bd6]"
            >
              <RotateCcw className="h-3 w-3" />
              Clear
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4 pb-6">
        {/* 1. Compact Operational Summary Cards (clickable filters) */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: "Total Complaints",
              value: dbTotal ?? counts.total,
              sub: dbTotal && dbTotal > counts.total ? `Showing latest ${counts.total}` : "All records",
              onClick: () => {
                setAttention("");
                setStatusFilter("");
                setPage(1);
              },
              active: !attention && !statusFilter,
              accent: "text-[#14161a]",
            },
            {
              label: "Active Complaints",
              value: counts.active,
              sub: "In loaded queue",
              onClick: () => {
                setAttention("");
                setStatusFilter("In Progress");
                setPage(1);
              },
              active: statusFilter === "In Progress",
              accent: "text-[#5a8bd6]",
            },
            {
              label: "Resolved Complaints",
              value: counts.resolved,
              sub: "Closed or resolved",
              onClick: () => {
                setAttention("");
                setStatusFilter("Resolved");
                setPage(1);
              },
              active: statusFilter === "Resolved",
              accent: "text-emerald-700",
            },
            {
              label: "Critical / Overdue",
              value: counts.critical,
              sub: "Immediate attention",
              onClick: () => {
                setAttention(attention === "critical" ? "" : "critical");
                setStatusFilter("");
                setPage(1);
              },
              active: attention === "critical",
              accent: "text-rose-700",
            },
          ].map((c) => (
            <button
              key={c.label}
              suppressHydrationWarning
              type="button"
              onClick={c.onClick}
              className={`rounded-2xl border bg-white p-4 text-left shadow-xs transition ${
                c.active
                  ? "border-[#5a8bd6] ring-2 ring-[#5a8bd6]/15"
                  : "border-[#edf1f7] hover:border-[#cfc6b7]"
              }`}
            >
              <p className="text-[11px] font-medium text-[#6e7682]">{c.label}</p>
              <p className={`mt-1 font-mono text-2xl font-bold ${c.accent}`}>{c.value}</p>
              <p className="mt-0.5 text-[10px] text-[#8b93a1]">{c.sub}</p>
            </button>
          ))}
        </div>

        {/* 2. Compact Needs Attention Strip (replaces giant 6-card wall!) */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#edf1f7] bg-[#f7f9fc] px-4 py-2.5">
          <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-[#6e7682]">
            Needs Attention
          </span>
          {([
            { id: "critical", label: "Critical / Overdue", count: counts.critical, Icon: AlertTriangle, tone: "text-rose-700" },
            { id: "review", label: "Pending Human Review", count: counts.review, Icon: Clock, tone: "text-[#4273be]" },
            { id: "unassigned", label: "Unassigned", count: counts.unassigned, Icon: UserX, tone: "text-slate-700" },
            { id: "reopened", label: "Reopened", count: counts.reopened, Icon: RotateCcw, tone: "text-amber-800" },
          ] as const).map(({ id, label, count, Icon, tone }) => {
            const act = attention === id;
            return (
              <button
                key={id}
                suppressHydrationWarning
                type="button"
                onClick={() => {
                  setAttention(act ? "" : id);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  act
                    ? "border-[#121316] bg-[#121316] text-white"
                    : "border-[#e0d8c8] bg-white text-[#1f2937] hover:border-[#5a8bd6]"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${act ? "text-[#8fb3e8]" : tone}`} />
                {label}
                <span className={`font-mono text-[11px] ${act ? "text-white/80" : "text-[#6e7682]"}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* 3. Search & Advanced Filter Toolbar */}
        <div className="space-y-2.5 rounded-2xl border border-[#edf1f7] bg-white p-3.5 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8c857a]" />
              <input
                suppressHydrationWarning
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search ID, description, area, department..."
                className="w-full rounded-full border border-[#e2e8f0] bg-[#f7f9fc] py-1.5 pl-9 pr-4 text-xs text-[#14161a] placeholder:text-[#8c857a] focus:border-[#5a8bd6] focus:bg-white focus:outline-none"
              />
            </div>

            <select
              suppressHydrationWarning
              value={talukaFilter}
              onChange={(e) => {
                setTalukaFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-full border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-1.5 text-xs font-medium text-[#1f2937]"
            >
              <option value="">All Talukas</option>
              {talukas.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>

            <select
              suppressHydrationWarning
              value={deptFilter}
              onChange={(e) => {
                setDeptFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-full border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-1.5 text-xs font-medium text-[#1f2937]"
            >
              <option value="">All Departments</option>
              {(deptsQ.data || []).map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.department_name}
                </option>
              ))}
            </select>

            <select
              suppressHydrationWarning
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-full border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-1.5 text-xs font-medium text-[#1f2937]"
            >
              <option value="">All Priority</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>

            <select
              suppressHydrationWarning
              value={monthFilter}
              onChange={(e) => {
                setMonthFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-full border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-1.5 text-xs font-medium text-[#1f2937]"
            >
              <option value="">All Months</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {new Date(`${m}-01`).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}
                </option>
              ))}
            </select>

            <select
              suppressHydrationWarning
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMode)}
              className="rounded-full border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1f2937]"
            >
              <option value="newest">Most Recent</option>
              <option value="urgent">Urgent First</option>
              <option value="priority">Highest Priority</option>
              <option value="sla">Due Soonest</option>
              <option value="oldest">Oldest First</option>
            </select>
          </div>

          {/* 4. Status Navigation with Live Counts */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eef2f7] pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {STATUS_TABS.map((tab) => {
                const act = statusFilter === tab.key;
                const cnt = counts.byStatus[tab.key] || 0;
                return (
                  <button
                    key={tab.label}
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      setStatusFilter(tab.key);
                      setPage(1);
                    }}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      act
                        ? "bg-[#121316] text-white"
                        : "bg-[#f4f6f9] text-[#5f6773] hover:bg-[#edf1f7]"
                    }`}
                  >
                    {tab.label}{" "}
                    <span className={`font-mono text-[10px] ${act ? "text-white/75" : "text-[#8b93a1]"}`}>
                      {cnt}
                    </span>
                  </button>
                );
              })}
            </div>
            <span className="font-mono text-[11px] text-[#6e7682]">
              {filtered.length} matching
            </span>
          </div>
        </div>

        {/* 5. Main Complaint Table (compact fit — Status & Open visible without scrolling) */}
        <div className="overflow-hidden rounded-2xl border border-[#edf1f7] bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full table-auto border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#edf1f7] bg-[#f7f9fc] text-[10px] font-bold uppercase tracking-wider text-[#6e7682]">
                  <th className="px-2.5 py-2.5">Ticket</th>
                  <th className="px-2.5 py-2.5">Issue</th>
                  <th className="px-2.5 py-2.5">Area</th>
                  <th className="px-2.5 py-2.5">Department</th>
                  <th className="px-2.5 py-2.5">Priority</th>
                  <th className="px-2.5 py-2.5">Due</th>
                  <th className="px-2.5 py-2.5">Status</th>
                  <th className="px-2.5 py-2.5 text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2ece2]">
                {listQ.isLoading && (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-[#6e7682]">
                      Loading complaints…
                    </td>
                  </tr>
                )}
                {listQ.isError && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center">
                      <p className="font-semibold text-rose-800">Could not load complaints</p>
                      <p className="mt-1 text-[11px] text-rose-700">{listQ.error.message}</p>
                      <button
                        suppressHydrationWarning
                        type="button"
                        onClick={() => listQ.refetch()}
                        className="mt-3 rounded-full bg-[#121316] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#5a8bd6]"
                      >
                        Retry
                      </button>
                    </td>
                  </tr>
                )}
                {!listQ.isLoading && !listQ.isError && pageRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-[#6e7682]">
                      No complaints match your current filters.
                    </td>
                  </tr>
                )}
                {!listQ.isLoading && !listQ.isError && pageRows.length > 0 && pageRows.map((g) => {
                  const sla = formatSlaLabel(g.due_at, g.status, nowMs);
                  const isNew =
                    !RESOLVED_STATUSES.has(g.status) &&
                    !seenIds.has(g.id) &&
                    nowMs - new Date(g.created_at).getTime() < 24 * 3_600_000;
                  const deptShort = (deptNameMap.get(g.department_id) || g.department_id).replace(
                    /\s*Department\s*$/i,
                    ""
                  );
                  const citizenKey = `${(g.citizen_display_name || "").trim().toLowerCase()}::${(g.broad_location_taluka || "").trim().toLowerCase()}`;
                  const relatedCount = Math.max(0, (relatedCountByKey.get(citizenKey) || 1) - 1);

                  const openTicket = () => {
                    markTicketSeen(g.id);
                    setSelectedId(g.id);
                    setOverrideDept(g.department_id);
                    setDrawerMsg(null);
                    setDrawerErr(null);
                  };

                  const prefetchTicket = () => {
                    qc.prefetchQuery({
                      queryKey: ["complaint-drawer-detail", g.id],
                      queryFn: () => api.getGrievance(g.id),
                      staleTime: 60_000,
                    });
                  };

                  return (
                    <tr
                      key={g.id}
                      onMouseEnter={prefetchTicket}
                      onClick={openTicket}
                      className="cursor-pointer transition hover:bg-[#fdf9f4]"
                    >
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-[#14161a]">
                            {g.tracking_code}
                          </span>
                          {isNew && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-800">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              NEW
                            </span>
                          )}
                          {(g.sensitive || g.identity_hiding) && (
                            <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
                          )}
                        </div>
                      </td>
                      <td className="max-w-[240px] px-2.5 py-2.5">
                        <p
                          className="truncate font-semibold text-[#14161a]"
                          title={categoryMap.get(g.category_id)?.subcategory || g.ai_summary || g.category_id}
                        >
                          {categoryMap.get(g.category_id)?.subcategory ||
                            (g.ai_summary && !g.ai_summary.startsWith("A citizen has reported")
                              ? g.ai_summary
                              : g.category_id)}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 truncate text-[10px] text-[#6e7682]">
                          <span className="inline-flex items-center gap-1 truncate">
                            <User className="h-2.5 w-2.5 shrink-0" />
                            {g.citizen_display_name || "Citizen"}
                          </span>
                          {relatedCount > 0 && (
                            <span className="shrink-0 rounded-full bg-[#eef2f7] px-1.5 py-px font-medium text-[#5f6773]">
                              +{relatedCount} related
                            </span>
                          )}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-[#5f6773]">
                        {g.broad_location_taluka}
                      </td>
                      <td
                        className="max-w-[130px] truncate px-2.5 py-2.5 text-[#374151]"
                        title={deptNameMap.get(g.department_id) || g.department_id}
                      >
                        {deptShort}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <PriorityBadge priority={g.priority} />
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${sla.cls}`}>
                          {sla.text}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5">
                        <StatusBadge status={g.status} />
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right">
                        <button
                          suppressHydrationWarning
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openTicket();
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#121316] hover:border-[#5a8bd6] hover:text-[#5a8bd6]"
                        >
                          Open <ArrowRight className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-[#edf1f7] bg-[#f7f9fc] px-4 py-2.5 text-xs text-[#5f6773]">
              <span>
                Page <strong>{safePage}</strong> of <strong>{totalPages}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-3 py-1 font-semibold disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-3 py-1 font-semibold disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 6. Right-Side Complaint Detail Drawer */}
      {selectedId && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
          onClick={() => setSelectedId(null)}
        >
          <aside
            className="flex h-full w-full max-w-[460px] flex-col overflow-hidden bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#edf1f7] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#6e7682]">
                  Complaint Details
                </p>
                <h2 className="mt-0.5 truncate font-mono text-base font-bold text-[#14161a]">
                  {detailQ.data?.grievance.tracking_code || selectedRow?.tracking_code || "Loading…"}
                </h2>
              </div>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded-lg p-1.5 text-[#6e7682] hover:bg-[#f4f6f9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              {!detailQ.data && !selectedRow && detailQ.isLoading && (
                <div className="space-y-3">
                  <div className="h-20 animate-pulse rounded-xl bg-[#f4f6f9]" />
                  <div className="h-28 animate-pulse rounded-xl bg-[#f4f6f9]" />
                </div>
              )}

              {(detailQ.data?.grievance || selectedRow) && (() => {
                const d = detailQ.data;
                const g = d?.grievance || selectedRow!;
                const catInfo = categoryMap.get(g.category_id);
                const deptFullName = deptNameMap.get(g.department_id) || g.department_id;
                return (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={g.status} />
                      <PriorityBadge priority={g.priority} />
                      <PolicyGateBadge sensitive={g.sensitive} identityHiding={g.identity_hiding} />
                    </div>

                    {drawerMsg && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 font-medium text-emerald-800">
                        {drawerMsg}
                      </div>
                    )}
                    {drawerErr && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
                        {drawerErr}
                      </div>
                    )}

                    {/* AI Case Summary Card — Instant title/category + rich 3-4 line brief, raw message via toggle */}
                    <AiCaseSummaryCard
                      grievanceId={g.id}
                      title={catInfo?.subcategory || g.category_id}
                      categoryLabel={catInfo?.category || null}
                      departmentLabel={deptFullName}
                      initialSummary={g.ai_summary}
                      normalizedTextEn={d?.normalized_text_en}
                      complaintText={d?.complaint_text}
                      reviewReason={formatReviewReason(g.policy_gate_reason)}
                      submittedDateLabel={new Date(d?.submission_date || g.created_at).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    />

                    {/* Reporter, Location & Assignment */}
                    <section className="grid grid-cols-2 gap-3 rounded-xl border border-[#edf1f7] p-4">
                      <div className="col-span-2 flex items-center justify-between gap-2 border-b border-[#eef2f7] pb-2.5">
                        <div>
                          <p className="text-[10px] text-[#6e7682]">Reported By</p>
                          <p className="mt-0.5 font-semibold text-[#14161a]">
                            {g.citizen_display_name || "Citizen"}
                          </p>
                        </div>
                        {g.identity_hiding && (
                          <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                            Protected
                          </span>
                        )}
                      </div>
                      <div>
                        <p className="text-[10px] text-[#6e7682]">Area / Taluka</p>
                        <p className="mt-0.5 font-semibold text-[#14161a]">{g.broad_location_taluka}</p>
                        {g.broad_location_locality && g.broad_location_locality !== "Protected Locality" && (
                          <p className="text-[11px] text-[#6e7682]">{g.broad_location_locality}</p>
                        )}
                      </div>
                      <div>
                        <p className="text-[10px] text-[#6e7682]">Department</p>
                        <p className="mt-0.5 font-semibold text-[#14161a]">
                          {deptFullName}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#6e7682]">Assigned To</p>
                        <p className="mt-0.5 font-semibold text-[#14161a]">
                          {g.assigned_to_label || "Unassigned queue"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#6e7682]">Due Date</p>
                        <p className="mt-0.5 font-mono font-semibold text-[#14161a]">
                          {new Date(g.due_at).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })}
                        </p>
                      </div>
                    </section>

                    {d && d.attachments && d.attachments.length > 0 && (
                      <AttachmentGallery attachments={d.attachments} />
                    )}

                    {/* Duplicate / Repeated Issue Indicators */}
                    {d && d.duplicate_candidates.length > 0 && (
                      <section className="rounded-xl border border-[#e3c7b5] bg-[#fdf3ec] p-3.5">
                        <p className="font-bold text-[#9a3f15]">
                          {d.duplicate_candidates.length} possible similar complaint(s) nearby
                        </p>
                        <div className="mt-2 space-y-1.5">
                          {d.duplicate_candidates.slice(0, 3).map((dup) => (
                            <Link
                              key={dup.grievance_id}
                              href={`/officer/grievances/${dup.grievance_id}`}
                              className="flex justify-between rounded-lg bg-white px-2.5 py-1.5 text-[11px] hover:border-[#5a8bd6]"
                            >
                              <span className="font-mono font-bold">{dup.tracking_code}</span>
                              <span className="text-[#4273be]">
                                {Math.round(dup.similarity_score * 100)}% match
                              </span>
                            </Link>
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Admin Management Actions */}
                    {isAdmin && (
                      <section className="space-y-2.5 rounded-xl border border-[#e3dcd0] bg-[#f7f9fc] p-4">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#6e7682]">
                          {d?.pending_approval ? "Human Review Action" : "Reassign Department"}
                        </p>
                        <select
                          suppressHydrationWarning
                          value={overrideDept}
                          onChange={(e) => setOverrideDept(e.target.value)}
                          className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-xs"
                        >
                          {(deptsQ.data || []).map((dept) => (
                            <option key={dept.department_id} value={dept.department_id}>
                              {dept.department_name}
                            </option>
                          ))}
                        </select>
                        <input
                          suppressHydrationWarning
                          value={reassignReason}
                          onChange={(e) => setReassignReason(e.target.value)}
                          placeholder="Reason / note for audit trail..."
                          className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-xs"
                        />
                        {d?.pending_approval ? (
                          <div className="flex flex-wrap gap-2">
                            <button
                              suppressHydrationWarning
                              type="button"
                              disabled={decideMut.isPending}
                              onClick={() =>
                                decideMut.mutate({ approvalId: d.pending_approval!.id, decision: "APPROVE" })
                              }
                              className="rounded-full bg-[#121316] px-4 py-1.5 font-semibold text-white hover:bg-[#5a8bd6]"
                            >
                              Approve
                            </button>
                            <button
                              suppressHydrationWarning
                              type="button"
                              disabled={decideMut.isPending || !overrideDept}
                              onClick={() =>
                                decideMut.mutate({ approvalId: d.pending_approval!.id, decision: "REASSIGN" })
                              }
                              className="rounded-full border border-[#e2e8f0] bg-white px-4 py-1.5 font-semibold text-[#1f2937]"
                            >
                              Reassign
                            </button>
                          </div>
                        ) : (
                          <button
                            suppressHydrationWarning
                            type="button"
                            disabled={reassignMut.isPending || overrideDept === g.department_id}
                            onClick={() => reassignMut.mutate()}
                            className="rounded-full bg-[#121316] px-4 py-1.5 font-semibold text-white hover:bg-[#5a8bd6] disabled:opacity-40"
                          >
                            Update Department
                          </button>
                        )}
                      </section>
                    )}

                    {/* Clean Activity History */}
                    <section className="space-y-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#6e7682]">
                        Activity History
                      </p>
                      {!d && detailQ.isLoading && (
                        <div className="h-14 animate-pulse rounded-lg bg-[#f4f6f9]" />
                      )}
                      {d && d.audit_logs.map((a) => (
                        <div key={a.id} className="rounded-lg border border-[#edf1f7] bg-white p-2.5">
                          <div className="flex items-center justify-between gap-2 font-semibold text-[#14161a]">
                            <span>{formatTimelineTitle(a.action_type)}</span>
                            <span className="text-[10px] font-medium text-[#6e7682]">
                              {formatTimelineActor(a.actor)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-[#5f6773]">
                            {formatReasoningSummary(a.reasoning_summary)}
                          </p>
                        </div>
                      ))}
                    </section>

                    {/* Cross-Module Links */}
                    <section className="grid grid-cols-2 gap-2 pt-1">
                      <Link
                        href={`/admin/graph?q=${encodeURIComponent(g.tracking_code)}`}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 font-semibold text-[#1f2937] hover:border-[#5a8bd6]"
                      >
                        <GitBranch className="h-3.5 w-3.5 text-[#5a8bd6]" />
                        Incident Graph
                      </Link>
                      <Link
                        href={`/admin/departments/${encodeURIComponent(g.department_id)}`}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 font-semibold text-[#1f2937] hover:border-[#5a8bd6]"
                      >
                        <Building2 className="h-3.5 w-3.5 text-[#5a8bd6]" />
                        Department
                      </Link>
                    </section>
                  </>
                );
              })()}
            </div>

            {selectedId && (
              <div className="border-t border-[#edf1f7] p-4">
                <Link
                  href={`/officer/grievances/${selectedId}`}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#121316] py-2.5 text-xs font-semibold text-white transition hover:bg-[#5a8bd6]"
                >
                  Open Full Case Page <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            )}
          </aside>
        </div>
      )}
    </AdminShell>
  );
}

export default function OfficerQueuePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-[#f4f6f9] text-sm text-[#6e7682]">
          Loading complaints…
        </div>
      }
    >
      <AllComplaintsContent />
    </Suspense>
  );
}
