"use client";

import React from "react";

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    Submitted: "bg-slate-100 text-slate-700 border-slate-300",
    "Pending Human Review": "bg-amber-50 text-amber-800 border-amber-300",
    "In Progress": "bg-blue-50 text-blue-800 border-blue-300",
    Resolved: "bg-emerald-50 text-emerald-800 border-emerald-300",
    Closed: "bg-slate-200 text-slate-800 border-slate-300",
    Reopened: "bg-rose-50 text-rose-800 border-rose-300",
  };
  const displayLabel =
    status === "Pending Human Review" ? "Specialist Review" : status;
  const cls = styles[status] || "bg-slate-100 text-slate-700 border-slate-300";
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>
      {displayLabel}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const styles: Record<string, string> = {
    CRITICAL: "bg-rose-100 text-rose-900 border-rose-300",
    HIGH: "bg-orange-100 text-orange-900 border-orange-300",
    MEDIUM: "bg-sky-100 text-sky-900 border-sky-300",
    LOW: "bg-slate-100 text-slate-700 border-slate-300",
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
        styles[priority] || styles.MEDIUM
      }`}
    >
      {priority}
    </span>
  );
}

export function PolicyGateBadge({ sensitive, identityHiding }: { sensitive: boolean; identityHiding: boolean }) {
  if (sensitive || identityHiding) {
    return (
      <span className="inline-flex items-center rounded-md border border-rose-300 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-800">
        PROTECTED · SPECIALIST REVIEW
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">
      AUTO-ROUTED
    </span>
  );
}
