"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  ChevronRight,
  FileText,
  Layers,
  MapPin,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { PriorityBadge, StatusBadge } from "@/components/Badges";
import type { DepartmentRecord, GrievanceSummaryItem } from "@/types/api";

const RESOLVED_STATUSES = new Set(["Resolved", "Closed"]);

function statusRing(status: string, sensitive: boolean) {
  if (sensitive) return "border-rose-300 bg-rose-50/80";
  if (RESOLVED_STATUSES.has(status)) return "border-emerald-300 bg-emerald-50/60";
  if (status === "Pending Human Review") return "border-[#cf6d39]/70 bg-[#fdf6f0]";
  if (status === "In Progress") return "border-blue-300 bg-blue-50/60";
  if (status === "Reopened") return "border-red-300 bg-red-50/70";
  return "border-[#d8d0c2] bg-white";
}

function statusDot(status: string, sensitive: boolean) {
  if (sensitive) return "bg-rose-600";
  if (RESOLVED_STATUSES.has(status)) return "bg-emerald-600";
  if (status === "Pending Human Review") return "bg-[#cf6d39]";
  if (status === "In Progress") return "bg-blue-600";
  if (status === "Reopened") return "bg-red-600";
  return "bg-slate-500";
}

function edgeStroke(status: string, sensitive: boolean) {
  if (sensitive) return "#be123c";
  if (RESOLVED_STATUSES.has(status)) return "#15803d";
  if (status === "Pending Human Review") return "#cf6d39";
  if (status === "In Progress") return "#2563eb";
  if (status === "Reopened") return "#b91c1c";
  return "#94a3b8";
}

