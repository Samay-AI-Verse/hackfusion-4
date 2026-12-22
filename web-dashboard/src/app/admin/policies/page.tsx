"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { PolicyGateBadge } from "@/components/Badges";

export default function AdminPoliciesPage() {
  const catsQ = useQuery({ queryKey: ["categories"], queryFn: api.listCategories });
  const deptsQ = useQuery({ queryKey: ["departments"], queryFn: api.listDepartments });

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="Policies & Routing Directory"
      subtitle="Single Source of Truth governing SLA deadlines, sensitive escalation, and identity protection"
    >
      <div className="space-y-5">
        <section className="overflow-hidden rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4]">
          <div className="border-b border-[#e6dfd4] px-5 py-3">
            <h2 className="text-sm font-bold text-[#161614]">
              Category Policy Rules ({catsQ.data?.length ?? 0})
            </h2>
          </div>
          <div className="no-scrollbar overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e6dfd4] text-left text-xs">
              <thead className="bg-[#f3efe8] font-mono text-[10px] uppercase text-[#78716c]">
                <tr>
                  <th className="px-4 py-2.5">ID</th>
                  <th className="px-4 py-2.5">Category / Subcategory</th>
                  <th className="px-4 py-2.5">Dept</th>
                  <th className="px-4 py-2.5">SLA</th>
                  <th className="px-4 py-2.5">Policy Gate</th>
                  <th className="px-4 py-2.5">Auto-Resolve</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ece6dc]">
                {catsQ.data?.map((c) => (
                  <tr key={c.category_id} className="hover:bg-[#f3efe8]/60">
                    <td className="px-4 py-2.5 font-mono font-bold text-[#161614]">
                      {c.category_id}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-[#161614]">{c.category}</div>
                      <div className="text-[#78716c]">{c.subcategory}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#44403c]">
                      {c.responsible_department_id}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#44403c]">{c.sla_days}d</td>
                    <td className="px-4 py-2.5">
                      <PolicyGateBadge sensitive={c.sensitive} identityHiding={c.identity_hiding} />
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[#292524]">
                      {c.auto_resolution_allowed ? "Allowed" : "Blocked (Mandatory HITL)"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4]">
          <div className="border-b border-[#e6dfd4] px-5 py-3">
            <h2 className="text-sm font-bold text-[#161614]">
              Department Routing Channels ({deptsQ.data?.length ?? 0})
            </h2>
          </div>
          <div className="no-scrollbar overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e6dfd4] text-left text-xs">
              <thead className="bg-[#f3efe8] font-mono text-[10px] uppercase text-[#78716c]">
                <tr>
                  <th className="px-4 py-2.5">ID</th>
                  <th className="px-4 py-2.5">Department</th>
                  <th className="px-4 py-2.5">Mock Webhook</th>
                  <th className="px-4 py-2.5">Demo Email</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ece6dc]">
                {deptsQ.data?.map((d) => (
                  <tr key={d.department_id} className="hover:bg-[#f3efe8]/60">
                    <td className="px-4 py-2.5 font-mono font-bold text-[#161614]">
                      {d.department_id}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-[#161614]">
                      {d.department_name}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#44403c]">{d.mock_webhook_id}</td>
                    <td className="px-4 py-2.5 font-mono text-[#78716c]">{d.contact_email_demo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AdminShell>
  );
}
