"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";

export default function AdminAuditPage() {
  const logsQ = useQuery({ queryKey: ["audit-logs"], queryFn: api.listAuditLogs });

  return (
    <AdminShell
      requiredRoles={["ADMIN"]}
      title="AI_SYSTEM & Human Audit Trail"
      subtitle="Every AI decision logged with model, confidence, policy rule, reasoning, and PII-redacted Langfuse trace"
    >
      <div className="overflow-hidden rounded-[16px] border border-[#edf1f7] bg-[#f7f9fc]">
        <div className="no-scrollbar overflow-x-auto">
          <table className="min-w-full divide-y divide-[#e6dfd4] text-left text-xs">
            <thead className="bg-[#f4f6f9] font-mono text-[10px] uppercase text-[#6e7682]">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Record</th>
                <th className="px-4 py-3">Action &amp; Policy Rule</th>
                <th className="px-4 py-3">Model / Conf</th>
                <th className="px-4 py-3">Trace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ece6dc]">
              {logsQ.data?.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#6e7682]">
                    No audit records yet.
                  </td>
                </tr>
              )}
              {logsQ.data?.map((a) => (
                <tr key={a.id} className="hover:bg-[#f4f6f9]/60">
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-[#6e7682]">
                    {new Date(a.created_at).toLocaleString("en-IN")}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-[#14161a]">
                    {a.actor}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono font-bold text-[#14161a]">
                    {a.affected_record}
                  </td>
                  <td className="max-w-md px-4 py-3">
                    <div className="font-mono font-semibold text-[#14161a]">{a.action_type}</div>
                    <div className="text-[#374151]">{a.reasoning_summary}</div>
                    {a.policy_rule && (
                      <div className="mt-0.5 font-mono text-[10px] text-[#6e7682]">
                        {a.policy_rule}
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-[#374151]">
                    {a.model_name || "—"}
                    {a.confidence !== null ? ` (${(a.confidence * 100).toFixed(0)}%)` : ""}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {a.langfuse_trace_url ? (
                      <a
                        href={a.langfuse_trace_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[#5a8bd6] hover:underline"
                      >
                        Langfuse <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-[#9aa2ae]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AdminShell>
  );
}
