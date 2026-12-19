"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { PriorityBadge, StatusBadge } from "@/components/Badges";

export default function PublicTrackPage() {
  const params = useParams<{ code: string }>();
  const code = params?.code || "";

  const { data, isLoading, error } = useQuery({
    queryKey: ["public-track", code],
    queryFn: () => api.trackPublic(code),
    enabled: Boolean(code),
  });

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="mb-4 flex items-center justify-between">
        <Link href="/" className="text-sm font-medium text-blue-900 hover:underline">
          ← Back to SamadhanSetu
        </Link>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        {isLoading && <p className="text-sm text-slate-500">Loading tracking status...</p>}
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            {error instanceof Error ? error.message : "Tracking code not found."}
          </div>
        )}
        {data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
              <div>
                <h1 className="text-lg font-bold text-slate-900">{data.tracking_code}</h1>
                <p className="text-xs text-slate-500">
                  Department: {data.department_id} · Taluka: {data.broad_location_taluka} · SLA: {data.sla_days}d
                </p>
              </div>
              <div className="flex items-center gap-2">
                <PriorityBadge priority={data.priority} />
                <StatusBadge status={data.status} />
              </div>
            </div>

            {data.identity_protected && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Identity Protection Active: Sensitive case location and complainant identifiers are masked.
              </div>
            )}

            <h2 className="mt-5 text-sm font-semibold text-slate-900">Status Timeline</h2>
            <div className="mt-3 space-y-3">
              {data.status_history.map((h) => (
                <div key={h.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      {h.old_status ? `${h.old_status} → ${h.new_status}` : h.new_status}
                    </span>
                    <span className="text-slate-500">{new Date(h.created_at).toLocaleString()}</span>
                  </div>
                  {h.notes && <p className="mt-1 text-xs text-slate-600">{h.notes}</p>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