export function IncidentGraph({
  grievances,
  departments = [],
  initialSearch = "",
}: {
  grievances: GrievanceSummaryItem[];
  departments?: DepartmentRecord[];
  initialSearch?: string;
}) {
  // Progressive Drill-Down: District -> Taluka -> Department -> Complaints
  const [districtExpanded, setDistrictExpanded] = useState(true);
  const [selectedTaluka, setSelectedTaluka] = useState<string | null>(null);
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null);
  const [selectedComplaint, setSelectedComplaint] = useState<GrievanceSummaryItem | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");

  // Isolated Viewport Pan & Zoom (smooth, gentle, never zooms sidebar/page)
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 24, y: 20 });
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey) {
        // Gentle, smooth zoom (proportional & clamped)
        const step = -Math.sign(e.deltaY) * Math.min(0.04, Math.abs(e.deltaY) * 0.0008);
        setZoom((z) => Math.min(1.5, Math.max(0.5, Number((z + step).toFixed(3)))));
      } else {
        // Smooth pan on normal wheel / trackpad scroll
        setPan((p) => ({
          x: p.x - e.deltaX * 0.55,
          y: p.y - e.deltaY * 0.55,
        }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const deptNameMap = useMemo(() => {
    const m = new Map<string, string>();
    departments.forEach((d) => m.set(d.department_id, d.department_name));
    return m;
  }, [departments]);

  const filteredGrievances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return grievances.filter((g) => {
      if (statusFilter && g.status !== statusFilter) return false;
      if (priorityFilter && g.priority !== priorityFilter) return false;
      if (!q) return true;
      const dName = (deptNameMap.get(g.department_id) || "").toLowerCase();
      return (
        g.tracking_code.toLowerCase().includes(q) ||
        (g.ai_summary || "").toLowerCase().includes(q) ||
        (g.broad_location_taluka || "").toLowerCase().includes(q) ||
        g.department_id.toLowerCase().includes(q) ||
        dName.includes(q)
      );
    });
  }, [grievances, searchQuery, statusFilter, priorityFilter, deptNameMap]);

  const districtStats = useMemo(() => {
    const total = filteredGrievances.length;
    const resolved = filteredGrievances.filter((g) => RESOLVED_STATUSES.has(g.status)).length;
    const pending = total - resolved;
    const critical = filteredGrievances.filter(
      (g) => !RESOLVED_STATUSES.has(g.status) && (g.priority === "CRITICAL" || g.priority === "HIGH")
    ).length;
    return { total, pending, resolved, critical };
  }, [filteredGrievances]);

  const talukaNodes = useMemo(() => {
    const map = new Map<string, GrievanceSummaryItem[]>();
    for (const g of filteredGrievances) {
      const t = g.broad_location_taluka || "Unspecified";
      const list = map.get(t) || [];
      list.push(g);
      map.set(t, list);
    }
    return Array.from(map.entries())
      .map(([taluka, items]) => {
        const resolved = items.filter((i) => RESOLVED_STATUSES.has(i.status)).length;
        return { taluka, total: items.length, open: items.length - resolved, resolved };
      })
      .sort((a, b) => b.total - a.total || a.taluka.localeCompare(b.taluka));
  }, [filteredGrievances]);

  const deptNodes = useMemo(() => {
    if (!selectedTaluka) return [];
    const now = Date.now();
    const map = new Map<string, GrievanceSummaryItem[]>();
    for (const g of filteredGrievances) {
      if ((g.broad_location_taluka || "Unspecified") !== selectedTaluka) continue;
      const list = map.get(g.department_id) || [];
      list.push(g);
      map.set(g.department_id, list);
    }
    return Array.from(map.entries())
      .map(([deptId, items]) => {
        const resolved = items.filter((i) => RESOLVED_STATUSES.has(i.status)).length;
        const pending = items.length - resolved;
        const critical = items.filter(
          (i) =>
            !RESOLVED_STATUSES.has(i.status) &&
            (i.priority === "CRITICAL" ||
              i.priority === "HIGH" ||
              new Date(i.due_at).getTime() < now)
        ).length;
        return {
          deptId,
          deptName: deptNameMap.get(deptId) || deptId,
          total: items.length,
          pending,
          resolved,
          critical,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [filteredGrievances, selectedTaluka, deptNameMap]);

  const complaintNodes = useMemo(() => {
    if (!selectedTaluka || !selectedDeptId) return [];
    return filteredGrievances.filter(
      (g) =>
        (g.broad_location_taluka || "Unspecified") === selectedTaluka &&
        g.department_id === selectedDeptId
    );
  }, [filteredGrievances, selectedTaluka, selectedDeptId]);

  const detailQ = useQuery({
    queryKey: ["graph-complaint-detail", selectedComplaint?.id],
    queryFn: () => api.getGrievance(selectedComplaint!.id),
    enabled: Boolean(selectedComplaint?.id),
    staleTime: 20_000,
  });

  // ── Deterministic world coordinates for crisp Bezier connecting edges ──
  const COL1_X = 24;
  const COL1_W = 224;
  const COL2_X = 338;
  const COL2_W = 236;
  const COL3_X = 664;
  const COL3_W = 278;
  const COL4_X = 1032;
  const COL4_W = 320;

  const NODE_H_T = 62;
  const GAP_T = 14;
  const NODE_H_D = 68;
  const GAP_D = 14;
  const NODE_H_C = 92;
  const GAP_C = 14;
  const TOP_PAD = 42;

  const talukaHeight = talukaNodes.length
    ? talukaNodes.length * NODE_H_T + (talukaNodes.length - 1) * GAP_T
    : 120;
  const deptHeight = deptNodes.length
    ? deptNodes.length * NODE_H_D + (deptNodes.length - 1) * GAP_D
    : 120;
  const compHeight = complaintNodes.length
    ? complaintNodes.length * NODE_H_C + (complaintNodes.length - 1) * GAP_C
    : 120;

  const worldH = Math.max(540, TOP_PAD * 2 + Math.max(talukaHeight, deptHeight, compHeight));
  const worldW =
    selectedTaluka && selectedDeptId
      ? COL4_X + COL4_W + 60
      : selectedTaluka
        ? COL3_X + COL3_W + 60
        : districtExpanded
          ? COL2_X + COL2_W + 60
          : COL1_X + COL1_W + 60;

  const rootH = 186;
  const rootY = TOP_PAD + Math.max(0, (Math.min(talukaHeight, 440) - rootH) / 2);
  const rootCenterY = rootY + rootH / 2;

  const activeTalukaIdx = Math.max(
    0,
    talukaNodes.findIndex((t) => t.taluka === selectedTaluka)
  );
  const activeTalukaCenterY = TOP_PAD + activeTalukaIdx * (NODE_H_T + GAP_T) + NODE_H_T / 2;

  const activeDeptIdx = Math.max(
    0,
    deptNodes.findIndex((d) => d.deptId === selectedDeptId)
  );
  const activeDeptCenterY = TOP_PAD + activeDeptIdx * (NODE_H_D + GAP_D) + NODE_H_D / 2;

  const bezier = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(48, (x2 - x1) * 0.52);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  };

  const handleBack = () => {
    if (selectedComplaint) setSelectedComplaint(null);
    else if (selectedDeptId) setSelectedDeptId(null);
    else if (selectedTaluka) setSelectedTaluka(null);
  };

  const handleReset = () => {
    setDistrictExpanded(true);
    setSelectedTaluka(null);
    setSelectedDeptId(null);
    setSelectedComplaint(null);
    setSearchQuery("");
    setStatusFilter("");
    setPriorityFilter("");
    setZoom(0.92);
    setPan({ x: 24, y: 20 });
  };

  const handleFit = () => {
    const el = viewportRef.current;
    if (!el) return;
    const fitW = (el.clientWidth - 48) / worldW;
    const fitH = (el.clientHeight - 48) / Math.min(worldH, 680);
    setZoom(Math.min(1.05, Math.max(0.55, Number(Math.min(fitW, fitH).toFixed(2)))));
    setPan({ x: 24, y: 16 });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a, input, select, aside")) return;
    setIsDragging(true);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const onPointerUp = () => {
    dragRef.current.active = false;
    setIsDragging(false);
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#f3efe8]">
      {/* Fixed Non-Overlapping Controls Strip (breadcrumbs + rounded search/filters) */}
      <div className="z-20 flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 pt-3.5 pb-2.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-1.5 rounded-full border border-[#d6cfc2] bg-white/95 px-3.5 py-1.5 text-xs shadow-xs">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              setDistrictExpanded(true);
              setSelectedTaluka(null);
              setSelectedDeptId(null);
              setSelectedComplaint(null);
            }}
            className={`font-semibold transition ${
              !selectedTaluka ? "text-[#cf6d39]" : "text-[#44403c] hover:text-[#161614]"
            }`}
          >
            District
          </button>
          {selectedTaluka && (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-[#a8a29e]" />
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => {
                  setSelectedDeptId(null);
                  setSelectedComplaint(null);
                }}
                className={`font-semibold transition ${
                  !selectedDeptId ? "text-[#cf6d39]" : "text-[#44403c] hover:text-[#161614]"
                }`}
              >
                {selectedTaluka}
              </button>
            </>
          )}
          {selectedDeptId && (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-[#a8a29e]" />
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setSelectedComplaint(null)}
                className={`max-w-[180px] truncate font-semibold transition ${
                  !selectedComplaint ? "text-[#cf6d39]" : "text-[#44403c] hover:text-[#161614]"
                }`}
              >
                {deptNameMap.get(selectedDeptId) || selectedDeptId}
              </button>
            </>
          )}
          {selectedComplaint && (
            <>
              <ChevronRight className="h-3.5 w-3.5 text-[#a8a29e]" />
              <span className="font-mono font-bold text-[#cf6d39]">
                {selectedComplaint.tracking_code}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8c857a]" />
            <input
              suppressHydrationWarning
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search taluka, dept, ticket..."
              className="w-[185px] rounded-full border border-[#d6cfc2] bg-white py-1.5 pl-9 pr-3 text-xs text-[#161614] shadow-xs placeholder:text-[#8c857a] focus:border-[#cf6d39] focus:outline-none sm:w-[220px]"
            />
          </div>
          <select
            suppressHydrationWarning
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-xs font-medium text-[#292524] shadow-xs focus:border-[#cf6d39] focus:outline-none"
          >
            <option value="">All Status</option>
            <option value="Pending Human Review">In Review</option>
            <option value="In Progress">In Progress</option>
            <option value="Reopened">Reopened</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </select>
          <select
            suppressHydrationWarning
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-xs font-medium text-[#292524] shadow-xs focus:border-[#cf6d39] focus:outline-none"
          >
            <option value="">All Priority</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>
          {(selectedTaluka || selectedDeptId || selectedComplaint) && (
            <button
              suppressHydrationWarning
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-1 rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-xs font-semibold text-[#292524] shadow-xs hover:border-[#cf6d39]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
          )}
        </div>
      </div>

      {/* Isolated Pan & Zoom Dot-Grid Graph Viewport */}
      <div
        ref={viewportRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        className={`relative min-h-0 flex-1 overflow-hidden select-none ${
          isDragging ? "cursor-grabbing" : "cursor-grab"
        }`}
        style={{
          backgroundImage: "radial-gradient(#d2c9b8 1.15px, transparent 1.15px)",
          backgroundSize: `${22 * zoom}px ${22 * zoom}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        {/* Transformed Canvas Stage (ONLY this layer scales & pans!) */}
        <div
          className={`absolute left-0 top-0 origin-top-left ${
            isDragging ? "" : "transition-transform duration-150 ease-out"
          }`}
          style={{
            width: `${worldW}px`,
            height: `${worldH}px`,
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          }}
        >
          {/* Smooth Curved Bezier SVG Connectors */}
          <svg
            width={worldW}
            height={worldH}
            className="pointer-events-none absolute inset-0"
          >
            {/* District Hub -> Talukas */}
            {districtExpanded &&
              talukaNodes.map((t, idx) => {
                const ty = TOP_PAD + idx * (NODE_H_T + GAP_T) + NODE_H_T / 2;
                const active = selectedTaluka === t.taluka;
                return (
                  <path
                    key={`e-dt-${t.taluka}`}
                    d={bezier(COL1_X + COL1_W, rootCenterY, COL2_X, ty)}
                    fill="none"
                    stroke={active ? "#cf6d39" : "#d0c7b7"}
                    strokeWidth={active ? 2.6 : 1.5}
                    strokeOpacity={active ? 1 : 0.78}
                  />
                );
              })}

            {/* Selected Taluka -> Departments */}
            {selectedTaluka &&
              deptNodes.map((d, idx) => {
                const dy = TOP_PAD + idx * (NODE_H_D + GAP_D) + NODE_H_D / 2;
                const active = selectedDeptId === d.deptId;
                return (
                  <path
                    key={`e-td-${d.deptId}`}
                    d={bezier(COL2_X + COL2_W, activeTalukaCenterY, COL3_X, dy)}
                    fill="none"
                    stroke={active ? "#cf6d39" : "#cbc1b0"}
                    strokeWidth={active ? 2.6 : 1.5}
                  />
                );
              })}

            {/* Selected Department -> Complaints */}
            {selectedTaluka &&
              selectedDeptId &&
              complaintNodes.map((g, idx) => {
                const cy = TOP_PAD + idx * (NODE_H_C + GAP_C) + NODE_H_C / 2;
                const active = selectedComplaint?.id === g.id;
                const sens = Boolean(g.sensitive || g.identity_hiding);
                return (
                  <path
                    key={`e-dc-${g.id}`}
                    d={bezier(COL3_X + COL3_W, activeDeptCenterY, COL4_X, cy)}
                    fill="none"
                    stroke={active ? edgeStroke(g.status, sens) : "#cbc1b0"}
                    strokeWidth={active ? 2.6 : 1.5}
                  />
                );
              })}
          </svg>

          {/* Column 1: District Hub */}
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setDistrictExpanded((p) => !p)}
            style={{ left: `${COL1_X}px`, top: `${rootY}px`, width: `${COL1_W}px`, height: `${rootH}px` }}
            className="absolute rounded-2xl border border-[#cf6d39]/40 bg-[#24221f] p-4 text-left text-white shadow-xl transition hover:border-[#cf6d39]"
          >
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#f2aa82]">
              <Layers className="h-3.5 w-3.5" />
              District Hub
            </span>
            <p className="mt-1 text-base font-bold">Nanded District</p>
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px]">
              <div className="rounded-lg bg-white/10 px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none">{districtStats.total}</p>
                <p className="mt-0.5 text-[9px] text-white/70">Total</p>
              </div>
              <div className="rounded-lg bg-white/10 px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none text-[#f2aa82]">
                  {districtStats.pending}
                </p>
                <p className="mt-0.5 text-[9px] text-white/70">Pending</p>
              </div>
              <div className="rounded-lg bg-white/10 px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none text-emerald-300">
                  {districtStats.resolved}
                </p>
                <p className="mt-0.5 text-[9px] text-white/70">Resolved</p>
              </div>
              <div className="rounded-lg bg-white/10 px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none text-rose-300">
                  {districtStats.critical}
                </p>
                <p className="mt-0.5 text-[9px] text-white/70">Critical</p>
              </div>
            </div>
            <span className="absolute -right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border-2 border-[#24221f] bg-[#cf6d39]" />
          </button>

          {/* Column 2 Label & Nodes: Talukas */}
          {districtExpanded && (
            <>
              <p
                style={{ left: `${COL2_X}px`, top: "14px" }}
                className="absolute text-[10px] font-bold uppercase tracking-wider text-[#78716c]"
              >
                Talukas ({talukaNodes.length})
              </p>
              {talukaNodes.map((t, idx) => {
                const active = selectedTaluka === t.taluka;
                return (
                  <button
                    key={t.taluka}
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      setSelectedTaluka(active ? null : t.taluka);
                      setSelectedDeptId(null);
                      setSelectedComplaint(null);
                    }}
                    style={{
                      left: `${COL2_X}px`,
                      top: `${TOP_PAD + idx * (NODE_H_T + GAP_T)}px`,
                      width: `${COL2_W}px`,
                      height: `${NODE_H_T}px`,
                    }}
                    className={`absolute rounded-xl border px-3.5 py-2 text-left transition ${
                      active
                        ? "border-[#cf6d39] bg-white shadow-md ring-2 ring-[#cf6d39]/20"
                        : "border-[#dcd4c6] bg-[#faf8f4] hover:border-[#b9b0a1] hover:bg-white"
                    }`}
                  >
                    <span
                      className={`absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#cf6d39]" : "bg-[#c8bfb0]"
                      }`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-[#cf6d39]" />
                        <span className="truncate text-xs font-bold text-[#161614]">{t.taluka}</span>
                      </span>
                      <span className="rounded-full bg-[#f0ebe2] px-2 py-0.5 font-mono text-[10px] font-bold text-[#44403c]">
                        {t.total}
                      </span>
                    </div>
                    <p className="mt-0.5 pl-5 text-[10px] text-[#78716c]">
                      {t.open} open · {t.resolved} resolved
                    </p>
                    <span
                      className={`absolute -right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#cf6d39]" : "bg-[#c8bfb0]"
                      }`}
                    />
                  </button>
                );
              })}
            </>
          )}

          {/* Column 3 Label & Nodes: Departments inside Selected Taluka */}
          {selectedTaluka && (
            <>
              <p
                style={{ left: `${COL3_X}px`, top: "14px" }}
                className="absolute text-[10px] font-bold uppercase tracking-wider text-[#78716c]"
              >
                Departments in {selectedTaluka} ({deptNodes.length})
              </p>
              {deptNodes.map((d, idx) => {
                const active = selectedDeptId === d.deptId;
                return (
                  <button
                    key={d.deptId}
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      setSelectedDeptId(active ? null : d.deptId);
                      setSelectedComplaint(null);
                    }}
                    style={{
                      left: `${COL3_X}px`,
                      top: `${TOP_PAD + idx * (NODE_H_D + GAP_D)}px`,
                      width: `${COL3_W}px`,
                      height: `${NODE_H_D}px`,
                    }}
                    className={`absolute rounded-xl border px-3.5 py-2.5 text-left transition ${
                      active
                        ? "border-[#cf6d39] bg-white shadow-md ring-2 ring-[#cf6d39]/20"
                        : "border-[#dcd4c6] bg-[#faf8f4] hover:border-[#b9b0a1] hover:bg-white"
                    }`}
                  >
                    <span
                      className={`absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#cf6d39]" : "bg-[#c8bfb0]"
                      }`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 shrink-0 text-[#cf6d39]" />
                        <span className="truncate text-xs font-bold text-[#161614]">
                          {d.deptName}
                        </span>
                      </span>
                      <span className="rounded-full bg-[#f0ebe2] px-2 py-0.5 font-mono text-[10px] font-bold text-[#44403c]">
                        {d.total}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 pl-5 text-[10px] text-[#78716c]">
                      <span>{d.pending} pending</span>
                      <span className="text-emerald-700">{d.resolved} done</span>
                      {d.critical > 0 && (
                        <span className="font-semibold text-rose-700">{d.critical} critical</span>
                      )}
                    </div>
                    <span
                      className={`absolute -right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#cf6d39]" : "bg-[#c8bfb0]"
                      }`}
                    />
                  </button>
                );
              })}
            </>
          )}

          {/* Column 4 Label & Nodes: Complaints for Selected Taluka + Department */}
          {selectedTaluka && selectedDeptId && (
            <>
              <p
                style={{ left: `${COL4_X}px`, top: "14px" }}
                className="absolute text-[10px] font-bold uppercase tracking-wider text-[#78716c]"
              >
                Complaints ({complaintNodes.length})
              </p>
              {complaintNodes.map((g, idx) => {
                const isPicked = selectedComplaint?.id === g.id;
                const sens = Boolean(g.sensitive || g.identity_hiding);
                return (
                  <button
                    key={g.id}
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setSelectedComplaint(g)}
                    style={{
                      left: `${COL4_X}px`,
                      top: `${TOP_PAD + idx * (NODE_H_C + GAP_C)}px`,
                      width: `${COL4_W}px`,
                      height: `${NODE_H_C}px`,
                    }}
                    className={`absolute rounded-xl border px-3.5 py-2.5 text-left transition ${statusRing(g.status, sens)} ${
                      isPicked ? "ring-2 ring-[#24221f]/30 shadow-md" : "hover:shadow-sm"
                    }`}
                  >
                    <span
                      className={`absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${statusDot(g.status, sens)}`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-[#161614]">
                        <FileText className="h-3 w-3 text-[#78716c]" />
                        {g.tracking_code}
                      </span>
                      <span className="font-mono text-[10px] font-semibold text-[#57534e]">
                        {g.priority}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-snug text-[#292524]">
                      {g.ai_summary || g.category_id}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#78716c]">
                      <span>{g.status}</span>
                      <span>{new Date(g.created_at).toLocaleDateString("en-IN")}</span>
                    </div>
                  </button>
                );
              })}
            </>
          )}
        </div>

        {/* Fixed Bottom-Left Smooth Zoom Controls */}
        <div className="absolute bottom-4 left-4 z-20 flex items-center gap-1 rounded-full border border-[#d6cfc2] bg-white/95 p-1 shadow-sm">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.08).toFixed(2))))}
            aria-label="Zoom out"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#44403c] hover:bg-[#f3efe8]"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] font-semibold text-[#292524]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.08).toFixed(2))))}
            aria-label="Zoom in"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#44403c] hover:bg-[#f3efe8]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            suppressHydrationWarning
            type="button"
            onClick={handleFit}
            title="Fit to screen"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#44403c] hover:bg-[#f3efe8]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            suppressHydrationWarning
            type="button"
            onClick={handleReset}
            title="Reset view"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#44403c] hover:bg-[#f3efe8]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Fixed Right Slide-Over Complaint Inspector */}
        {selectedComplaint && (
          <aside className="absolute inset-y-3 right-4 z-30 flex w-[360px] max-w-[92%] flex-col overflow-hidden rounded-2xl border border-[#dfd7c8] bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-2 border-b border-[#eee8dc] p-5 pb-3.5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#78716c]">
                  Complaint Details
                </p>
                <h3 className="mt-0.5 font-mono text-sm font-bold text-[#161614]">
                  {selectedComplaint.tracking_code}
                </h3>
              </div>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setSelectedComplaint(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-[#78716c] hover:bg-[#f3efe8] hover:text-[#161614]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={selectedComplaint.status} />
                <PriorityBadge priority={selectedComplaint.priority} />
              </div>

              {(selectedComplaint.sensitive || selectedComplaint.identity_hiding) && (
                <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-medium text-rose-800">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Sensitive · Identity Protected
                </div>
              )}

              <p className="text-sm font-medium leading-relaxed text-[#1c1917]">
                {detailQ.data?.complaint_text ||
                  selectedComplaint.ai_summary ||
                  "Standard grievance record."}
              </p>

              <dl className="space-y-2 border-t border-[#eee8dc] pt-3">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#78716c]">Taluka</dt>
                  <dd className="font-semibold text-[#161614]">
                    {selectedComplaint.broad_location_taluka}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#78716c]">Department</dt>
                  <dd className="truncate font-semibold text-[#161614]">
                    {deptNameMap.get(selectedComplaint.department_id) ||
                      selectedComplaint.department_id}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#78716c]">Assigned To</dt>
                  <dd className="font-semibold text-[#161614]">
                    {detailQ.data?.grievance.assigned_to_label ||
                      selectedComplaint.assigned_to_label ||
                      "Department queue"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#78716c]">SLA Due</dt>
                  <dd className="font-mono font-semibold text-[#161614]">
                    {new Date(selectedComplaint.due_at).toLocaleDateString("en-IN")}
                  </dd>
                </div>
              </dl>

              <div className="border-t border-[#eee8dc] pt-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#78716c]">
                  Status Timeline
                </p>
                {detailQ.isLoading && (
                  <div className="h-16 animate-pulse rounded-lg bg-[#f3efe8]" />
                )}
                {detailQ.data && detailQ.data.audit_logs.length > 0 && (
                  <div className="space-y-2">
                    {detailQ.data.audit_logs.slice(0, 6).map((a) => (
                      <div key={a.id} className="rounded-lg bg-[#f7f3ec] p-2.5">
                        <div className="flex items-center justify-between gap-2 font-semibold text-[#161614]">
                          <span>{a.action_type.replaceAll("_", " ")}</span>
                          <span className="font-mono text-[10px] text-[#78716c]">
                            {a.actor.replaceAll("_", " ")}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#57534e]">{a.reasoning_summary}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-[#eee8dc] p-4">
              <Link
                href={`/officer/grievances/${selectedComplaint.id}`}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#24221f] py-2.5 text-xs font-semibold text-white transition hover:bg-[#cf6d39]"
              >
                Open Full Complaint Page <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
