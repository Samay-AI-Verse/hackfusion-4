"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Layers, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { extFetch } from "@/lib/extensions-api";

export default function PoliciesPage() {
  const [status, setStatus] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [batch, setBatch] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      setStatus(await extFetch("/policy/status"));
    } catch (e: any) {
      setNotice({ ok: false, text: e.message });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      setNotice({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminShell
      requiredRoles={["ADMIN", "OFFICER"]}
      title="Policy Engine"
      subtitle="Update district routing rules, SLA deadlines, and complaint form questions live without restarting the server."
      headerActions={
        <button
          onClick={() => run(load)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      }
    >
      <div className="space-y-6">
        {notice && (
          <div
            className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-medium ${
              notice.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
            {notice.text}
          </div>
        )}

        {/* KPI row */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Active Policy Version</div>
            <div className="mt-2 flex items-center gap-2 text-2xl font-bold text-slate-900">
              <ShieldCheck className="h-6 w-6 text-emerald-600" />
              {status?.active_version || "V1"}
            </div>
            <div className="mt-1 text-xs text-slate-500">Applied to all live complaints in real time</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Active Form Fields</div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{status?.active_fields?.length ?? 0}</div>
            <div className="mt-1 text-xs text-slate-500">Schema validated on every new & open case</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Saved Snapshots</div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{status?.stored_versions?.length ?? 0}</div>
            <div className="mt-1 text-xs text-slate-500">Instant 1-click rollback available</div>
          </div>
        </div>

        {/* Version cards */}
        <div className="grid gap-4 md:grid-cols-3">
          {["V2", "V3", "V4"].map((ver) => {
            const isActive = status?.active_version === ver;
            const stored = status?.stored_versions?.find((s: any) => s.version_code === ver);
            return (
              <div
                key={ver}
                className={`rounded-2xl border p-5 transition ${
                  isActive ? "border-emerald-400 bg-emerald-50/40" : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-2 text-base font-bold text-slate-900">
                    <Layers className="h-4 w-4 text-slate-600" /> Policy {ver}
                  </div>
                  {isActive && (
                    <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold uppercase text-white">
                      Active
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  {ver === "V2" && "Adds specialist cells (D021–D028), local taluka overrides, and 4 intake fields."}
                  {ver === "V3" && "Expands impact options, adds before/after evidence modes and 6 intake fields."}
                  {ver === "V4" && "Adds supervisor|senior escalation windows (e.g. 12|6h) and narrows site limits."}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const p = await extFetch(`/policy/preview/${ver}`);
                        setPreview(p);
                        setNotice({ ok: true, text: `Dry-run impact ready for ${ver}.` });
                      })
                    }
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Preview Impact
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const r = await extFetch(`/policy/activate/${ver}`, { method: "POST" });
                        setNotice({
                          ok: true,
                          text:
                            r.status === "NOOP_IDEMPOTENT"
                              ? `${ver} is already active — zero duplicate work orders created.`
                              : `Activated ${ver}: re-evaluated ${r.open_cases_reevaluated} open cases.`,
                        });
                        await load();
                      })
                    }
                    className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    {isActive ? "Re-Apply (Idempotent)" : `Activate ${ver}`}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const b = await extFetch(`/policy/batch-eval/${ver}?limit=8000`);
                        setBatch(b);
                        setNotice({ ok: true, text: `Verified ${b.rows_evaluated} test cases against ${ver}.` });
                      })
                    }
                    className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                  >
                    Verify 8,000 Cases
                  </button>
                  {stored && !isActive && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await extFetch(`/policy/rollback/${ver}`, { method: "POST" });
                          setNotice({ ok: true, text: `Rolled back to ${ver}.` });
                          await load();
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600"
                    >
                      <RotateCcw className="h-3 w-3" /> Rollback
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Dry-run Preview & Batch Results */}
        {(preview || batch) && (
          <div className="grid gap-4 lg:grid-cols-2">
            {preview && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-bold text-slate-900">
                  Dry-Run Impact Preview ({preview.validation.version_code})
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-slate-50 p-3">Open cases checked: <strong>{preview.open_cases_checked}</strong></div>
                  <div className="rounded-xl bg-slate-50 p-3">Dept changes: <strong>{preview.department_changes}</strong></div>
                  <div className="rounded-xl bg-slate-50 p-3">Deadline changes: <strong>{preview.deadline_changes}</strong></div>
                  <div className="rounded-xl bg-amber-50 p-3 text-amber-900">Need follow-up fields: <strong>{preview.cases_needing_followup_fields}</strong></div>
                </div>
              </div>
            )}
            {batch && (
              <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-5">
                <h3 className="text-sm font-bold text-indigo-950">
                  Batch Policy Verification ({batch.version_code} · {batch.rows_evaluated} rows)
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-indigo-950">
                  <div className="rounded-xl bg-white p-3">NEW / OPEN: <strong>{batch.new_cases} / {batch.open_cases}</strong></div>
                  <div className="rounded-xl bg-white p-3">Local overrides: <strong>{batch.local_rule_overrides}</strong></div>
                  <div className="rounded-xl bg-white p-3">Protected / review: <strong>{batch.human_review_required}</strong></div>
                  <div className="rounded-xl bg-white p-3">Missing / invalid fields: <strong>{batch.missing_field_cases} / {batch.invalid_field_cases}</strong></div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Safety Validator & Audit History */}
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900">Atomic Safety Validation Checks</h3>
            <p className="mt-1 text-xs text-slate-500">
              Corrupted updates are rejected in full — the active policy version never changes on error.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                ["duplicate_id.csv", "Duplicate Category ID"],
                ["unknown_department.csv", "Unknown Department"],
                ["unknown_field.csv", "Unknown Form Field"],
                ["unsafe_closure.csv", "Unsafe Auto-Close"],
              ].map(([fn, label]) => (
                <button
                  key={fn}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const r = await extFetch(`/policy/test-invalid/${fn}`, { method: "POST" });
                      setNotice({
                        ok: true,
                        text: `Safely rejected ${label} (row ${r.row_number}): ${r.error} — kept ${r.active_version_preserved} active.`,
                      });
                      await load();
                    })
                  }
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Test: {label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900">Recent Policy Change Log</h3>
            <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
              {(status?.change_logs || []).slice(0, 10).map((l: any) => (
                <div key={l.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span className="text-slate-900">{l.policy_version} · {l.action}</span>
                    <span className={l.status === "FAILED" ? "text-rose-600" : "text-emerald-600"}>{l.status}</span>
                  </div>
                  <div className="mt-1 text-slate-600">
                    {l.details?.error || l.details?.message || `Re-evaluated ${l.details?.open_cases_reevaluated ?? 0} case(s)`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </AdminShell>
  );
}
