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
import { AiCaseSummaryCard } from "@/components/AiCaseSummaryCard";
import { PriorityBadge, StatusBadge } from "@/components/Badges";
import {
  formatReasoningSummary,
  formatTimelineActor,
  formatTimelineTitle,
} from "@/lib/format-timeline";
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

function statusPillMeta(status: string, sensitive: boolean): { label: string; className: string } {
  if (sensitive) {
    return {
      label: "Sensitive",
      className: "border-rose-200 bg-rose-100/90 text-rose-800",
    };
  }
  if (status === "Resolved") {
    return {
      label: "Resolved",
      className: "border-emerald-200 bg-emerald-100/90 text-emerald-800",
    };
  }
  if (status === "Closed") {
    return {
      label: "Completed",
      className: "border-teal-200 bg-teal-100/90 text-teal-800",
    };
  }
  if (status === "In Progress") {
    return {
      label: "In Progress",
      className: "border-blue-200 bg-blue-100/90 text-blue-800",
    };
  }
  if (status === "Pending Human Review") {
    return {
      label: "Pending Review",
      className: "border-[#cf6d39]/30 bg-[#f9e7dc] text-[#9a461c]",
    };
  }
  if (status === "Reopened") {
    return {
      label: "Reopened",
      className: "border-red-200 bg-red-100/90 text-red-800",
    };
  }
  return {
    label: status || "Open",
    className: "border-[#d8d0c2] bg-[#f3efe8] text-[#57534e]",
  };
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

  // Isolated Viewport Pan & Zoom (smooth, bounded so flowchart never disappears off-screen)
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
  const worldSizeRef = useRef({ w: 634, h: 540 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const clampPan = (
    nextPan: { x: number; y: number },
    nextZoom: number,
    nextWorldW = worldSizeRef.current.w,
    nextWorldH = worldSizeRef.current.h
  ) => {
    const el = viewportRef.current;
    if (!el) return nextPan;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    const scaledW = nextWorldW * nextZoom;
    const scaledH = nextWorldH * nextZoom;
    const padX = 80;
    const padY = 64;

    const minX = scaledW <= vw ? Math.min(24, vw - scaledW - 24) : vw - scaledW - padX;
    const maxX = scaledW <= vw ? Math.max(vw - scaledW - 24, 24) : padX;
    const minY = scaledH <= vh ? Math.min(20, vh - scaledH - 20) : vh - scaledH - padY;
    const maxY = scaledH <= vh ? Math.max(vh - scaledH - 20, 20) : padY;

    return {
      x: Math.round(Math.min(maxX, Math.max(minX, nextPan.x))),
      y: Math.round(Math.min(maxY, Math.max(minY, nextPan.y))),
    };
  };

  const zoomAt = (nextZoomRaw: number, anchorX?: number, anchorY?: number) => {
    const el = viewportRef.current;
    const clampedZoom = Math.min(1.45, Math.max(0.55, Number(nextZoomRaw.toFixed(3))));
    const prevZoom = zoomRef.current;
    if (clampedZoom === prevZoom) return;
    setZoom(clampedZoom);
    setPan((p) => {
      if (!el) return p;
      const cx = anchorX ?? el.clientWidth / 2;
      const cy = anchorY ?? el.clientHeight / 2;
      const ratio = clampedZoom / prevZoom;
      const next = {
        x: cx - (cx - p.x) * ratio,
        y: cy - (cy - p.y) * ratio,
      };
      return clampPan(next, clampedZoom);
    });
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey) {
        // Gentle, smooth zoom anchored to cursor position (clamped to keep graph visible)
        const rect = el.getBoundingClientRect();
        const step = -Math.sign(e.deltaY) * Math.min(0.05, Math.abs(e.deltaY) * 0.001);
        zoomAt(zoomRef.current + step, e.clientX - rect.left, e.clientY - rect.top);
      } else {
        // Smooth bounded pan on normal wheel / trackpad scroll
        setPan((p) =>
          clampPan(
            {
              x: p.x - e.deltaX * 0.55,
              y: p.y - e.deltaY * 0.55,
            },
            zoomRef.current
          )
        );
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

  const [selectedDuplicateKey, setSelectedDuplicateKey] = useState<string | null>(null);

  const duplicateGroups = useMemo(() => {
    const byKey = new Map<string, GrievanceSummaryItem[]>();
    for (const g of complaintNodes) {
      const key = `${g.broad_location_taluka}::${g.department_id}::${g.category_id}`;
      const list = byKey.get(key) || [];
      list.push(g);
      byKey.set(key, list);
    }
    return Array.from(byKey.entries())
      .filter(([, items]) => items.length >= 2)
      .map(([key, items]) => ({
        key,
        categoryId: items[0].category_id,
        taluka: items[0].broad_location_taluka,
        items,
      }));
  }, [complaintNodes]);

  const duplicateKeyByComplaintId = useMemo(() => {
    const m = new Map<string, string>();
    for (const grp of duplicateGroups) {
      for (const item of grp.items) {
        m.set(item.id, grp.key);
      }
    }
    return m;
  }, [duplicateGroups]);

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
  const COL5_X = 1438;
  const COL5_W = 228;

  const NODE_H_T = 62;
  const GAP_T = 14;
  const NODE_H_D = 68;
  const GAP_D = 14;
  const NODE_H_C = 92;
  const GAP_C = 14;
  const NODE_H_DUP = 78;
  const GAP_DUP = 16;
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
      ? duplicateGroups.length > 0
        ? COL5_X + COL5_W + 60
        : COL4_X + COL4_W + 60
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

  // Center Departments column directly beside the SELECTED Taluka (so Umri's departments appear right next to Umri!)
  const deptStartY = selectedTaluka
    ? Math.max(TOP_PAD, Math.min(worldH - deptHeight - TOP_PAD, activeTalukaCenterY - deptHeight / 2))
    : TOP_PAD;

  const activeDeptIdx = Math.max(
    0,
    deptNodes.findIndex((d) => d.deptId === selectedDeptId)
  );
  const activeDeptCenterY = deptStartY + activeDeptIdx * (NODE_H_D + GAP_D) + NODE_H_D / 2;

  // Center Complaints column directly beside the SELECTED Department!
  const compStartY = selectedDeptId
    ? Math.max(TOP_PAD, Math.min(worldH - compHeight - TOP_PAD, activeDeptCenterY - compHeight / 2))
    : TOP_PAD;

  const bezier = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.max(48, (x2 - x1) * 0.52);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  };

  // Keep ref synced with latest world size for wheel/drag clamping
  worldSizeRef.current = { w: worldW, h: worldH };

  // Re-clamp / gently frame the graph whenever the drill-down level shrinks or expands
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const vw = el.clientWidth;
    if (selectedTaluka && selectedDeptId) {
      // Fit Taluka -> Department -> Complaints cleanly inside the viewport (no clipped right card!)
      const spanW = COL4_X + COL4_W - COL2_X + 70;
      const targetZoom = Math.min(0.86, Math.max(0.58, Number(((vw - 48) / spanW).toFixed(2))));
      setZoom(targetZoom);
      setPan(
        clampPan(
          { x: Math.round(24 - COL2_X * targetZoom), y: Math.round(16 - Math.max(0, Math.min(deptStartY, compStartY) - 42) * targetZoom) },
          targetZoom,
          worldW,
          worldH
        )
      );
    } else if (selectedTaluka) {
      const targetZoom = Math.min(0.95, Math.max(0.68, Number(((vw - 48) / worldW).toFixed(2))));
      setZoom(targetZoom);
      setPan(clampPan({ x: 24, y: 16 }, targetZoom, worldW, worldH));
    } else {
      const targetZoom = Math.min(0.95, Math.max(0.75, Number(((vw - 48) / Math.max(worldW, 600)).toFixed(2))));
      setZoom(targetZoom);
      setPan(clampPan({ x: 24, y: 16 }, targetZoom, worldW, worldH));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTaluka, selectedDeptId, districtExpanded]);

  // Also ensure pan stays inside bounds when filters change node counts/heights
  useEffect(() => {
    setPan((p) => clampPan(p, zoomRef.current, worldW, worldH));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldW, worldH]);

  const handleBack = () => {
    if (selectedComplaint) {
      setSelectedComplaint(null);
      return;
    }
    if (selectedDeptId) {
      setSelectedDeptId(null);
      return;
    }
    if (selectedTaluka) {
      setSelectedTaluka(null);
    }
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
    setPan({ x: 24, y: 16 });
  };

  const handleFit = () => {
    const el = viewportRef.current;
    if (!el) return;
    const fitW = (el.clientWidth - 48) / worldW;
    const fitH = (el.clientHeight - 48) / Math.min(worldH, 680);
    const nextZoom = Math.min(1.05, Math.max(0.55, Number(Math.min(fitW, fitH).toFixed(2))));
    setZoom(nextZoom);
    setPan(clampPan({ x: 24, y: 16 }, nextZoom, worldW, worldH));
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
    setPan(
      clampPan(
        {
          x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
          y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
        },
        zoomRef.current
      )
    );
  };

  const onPointerUp = () => {
    dragRef.current.active = false;
    setIsDragging(false);
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#f3efe8]">
      {/* Fixed Single-Row Non-Wrapping Controls Strip (never shifts search bar downward) */}
      <div className="z-20 flex h-[54px] shrink-0 flex-nowrap items-center justify-between gap-2.5 overflow-hidden px-4 sm:px-5">
        <div className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden rounded-full border border-[#d6cfc2] bg-white/95 px-3 py-1.5 text-xs shadow-xs">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              setDistrictExpanded(true);
              setSelectedTaluka(null);
              setSelectedDeptId(null);
              setSelectedComplaint(null);
            }}
            className={`shrink-0 font-semibold transition ${
              !selectedTaluka ? "text-[#cf6d39]" : "text-[#44403c] hover:text-[#161614]"
            }`}
          >
            District
          </button>
          {selectedTaluka && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#a8a29e]" />
              <button
                suppressHydrationWarning
                type="button"
                title={selectedTaluka}
                onClick={() => {
                  setSelectedDeptId(null);
                  setSelectedComplaint(null);
                }}
                className={`max-w-[110px] truncate font-semibold transition lg:max-w-[140px] ${
                  !selectedDeptId ? "text-[#cf6d39]" : "text-[#44403c] hover:text-[#161614]"
                }`}
              >
                {selectedTaluka}
              </button>
            </>
          )}
          {selectedDeptId && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#a8a29e]" />
              <button
                suppressHydrationWarning
                type="button"
                title={deptNameMap.get(selectedDeptId) || selectedDeptId}
                onClick={() => setSelectedComplaint(null)}
                className={`max-w-[130px] truncate font-semibold transition lg:max-w-[180px] ${
                  !selectedComplaint ? "text-[#cf6d39]" : "text-[#44403c] hover:text-[#161614]"
                }`}
              >
                {deptNameMap.get(selectedDeptId) || selectedDeptId}
              </button>
            </>
          )}
          {selectedComplaint && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#a8a29e]" />
              <span
                title={selectedComplaint.tracking_code}
                className="max-w-[115px] truncate font-mono font-bold text-[#cf6d39]"
              >
                {selectedComplaint.tracking_code}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-2">
          <div className="relative shrink-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8c857a]" />
            <input
              suppressHydrationWarning
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search taluka, dept, ticket..."
              className="w-[155px] rounded-full border border-[#d6cfc2] bg-white py-1.5 pl-9 pr-3 text-xs text-[#161614] shadow-xs placeholder:text-[#8c857a] focus:border-[#cf6d39] focus:outline-none xl:w-[215px]"
            />
          </div>
          <select
            suppressHydrationWarning
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="shrink-0 rounded-full border border-[#d6cfc2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#292524] shadow-xs focus:border-[#cf6d39] focus:outline-none"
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
            className="shrink-0 rounded-full border border-[#d6cfc2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#292524] shadow-xs focus:border-[#cf6d39] focus:outline-none"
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
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-xs font-semibold text-[#292524] shadow-xs hover:border-[#cf6d39]"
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
                const dy = deptStartY + idx * (NODE_H_D + GAP_D) + NODE_H_D / 2;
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
                const cy = compStartY + idx * (NODE_H_C + GAP_C) + NODE_H_C / 2;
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

            {/* Duplicate / Same-Area Complaints -> Duplicate Cluster Node */}
            {selectedTaluka &&
              selectedDeptId &&
              duplicateGroups.map((grp, grpIdx) => {
                const itemIndices = grp.items
                  .map((it) => complaintNodes.findIndex((c) => c.id === it.id))
                  .filter((i) => i >= 0);
                if (itemIndices.length < 2) return null;
                const avgCy =
                  itemIndices.reduce(
                    (sum, i) => sum + compStartY + i * (NODE_H_C + GAP_C) + NODE_H_C / 2,
                    0
                  ) / itemIndices.length;
                const dupY = Math.max(TOP_PAD, avgCy - NODE_H_DUP / 2 + grpIdx * 8);
                const dupCenterY = dupY + NODE_H_DUP / 2;
                const isDupActive =
                  selectedDuplicateKey === grp.key ||
                  (selectedComplaint && duplicateKeyByComplaintId.get(selectedComplaint.id) === grp.key);
                return itemIndices.map((i) => {
                  const cy = compStartY + i * (NODE_H_C + GAP_C) + NODE_H_C / 2;
                  return (
                    <path
                      key={`e-dup-${grp.key}-${i}`}
                      d={bezier(COL4_X + COL4_W, cy, COL5_X, dupCenterY)}
                      fill="none"
                      stroke={isDupActive ? "#d97706" : "#f59e0b"}
                      strokeWidth={isDupActive ? 2.6 : 1.8}
                      strokeDasharray="6 4"
                      strokeOpacity={isDupActive ? 1 : 0.72}
                    />
                  );
                });
              })}
          </svg>

          {/* Column 1: District Hub */}
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              if (districtExpanded) {
                // Collapsing District Hub cleanly collapses all child levels (no orphaned nodes/dangling lines!)
                setDistrictExpanded(false);
                setSelectedTaluka(null);
                setSelectedDeptId(null);
                setSelectedComplaint(null);
                setSelectedDuplicateKey(null);
              } else {
                setDistrictExpanded(true);
              }
            }}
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
                style={{ left: `${COL3_X}px`, top: `${Math.max(10, deptStartY - 26)}px` }}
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
                      top: `${deptStartY + idx * (NODE_H_D + GAP_D)}px`,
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
                style={{ left: `${COL4_X}px`, top: `${Math.max(10, compStartY - 26)}px` }}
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
                    onClick={() => {
                      setSelectedComplaint(g);
                    }}
                    style={{
                      left: `${COL4_X}px`,
                      top: `${compStartY + idx * (NODE_H_C + GAP_C)}px`,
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
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-bold text-[#161614]">
                        <FileText className="h-3 w-3 shrink-0 text-[#78716c]" />
                        <span className="truncate">{g.tracking_code}</span>
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-semibold leading-none ${statusPillMeta(g.status, sens).className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${statusDot(g.status, sens)}`} />
                        {statusPillMeta(g.status, sens).label}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-snug text-[#292524]">
                      {g.ai_summary || g.category_id}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#78716c]">
                      <span className="font-mono text-[9px] font-medium uppercase text-[#78716c]">
                        {g.priority}
                      </span>
                      <span>{new Date(g.created_at).toLocaleDateString("en-IN")}</span>
                    </div>
                    {duplicateKeyByComplaintId.has(g.id) && (
                      <span
                        title="Linked duplicate / same-area complaint"
                        className="absolute -right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white bg-amber-500"
                      />
                    )}
                  </button>
                );
              })}

              {/* Column 5: Duplicate / Same-Area Cluster Nodes */}
              {duplicateGroups.length > 0 && (
                <>
                  <p
                    style={{ left: `${COL5_X}px`, top: `${Math.max(10, compStartY - 26)}px` }}
                    className="absolute text-[10px] font-bold uppercase tracking-wider text-amber-800"
                  >
                    Duplicates ({duplicateGroups.length})
                  </p>
                  {duplicateGroups.map((grp, grpIdx) => {
                    const itemIndices = grp.items
                      .map((it) => complaintNodes.findIndex((c) => c.id === it.id))
                      .filter((i) => i >= 0);
                    const avgCy =
                      itemIndices.length > 0
                        ? itemIndices.reduce(
                            (sum, i) => sum + compStartY + i * (NODE_H_C + GAP_C) + NODE_H_C / 2,
                            0
                          ) / itemIndices.length
                        : compStartY;
                    const dupY = Math.max(TOP_PAD, avgCy - NODE_H_DUP / 2 + grpIdx * 8);
                    const active = selectedDuplicateKey === grp.key;
                    return (
                      <button
                        key={grp.key}
                        suppressHydrationWarning
                        type="button"
                        onClick={() => {
                          setSelectedDuplicateKey(active ? null : grp.key);
                          setSelectedComplaint(null);
                        }}
                        style={{
                          left: `${COL5_X}px`,
                          top: `${dupY}px`,
                          width: `${COL5_W}px`,
                          height: `${NODE_H_DUP}px`,
                        }}
                        className={`absolute rounded-xl border px-3.5 py-2.5 text-left transition ${
                          active
                            ? "border-amber-500 bg-amber-50 shadow-md ring-2 ring-amber-400/30"
                            : "border-amber-300 bg-amber-50/80 hover:border-amber-500 hover:bg-amber-50"
                        }`}
                      >
                        <span className="absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white bg-amber-500" />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-amber-950">
                            Duplicate Cluster
                          </span>
                          <span className="rounded-full bg-amber-200 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-950">
                            {grp.items.length}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[10px] text-amber-900/80">
                          {grp.taluka} · {grp.categoryId} · Click to inspect
                        </p>
                      </button>
                    );
                  })}
                </>
              )}
            </>
          )}
        </div>

        {/* Fixed Bottom-Left Smooth Zoom Controls */}
        <div className="absolute bottom-4 left-4 z-20 flex items-center gap-1 rounded-full border border-[#d6cfc2] bg-white/95 p-1 shadow-sm">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => zoomAt(zoomRef.current - 0.08)}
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
            onClick={() => zoomAt(zoomRef.current + 0.08)}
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

        {/* Fixed Right Slide-Over Duplicate Cluster Inspector */}
        {!selectedComplaint && selectedDuplicateKey && (() => {
          const grp = duplicateGroups.find((d) => d.key === selectedDuplicateKey);
          if (!grp) return null;
          return (
            <aside
              onWheel={(e) => e.stopPropagation()}
              className="absolute inset-y-3 right-4 z-30 flex w-[380px] max-w-[92%] flex-col overflow-hidden rounded-2xl border border-amber-300 bg-white shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2 border-b border-amber-200 bg-amber-50/70 p-5 pb-3.5">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                    Linked Duplicate Cluster
                  </p>
                  <h3 className="mt-0.5 text-sm font-bold text-[#161614]">
                    {grp.items.length} Complaints in {grp.taluka}
                  </h3>
                </div>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setSelectedDuplicateKey(null)}
                  aria-label="Close"
                  className="rounded-lg p-1 text-[#78716c] hover:bg-white hover:text-[#161614]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden p-4 text-xs">
                <p className="text-[11px] text-[#57534e]">
                  These complaints share the same taluka, department, and category ({grp.categoryId}). Click any ticket to inspect its full details.
                </p>
                {grp.items.map((item) => (
                  <button
                    key={item.id}
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      setSelectedDuplicateKey(null);
                      setSelectedComplaint(item);
                    }}
                    className="w-full rounded-xl border border-[#e5ded2] bg-[#faf8f4] p-3 text-left transition hover:border-[#cf6d39] hover:bg-white"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-[#161614]">
                        {item.tracking_code}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-semibold ${statusPillMeta(item.status, Boolean(item.sensitive)).className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${statusDot(item.status, Boolean(item.sensitive))}`} />
                        {statusPillMeta(item.status, Boolean(item.sensitive)).label}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#292524]">
                      {item.ai_summary || item.status}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-[#78716c]">
                      {item.priority} · {new Date(item.created_at).toLocaleDateString("en-IN")}
                    </p>
                  </button>
                ))}
              </div>
            </aside>
          );
        })()}

        {/* Fixed Right Slide-Over Complaint Inspector */}
        {selectedComplaint && (
          <aside
            onWheel={(e) => e.stopPropagation()}
            className="absolute inset-y-3 right-4 z-30 flex w-[380px] max-w-[92%] flex-col overflow-hidden rounded-2xl border border-[#dfd7c8] bg-white shadow-2xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[#eee8dc] p-5 pb-3.5">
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

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden overscroll-contain p-5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={selectedComplaint.status} />
                <PriorityBadge priority={selectedComplaint.priority} />
              </div>

              {(selectedComplaint.sensitive || selectedComplaint.identity_hiding) && (
                <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-medium text-rose-800">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>Sensitive · Identity Protected</span>
                </div>
              )}

              <AiCaseSummaryCard
                grievanceId={selectedComplaint.id}
                initialSummary={detailQ.data?.grievance?.ai_summary ?? selectedComplaint.ai_summary}
                normalizedTextEn={detailQ.data?.normalized_text_en}
                complaintText={detailQ.data?.complaint_text}
              />

              <dl className="space-y-2 border-t border-[#eee8dc] pt-3">
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#78716c]">Reported By</dt>
                  <dd className="break-words text-right font-semibold text-[#161614]">
                    {detailQ.data?.grievance?.citizen_display_name ||
                      selectedComplaint.citizen_display_name ||
                      "Citizen"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#78716c]">Taluka</dt>
                  <dd className="break-words text-right font-semibold text-[#161614]">
                    {selectedComplaint.broad_location_taluka}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#78716c]">Department</dt>
                  <dd className="break-words text-right font-semibold text-[#161614]">
                    {deptNameMap.get(selectedComplaint.department_id) ||
                      selectedComplaint.department_id}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#78716c]">Assigned To</dt>
                  <dd className="break-words text-right font-semibold text-[#161614]">
                    {detailQ.data?.grievance.assigned_to_label ||
                      selectedComplaint.assigned_to_label ||
                      "Department queue"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#78716c]">Due Date</dt>
                  <dd className="font-mono font-semibold text-[#161614]">
                    {new Date(selectedComplaint.due_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </dd>
                </div>
              </dl>

              <div className="border-t border-[#eee8dc] pt-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#78716c]">
                  Activity History
                </p>
                {detailQ.isLoading && (
                  <div className="h-16 animate-pulse rounded-lg bg-[#f3efe8]" />
                )}
                {detailQ.data && detailQ.data.audit_logs.length > 0 && (
                  <div className="space-y-2">
                    {detailQ.data.audit_logs.slice(0, 6).map((a) => (
                      <div key={a.id} className="overflow-hidden rounded-lg bg-[#f7f3ec] p-2.5">
                        <div className="flex items-center justify-between gap-2 font-semibold text-[#161614]">
                          <span className="min-w-0 truncate">{formatTimelineTitle(a.action_type)}</span>
                          <span className="shrink-0 text-[10px] font-medium text-[#78716c]">
                            {formatTimelineActor(a.actor)}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-normal [overflow-wrap:anywhere] text-[11px] leading-relaxed text-[#57534e]">
                          {formatReasoningSummary(a.reasoning_summary)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="shrink-0 border-t border-[#eee8dc] p-4">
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
