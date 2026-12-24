"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";

function OverviewGauge({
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

export default function AdminOverviewPage() {
  const qc = useQueryClient();
  const [selectedDeptBar, setSelectedDeptBar] = useState<number>(0);

  const overviewQ = useQuery({
    queryKey: ["admin-overview"],
    queryFn: api.getAnalytics,
    staleTime: 30_000,
  });
  const alertsQ = useQuery({
    queryKey: ["sla-alerts"],
    queryFn: api.listSlaAlerts,
    staleTime: 30_000,
  });

  const scanMut = useMutation({
    mutationFn: api.triggerSlaScan,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["sla-alerts"] });
      qc.invalidateQueries({ queryKey: ["admin-overview"] });
    },
  });

  const o = overviewQ.data;
  const topDepts = (o?.department_workload || []).slice(0, 8);
  const maxOpen = Math.max(1, ...topDepts.map((d) => d.open_count));
  const resolvedApprox = o ? Math.max(0, o.total_grievances - o.open_grievances) : 0;

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="Overview"
      headerActions={
        <button
          suppressHydrationWarning
          type="button"
          disabled={scanMut.isPending}
          onClick={() => scanMut.mutate()}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#24221f] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#cf6d39] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanMut.isPending ? "animate-spin" : ""}`} />
          Run SLA Scan
        </button>
      }
    >
      <div className="space-y-4 pb-4">
        {overviewQ.isLoading && (
          <div className="space-y-4">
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

        {o && (
          <>
            {/* Top 3 KPI Bento Cards */}
            <div className="grid gap-3.5 md:grid-cols-3">
              <Link
                href="/officer/queue"
                className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs transition hover:border-[#cf6d39]/60"
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#78716c]">
                  <span>Total Complaints</span>
                  <ArrowUpRight className="h-4 w-4 text-[#a8a29e]" />
                </div>
                <div className="mt-2.5 flex items-baseline gap-2.5">
                  <span className="font-mono text-3xl font-bold text-[#161614]">
                    {o.total_grievances}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                    {o.live_grievances} live
                  </span>
                </div>
                <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-[#ece5d8]">
                  <div
                    className="h-full bg-[#cf6d39]"
                    style={{
                      width: `${o.total_grievances ? (o.open_grievances / o.total_grievances) * 100 : 0}%`,
                    }}
                  />
                  <div
                    className="h-full bg-emerald-600"
                    style={{
                      width: `${o.total_grievances ? (resolvedApprox / o.total_grievances) * 100 : 0}%`,
                    }}
                  />
                </div>
                <div className="mt-2 flex items-center gap-4 text-[11px] text-[#78716c]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#cf6d39]" /> {o.open_grievances} open
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-600" /> {resolvedApprox} resolved
                  </span>
                </div>
              </Link>

              <Link
                href="/officer/queue?status=Pending%20Human%20Review"
                className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs transition hover:border-[#cf6d39]/60"
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#78716c]">
                  <span>Pending Reviews &amp; SLA</span>
                  <ArrowUpRight className="h-4 w-4 text-[#a8a29e]" />
                </div>
                <div className="mt-2.5 flex items-baseline gap-2.5">
                  <span className="font-mono text-3xl font-bold text-[#cf6d39]">
                    {o.pending_hitl_approvals}
                  </span>
                  <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                    {o.sla_alerts_active} SLA alerts
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#78716c]">
                  Policy-gated cases awaiting human review
                </p>
              </Link>

              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs">
                <div className="flex items-center justify-between text-xs font-medium text-[#78716c]">
                  <span>Sensitive Protected</span>
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="mt-2.5 flex items-baseline gap-2.5">
                  <span className="font-mono text-3xl font-bold text-[#161614]">
                    {o.sensitive_cases_total}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                    0 auto-closed
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#78716c]">
                  Identity masking enforced across portals
                </p>
              </div>
            </div>

            {/* Middle Row: Capsule Bar Chart + Semi-Circle Gauge */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#161614]">Department Workload</h2>
                  <Link
                    href="/admin/departments"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#b95c2b] hover:underline"
                  >
                    Open departments <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                <div className="mt-6 flex h-56 items-end justify-around gap-3 px-1 pt-9">
                  {topDepts.map((d, idx) => {
                    const pct = Math.max(d.open_count > 0 ? 12 : 4, Math.round((d.open_count / maxOpen) * 100));
                    const isSel = idx === selectedDeptBar;
                    return (
                      <button
                        key={d.department_id}
                        suppressHydrationWarning
                        type="button"
                        onClick={() => setSelectedDeptBar(idx)}
                        className="group relative flex h-full flex-1 flex-col items-center justify-end gap-2 focus:outline-none"
                      >
                        {isSel && (
                          <span className="absolute -top-8 whitespace-nowrap rounded-full bg-[#1e1d1a] px-2.5 py-1 text-[10px] font-bold text-white shadow-sm">
                            {d.department_name.split(" ")[0]} · {d.open_count} open
                          </span>
                        )}
                        <div className="flex h-full w-full max-w-[46px] items-end rounded-xl bg-[#f3efe8] p-0.5">
                          <div
                            className={`w-full rounded-[10px] transition-all duration-300 ${
                              isSel
                                ? "bg-[#1e1d1a]"
                                : d.sla_breached_count > 0
                                  ? "bg-[#cf6d39]/80 group-hover:bg-[#cf6d39]"
                                  : "bg-[#64748b]/70 group-hover:bg-[#64748b]"
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="w-full truncate text-center font-mono text-[10px] text-[#78716c]">
                          {d.department_id}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs lg:col-span-4">
                <h2 className="text-sm font-bold text-[#161614]">District Breakdown</h2>
                <div className="mt-2">
                  <OverviewGauge
                    total={o.total_grievances}
                    segments={[
                      { label: "Resolved", value: resolvedApprox, color: "#15803d" },
                      { label: "Open", value: o.open_grievances, color: "#cf6d39" },
                      { label: "Sensitive", value: o.sensitive_cases_total, color: "#e11d48" },
                      { label: "In Review", value: o.pending_hitl_approvals, color: "#64748b" },
                    ]}
                  />
                </div>
              </div>
            </div>

            {/* Bottom Table: Taluka Hotspots + Recent SLA Alerts */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs lg:col-span-7">
                <div className="flex items-center justify-between pb-3">
                  <h2 className="text-sm font-bold text-[#161614]">Taluka Hotspots</h2>
                  <Link
                    href="/admin/graph"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#b95c2b] hover:underline"
                  >
                    Incident Graph <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#ece5d8] text-[11px] font-semibold text-[#78716c]">
                      <th className="py-2 pr-3">Taluka</th>
                      <th className="py-2 pr-3">Total</th>
                      <th className="py-2 text-right">Open</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2ece2]">
                    {o.taluka_hotspots.slice(0, 6).map((t) => (
                      <tr key={t.taluka} className="hover:bg-[#faf8f4]">
                        <td className="py-2.5 pr-3 font-semibold text-[#161614]">{t.taluka}</td>
                        <td className="py-2.5 pr-3 font-mono text-[#57534e]">{t.total_count}</td>
                        <td className="py-2.5 text-right">
                          <span className="rounded-full bg-[#fdf3ec] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#b95c2b]">
                            {t.open_count} open
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs lg:col-span-5">
                <div className="flex items-center justify-between pb-3">
                  <h2 className="text-sm font-bold text-[#161614]">Recent SLA Alerts</h2>
                  <span className="rounded-full bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-700">
                    {alertsQ.data?.length ?? 0}
                  </span>
                </div>
                <div className="space-y-2">
                  {alertsQ.data && alertsQ.data.length === 0 && (
                    <p className="text-xs text-[#78716c]">No active SLA alerts right now.</p>
                  )}
                  {alertsQ.data?.slice(0, 4).map((a) => (
                    <Link
                      key={a.id}
                      href={`/officer/grievances/${a.grievance_id}`}
                      className="block rounded-xl border border-rose-200/70 bg-rose-50/50 p-3 text-xs transition hover:border-rose-300"
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] font-bold text-rose-950">
                        <span>{a.tracking_code}</span>
                        <span>{Math.round(a.risk_score * 100)}% risk</span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-[#44403c]">{a.recommended_action}</p>
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </AdminShell>
  );
}
