"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ArrowUpDown, Calendar, Clock, Search, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";

function formatShortDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
}

const STATUS_PILLS = [
  { key: "", label: "All" },
  { key: "Pending Human Review", label: "In Review" },
  { key: "In Progress", label: "In Progress" },
  { key: "Reopened", label: "Reopened" },
  { key: "Resolved", label: "Resolved" },
  { key: "Closed", label: "Closed" },
];

export default function OfficerQueuePage() {
  const [statusFilter, setStatusFilter] = useState("");
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");

  const params = new URLSearchParams();
  if (statusFilter) params.set("status", statusFilter);
  if (sensitiveOnly) params.set("sensitive", "true");

  const queueQ = useQuery({
    queryKey: ["officer-queue", statusFilter, sensitiveOnly],
    queryFn: () => api.listGrievances(params),
  });
  const pendingQ = useQuery({
    queryKey: ["pending-approvals"],
    queryFn: api.listPendingApprovals,
  });

  const filteredQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = (queueQ.data || []).filter((g) => {
      if (!q) return true;
      return (
        g.tracking_code.toLowerCase().includes(q) ||
        (g.ai_summary || "").toLowerCase().includes(q) ||
        g.broad_location_taluka.toLowerCase().includes(q) ||
        g.department_id.toLowerCase().includes(q) ||
        g.citizen_display_name.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const ta = new Date(a.created_at).getTime() || 0;
      const tb = new Date(b.created_at).getTime() || 0;
      return sortOrder === "newest" ? tb - ta : ta - tb;
    });
  }, [queueQ.data, searchQuery, sortOrder]);

  return (
    <AdminShell
      requiredRoles={["OFFICER", "ADMIN", "DEPARTMENT"]}
      title="All Complaints Workbench"
      subtitle="Review policy-gated HITL approvals, inspect citizen evidence, and manage SLA deadlines"
      headerActions={
        <div className="flex items-center gap-2">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setSensitiveOnly((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-[10px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
              sensitiveOnly
                ? "border-rose-300 bg-rose-50 text-rose-800"
                : "border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] hover:border-[#cf6d39]"
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Sensitive Only
          </button>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setSortOrder((p) => (p === "newest" ? "oldest" : "newest"))}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3 py-1.5 text-xs font-semibold text-[#292524] hover:border-[#cf6d39]"
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
            {sortOrder === "newest" ? "Newest" : "Oldest"}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Pending Human-in-the-Loop Strip */}
        {pendingQ.data && pendingQ.data.length > 0 && (
          <section className="rounded-[16px] border border-[#e3c7b5] bg-[#f7ece4] p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#3b2113]">
                Pending Human-in-the-Loop Approvals ({pendingQ.data.length})
              </h2>
              <span className="rounded-[6px] bg-[#cf6d39]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#9a3f15]">
                Action Required
              </span>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {pendingQ.data.map((a) => (
                <Link
                  key={a.id}
                  href={`/officer/grievances/${a.grievance_id}`}
                  className="group rounded-[12px] border border-[#e3d3c6] bg-[#faf8f4] p-3.5 transition-all hover:border-[#cf6d39]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-[#161614]">
                      {a.tracking_code}
                    </span>
                    <PolicyGateBadge sensitive={a.sensitive} identityHiding={a.identity_hiding} />
                  </div>
                  <p className="mt-1 font-mono text-[11px] font-medium text-[#b95c2b]">
                    {a.reason_code}
                  </p>
                  <p className="mt-1 line-clamp-2 text-xs text-[#44403c]">
                    {a.ai_summary || "Requires officer review"}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Search & Status Filter Chips */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8c857a]" />
            <input
              suppressHydrationWarning
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticket ID, summary, taluka, department..."
              className="w-full rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] py-2 pl-9 pr-3 text-xs text-[#161614] placeholder:text-[#8c857a] focus:border-[#cf6d39] focus:outline-none"
            />
          </div>
          {STATUS_PILLS.map((pill) => (
            <button
              suppressHydrationWarning
              key={pill.label}
              type="button"
              onClick={() => setStatusFilter(pill.key)}
              className={`rounded-[10px] border px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                statusFilter === pill.key
                  ? "border-[#23211e] bg-[#23211e] text-white"
                  : "border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] hover:border-[#cf6d39]"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {/* Complaint Cards List */}
        {queueQ.isLoading && (
          <div className="space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4]"
              />
            ))}
          </div>
        )}

        {!queueQ.isLoading && filteredQueue.length === 0 && (
          <div className="rounded-[14px] border border-dashed border-[#d6cfc2] bg-[#faf8f4] p-12 text-center text-xs text-[#78716c]">
            No complaints match your current filters.
          </div>
        )}

        <div className="space-y-2.5">
          {filteredQueue.map((g) => (
            <Link
              key={g.id}
              href={`/officer/grievances/${g.id}`}
              className="group block rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4 transition-all hover:border-[#cf6d39]/70"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#161614]">
                      {g.tracking_code}
                    </span>
                    <span className="rounded-[6px] bg-[#ede8de] px-2 py-0.5 font-mono text-[10px] font-medium text-[#57534e]">
                      {g.department_id} · {g.category_id}
                    </span>
                    <PriorityBadge priority={g.priority} />
                    <PolicyGateBadge sensitive={g.sensitive} identityHiding={g.identity_hiding} />
                  </div>

                  <p className="line-clamp-2 text-sm font-medium text-[#1c1917]">
                    {g.ai_summary || "Historical / standard grievance"}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-[#78716c]">
                    <span>{g.broad_location_taluka}</span>
                    <span>{g.citizen_display_name}</span>
                    <span>
                      {g.ai_confidence !== null
                        ? `Conf: ${Math.round(g.ai_confidence * 100)}%`
                        : "Seeded"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {formatShortDateTime(g.created_at)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      SLA: {new Date(g.due_at).toLocaleDateString("en-IN")}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-2">
                  <StatusBadge status={g.status} />
                  <span className="inline-flex items-center gap-1 rounded-[8px] bg-[#23211e] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors group-hover:bg-[#cf6d39]">
                    Inspect <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </AdminShell>
  );
}
