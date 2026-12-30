"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, HelpCircle, Upload } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { extFetch, type RecentCaseItem } from "@/lib/extensions-api";

export default function EvidencePage() {
  const [cases, setCases] = useState<RecentCaseItem[]>([]);
  const [caseId, setCaseId] = useState("");
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [result, setResult] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    extFetch<RecentCaseItem[]>("/cases/recent?limit=30").then((c) => {
      setCases(c);
      if (c[0]) setCaseId(c[0].id);
    });
  }, []);

  useEffect(() => {
    if (!caseId) return;
    extFetch<any[]>(`/evidence/${caseId}`).then(setHistory).catch(() => setHistory([]));
  }, [caseId]);

  return (
    <AdminShell
      requiredRoles={["ADMIN", "OFFICER"]}
      title="Field Verification"
      subtitle="Compare before/after repair photos, reuse hashes, GPS distance, and timestamps. Missing metadata requests more evidence instead of assuming fraud."
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
          <div>
            <label className="text-xs font-bold uppercase text-slate-500">Select Grievance</label>
            <select
              value={caseId}
              onChange={(e) => setCaseId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium"
            >
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.tracking_code} · {c.category_id} · {c.department_id} · {c.taluka}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-3">
            <label className="block rounded-xl border border-dashed border-slate-300 p-4 text-xs hover:bg-slate-50">
              <div className="font-semibold text-slate-800">Before Photo (optional)</div>
              <input type="file" accept="image/*" className="mt-2 block" onChange={(e) => setBeforeFile(e.target.files?.[0] || null)} />
            </label>
            <label className="block rounded-xl border border-dashed border-slate-300 p-4 text-xs hover:bg-slate-50">
              <div className="font-semibold text-slate-800">After Repair Photo (required)</div>
              <input type="file" accept="image/*" className="mt-2 block" onChange={(e) => setAfterFile(e.target.files?.[0] || null)} />
            </label>
          </div>
          <button
            disabled={busy || !afterFile || !caseId}
            onClick={async () => {
              setBusy(true);
              try {
                const fd = new FormData();
                fd.append("after_photo", afterFile!);
                if (beforeFile) fd.append("before_photo", beforeFile);
                const r = await extFetch(`/evidence/${caseId}/verify`, { method: "POST", body: fd });
                setResult(r);
                setHistory(await extFetch(`/evidence/${caseId}`));
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-40"
          >
            <Upload className="h-4 w-4" /> Verify Repair Evidence
          </button>
        </div>

        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
          <h3 className="text-sm font-bold text-slate-900">Forensic Evidence Report</h3>
          {result ? (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl bg-slate-900 px-4 py-3 text-white">
                <div className="text-[10px] uppercase tracking-wider text-slate-300">Verdict</div>
                <div className="text-base font-bold">{result.verdict}</div>
                <div className="mt-1 text-slate-200">{result.explanation}</div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-950">
                <div className="flex items-center gap-1.5 font-bold"><CheckCircle2 className="h-4 w-4" /> Matched</div>
                <div className="mt-1">{(result.matched_signals || []).join(" · ") || "None"}</div>
              </div>
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-950">
                <div className="flex items-center gap-1.5 font-bold"><AlertTriangle className="h-4 w-4" /> Suspicious</div>
                <div className="mt-1">{(result.suspicious_signals || []).join(" · ") || "None"}</div>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
                <div className="flex items-center gap-1.5 font-bold"><HelpCircle className="h-4 w-4" /> Uncertain (Request More Evidence)</div>
                <div className="mt-1">{(result.uncertain_signals || []).join(" · ") || "None"}</div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Upload a sample photo pair to inspect matched, suspicious, and uncertain signals.</p>
          )}
          <div className="pt-2 text-xs text-slate-500">Recorded verifications for selected case: <strong>{history.length}</strong></div>
        </div>
      </div>
    </AdminShell>
  );
}
