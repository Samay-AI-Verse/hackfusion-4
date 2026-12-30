"use client";

import React, { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";

type FilterStatus = "In Progress" | "Pending Human Review" | "Resolved";

interface Segment {
  key: FilterStatus;
  label: string;
  subtitle: string;
  value: number;
  pct: number;
  color: string;
  trackBg: string;
  badgeCls: string;
}

export function CitizenOverviewChart({
  active,
  review,
  resolved,
  total,
  onSelectStatus,
  onViewAll,
}: {
  active: number;
  review: number;
  resolved: number;
  total: number;
  onSelectStatus: (status: FilterStatus) => void;
  onViewAll: () => void;
}) {
  const [hovered, setHovered] = useState<FilterStatus | null>(null);

  const safeTotal = Math.max(0, total);
  const segments = useMemo<Segment[]>(() => {
    const denom = Math.max(1, safeTotal);
    const pctOf = (v: number) => (safeTotal > 0 ? Math.round((v / denom) * 100) : 0);
    return [
      {
        key: "In Progress",
        label: "Being Worked On",
        subtitle: "Assigned to a department",
        value: active,
        pct: pctOf(active),
        color: "#8fb3e8",
        trackBg: "#edf2fa",
        badgeCls: "bg-[#eaf1fb] text-[#3b6eb5]",
      },
      {
        key: "Pending Human Review",
        label: "Waiting for Review",
        subtitle: "Officer check in queue",
        value: review,
        pct: pctOf(review),
        color: "#e5b3ce",
        trackBg: "#f9edf4",
        badgeCls: "bg-[#f9edf4] text-[#9b4875]",
      },
      {
        key: "Resolved",
        label: "Completed",
        subtitle: "Resolved complaints",
        value: resolved,
        pct: pctOf(resolved),
        color: "#3fb86a",
        trackBg: "#e3f5e8",
        badgeCls: "bg-[#e3f5e8] text-[#217a3e]",
      },
    ];
  }, [active, review, resolved, safeTotal]);

  const activeSeg = hovered ? segments.find((s) => s.key === hovered) || null : null;
  const resolutionRate = safeTotal > 0 ? Math.round((resolved / safeTotal) * 100) : 0;

  const size = 172;
  const stroke = 16;
  const r = (size - stroke) / 2 - 4;
  const c = 2 * Math.PI * r;
  const nonZero = segments.filter((s) => s.value > 0);
  const gapPx = nonZero.length > 1 ? 6 : 0;
  let cursor = 0;

  return (
    <div className="rounded-[22px] bg-white p-5 shadow-[0_2px_14px_rgba(17,24,39,0.035)] sm:p-6">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight text-[#14161a]">
            Complaint Overview
          </h2>
          <p className="mt-0.5 text-xs text-[#6e7682]">
            Live status distribution of your submitted grievances
          </p>
        </div>
        <button
          suppressHydrationWarning
          type="button"
          onClick={onViewAll}
          className="inline-flex items-center gap-1 rounded-full bg-[#f4f6f9] px-3.5 py-1.5 text-xs font-semibold text-[#14161a] transition hover:bg-[#eaf1fb] hover:text-[#3b6eb5]"
        >
          View all <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Main Chart + Breakdown Grid */}
      <div className="grid grid-cols-1 items-center gap-5 sm:grid-cols-12">
        <div
          className="flex flex-col items-center justify-center sm:col-span-5"
          onMouseLeave={() => setHovered(null)}
        >
          <div className="relative flex h-[172px] w-[172px] items-center justify-center">
            <svg
              width={size}
              height={size}
              viewBox={`0 0 ${size} ${size}`}
              className="-rotate-90 overflow-visible"
              role="img"
              aria-label={`Complaint status donut chart: ${active} in progress, ${review} waiting for review, ${resolved} completed`}
            >
              <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke="#edf2fa"
                strokeWidth={stroke}
              />

              {safeTotal > 0 &&
                segments.map((seg) => {
                  if (seg.value <= 0) return null;
                  const rawLen = (seg.value / safeTotal) * c;
                  const dashLen = Math.max(4, rawLen - gapPx);
                  const dashOffset = -(cursor + gapPx / 2);
                  cursor += rawLen;

                  const isFocus = hovered === seg.key;
                  const isDimmed = hovered !== null && !isFocus;

                  return (
                    <circle
                      key={seg.key}
                      cx={size / 2}
                      cy={size / 2}
                      r={r}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth={isFocus ? stroke + 4 : stroke}
                      strokeLinecap="round"
                      strokeDasharray={`${dashLen} ${c}`}
                      strokeDashoffset={dashOffset}
                      style={{
                        opacity: isDimmed ? 0.32 : 1,
                        transition:
                          "stroke-width 220ms cubic-bezier(0.22,1,0.36,1), opacity 220ms ease",
                        cursor: "pointer",
                      }}
                      onMouseEnter={() => setHovered(seg.key)}
                      onClick={() => onSelectStatus(seg.key)}
                    />
                  );
                })}
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-5 text-center">
              <span
                className="text-[32px] font-bold leading-none tracking-tight text-[#14161a] transition-all duration-200"
                style={activeSeg ? { color: activeSeg.color } : undefined}
              >
                {activeSeg ? activeSeg.value : safeTotal}
              </span>
              <span className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#6e7682]">
                {activeSeg ? `${activeSeg.pct}% of total` : "Total filed"}
              </span>
              {activeSeg && (
                <span className="mt-0.5 line-clamp-1 text-[10px] font-medium text-[#6e7682]">
                  {activeSeg.label}
                </span>
              )}
            </div>
          </div>

          <p className="mt-1.5 text-center text-[11px] font-medium text-[#6e7682]">
            {safeTotal === 0
              ? "No complaints filed yet"
              : `${resolutionRate}% resolution rate`}
          </p>
        </div>

        <div
          className="flex flex-col gap-2.5 sm:col-span-7"
          onMouseLeave={() => setHovered(null)}
        >
          {segments.map((seg) => {
            const isFocus = hovered === seg.key;
            return (
              <button
                key={seg.key}
                suppressHydrationWarning
                type="button"
                onMouseEnter={() => setHovered(seg.key)}
                onClick={() => onSelectStatus(seg.key)}
                className={`group rounded-2xl px-4 py-3 text-left transition-all duration-200 ${
                  isFocus
                    ? "bg-[#f4f7fc]"
                    : "bg-[#f8f9fb] hover:bg-[#f4f7fc]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: seg.color }}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-[#14161a]">
                        {seg.label}
                      </p>
                      <p className="truncate text-[11px] text-[#6e7682]">
                        {seg.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xl font-bold text-[#14161a]">
                      {seg.value}
                    </span>
                    <span
                      className={`min-w-[40px] rounded-full px-2 py-0.5 text-center text-[10px] font-semibold ${seg.badgeCls}`}
                    >
                      {seg.pct}%
                    </span>
                  </div>
                </div>

                <div
                  className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: seg.trackBg }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    style={{
                      width: `${seg.value > 0 ? Math.max(4, seg.pct) : 0}%`,
                      backgroundColor: seg.color,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 pt-3 text-xs text-[#6e7682]">
        <span>
          Total filed:{" "}
          <strong className="text-[#14161a]">{safeTotal}</strong>
          {safeTotal > 0 && (
            <span className="ml-2 text-[#9aa2ae]">
              · {resolved > 0 ? `${resolved} resolved so far` : "Live updates appear as officers respond"}
            </span>
          )}
        </span>
        <button
          suppressHydrationWarning
          type="button"
          onClick={onViewAll}
          className="inline-flex items-center gap-1 font-semibold text-[#3b6eb5] transition hover:underline"
        >
          Track status details <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
