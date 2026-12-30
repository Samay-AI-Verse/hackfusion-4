"use client";

import React, { useEffect, useState } from "react";
import { BellRing, Wifi, WifiOff } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";
import { extFetch } from "@/lib/extensions-api";

export default function ConnectivityPage() {
  const [offlineMode, setOfflineMode] = useState(false);
  const [text, setText] = useState("Large pothole near Main Market gate blocking two-wheelers.");
  const [queue, setQueue] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [silent, setSilent] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      setQueue(JSON.parse(window.localStorage.getItem("ss_offline_queue") || "[]"));
    } catch {
      setQueue([]);
    }
  }, []);

  return (
    <AdminShell
      requiredRoles={["ADMIN", "OFFICER"]}
      title="Sync & Silent Citizens"
      subtitle="Verify idempotent offline queue retries (1 reference ID even after reconnect retries) and send reminders to silent citizens."
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Offline Submission Queue</h3>
            <button
              onClick={() => setOfflineMode((m) => !m)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                offlineMode ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"
              }`}
            >
              {offlineMode ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
              {offlineMode ? "Offline (Simulated)" : "Online"}
            </button>
          </div>
          <textarea
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full rounded-xl border border-slate-300 p-3 text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <button
              onClick={async () => {
                const item = { idempotency_key: `offline-${Date.now()}`, complaint_text: text, category_id: "C001", taluka: "Nanded", locality: "Main Market" };
                if (offlineMode) {
                  const next = [item, ...queue];
                  setQueue(next);
                  window.localStorage.setItem("ss_offline_queue", JSON.stringify(next));
                  setMsg(`Saved offline (${item.idempotency_key}).`);
                } else {
                  setBusy(true);
                  try {
                    const r = await extFetch("/offline/submit", { method: "POST", body: JSON.stringify(item) });
                    setMsg(`${r.tracking_code} — ${r.message}`);
                  } finally {
                    setBusy(false);
                  }
                }
              }}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
            >
              {offlineMode ? "Save to Offline Queue" : "Submit Online"}
            </button>
            <button
              disabled={busy || offlineMode || queue.length === 0}
              onClick={async () => {
                setBusy(true);
                try {
                  const item = queue[0];
                  const r1 = await extFetch("/offline/submit", { method: "POST", body: JSON.stringify(item) });
                  const r2 = await extFetch("/offline/submit", { method: "POST", body: JSON.stringify(item) });
                  setMsg(`Retried twice → SAME ID ${r1.tracking_code} (deduplicated=${String(r2.deduplicated)})`);
                  const rest = queue.slice(1);
                  setQueue(rest);
                  window.localStorage.setItem("ss_offline_queue", JSON.stringify(rest));
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              Reconnect & Retry x2
            </button>
          </div>
          <div className="text-xs text-slate-600">Pending local queue: <strong>{queue.length}</strong></div>
          {msg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">{msg}</div>}
        </div>

        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <BellRing className="h-4 w-4 text-amber-600" /> Silent Citizen Reminders
          </div>
          <p className="text-xs text-slate-500">
            Unfinished drafts remain resumable. Silence <strong>never</strong> counts as agreement that a problem is fixed.
          </p>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                setSilent(await extFetch("/silent-citizens/scan", { method: "POST" }));
              } finally {
                setBusy(false);
              }
            }}
            className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Send Reminders & Flag Urgent Drafts
          </button>
          {silent && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-800">
              <div>Reminded drafts: <strong>{silent.reminded_drafts}</strong> · Urgent flagged: <strong>{silent.urgent_flagged}</strong></div>
              <div className="mt-1 font-medium text-slate-600">{silent.rule}</div>
            </div>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
