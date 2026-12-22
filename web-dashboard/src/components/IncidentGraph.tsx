"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, MapPin, ShieldAlert, Sparkles } from "lucide-react";
import { PriorityBadge, StatusBadge } from "@/components/Badges";
import type { GrievanceSummaryItem } from "@/types/api";

interface GraphNode {
  id: string;
  label: string;
  x: number;
  y: number;
  kind: "hub" | "cluster" | "ticket";
  count?: number;
  status?: string;
  sensitive?: boolean;
  ticket?: GrievanceSummaryItem;
}

interface GraphEdge {
  from: string;
  to: string;
  dashed?: boolean;
  color: string;
}

function ticketColor(g: GrievanceSummaryItem): string {
  if (g.sensitive || g.identity_hiding) return "#be123c";
  if (g.status === "Resolved" || g.status === "Closed") return "#15803d";
  if (g.status === "Pending Human Review") return "#cf6d39";
  if (g.status === "Reopened") return "#b91c1c";
  return "#475569";
}

export function IncidentGraph({
  grievances,
  groupBy = "taluka",
}: {
  grievances: GrievanceSummaryItem[];
  groupBy?: "taluka" | "department";
}) {
  const [selectedTicket, setSelectedTicket] = useState<GrievanceSummaryItem | null>(
    grievances[0] || null
  );
  const [activeCluster, setActiveCluster] = useState<string | null>(null);

  const width = 760;
  const height = 470;
  const cx = width / 2;
  const cy = height / 2;

  const { nodes, edges, clusters } = useMemo(() => {
    const map = new Map<string, GrievanceSummaryItem[]>();
    for (const g of grievances.slice(0, 36)) {
      const key =
        groupBy === "taluka"
          ? g.broad_location_taluka || "Unspecified"
          : g.department_id || "General";
      const list = map.get(key) || [];
      list.push(g);
      map.set(key, list);
    }

    const clusterEntries = Array.from(map.entries())
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 8);

    const outNodes: GraphNode[] = [
      {
        id: "hub",
        label: groupBy === "taluka" ? "District Hub" : "All Depts",
        x: cx,
        y: cy,
        kind: "hub",
        count: grievances.length,
      },
    ];
    const outEdges: GraphEdge[] = [];

    const innerR = 112;
    const outerR = 192;

    clusterEntries.forEach(([key, items], cIdx) => {
      const angle = (cIdx / Math.max(1, clusterEntries.length)) * Math.PI * 2 - Math.PI / 2;
      const kx = cx + Math.cos(angle) * innerR;
      const ky = cy + Math.sin(angle) * innerR;
      const clusterId = `cluster-${key}`;

      outNodes.push({
        id: clusterId,
        label: key,
        x: kx,
        y: ky,
        kind: "cluster",
        count: items.length,
      });

      outEdges.push({
        from: "hub",
        to: clusterId,
        color: activeCluster && activeCluster !== key ? "#e0d9cc" : "#cf6d39",
      });

      const shown = items.slice(0, 5);
      const spread = Math.min(0.68, Math.max(0.26, shown.length * 0.14));
      shown.forEach((g, tIdx) => {
        const offset = shown.length === 1 ? 0 : (tIdx / (shown.length - 1) - 0.5) * spread;
        const tAngle = angle + offset;
        const tx = cx + Math.cos(tAngle) * outerR;
        const ty = cy + Math.sin(tAngle) * outerR;
        const nodeId = `ticket-${g.id}`;

        outNodes.push({
          id: nodeId,
          label: g.tracking_code.replace("GRV-", ""),
          x: tx,
          y: ty,
          kind: "ticket",
          status: g.status,
          sensitive: g.sensitive || g.identity_hiding,
          ticket: g,
        });

        outEdges.push({
          from: clusterId,
          to: nodeId,
          dashed: g.priority === "HIGH" || g.priority === "CRITICAL",
          color: activeCluster && activeCluster !== key ? "#e7e1d7" : ticketColor(g),
        });
      });
    });

    return {
      nodes: outNodes,
      edges: outEdges,
      clusters: clusterEntries.map(([name, items]) => ({ name, count: items.length })),
    };
  }, [grievances, groupBy, activeCluster]);

  const nodeById = useMemo(() => {
    const m = new Map<string, GraphNode>();
    nodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [nodes]);

  if (grievances.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-[14px] border border-dashed border-[#d6cfc2] bg-[#faf8f4] text-xs text-[#78716c]">
        No complaints available to map in the intelligence graph yet.
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Radial SVG Graph Canvas */}
      <div className="relative overflow-hidden rounded-[16px] border border-[#dfd9ce] bg-[#faf8f4] lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e6dfd4] px-4 py-2.5 text-[11px] text-[#57534e]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#161614]">
            <Sparkles className="h-3.5 w-3.5 text-[#cf6d39]" />
            Radial Incident Topology ({groupBy === "taluka" ? "Taluka → Tickets" : "Department → Tickets"})
          </span>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[10px]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#cf6d39]" /> Review
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#475569]" /> Active
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#15803d]" /> Resolved
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#be123c]" /> Sensitive
            </span>
          </div>
        </div>

        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[420px] w-full select-none"
          role="img"
          aria-label="Incident intelligence radial graph"
        >
          {/* Subtle concentric radar rings */}
          <circle cx={cx} cy={cy} r={112} fill="none" stroke="#e5dfd3" strokeDasharray="4 4" />
          <circle cx={cx} cy={cy} r={192} fill="none" stroke="#ece6dc" />
          <circle cx={cx} cy={cy} r={224} fill="none" stroke="#f0ebe2" />

          {/* Connecting edges */}
          {edges.map((e, i) => {
            const a = nodeById.get(e.from);
            const b = nodeById.get(e.to);
            if (!a || !b) return null;
            return (
              <line
                key={i}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={e.color}
                strokeOpacity={e.dashed ? 0.75 : 0.45}
                strokeWidth={e.from === "hub" ? 2 : 1.5}
                strokeDasharray={e.dashed ? "5 4" : undefined}
              />
            );
          })}

          {/* Nodes */}
          {nodes.map((n) => {
            if (n.kind === "hub") {
              return (
                <g key={n.id}>
                  <circle cx={n.x} cy={n.y} r={34} fill="#23211e" />
                  <circle cx={n.x} cy={n.y} r={40} fill="none" stroke="#cf6d39" strokeOpacity={0.35} strokeWidth={2} />
                  <text
                    x={n.x}
                    y={n.y - 3}
                    textAnchor="middle"
                    fill="#f3efe8"
                    fontSize={10}
                    fontWeight={700}
                  >
                    {n.count}
                  </text>
                  <text x={n.x} y={n.y + 10} textAnchor="middle" fill="#a8a29e" fontSize={8.5}>
                    {n.label}
                  </text>
                </g>
              );
            }

            if (n.kind === "cluster") {
              const isSelected = activeCluster === n.label;
              return (
                <g
                  key={n.id}
                  onClick={() => setActiveCluster(isSelected ? null : n.label)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={22}
                    fill={isSelected ? "#cf6d39" : "#f3efe8"}
                    stroke={isSelected ? "#23211e" : "#cf6d39"}
                    strokeWidth={2}
                  />
                  <text
                    x={n.x}
                    y={n.y + 3}
                    textAnchor="middle"
                    fill={isSelected ? "#ffffff" : "#161614"}
                    fontSize={10}
                    fontWeight={700}
                  >
                    {n.count}
                  </text>
                  <text
                    x={n.x}
                    y={n.y + 34}
                    textAnchor="middle"
                    fill="#44403c"
                    fontSize={9.5}
                    fontWeight={600}
                  >
                    {n.label.length > 12 ? `${n.label.slice(0, 11)}…` : n.label}
                  </text>
                </g>
              );
            }

            const t = n.ticket!;
            const isPicked = selectedTicket?.id === t.id;
            const color = ticketColor(t);
            const dimmed =
              Boolean(activeCluster) &&
              (groupBy === "taluka" ? t.broad_location_taluka : t.department_id) !== activeCluster;

            return (
              <g
                key={n.id}
                onClick={() => setSelectedTicket(t)}
                className="cursor-pointer"
                opacity={dimmed ? 0.25 : 1}
              >
                {isPicked && (
                  <circle cx={n.x} cy={n.y} r={16} fill="none" stroke="#23211e" strokeWidth={2} />
                )}
                <circle cx={n.x} cy={n.y} r={10.5} fill={color} stroke="#faf8f4" strokeWidth={2} />
                <text
                  x={n.x}
                  y={n.y + 20}
                  textAnchor="middle"
                  fill="#57534e"
                  fontSize={7.5}
                  fontFamily="monospace"
                >
                  {n.label.slice(-6)}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Cluster Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#e6dfd4] bg-[#f3efe8]/70 px-4 py-2.5">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setActiveCluster(null)}
            className={`rounded-[8px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
              activeCluster === null
                ? "bg-[#23211e] text-white"
                : "border border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] hover:border-[#cf6d39]"
            }`}
          >
            All clusters
          </button>
          {clusters.map((c) => (
            <button
              suppressHydrationWarning
              key={c.name}
              type="button"
              onClick={() => setActiveCluster(activeCluster === c.name ? null : c.name)}
              className={`rounded-[8px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activeCluster === c.name
                  ? "bg-[#cf6d39] text-white"
                  : "border border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] hover:border-[#cf6d39]"
              }`}
            >
              {c.name} <span className="font-mono opacity-75">({c.count})</span>
            </button>
          ))}
        </div>
      </div>

      {/* Selected Node Inspector Panel */}
      <div className="flex flex-col rounded-[16px] border border-[#dfd9ce] bg-[#faf8f4] p-4 lg:col-span-4">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#78716c]">
          Selected Incident Node
        </p>

        {selectedTicket ? (
          <div className="mt-3 flex flex-1 flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-sm font-bold text-[#161614]">
                  {selectedTicket.tracking_code}
                </span>
                <StatusBadge status={selectedTicket.status} />
              </div>

              {(selectedTicket.sensitive || selectedTicket.identity_hiding) && (
                <div className="flex items-center gap-1.5 rounded-[8px] border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-800">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Sensitive · Identity Hidden
                </div>
              )}

              <p className="font-mono text-xs leading-relaxed text-[#292524]">
                {selectedTicket.ai_summary || "Standard civic grievance record."}
              </p>

              <dl className="grid grid-cols-2 gap-2.5 border-t border-[#e6dfd4] pt-3 text-xs">
                <div>
                  <dt className="font-mono text-[10px] text-[#78716c]">Location</dt>
                  <dd className="mt-0.5 flex items-center gap-1 font-semibold text-[#161614]">
                    <MapPin className="h-3 w-3 text-[#cf6d39]" />
                    {selectedTicket.broad_location_taluka}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] text-[#78716c]">Department</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-[#161614]">
                    {selectedTicket.department_id}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] text-[#78716c]">Priority</dt>
                  <dd className="mt-1">
                    <PriorityBadge priority={selectedTicket.priority} />
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[10px] text-[#78716c]">Confidence</dt>
                  <dd className="mt-1 font-mono font-semibold text-[#161614]">
                    {selectedTicket.ai_confidence !== null
                      ? `${Math.round(selectedTicket.ai_confidence * 100)}%`
                      : "Seeded"}
                  </dd>
                </div>
              </dl>
            </div>

            <Link
              href={`/officer/grievances/${selectedTicket.id}`}
              className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-[#23211e] py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#cf6d39]"
            >
              Open Case &amp; Photo Evidence <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : (
          <p className="mt-6 text-xs text-[#78716c]">
            Click any ticket node in the graph to inspect details.
          </p>
        )}
      </div>
    </div>
  );
}
