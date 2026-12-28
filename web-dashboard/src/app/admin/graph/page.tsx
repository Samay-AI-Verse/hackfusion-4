"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { IncidentGraph } from "@/components/IncidentGraph";

function GraphContent() {
  const searchParams = useSearchParams();
  const initialDept = searchParams.get("dept") || "";
  const initialTaluka = searchParams.get("taluka") || "";
  const initialSearch = initialDept || initialTaluka || searchParams.get("q") || "";

  const grievancesQ = useQuery({
    queryKey: ["grievances-list", 200],
    queryFn: () => {
      const p = new URLSearchParams();
      p.set("limit", "200");
      return api.listGrievances(p);
    },
    staleTime: 60_000,
  });
  const deptsQ = useQuery({
    queryKey: ["departments-list"],
    queryFn: api.listDepartments,
    staleTime: 5 * 60_000,
  });

  return (
    <AdminShell requiredRoles={["ADMIN"]} hideHeader fullBleed>
      {grievancesQ.isLoading || deptsQ.isLoading ? (
        <div className="flex h-full w-full items-center justify-center bg-[#f3efe8] text-sm text-[#78716c]">
          Loading incident graph…
        </div>
      ) : (
        <IncidentGraph
          grievances={grievancesQ.data || []}
          departments={deptsQ.data || []}
          initialSearch={initialSearch}
        />
      )}
    </AdminShell>
  );
}

export default function AdminGraphPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-[#f3efe8] text-sm text-[#78716c]">
          Loading incident graph…
        </div>
      }
    >
      <GraphContent />
    </Suspense>
  );
}
