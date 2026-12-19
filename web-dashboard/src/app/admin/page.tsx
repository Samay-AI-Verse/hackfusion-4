"use client";

import React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";

export default function AdminOverviewPage() {
  const qc = useQueryClient();
  const overviewQ = useQuery({ queryKey: ["admin-overview"], queryFn: api.getAnalytics });
  const alertsQ = useQuery({ queryKey: ["sla-alerts"], queryFn: api.listSlaAlerts });

  const scanMut = useMutation({
    mutationFn: api.triggerSlaScan,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sla-alerts"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
  });

  const o = overviewQ.data;

  return (
    <AppShell requiredRoles={["ADMIN"]}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">District Governance & SLA Radar</h1>
          <p className="text-sm text-slate-600">
            Live metrics aggregated directly from PostgreSQL (seeded history + live grievances).
          </p>
        </div>
        <button
          disabled={scanMut.isPending}
          onClick={() => scanMut.mutate()}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${scanMut.isPending ? "animate-spin" : ""}`} />
          Run Proactive SLA Scan
        </button>
      </div>

      {o && (
        <>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Total Grievances (DB)</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{o.total_grievances}</p>
              <p className="mt-1 text-xs text-slate-500">{o.live_grievances} live · {o.open_grievances} open</p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-xs font-medium text-amber-800">Pending HITL Approvals</p>
              <p className="mt-1 text-2xl font-bold text-amber-950">{o.pending_hitl_approvals}</p>
              <p className="mt-1 text-xs text-amber-800">Policy-gated human queue</p>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
              <p className="text-xs font-medium text-rose-800">Active SLA Alerts</p>
              <p className="mt-1 text-2xl font-bold text-rose-950">{o.sla_alerts_active}</p>
              <p className="mt-1 text-xs text-rose-800">Breaches & recurrence hotspots</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Sensitive Cases Protected</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{o.sensitive_cases_total}</p>
              <p className="mt-1 text-xs text-slate-500">0 auto-closed</p>
            </div>
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">Department Workload</h2>
              <div className="mt-3 max-h-80 overflow-y-auto">
                <table className="min-w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2">Department</th>
                      <th className="py-2">Open</th>
                      <th className="py-2">Sensitive</th>
                      <th className="py-2">Overdue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {o.department_workload.map((d) => (
                      <tr key={d.department_id}>
                        <td className="py-2 font-medium text-slate-800">
                          {d.department_id} · {d.department_name}
                        </td>
                        <td className="py-2">{d.open_count}</td>
                        <td className="py-2 text-rose-700">{d.sensitive_count}</td>
                        <td className="py-2 font-semibold text-amber-800">{d.sla_breached_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-900">Proactive SLA & Hotspot Alerts</h2>
              <div className="mt-3 max-h-80 space-y-2.5 overflow-y-auto">
                {alertsQ.data && alertsQ.data.length === 0 && (
                  <p className="text-xs text-slate-500">No active alerts. Click &quot;Run Proactive SLA Scan&quot;.</p>
                )}
                {alertsQ.data?.map((a) => (
                  <Link
                    key={a.id}
                    href={`/officer/grievances/${a.grievance_id}`}
                    className="block rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs hover:border-rose-400"
                  >
                    <div className="flex items-center justify-between font-semibold text-rose-950">
                      <span>
                        {a.tracking_code} · {a.alert_type}
                      </span>
                      <span>Risk {(a.risk_score * 100).toFixed(0)}%</span>
                    </div>
                    <p className="mt-1 text-rose-900">{a.recommended_action}</p>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
