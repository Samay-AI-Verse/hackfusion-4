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
  if (status === "Pending Human Review") return "border-amber-300 bg-amber-50/70";
  if (status === "In Progress") return "border-blue-300 bg-blue-50/60";
  if (status === "Reopened") return "border-red-300 bg-red-50/70";
  return "border-slate-200 bg-white";
}

function statusDot(status: string, sensitive: boolean) {
  if (sensitive) return "bg-rose-600";
  if (RESOLVED_STATUSES.has(status)) return "bg-emerald-600";
  if (status === "Pending Human Review") return "bg-amber-500";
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
      className: "border-amber-200 bg-amber-100/90 text-amber-800",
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
    className: "border-slate-200 bg-[#f4f6f9] text-[#5f6773]",
  };
}

function edgeStroke(status: string, sensitive: boolean) {
  if (sensitive) return "#be123c";
  if (RESOLVED_STATUSES.has(status)) return "#15803d";
  if (status === "Pending Human Review") return "#d97706";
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

  const categoriesQ = useQuery({
    queryKey: ["categories-list"],
    queryFn: api.listCategories,
    staleTime: 10 * 60_000,
  });

  const categoryMap = useMemo(() => {
    const m = new Map<string, { category: string; subcategory: string }>();
    (categoriesQ.data || []).forEach((c) =>
      m.set(c.category_id, { category: c.category, subcategory: c.subcategory })
    );
    return m;
  }, [categoriesQ.data]);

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
    const GENERIC_LOC = new Set([
      "nanded",
      "unspecified",
      "protected locality",
      "unknown",
      "city",
      "town",
      "district",
    ]);
    const STOP_WORDS = new Set([
      "the", "and", "for", "with", "near", "from", "have", "has", "been", "this", "that",
      "there", "are", "was", "were", "in", "at", "on", "of", "to", "is", "a", "an",
      "problem", "issue", "complaint", "report", "reported", "bro", "hii", "hi", "sir",
      "days", "day", "duration", "nanded", "district", "bk", "road", "street", "area",
      "nagar", "nager", "colony", "main",
    ]);
    const normLoc = (raw?: string | null) =>
      (raw || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\bnager\b/g, "nagar")
        .replace(/\s+/g, " ")
        .trim();
    const locTokens = (raw?: string | null) =>
      normLoc(raw)
        .split(" ")
        .filter((t) => t.length >= 3 && !GENERIC_LOC.has(t) && t !== "bk" && t !== "road" && t !== "street");
    const problemTokens = (g: GrievanceSummaryItem) => {
      const txt = `${g.ai_summary || ""} ${g.policy_gate_reason || ""}`
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ");
      return new Set(txt.split(/\s+/).filter((t) => t.length >= 4 && !STOP_WORDS.has(t)));
    };
    const isSameIncident = (a: GrievanceSummaryItem, b: GrievanceSummaryItem): boolean => {
      if (a.category_id !== b.category_id || a.department_id !== b.department_id) return false;
      const la = normLoc(a.broad_location_locality);
      const lb = normLoc(b.broad_location_locality);
      // Never cluster generic / taluka-only / protected localities as duplicates
      if (!la || !lb || GENERIC_LOC.has(la) || GENERIC_LOC.has(lb)) return false;
      // Same specific street/locality check (exact match OR strong street token overlap)
      const ta = new Set(locTokens(la));
      const tb = new Set(locTokens(lb));
      const locOverlap = [...ta].filter((x) => tb.has(x)).length;
      const sameStreet = la === lb || (ta.size > 0 && tb.size > 0 && locOverlap >= Math.min(ta.size, tb.size));
      if (!sameStreet) return false;
      // Time-window check: true burst duplicates must be within 14 days
      const daysApart = Math.abs(new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) / 86_400_000;
      if (Number.isFinite(daysApart) && daysApart > 14) return false;
      // Problem text similarity check (avoid merging unrelated issues on same street)
      const pa = problemTokens(a);
      const pb = problemTokens(b);
      if (pa.size > 0 && pb.size > 0) {
        const inter = [...pa].filter((x) => pb.has(x)).length;
        const union = new Set([...pa, ...pb]).size;
        if (union > 0 && inter / union < 0.2) return false;
      }
      return true;
    };

    // Union-Find clustering on real street + problem similarity + 14d window
    const parent = complaintNodes.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const union = (x: number, y: number) => {
      const rx = find(x);
      const ry = find(y);
      if (rx !== ry) parent[rx] = ry;
    };
    for (let i = 0; i < complaintNodes.length; i++) {
      for (let j = i + 1; j < complaintNodes.length; j++) {
        if (isSameIncident(complaintNodes[i], complaintNodes[j])) union(i, j);
      }
    }
    const groups = new Map<number, GrievanceSummaryItem[]>();
    complaintNodes.forEach((g, i) => {
      const r = find(i);
      const list = groups.get(r) || [];
      list.push(g);
      groups.set(r, list);
    });
    return Array.from(groups.values())
      .filter((items) => items.length >= 2)
      .map((items) => {
        const street = items[0].broad_location_locality || items[0].broad_location_taluka;
        const key = `${normLoc(street)}::${items[0].department_id}::${items[0].category_id}`;
        return {
          key,
          categoryId: items[0].category_id,
          taluka: street,
          items,
        };
      });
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
  const GAP_DUP = 24;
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
  const dupHeight = duplicateGroups.length
    ? duplicateGroups.length * NODE_H_DUP + (duplicateGroups.length - 1) * GAP_DUP
    : 0;

  const worldH = Math.max(540, TOP_PAD * 2 + Math.max(talukaHeight, deptHeight, compHeight, dupHeight));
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

  // Compute collision-free Y positions for Duplicate Cluster nodes (shared by SVG edges & boxes)
  const dupYByKey = useMemo(() => {
    const map = new Map<string, number>();
    if (!selectedTaluka || !selectedDeptId || duplicateGroups.length === 0) return map;

    const entries = duplicateGroups.map((grp, idx) => {
      const itemIndices = grp.items
        .map((it) => complaintNodes.findIndex((c) => c.id === it.id))
        .filter((i) => i >= 0);
      const avgCy =
        itemIndices.length > 0
          ? itemIndices.reduce(
              (sum, i) => sum + compStartY + i * (NODE_H_C + GAP_C) + NODE_H_C / 2,
              0
            ) / itemIndices.length
          : compStartY + NODE_H_DUP / 2;
      return { key: grp.key, idx, desiredTop: avgCy - NODE_H_DUP / 2 };
    });

    entries.sort((a, b) => a.desiredTop - b.desiredTop || a.idx - b.idx);

    const minStep = NODE_H_DUP + GAP_DUP;
    const ys = entries.map((e) => Math.max(TOP_PAD, e.desiredTop));

    // Forward pass: push down any box that would overlap the previous box
    for (let i = 1; i < ys.length; i++) {
      if (ys[i] < ys[i - 1] + minStep) {
        ys[i] = ys[i - 1] + minStep;
      }
    }

    // Center the resolved block around the average desired center when pushed apart
    if (ys.length > 1) {
      const avgDesired = entries.reduce((s, e) => s + e.desiredTop, 0) / entries.length;
      const avgActual = ys.reduce((s, y) => s + y, 0) / ys.length;
      const shift = avgDesired - avgActual;
      for (let i = 0; i < ys.length; i++) {
        ys[i] += shift;
      }
    }

    // Clamp top-to-bottom within world bounds without introducing overlaps
    const maxBottomTop = Math.max(TOP_PAD, worldH - TOP_PAD - NODE_H_DUP);
    if (ys[ys.length - 1] > maxBottomTop) {
      ys[ys.length - 1] = maxBottomTop;
      for (let i = ys.length - 2; i >= 0; i--) {
        if (ys[i] > ys[i + 1] - minStep) {
          ys[i] = ys[i + 1] - minStep;
        }
      }
    }
    if (ys[0] < TOP_PAD) {
      ys[0] = TOP_PAD;
      for (let i = 1; i < ys.length; i++) {
        if (ys[i] < ys[i - 1] + minStep) {
          ys[i] = ys[i - 1] + minStep;
        }
      }
    }

    entries.forEach((e, i) => map.set(e.key, Math.round(ys[i])));
    return map;
  }, [selectedTaluka, selectedDeptId, duplicateGroups, complaintNodes, compStartY, worldH]);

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
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#f4f6f9]">
      {/* Fixed Single-Row Non-Wrapping Controls Strip (never shifts search bar downward) */}
      <div className="z-20 flex h-[54px] shrink-0 flex-nowrap items-center justify-between gap-2.5 overflow-hidden px-4 sm:px-5">
        <div className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden rounded-full border border-[#e2e8f0] bg-white/95 px-3 py-1.5 text-xs shadow-xs">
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
              !selectedTaluka ? "text-[#5a8bd6]" : "text-[#374151] hover:text-[#14161a]"
            }`}
          >
            District
          </button>
          {selectedTaluka && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#9aa2ae]" />
              <button
                suppressHydrationWarning
                type="button"
                title={selectedTaluka}
                onClick={() => {
                  setSelectedDeptId(null);
                  setSelectedComplaint(null);
                }}
                className={`max-w-[110px] truncate font-semibold transition lg:max-w-[140px] ${
                  !selectedDeptId ? "text-[#5a8bd6]" : "text-[#374151] hover:text-[#14161a]"
                }`}
              >
                {selectedTaluka}
              </button>
            </>
          )}
          {selectedDeptId && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#9aa2ae]" />
              <button
                suppressHydrationWarning
                type="button"
                title={deptNameMap.get(selectedDeptId) || selectedDeptId}
                onClick={() => setSelectedComplaint(null)}
                className={`max-w-[130px] truncate font-semibold transition lg:max-w-[180px] ${
                  !selectedComplaint ? "text-[#5a8bd6]" : "text-[#374151] hover:text-[#14161a]"
                }`}
              >
                {deptNameMap.get(selectedDeptId) || selectedDeptId}
              </button>
            </>
          )}
          {selectedComplaint && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#9aa2ae]" />
              <span
                title={selectedComplaint.tracking_code}
                className="max-w-[115px] truncate font-mono font-bold text-[#5a8bd6]"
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
              className="w-[155px] rounded-full border border-[#e2e8f0] bg-white py-1.5 pl-9 pr-3 text-xs text-[#14161a] shadow-xs placeholder:text-[#8c857a] focus:border-[#5a8bd6] focus:outline-none xl:w-[215px]"
            />
          </div>
          <select
            suppressHydrationWarning
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="shrink-0 rounded-full border border-[#e2e8f0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1f2937] shadow-xs focus:border-[#5a8bd6] focus:outline-none"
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
            className="shrink-0 rounded-full border border-[#e2e8f0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1f2937] shadow-xs focus:border-[#5a8bd6] focus:outline-none"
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
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#e2e8f0] bg-white px-3 py-1.5 text-xs font-semibold text-[#1f2937] shadow-xs hover:border-[#5a8bd6]"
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
                    stroke={active ? "#2563eb" : "#cbd5e1"}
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
                    stroke={active ? "#2563eb" : "#cbd5e1"}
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
              duplicateGroups.map((grp) => {
                const itemIndices = grp.items
                  .map((it) => complaintNodes.findIndex((c) => c.id === it.id))
                  .filter((i) => i >= 0);
                if (itemIndices.length < 2) return null;
                const dupY = dupYByKey.get(grp.key) ?? compStartY;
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
                      stroke={isDupActive ? "#6d28d9" : "#8b5cf6"}
                      strokeWidth={isDupActive ? 2.6 : 1.8}
                      strokeDasharray="6 4"
                      strokeOpacity={isDupActive ? 1 : 0.78}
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
            className="absolute rounded-[22px] bg-[#121316] p-4 text-left text-white shadow-[0_14px_34px_rgba(18,19,22,0.22)] transition hover:shadow-[0_18px_40px_rgba(18,19,22,0.3)]"
          >
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8fb3e8]">
              <Layers className="h-3.5 w-3.5" />
              District Hub
            </span>
            <p className="mt-1 text-base font-bold">Nanded District</p>
            <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px]">
              <div className="rounded-xl bg-white/[0.08] px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none text-white">{districtStats.total}</p>
                <p className="mt-0.5 text-[9px] text-white/65">Total</p>
              </div>
              <div className="rounded-xl bg-white/[0.08] px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none text-[#fbbf24]">
                  {districtStats.pending}
                </p>
                <p className="mt-0.5 text-[9px] text-white/65">Pending</p>
              </div>
              <div className="rounded-xl bg-white/[0.08] px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none text-[#34d399]">
                  {districtStats.resolved}
                </p>
                <p className="mt-0.5 text-[9px] text-white/65">Resolved</p>
              </div>
              <div className="rounded-xl bg-white/[0.08] px-2.5 py-1.5">
                <p className="font-mono text-sm font-bold leading-none text-[#fb7185]">
                  {districtStats.critical}
                </p>
                <p className="mt-0.5 text-[9px] text-white/65">Critical</p>
              </div>
            </div>
            <span className="absolute -right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border-2 border-[#121316] bg-[#2563eb]" />
          </button>

          {/* Column 2 Label & Nodes: Talukas */}
          {districtExpanded && (
            <>
              <p
                style={{ left: `${COL2_X}px`, top: "14px" }}
                className="absolute text-[10px] font-bold uppercase tracking-wider text-[#6e7682]"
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
                        ? "border-[#2563eb] bg-white shadow-md ring-2 ring-[#2563eb]/15"
                        : "border-[#dcd4c6] bg-[#f7f9fc] hover:border-[#b9b0a1] hover:bg-white"
                    }`}
                  >
                    <span
                      className={`absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#2563eb]" : "bg-slate-300"
                      }`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-[#5a8bd6]" />
                        <span className="truncate text-xs font-bold text-[#14161a]">{t.taluka}</span>
                      </span>
                      <span className="rounded-full bg-[#eef2f7] px-2 py-0.5 font-mono text-[10px] font-bold text-[#374151]">
                        {t.total}
                      </span>
                    </div>
                    <p className="mt-0.5 pl-5 text-[10px] text-[#6e7682]">
                      {t.open} open · {t.resolved} resolved
                    </p>
                    <span
                      className={`absolute -right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#2563eb]" : "bg-slate-300"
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
                className="absolute text-[10px] font-bold uppercase tracking-wider text-[#6e7682]"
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
                        ? "border-[#2563eb] bg-white shadow-md ring-2 ring-[#2563eb]/15"
                        : "border-[#dcd4c6] bg-[#f7f9fc] hover:border-[#b9b0a1] hover:bg-white"
                    }`}
                  >
                    <span
                      className={`absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#2563eb]" : "bg-slate-300"
                      }`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 shrink-0 text-[#5a8bd6]" />
                        <span className="truncate text-xs font-bold text-[#14161a]">
                          {d.deptName}
                        </span>
                      </span>
                      <span className="rounded-full bg-[#eef2f7] px-2 py-0.5 font-mono text-[10px] font-bold text-[#374151]">
                        {d.total}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 pl-5 text-[10px] text-[#6e7682]">
                      <span>{d.pending} pending</span>
                      <span className="text-emerald-700">{d.resolved} done</span>
                      {d.critical > 0 && (
                        <span className="font-semibold text-rose-700">{d.critical} critical</span>
                      )}
                    </div>
                    <span
                      className={`absolute -right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${
                        active ? "bg-[#2563eb]" : "bg-slate-300"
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
                className="absolute text-[10px] font-bold uppercase tracking-wider text-[#6e7682]"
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
                      isPicked ? "ring-2 ring-[#121316]/30 shadow-md" : "hover:shadow-sm"
                    }`}
                  >
                    <span
                      className={`absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white ${statusDot(g.status, sens)}`}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-bold text-[#14161a]">
                        <FileText className="h-3 w-3 shrink-0 text-[#6e7682]" />
                        <span className="truncate">{g.tracking_code}</span>
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-semibold leading-none ${statusPillMeta(g.status, sens).className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${statusDot(g.status, sens)}`} />
                        {statusPillMeta(g.status, sens).label}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-snug text-[#1f2937]">
                      {g.ai_summary || g.category_id}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#6e7682]">
                      <span className="font-mono text-[9px] font-medium uppercase text-[#6e7682]">
                        {g.priority}
                      </span>
                      <span>{new Date(g.created_at).toLocaleDateString("en-IN")}</span>
                    </div>
                    {duplicateKeyByComplaintId.has(g.id) && (
                      <span
                        title="Linked duplicate / same-area complaint"
                        className="absolute -right-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white bg-violet-500"
                      />
                    )}
                  </button>
                );
              })}

              {/* Column 5: Duplicate / Same-Area Cluster Nodes */}
              {duplicateGroups.length > 0 && (
                <>
                  <p
                    style={{
                      left: `${COL5_X}px`,
                      top: `${Math.max(10, Math.min(...duplicateGroups.map((g) => dupYByKey.get(g.key) ?? compStartY)) - 26)}px`,
                    }}
                    className="absolute text-[10px] font-bold uppercase tracking-wider text-violet-800"
                  >
                    Duplicates ({duplicateGroups.length})
                  </p>
                  {duplicateGroups.map((grp) => {
                    const dupY = dupYByKey.get(grp.key) ?? compStartY;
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
                            ? "border-violet-500 bg-violet-50 shadow-md ring-2 ring-violet-400/30"
                            : "border-violet-300 bg-violet-50/85 hover:border-violet-500 hover:bg-violet-50"
                        }`}
                      >
                        <span className="absolute -left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border border-white bg-violet-500" />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-violet-950">
                            Duplicate Cluster
                          </span>
                          <span className="rounded-full bg-violet-200 px-2 py-0.5 font-mono text-[10px] font-bold text-violet-950">
                            {grp.items.length}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[10px] text-violet-900/80">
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
        <div className="absolute bottom-4 left-4 z-20 flex items-center gap-1 rounded-full border border-[#e2e8f0] bg-white/95 p-1 shadow-sm">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => zoomAt(zoomRef.current - 0.08)}
            aria-label="Zoom out"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#374151] hover:bg-[#f4f6f9]"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] font-semibold text-[#1f2937]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => zoomAt(zoomRef.current + 0.08)}
            aria-label="Zoom in"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#374151] hover:bg-[#f4f6f9]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            suppressHydrationWarning
            type="button"
            onClick={handleFit}
            title="Fit to screen"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#374151] hover:bg-[#f4f6f9]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            suppressHydrationWarning
            type="button"
            onClick={handleReset}
            title="Reset view"
            className="flex h-7 w-7 items-center justify-center rounded-full text-[#374151] hover:bg-[#f4f6f9]"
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
              className="absolute inset-y-3 right-4 z-30 flex w-[380px] max-w-[92%] flex-col overflow-hidden rounded-2xl border border-violet-300 bg-white shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2 border-b border-violet-200 bg-violet-50/70 p-5 pb-3.5">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-violet-800">
                    Linked Duplicate Cluster
                  </p>
                  <h3 className="mt-0.5 text-sm font-bold text-[#14161a]">
                    {grp.items.length} Complaints in {grp.taluka}
                  </h3>
                </div>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setSelectedDuplicateKey(null)}
                  aria-label="Close"
                  className="rounded-lg p-1 text-[#6e7682] hover:bg-white hover:text-[#14161a]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 space-y-2.5 overflow-y-auto overflow-x-hidden p-4 text-xs">
                <p className="text-[11px] text-[#5f6773]">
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
                    className="w-full rounded-xl border border-[#edf1f7] bg-[#f7f9fc] p-3 text-left transition hover:border-[#5a8bd6] hover:bg-white"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-[#14161a]">
                        {item.tracking_code}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-semibold ${statusPillMeta(item.status, Boolean(item.sensitive)).className}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${statusDot(item.status, Boolean(item.sensitive))}`} />
                        {statusPillMeta(item.status, Boolean(item.sensitive)).label}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#1f2937]">
                      {item.ai_summary || item.status}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-[#6e7682]">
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
            className="absolute inset-y-3 right-4 z-30 flex w-[380px] max-w-[92%] flex-col overflow-hidden rounded-2xl border border-[#e3e8f0] bg-white shadow-2xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[#edf1f7] p-5 pb-3.5">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6e7682]">
                  Complaint Details
                </p>
                <h3 className="mt-0.5 font-mono text-sm font-bold text-[#14161a]">
                  {selectedComplaint.tracking_code}
                </h3>
              </div>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setSelectedComplaint(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-[#6e7682] hover:bg-[#f4f6f9] hover:text-[#14161a]"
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
                title={categoryMap.get(selectedComplaint.category_id)?.subcategory || selectedComplaint.category_id}
                categoryLabel={categoryMap.get(selectedComplaint.category_id)?.category || null}
                departmentLabel={deptNameMap.get(selectedComplaint.department_id) || selectedComplaint.department_id}
                initialSummary={detailQ.data?.grievance?.ai_summary ?? selectedComplaint.ai_summary}
                normalizedTextEn={detailQ.data?.normalized_text_en}
                complaintText={detailQ.data?.complaint_text}
              />

              <dl className="space-y-2 border-t border-[#edf1f7] pt-3">
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#6e7682]">Reported By</dt>
                  <dd className="break-words text-right font-semibold text-[#14161a]">
                    {detailQ.data?.grievance?.citizen_display_name ||
                      selectedComplaint.citizen_display_name ||
                      "Citizen"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#6e7682]">Location / Street</dt>
                  <dd className="break-words text-right font-semibold text-[#14161a]">
                    {detailQ.data?.grievance?.broad_location_locality ||
                      selectedComplaint.broad_location_locality ||
                      selectedComplaint.broad_location_taluka}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#6e7682]">Taluka</dt>
                  <dd className="break-words text-right font-semibold text-[#14161a]">
                    {selectedComplaint.broad_location_taluka}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#6e7682]">Department</dt>
                  <dd className="break-words text-right font-semibold text-[#14161a]">
                    {deptNameMap.get(selectedComplaint.department_id) ||
                      selectedComplaint.department_id}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#6e7682]">Assigned To</dt>
                  <dd className="break-words text-right font-semibold text-[#14161a]">
                    {detailQ.data?.grievance.assigned_to_label ||
                      selectedComplaint.assigned_to_label ||
                      "Department queue"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="shrink-0 text-[#6e7682]">Due Date</dt>
                  <dd className="font-mono font-semibold text-[#14161a]">
                    {new Date(selectedComplaint.due_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </dd>
                </div>
              </dl>

              <div className="border-t border-[#edf1f7] pt-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#6e7682]">
                  Activity History
                </p>
                {detailQ.isLoading && (
                  <div className="h-16 animate-pulse rounded-lg bg-[#f4f6f9]" />
                )}
                {detailQ.data && detailQ.data.audit_logs.length > 0 && (
                  <div className="space-y-2">
                    {detailQ.data.audit_logs.slice(0, 6).map((a) => (
                      <div key={a.id} className="overflow-hidden rounded-lg bg-[#f7f3ec] p-2.5">
                        <div className="flex items-center justify-between gap-2 font-semibold text-[#14161a]">
                          <span className="min-w-0 truncate">{formatTimelineTitle(a.action_type)}</span>
                          <span className="shrink-0 text-[10px] font-medium text-[#6e7682]">
                            {formatTimelineActor(a.actor)}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-normal [overflow-wrap:anywhere] text-[11px] leading-relaxed text-[#5f6773]">
                          {formatReasoningSummary(a.reasoning_summary)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="shrink-0 border-t border-[#edf1f7] p-4">
              <Link
                href={`/officer/grievances/${selectedComplaint.id}`}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#121316] py-2.5 text-xs font-semibold text-white transition hover:bg-[#5a8bd6]"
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
