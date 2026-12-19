"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";

export default function AdminAuditPage() {
  const logsQ = useQuery({ queryKey: ["audit-logs"], queryFn: api.listAuditLogs });

  return (
    <AppShell requiredRoles={["ADMIN"]}>
      <h1 className="text-xl font-bold text-slate-900">AI_SYSTEM & Human Audit Trail</h1>
      <p className="mt-1 text-sm text-slate-600">
        Every AI action is logged with actor, model, confidence, policy rule, reasoning, and PII-redacted Langfuse trace.
      </p>

      <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Record</th>
                <th className="px-4 py-3">Action & Policy Rule</th>
                <th className="px-4 py-3">Model / Conf</th>
                <th className="px-4 py-3">Trace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logsQ.data?.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No audit records yet.
                  </td>
                </tr>
              )}
              {logsQ.data?.map((a) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                    {new Date(a.created_at).toLocaleString()}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">{a.actor}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono font-bold text-slate-800">
                    {a.affected_record}
                  </td>
                  <td className="max-w-md px-4 py-3">
                    <div className="font-semibold text-slate-800">{a.action_type}</div>
                    <div className="text-slate-600">{a.reasoning_summary}</div>
                    {a.policy_rule && <div className="mt-0.5 text-[11px] text-slate-500">{a.policy_rule}</div>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                    {a.model_name || "—"}
                    {a.confidence !== null ? ` (${(a.confidence * 100).toFixed(0)}%)` : ""}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {a.langfuse_trace_url ? (
                      <a
                        href={a.langfuse_trace_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline"
                      >
                        Langfuse <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
