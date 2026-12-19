"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { PolicyGateBadge } from "@/components/Badges";

export default function AdminPoliciesPage() {
  const catsQ = useQuery({ queryKey: ["categories"], queryFn: api.listCategories });
  const deptsQ = useQuery({ queryKey: ["departments"], queryFn: api.listDepartments });

  return (
    <AppShell requiredRoles={["ADMIN"]}>
      <h1 className="text-xl font-bold text-slate-900">Grievance Category Master & Department Directory</h1>
      <p className="mt-1 text-sm text-slate-600">
        Single Source of Truth governing SLA deadlines, sensitive escalation, and identity protection.
      </p>

      <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Category Policy Rules ({catsQ.data?.length ?? 0})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="px-4 py-2.5">ID</th>
                <th className="px-4 py-2.5">Category / Subcategory</th>
                <th className="px-4 py-2.5">Dept</th>
                <th className="px-4 py-2.5">SLA</th>
                <th className="px-4 py-2.5">Policy Gate</th>
                <th className="px-4 py-2.5">Auto-Resolve</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {catsQ.data?.map((c) => (
                <tr key={c.category_id}>
                  <td className="px-4 py-2.5 font-mono font-bold">{c.category_id}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900">{c.category}</div>
                    <div className="text-slate-500">{c.subcategory}</div>
                  </td>
                  <td className="px-4 py-2.5">{c.responsible_department_id}</td>
                  <td className="px-4 py-2.5">{c.sla_days}d</td>
                  <td className="px-4 py-2.5">
                    <PolicyGateBadge sensitive={c.sensitive} identityHiding={c.identity_hiding} />
                  </td>
                  <td className="px-4 py-2.5 font-medium">
                    {c.auto_resolution_allowed ? "Allowed" : "Blocked (Mandatory HITL)"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Department Mock Routing Channels ({deptsQ.data?.length ?? 0})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="px-4 py-2.5">ID</th>
                <th className="px-4 py-2.5">Department</th>
                <th className="px-4 py-2.5">Mock Webhook</th>
                <th className="px-4 py-2.5">Demo Email</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {deptsQ.data?.map((d) => (
                <tr key={d.department_id}>
                  <td className="px-4 py-2.5 font-mono font-bold">{d.department_id}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{d.department_name}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-700">{d.mock_webhook_id}</td>
                  <td className="px-4 py-2.5 text-slate-500">{d.contact_email_demo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </AppShell>
  );
}
