"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";

export default function OfficerQueuePage() {
  const [statusFilter, setStatusFilter] = useState("");
  const [sensitiveOnly, setSensitiveOnly] = useState(false);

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

  return (
    <AppShell requiredRoles={["OFFICER", "ADMIN"]}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Department Officer Workbench</h1>
          <p className="text-sm text-slate-600">
            Review policy-gated HITL approvals, retrieved RAG precedents, and SLA deadlines.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All Statuses</option>
            <option value="Pending Human Review">Pending Human Review</option>
            <option value="In Progress">In Progress</option>
            <option value="Reopened">Reopened</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </select>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm">
            <input
              type="checkbox"
              checked={sensitiveOnly}
              onChange={(e) => setSensitiveOnly(e.target.checked)}
            />
            Sensitive Only
          </label>
        </div>
      </div>

      {pendingQ.data && pendingQ.data.length > 0 && (
        <section className="mt-6 rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <h2 className="text-sm font-bold text-amber-950">
            Pending Human-in-the-Loop Approvals ({pendingQ.data.length})
          </h2>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {pendingQ.data.map((a) => (
              <Link
                key={a.id}
                href={`/officer/grievances/${a.grievance_id}`}
                className="rounded-xl border border-amber-200 bg-white p-3.5 transition hover:border-amber-500"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900">{a.tracking_code}</span>
                  <PolicyGateBadge sensitive={a.sensitive} identityHiding={a.identity_hiding} />
                </div>
                <p className="mt-1 text-xs font-medium text-amber-900">{a.reason_code}</p>
                <p className="mt-1 text-xs text-slate-600">{a.ai_summary || "Requires officer review"}</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Tracking</th>
                <th className="px-4 py-3">AI Summary & Policy</th>
                <th className="px-4 py-3">Taluka / Reporter</th>
                <th className="px-4 py-3">Priority & Conf</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {queueQ.isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    Loading queue...
                  </td>
                </tr>
              )}
              {queueQ.data && queueQ.data.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No grievances match the selected filters.
                  </td>
                </tr>
              )}
              {queueQ.data?.map((g) => (
                <tr key={g.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-slate-900">
                    {g.tracking_code}
                    <div className="font-sans font-normal text-slate-500">
                      {g.department_id} · {g.category_id}
                    </div>
                  </td>
                  <td className="max-w-md px-4 py-3">
                    <p className="line-clamp-2 text-xs font-medium text-slate-900">
                      {g.ai_summary || "Historical / standard grievance"}
                    </p>
                    <div className="mt-1">
                      <PolicyGateBadge sensitive={g.sensitive} identityHiding={g.identity_hiding} />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">
                    <div>{g.broad_location_taluka}</div>
                    <div className="text-slate-500">{g.citizen_display_name}</div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs">
                    <PriorityBadge priority={g.priority} />
                    <div className="mt-1 text-slate-500">
                      {g.ai_confidence !== null ? `Conf: ${(g.ai_confidence * 100).toFixed(0)}%` : "Seeded"}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <StatusBadge status={g.status} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <Link
                      href={`/officer/grievances/${g.id}`}
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}
