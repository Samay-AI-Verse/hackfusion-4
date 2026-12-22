"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { IncidentGraph } from "@/components/IncidentGraph";

export default function AdminGraphPage() {
  const [groupBy, setGroupBy] = useState<"taluka" | "department">("taluka");
  const [sensitiveOnly, setSensitiveOnly] = useState(false);

  const params = new URLSearchParams();
  if (sensitiveOnly) params.set("sensitive", "true");

  const grievancesQ = useQuery({
    queryKey: ["admin-graph-full", sensitiveOnly],
    queryFn: () => api.listGrievances(params),
  });

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="Incident Intelligence Graph"
      subtitle="Discover common incidents, taluka clusters, and recurring root causes across complaints"
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] p-0.5 text-xs">
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setGroupBy("taluka")}
              className={`rounded-[8px] px-3 py-1 font-semibold transition-colors ${
                groupBy === "taluka" ? "bg-[#23211e] text-white" : "text-[#57534e]"
              }`}
            >
              By Taluka
            </button>
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setGroupBy("department")}
              className={`rounded-[8px] px-3 py-1 font-semibold transition-colors ${
                groupBy === "department" ? "bg-[#23211e] text-white" : "text-[#57534e]"
              }`}
            >
              By Department
            </button>
          </div>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setSensitiveOnly((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-[10px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
              sensitiveOnly
                ? "border-rose-300 bg-rose-50 text-rose-800"
                : "border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] hover:border-[#cf6d39]"
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Sensitive Only
          </button>
        </div>
      }
    >
      {grievancesQ.isLoading ? (
        <div className="h-[460px] animate-pulse rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4]" />
      ) : (
        <IncidentGraph grievances={grievancesQ.data || []} groupBy={groupBy} />
      )}
    </AdminShell>
  );
}
