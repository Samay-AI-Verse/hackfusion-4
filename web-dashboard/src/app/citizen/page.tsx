"use client";

import React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, PlusCircle } from "lucide-react";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";

export default function CitizenDashboardPage() {
  const qc = useQueryClient();
  const grievancesQ = useQuery({ queryKey: ["my-grievances"], queryFn: api.myGrievances });
  const notifsQ = useQuery({ queryKey: ["my-notifications"], queryFn: api.listNotifications });

  const markReadMut = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-notifications"] }),
  });

  return (
    <AppShell requiredRoles={["CITIZEN", "ADMIN"]}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">My Grievances</h1>
          <p className="text-sm text-slate-600">Track submissions, SLA deadlines, and verify resolutions.</p>
        </div>
        <Link
          href="/citizen/submit"
          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          <PlusCircle className="h-4 w-4" /> Submit New Grievance
        </Link>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {grievancesQ.isLoading && <p className="text-sm text-slate-500">Loading your grievances...</p>}
          {grievancesQ.error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              {grievancesQ.error.message}
            </div>
          )}
          {grievancesQ.data && grievancesQ.data.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-800">No grievances submitted yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Use voice or text in Marathi, Hindi, or English to raise your first civic issue.
              </p>
            </div>
          )}
          {grievancesQ.data?.map((g) => (
            <Link
              key={g.id}
              href={`/citizen/grievances/${g.id}`}
              className="block rounded-xl border border-slate-200 bg-white p-4 transition hover:border-slate-400"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-slate-900">{g.tracking_code}</span>
                  <PriorityBadge priority={g.priority} />
                  <PolicyGateBadge sensitive={g.sensitive} identityHiding={g.identity_hiding} />
                </div>
                <StatusBadge status={g.status} />
              </div>
              <p className="mt-2 text-sm text-slate-800">{g.ai_summary || "Grievance record"}</p>
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
                <span>Dept: {g.department_id}</span>
                <span>Taluka: {g.broad_location_taluka}</span>
                <span>Due: {new Date(g.due_at).toLocaleDateString()}</span>
              </div>
            </Link>
          ))}
        </div>

        <aside className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <Bell className="h-4 w-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-900">Notifications (Simulated)</h2>
          </div>
          <div className="mt-3 space-y-2">
            {notifsQ.data && notifsQ.data.length === 0 && (
              <p className="text-xs text-slate-500">No notifications yet.</p>
            )}
            {notifsQ.data?.map((n) => (
              <div
                key={n.id}
                className={`rounded-lg border p-2.5 text-xs ${
                  n.is_read ? "border-slate-200 bg-slate-50 text-slate-600" : "border-blue-200 bg-blue-50 text-slate-900"
                }`}
              >
                <p>{n.message}</p>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{n.channel}</span>
                  {!n.is_read && (
                    <button
                      onClick={() => markReadMut.mutate(n.id)}
                      className="font-medium text-blue-900 hover:underline"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </AppShell>
  );
}
