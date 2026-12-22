"use client";

import React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Network, RefreshCw, ShieldCheck, TrendingUp } from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { IncidentGraph } from "@/components/IncidentGraph";

export default function AdminOverviewPage() {
  const qc = useQueryClient();
  const overviewQ = useQuery({ queryKey: ["admin-overview"], queryFn: api.getAnalytics });
  const alertsQ = useQuery({ queryKey: ["sla-alerts"], queryFn: api.listSlaAlerts });
  const grievancesQ = useQuery({
    queryKey: ["admin-graph-grievances"],
    queryFn: () => api.listGrievances(),
  });

  const scanMut = useMutation({
    mutationFn: api.triggerSlaScan,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sla-alerts"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
  });

  const o = overviewQ.data;
  const maxWorkload = Math.max(
    1,
    ...(o?.department_workload.map((d) => d.open_count + d.sla_breached_count) || [1])
  );
  const maxTaluka = Math.max(1, ...(o?.taluka_hotspots.map((t) => t.total_count) || [1]));

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="District Governance & SLA Radar"
      subtitle="Incident Intelligence Graph, Resolution Trust Loop, and Predictive Governance Engine"
      headerActions={
        <button
          suppressHydrationWarning
          type="button"
          disabled={scanMut.isPending}
          onClick={() => scanMut.mutate()}
          className="inline-flex items-center gap-2 rounded-[10px] bg-[#23211e] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#cf6d39] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanMut.isPending ? "animate-spin" : ""}`} />
          Run Proactive SLA Scan
        </button>
      }
    >
      <div className="space-y-5">
        {/* 3 Signature Innovations Strip */}
        <div className="grid gap-3 md:grid-cols-3">
          <Link
            href="/admin/graph"
            className="group rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4 transition-all hover:border-[#cf6d39]/70"
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase text-[#cf6d39]">
                <Network className="h-3.5 w-3.5" /> 01 · Signature
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#a8a29e] transition-transform group-hover:translate-x-0.5 group-hover:text-[#cf6d39]" />
            </div>
            <p className="mt-2 text-sm font-bold text-[#161614]">Incident Intelligence Graph</p>
            <p className="mt-0.5 text-xs text-[#78716c]">
              Cluster individual complaints into taluka &amp; department root causes.
            </p>
          </Link>

          <Link
            href="/officer/queue"
            className="group rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4 transition-all hover:border-[#15803d]/60"
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase text-[#15803d]">
                <ShieldCheck className="h-3.5 w-3.5" /> 02 · Signature
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#a8a29e] transition-transform group-hover:translate-x-0.5 group-hover:text-[#15803d]" />
            </div>
            <p className="mt-2 text-sm font-bold text-[#161614]">Resolution Trust Loop</p>
            <p className="mt-0.5 text-xs text-[#78716c]">
              Validate department closures with citizen sign-off &amp; photo evidence.
            </p>
          </Link>

          <div className="rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase text-[#44403c]">
              <TrendingUp className="h-3.5 w-3.5 text-[#cf6d39]" /> 03 · Signature
            </span>
            <p className="mt-2 text-sm font-bold text-[#161614]">Predictive Governance Engine</p>
            <p className="mt-0.5 text-xs text-[#78716c]">
              Spot department bottlenecks &amp; SLA breaches before escalation.
            </p>
          </div>
        </div>

        {/* KPI Cards */}
        {o && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
              <p className="font-mono text-[11px] text-[#78716c]">Total Grievances</p>
              <p className="mt-1 font-mono text-2xl font-bold text-[#161614]">{o.total_grievances}</p>
              <p className="mt-1 font-mono text-[11px] text-[#78716c]">
                {o.live_grievances} live · {o.open_grievances} open
              </p>
            </div>
            <div className="rounded-[14px] border border-[#e3c7b5] bg-[#f7ece4] p-4">
              <p className="font-mono text-[11px] text-[#9a3f15]">Pending HITL Approvals</p>
              <p className="mt-1 font-mono text-2xl font-bold text-[#3b2113]">
                {o.pending_hitl_approvals}
              </p>
              <p className="mt-1 text-[11px] text-[#7c3d1e]">Policy-gated human queue</p>
            </div>
            <div className="rounded-[14px] border border-rose-200 bg-rose-50/80 p-4">
              <p className="font-mono text-[11px] text-rose-800">Active SLA Alerts</p>
              <p className="mt-1 font-mono text-2xl font-bold text-rose-950">
                {o.sla_alerts_active}
              </p>
              <p className="mt-1 text-[11px] text-rose-700">Breaches &amp; recurrence hotspots</p>
            </div>
            <div className="rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
              <p className="font-mono text-[11px] text-[#78716c]">Sensitive Protected</p>
              <p className="mt-1 font-mono text-2xl font-bold text-[#161614]">
                {o.sensitive_cases_total}
              </p>
              <p className="mt-1 font-mono text-[11px] text-[#15803d]">0 auto-closed</p>
            </div>
          </div>
        )}

        {/* Live Incident Intelligence Graph */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#161614]">Incident Intelligence Graph</h2>
              <p className="text-xs text-[#78716c]">
                Click any taluka cluster or ticket node to inspect details &amp; photo evidence.
              </p>
            </div>
            <Link
              href="/admin/graph"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#cf6d39] hover:underline"
            >
              Open full graph <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <IncidentGraph grievances={grievancesQ.data || []} groupBy="taluka" />
        </section>

        {/* Department Workload Bars + Taluka Hotspots + Proactive SLA Alerts */}
        {o && (
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-5">
              <h2 className="text-sm font-bold text-[#161614]">Department Workload</h2>
              <div className="no-scrollbar mt-4 max-h-72 space-y-3 overflow-y-auto">
                {o.department_workload.map((d) => {
                  const pct = Math.max(
                    d.open_count > 0 ? 8 : 0,
                    Math.round((d.open_count / maxWorkload) * 100)
                  );
                  return (
                    <div key={d.department_id} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-[#161614]">
                          <span className="font-mono text-[#78716c]">{d.department_id}</span> ·{" "}
                          {d.department_name}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-[#57534e]">
                          {d.open_count} open
                          {d.sla_breached_count > 0 && (
                            <span className="ml-1.5 text-rose-700">
                              ({d.sla_breached_count} overdue)
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#e6dfd4]">
                        <div
                          className="h-full rounded-full bg-[#cf6d39] transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-5">
              <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-5">
                <h2 className="text-sm font-bold text-[#161614]">Taluka Hotspots</h2>
                <div className="mt-3 space-y-2.5">
                  {o.taluka_hotspots.slice(0, 5).map((t) => (
                    <div key={t.taluka} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[#161614]">{t.taluka}</span>
                        <span className="font-mono text-[11px] text-[#57534e]">
                          {t.total_count} total · {t.open_count} open
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e6dfd4]">
                        <div
                          className="h-full rounded-full bg-[#23211e]"
                          style={{
                            width: `${Math.max(8, Math.round((t.total_count / maxTaluka) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-5">
                <h2 className="text-sm font-bold text-[#161614]">Proactive SLA Alerts</h2>
                <div className="no-scrollbar mt-3 max-h-56 space-y-2 overflow-y-auto">
                  {alertsQ.data && alertsQ.data.length === 0 && (
                    <p className="text-xs text-[#78716c]">
                      No active alerts. Run &quot;Proactive SLA Scan&quot; to refresh.
                    </p>
                  )}
                  {alertsQ.data?.map((a) => (
                    <Link
                      key={a.id}
                      href={`/officer/grievances/${a.grievance_id}`}
                      className="block rounded-[10px] border border-rose-200 bg-rose-50/80 p-3 text-xs hover:border-rose-400"
                    >
                      <div className="flex items-center justify-between font-mono font-semibold text-rose-950">
                        <span>
                          {a.tracking_code} · {a.alert_type}
                        </span>
                        <span>{(a.risk_score * 100).toFixed(0)}% risk</span>
                      </div>
                      <p className="mt-1 text-rose-900">{a.recommended_action}</p>
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
