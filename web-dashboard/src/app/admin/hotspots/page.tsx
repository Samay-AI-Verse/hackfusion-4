"use client";

import React, { useEffect, useState } from "react";
import { MapPin, RefreshCw } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { extFetch } from "@/lib/extensions-api";

export default function HotspotsPage() {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      setData(await extFetch("/hotspots/analyze"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <AdminShell
      requiredRoles={["ADMIN", "OFFICER"]}
      title="Hotspot Intelligence"
      subtitle="Distinguishes multiple reports of a single active incident (Burst) from separate recurring failures over months (Chronic)."
      headerActions={
        <button
          disabled={busy}
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Re-Analyze
        </button>
      }
    >
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5">
            <div className="text-xs font-bold uppercase text-rose-700">Chronic Recurring (Months Apart)</div>
            <div className="mt-2 text-2xl font-bold text-rose-900">{data?.summary?.chronic_count ?? 0}</div>
            <div className="mt-1 text-xs text-rose-700">Suggests underlying asset fault → preventive inspection</div>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
            <div className="text-xs font-bold uppercase text-amber-700">Burst Duplicates (Same Incident)</div>
            <div className="mt-2 text-2xl font-bold text-amber-900">{data?.summary?.burst_count ?? 0}</div>
            <div className="mt-1 text-xs text-amber-700">Multiple citizens reporting the same short-window event</div>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900">Chronic Recurring Patterns</h3>
            {(data?.chronic_recurring || []).map((h: any, i: number) => (
              <div key={i} className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-rose-900">
                  <MapPin className="h-3.5 w-3.5" /> {h.category_id} · {h.locality}, {h.taluka} ({h.span_days} days span)
                </div>
                <div className="mt-1.5 text-slate-800">{h.possible_root_cause}</div>
                <div className="mt-1 text-slate-600">{h.uncertainty_note}</div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(h.cases || []).map((c: any) => (
                    <span key={c.tracking_code} className="rounded bg-white px-2 py-0.5 font-mono text-[10px]">
                      {c.tracking_code} ({c.submission_date})
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {(data?.chronic_recurring || []).length === 0 && (
              <p className="text-xs text-slate-500">No chronic multi-month clusters found yet.</p>
            )}
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900">Burst Duplicate Clusters</h3>
            {(data?.burst_duplicates || []).map((h: any, i: number) => (
              <div key={i} className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs">
                <div className="font-bold text-amber-900">
                  {h.category_id} · {h.locality}, {h.taluka} ({h.span_days} days span)
                </div>
                <div className="mt-1 text-slate-800">{h.explanation}</div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {(h.cases || []).map((c: any) => (
                    <span key={c.tracking_code} className="rounded bg-white px-2 py-0.5 font-mono text-[10px]">
                      {c.tracking_code} ({c.submission_date})
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {(data?.burst_duplicates || []).length === 0 && (
              <p className="text-xs text-slate-500">No burst clusters found.</p>
            )}
          </div>
        </div>
      </div>
    </AdminShell>
  );
}
