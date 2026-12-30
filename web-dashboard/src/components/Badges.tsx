"use client";

import React from "react";

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    Submitted: "bg-[#eaf1fb] text-[#3b6eb5]",
    "Pending Human Review": "bg-[#fef5dc] text-[#a97409]",
    "In Progress": "bg-[#eaf1fb] text-[#2f64ad]",
    Resolved: "bg-[#e3f5e8] text-[#217a3e]",
    Closed: "bg-[#eef0f3] text-[#4b5563]",
    Reopened: "bg-[#f9edf4] text-[#9b4875]",
  };
  const displayLabel =
    status === "Pending Human Review" ? "Specialist Review" : status;
  const cls = styles[status] || "bg-[#eef0f3] text-[#4b5563]";
  return (
    <span className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold ${cls}`}>
      {displayLabel}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const styles: Record<string, string> = {
    CRITICAL: "bg-[#f9edf4] text-[#9b4875]",
    HIGH: "bg-[#fef5dc] text-[#a97409]",
    MEDIUM: "bg-[#eaf1fb] text-[#3b6eb5]",
    LOW: "bg-[#eef0f3] text-[#59616d]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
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
      <span className="inline-flex items-center rounded-full bg-[#f9edf4] px-2.5 py-0.5 text-[11px] font-semibold text-[#9b4875]">
        Protected · Specialist Review
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[#e3f5e8] px-2.5 py-0.5 text-[11px] font-semibold text-[#217a3e]">
      Auto-routed
    </span>
  );
}
