"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import type { GrievanceSummaryItem } from "@/types/api";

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

function TotalComplaintsLineChart({
  grievances,
}: {
  grievances: GrievanceSummaryItem[];
}) {
  const [rangeDays, setRangeDays] = useState<14 | 30>(14);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const series = useMemo(() => {
    const now = new Date();
    const days: { key: string; label: string; pending: number; inProgress: number }[] = [];
    for (let i = rangeDays - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("en-IN", { month: "short", day: "2-digit" });
      days.push({ key, label, pending: 0, inProgress: 0 });
    }
    const map = new Map(days.map((d) => [d.key, d]));
    for (const g of grievances) {
      const k = (g.created_at || "").slice(0, 10);
      const bucket = map.get(k);
      if (!bucket) continue;
      if (g.status === "In Progress") bucket.inProgress += 1;
      else if (g.status !== "Resolved" && g.status !== "Closed") bucket.pending += 1;
    }
    // Cumulative fallback look if sparse so trend is readable
    let pRun = 0;
    let iRun = 0;
    return days.map((d) => {
      pRun += d.pending;
      iRun += d.inProgress;
      return { ...d, pending: pRun, inProgress: iRun };
    });
  }, [grievances, rangeDays]);

  const W = 760;
  const H = 220;
  const PAD_L = 40;
  const PAD_R = 18;
  const PAD_T = 22;
  const PAD_B = 30;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const maxVal = Math.max(
    4,
    ...series.map((s) => Math.max(s.pending, s.inProgress))
  );
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(t * maxVal));

  const xOf = (i: number) =>
    series.length > 1 ? PAD_L + (i / (series.length - 1)) * plotW : PAD_L + plotW / 2;
  const yOf = (v: number) => PAD_T + plotH - (v / maxVal) * plotH;

  const pendingPath = series
    .map((s, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(s.pending).toFixed(1)}`)
    .join(" ");
  const progressPath = series
    .map((s, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(s.inProgress).toFixed(1)}`)
    .join(" ");

  const activeIdx =
    hoverIdx !== null && series[hoverIdx] ? hoverIdx : Math.max(0, series.length - 1);
  const activePoint = series[activeIdx];

  return (
    <div className="rounded-2xl border border-[#e5ded2] bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-bold text-[#161614]">Total Complaints</h2>
          <div className="flex items-center gap-3 text-[11px] text-[#57534e]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#2563eb]" /> Pending
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#06b6d4]" /> In Progress
            </span>
          </div>
        </div>

        <select
          suppressHydrationWarning
          value={rangeDays}
          onChange={(e) => setRangeDays(Number(e.target.value) as 14 | 30)}
          className="rounded-full border border-[#e5ded2] bg-[#faf8f4] px-3 py-1 text-xs font-medium text-[#292524] focus:border-[#2563eb] focus:outline-none"
        >
          <option value={14}>Last 14 days</option>
          <option value={30}>Last 30 days</option>
        </select>
      </div>

      <div className="relative mt-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full">
          {/* Vertical subtle grid lines */}
          {series.map((s, i) =>
            i % Math.max(1, Math.floor(series.length / 8)) === 0 ? (
              <line
                key={`vg-${s.key}`}
                x1={xOf(i)}
                y1={PAD_T}
                x2={xOf(i)}
                y2={PAD_T + plotH}
                stroke="#f0ece4"
                strokeWidth={1}
              />
            ) : null
          )}
          {/* Baseline */}
          <line
            x1={PAD_L}
            y1={PAD_T + plotH}
            x2={W - PAD_R}
            y2={PAD_T + plotH}
            stroke="#e5ded2"
            strokeWidth={1}
          />
          {/* Y-axis ticks */}
          {yTicks.map((tv) => (
            <text
              key={`yt-${tv}`}
              x={PAD_L - 8}
              y={yOf(tv) + 4}
              textAnchor="end"
              fill="#8e887f"
              fontSize="10"
              className="font-mono"
            >
              {tv}
            </text>
          ))}
          {/* X-axis labels */}
          {series.map((s, i) => {
            const step = rangeDays === 14 ? 2 : 5;
            if (i % step !== 0 && i !== series.length - 1) return null;
            return (
              <text
                key={`xl-${s.key}`}
                x={xOf(i)}
                y={H - 8}
                textAnchor="middle"
                fill="#8e887f"
                fontSize="10"
              >
                {s.label}
              </text>
            );
          })}

          {/* Lines */}
          <path d={pendingPath} fill="none" stroke="#2563eb" strokeWidth={2} />
          <path d={progressPath} fill="none" stroke="#06b6d4" strokeWidth={2} />

          {/* Highlighted point rings */}
          {activePoint && (
            <>
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.pending)}
                r={8}
                fill="#2563eb"
                fillOpacity={0.14}
              />
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.pending)}
                r={4}
                fill="#2563eb"
              />
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.inProgress)}
                r={8}
                fill="#06b6d4"
                fillOpacity={0.16}
              />
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.inProgress)}
                r={4}
                fill="#06b6d4"
              />
            </>
          )}

          {/* Invisible hover columns */}
          {series.map((s, i) => (
            <rect
              key={`hit-${s.key}`}
              x={xOf(i) - plotW / series.length / 2}
              y={PAD_T}
              width={plotW / series.length}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
              onClick={() => setHoverIdx(i)}
            />
          ))}
        </svg>

        {/* Floating Tooltip Card */}
        {activePoint && (
          <div className="pointer-events-none absolute right-4 top-2 rounded-xl border border-[#e5ded2] bg-white px-3.5 py-2.5 text-xs shadow-lg">
            <p className="mb-1 text-[10px] font-semibold text-[#78716c]">{activePoint.label}</p>
            <div className="flex items-center justify-between gap-5">
              <span className="inline-flex items-center gap-1.5 text-[#44403c]">
                <span className="h-2 w-2 rounded-full bg-[#2563eb]" /> Pending
              </span>
              <span className="font-mono font-bold text-[#161614]">{activePoint.pending}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-5">
              <span className="inline-flex items-center gap-1.5 text-[#44403c]">
                <span className="h-2 w-2 rounded-full bg-[#06b6d4]" /> In Progress
              </span>
              <span className="font-mono font-bold text-[#161614]">{activePoint.inProgress}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdminOverviewPage() {
  const qc = useQueryClient();
  const [selectedDeptBar, setSelectedDeptBar] = useState<number>(0);
  const [hoveredDeptBar, setHoveredDeptBar] = useState<number | null>(null);

  const overviewQ = useQuery({
    queryKey: ["admin-overview"],
    queryFn: api.getAnalytics,
    staleTime: 60_000,
  });
  const alertsQ = useQuery({
    queryKey: ["sla-alerts"],
    queryFn: api.listSlaAlerts,
    staleTime: 60_000,
  });
  const grievancesQ = useQuery({
    queryKey: ["grievances-list", 200],
    queryFn: () => {
      const p = new URLSearchParams();
      p.set("limit", "200");
      return api.listGrievances(p);
    },
    staleTime: 60_000,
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
            <div className="h-64 animate-pulse rounded-2xl bg-[#e6dfd4]" />
          </div>
        )}

        {overviewQ.isError && !o && (
          <div className="flex flex-col items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 p-6 text-sm text-rose-900">
            <p className="font-bold">Could not load dashboard overview</p>
            <p className="text-xs text-rose-800">{overviewQ.error.message}</p>
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => {
                overviewQ.refetch();
                alertsQ.refetch();
                grievancesQ.refetch();
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#24221f] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#cf6d39]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        )}

        {o && (
          <>
            {/* Top 3 KPI Cards */}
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

            {/* Dual-Line Trend Chart (Pending vs In Progress) */}
            <TotalComplaintsLineChart grievances={grievancesQ.data || []} />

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

                <div
                  className="mt-6 flex h-60 items-end justify-around gap-3 px-1 pt-9"
                  onMouseLeave={() => setHoveredDeptBar(null)}
                >
                  {topDepts.map((d, idx) => {
                    const pct = Math.max(
                      d.open_count > 0 ? 12 : 4,
                      Math.round((d.open_count / maxOpen) * 100)
                    );
                    const isSel = idx === selectedDeptBar;
                    const activeTooltipIdx = hoveredDeptBar !== null ? hoveredDeptBar : selectedDeptBar;
                    const showTooltip = idx === activeTooltipIdx;
                    const shortName = d.department_name
                      .replace(/\s*Department\s*$/i, "")
                      .replace(/\s*Cell\s*$/i, "")
                      .trim();
                    return (
                      <button
                        key={d.department_id}
                        suppressHydrationWarning
                        type="button"
                        title={`${d.department_name} — ${d.open_count} open`}
                        onMouseEnter={() => setHoveredDeptBar(idx)}
                        onClick={() => setSelectedDeptBar(idx)}
                        className="group relative flex h-full flex-1 flex-col items-center justify-end gap-2 focus:outline-none"
                      >
                        {showTooltip && (
                          <span className="pointer-events-none absolute -top-8 z-20 whitespace-nowrap rounded-full bg-[#1e1d1a] px-3 py-1 text-[10px] font-bold text-white shadow-md">
                            {d.department_name} · {d.open_count} open
                          </span>
                        )}
                        <div className="flex h-full w-full max-w-[52px] items-end rounded-xl bg-[#f3efe8] p-0.5">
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
                        <span
                          title={d.department_name}
                          className="line-clamp-2 min-h-[26px] w-full text-center text-[10px] font-medium leading-tight text-[#57534e]"
                        >
                          {shortName}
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
                  <h2 className="text-sm font-bold text-[#161614]">Top Areas by Complaints</h2>
                  <Link
                    href="/admin/graph"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#b95c2b] hover:underline"
                  >
                    Complaint Map <ArrowRight className="h-3.5 w-3.5" />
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
                  <h2 className="text-sm font-bold text-[#161614]">Overdue Alerts</h2>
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
