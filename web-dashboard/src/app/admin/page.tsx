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
    <div className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-bold text-[#14161a]">Total Complaints</h2>
          <div className="flex items-center gap-3 text-[11px] text-[#6e7682]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#8fb3e8]" /> Pending
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#e5b3ce]" /> In Progress
            </span>
          </div>
        </div>

        <select
          suppressHydrationWarning
          value={rangeDays}
          onChange={(e) => setRangeDays(Number(e.target.value) as 14 | 30)}
          className="rounded-full bg-[#f4f6f9] px-3.5 py-1.5 text-xs font-semibold text-[#14161a] focus:outline-none"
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
                stroke="#edf1f7"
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
            stroke="#edf1f7"
            strokeWidth={1}
          />
          {/* Y-axis ticks */}
          {yTicks.map((tv) => (
            <text
              key={`yt-${tv}`}
              x={PAD_L - 8}
              y={yOf(tv) + 4}
              textAnchor="end"
              fill="#8b93a1"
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
                fill="#8b93a1"
                fontSize="10"
              >
                {s.label}
              </text>
            );
          })}

          {/* Lines */}
          <path d={pendingPath} fill="none" stroke="#8fb3e8" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          <path d={progressPath} fill="none" stroke="#e5b3ce" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />

          {/* Highlighted point rings */}
          {activePoint && (
            <>
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.pending)}
                r={8}
                fill="#8fb3e8"
                fillOpacity={0.22}
              />
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.pending)}
                r={4}
                fill="#5a8bd6"
              />
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.inProgress)}
                r={8}
                fill="#e5b3ce"
                fillOpacity={0.25}
              />
              <circle
                cx={xOf(activeIdx)}
                cy={yOf(activePoint.inProgress)}
                r={4}
                fill="#c77ca4"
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

        {/* Floating Tooltip Card — only on hover, placed on left so latest points stay unobstructed */}
        {hoverIdx !== null && series[hoverIdx] && (
          <div className="pointer-events-none absolute left-14 top-2 rounded-xl border border-[#edf1f7] bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-xs">
            <p className="mb-1 text-[10px] font-semibold text-[#6e7682]">{series[hoverIdx].label}</p>
            <div className="flex items-center justify-between gap-5">
              <span className="inline-flex items-center gap-1.5 text-[#374151]">
                <span className="h-2 w-2 rounded-full bg-[#2563eb]" /> Pending
              </span>
              <span className="font-mono font-bold text-[#14161a]">{series[hoverIdx].pending}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-5">
              <span className="inline-flex items-center gap-1.5 text-[#374151]">
                <span className="h-2 w-2 rounded-full bg-[#06b6d4]" /> In Progress
              </span>
              <span className="font-mono font-bold text-[#14161a]">{series[hoverIdx].inProgress}</span>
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
          className="inline-flex items-center gap-1.5 rounded-full bg-[#121316] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5a8bd6] disabled:opacity-50"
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
                <div key={i} className="h-28 animate-pulse rounded-[22px] bg-white/80" />
              ))}
            </div>
            <div className="h-64 animate-pulse rounded-[22px] bg-white/80" />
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
              className="inline-flex items-center gap-1.5 rounded-full bg-[#121316] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#5a8bd6]"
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
                className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)] transition hover:shadow-[0_6px_22px_rgba(17,24,39,0.06)]"
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#6e7682]">
                  <span>Total Complaints</span>
                  <ArrowUpRight className="h-4 w-4 text-[#9aa2ae]" />
                </div>
                <div className="mt-2.5 flex items-baseline gap-2.5">
                  <span className="text-[32px] font-bold leading-none text-[#14161a]">
                    {o.total_grievances}
                  </span>
                  <span className="rounded-full bg-[#e3f5e8] px-2.5 py-0.5 text-[11px] font-semibold text-[#217a3e]">
                    {o.live_grievances} live
                  </span>
                </div>
                <div className="mt-3.5 flex h-2 w-full overflow-hidden rounded-full bg-[#edf2fa]">
                  <div
                    className="h-full rounded-l-full bg-[#8fb3e8]"
                    style={{
                      width: `${o.total_grievances ? (o.open_grievances / o.total_grievances) * 100 : 0}%`,
                    }}
                  />
                  <div
                    className="h-full rounded-r-full bg-[#e5b3ce]"
                    style={{
                      width: `${o.total_grievances ? (resolvedApprox / o.total_grievances) * 100 : 0}%`,
                    }}
                  />
                </div>
                <div className="mt-2.5 flex items-center gap-4 text-[11px] text-[#6e7682]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#8fb3e8]" /> {o.open_grievances} open
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#e5b3ce]" /> {resolvedApprox} resolved
                  </span>
                </div>
              </Link>

              <Link
                href="/officer/queue?status=Pending%20Human%20Review"
                className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)] transition hover:shadow-[0_6px_22px_rgba(17,24,39,0.06)]"
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#6e7682]">
                  <span>Pending Reviews &amp; SLA</span>
                  <ArrowUpRight className="h-4 w-4 text-[#9aa2ae]" />
                </div>
                <div className="mt-2.5 flex items-baseline gap-2.5">
                  <span className="text-[32px] font-bold leading-none text-[#14161a]">
                    {o.pending_hitl_approvals}
                  </span>
                  <span className="rounded-full bg-[#f9edf4] px-2.5 py-0.5 text-[11px] font-semibold text-[#9b4875]">
                    {o.sla_alerts_active} SLA alerts
                  </span>
                </div>
                <p className="mt-3.5 text-xs text-[#6e7682]">
                  Policy-gated cases awaiting human review
                </p>
              </Link>

              <div className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)]">
                <div className="flex items-center justify-between text-xs font-medium text-[#6e7682]">
                  <span>Sensitive Protected</span>
                  <ShieldCheck className="h-4 w-4 text-[#3fb86a]" />
                </div>
                <div className="mt-2.5 flex items-baseline gap-2.5">
                  <span className="text-[32px] font-bold leading-none text-[#f3c44e]">
                    {o.sensitive_cases_total}
                  </span>
                  <span className="rounded-full bg-[#fef5dc] px-2.5 py-0.5 text-[11px] font-semibold text-[#a97409]">
                    0 auto-closed
                  </span>
                </div>
                <p className="mt-3.5 text-xs text-[#6e7682]">
                  Identity masking enforced across portals
                </p>
              </div>
            </div>

            {/* Dual-Line Trend Chart (Pending vs In Progress) */}
            <TotalComplaintsLineChart grievances={grievancesQ.data || []} />

            {/* Middle Row: Capsule Bar Chart + Semi-Circle Gauge */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)] lg:col-span-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#14161a]">Department Workload</h2>
                  <Link
                    href="/admin/departments"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#4273be] hover:underline"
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
                          <span className="pointer-events-none absolute -top-8 z-20 whitespace-nowrap rounded-full bg-[#121316] px-3 py-1 text-[10px] font-bold text-white shadow-md">
                            {d.department_name} · {d.open_count} open
                          </span>
                        )}
                        <div className="flex h-full w-full max-w-[52px] items-end rounded-2xl bg-[#edf2fa] p-0.5">
                          <div
                            className={`w-full rounded-[14px] transition-all duration-300 ${
                              isSel
                                ? "bg-[#121316]"
                                : d.sla_breached_count > 0
                                  ? "bg-[#e5b3ce] group-hover:bg-[#d79bbd]"
                                  : "bg-[#8fb3e8] group-hover:bg-[#739ee0]"
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span
                          title={d.department_name}
                          className="line-clamp-2 min-h-[26px] w-full text-center text-[10px] font-medium leading-tight text-[#5f6773]"
                        >
                          {shortName}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)] lg:col-span-4">
                <h2 className="text-sm font-bold text-[#14161a]">District Breakdown</h2>
                <div className="mt-2">
                  <OverviewGauge
                    total={o.total_grievances}
                    segments={[
                      { label: "Resolved", value: resolvedApprox, color: "#8fb3e8" },
                      { label: "Open", value: o.open_grievances, color: "#d7e3f7" },
                      { label: "Sensitive", value: o.sensitive_cases_total, color: "#e5b3ce" },
                      { label: "In Review", value: o.pending_hitl_approvals, color: "#3fb86a" },
                    ]}
                  />
                </div>
              </div>
            </div>

            {/* Bottom Table: Taluka Hotspots + Recent SLA Alerts */}
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)] lg:col-span-7">
                <div className="flex items-center justify-between pb-3">
                  <h2 className="text-sm font-bold text-[#14161a]">Top Areas by Complaints</h2>
                  <Link
                    href="/admin/graph"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#4273be] hover:underline"
                  >
                    Complaint Map <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#edf1f7] text-[11px] font-semibold text-[#6e7682]">
                      <th className="py-2 pr-3">Taluka</th>
                      <th className="py-2 pr-3">Total</th>
                      <th className="py-2 text-right">Open</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2f5fa]">
                    {o.taluka_hotspots.slice(0, 6).map((t) => (
                      <tr key={t.taluka} className="hover:bg-[#f7f9fc]">
                        <td className="py-2.5 pr-3 font-semibold text-[#14161a]">{t.taluka}</td>
                        <td className="py-2.5 pr-3 text-[#5f6773]">{t.total_count}</td>
                        <td className="py-2.5 text-right">
                          <span className="rounded-full bg-[#eaf1fb] px-2.5 py-0.5 text-[11px] font-semibold text-[#3b6eb5]">
                            {t.open_count} open
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)] lg:col-span-5">
                <div className="flex items-center justify-between pb-3">
                  <h2 className="text-sm font-bold text-[#14161a]">Overdue Alerts</h2>
                  <span className="rounded-full bg-[#f9edf4] px-2.5 py-0.5 text-[10px] font-bold text-[#9b4875]">
                    {alertsQ.data?.length ?? 0}
                  </span>
                </div>
                <div className="space-y-2">
                  {alertsQ.data && alertsQ.data.length === 0 && (
                    <p className="text-xs text-[#6e7682]">No active SLA alerts right now.</p>
                  )}
                  {alertsQ.data?.slice(0, 4).map((a) => (
                    <Link
                      key={a.id}
                      href={`/officer/grievances/${a.grievance_id}`}
                      className="block rounded-2xl bg-[#f9edf4]/55 p-3.5 text-xs transition hover:bg-[#f9edf4]"
                    >
                      <div className="flex items-center justify-between text-[11px] font-bold text-[#8a3a66]">
                        <span>{a.tracking_code}</span>
                        <span>{Math.round(a.risk_score * 100)}% risk</span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-[#374151]">{a.recommended_action}</p>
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
