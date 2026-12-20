"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Search, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth-context";

export default function HomePage() {
  const { user } = useAuth();
  const router = useRouter();
  const [trackCode, setTrackCode] = useState("");

  const handleTrack = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackCode.trim()) return;
    router.push(`/track/${encodeURIComponent(trackCode.trim())}`);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <ShieldCheck className="h-8 w-8 text-blue-900" />
          <div>
            <h1 className="text-2xl font-bold text-slate-900">SamadhanSetu · समाधान सेतु</h1>
            <p className="text-sm text-slate-600">
              Agentic District Grievance Redressal Ecosystem (Marathi · Hindi · English)
            </p>
          </div>
        </div>

        <div className="mt-8 grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
            <h2 className="text-base font-semibold text-slate-900">Portal Access</h2>
            <p className="mt-1 text-sm text-slate-600">
              Submit voice/text complaints, review human-in-the-loop escalations, or monitor district SLAs.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              {user ? (
                <Link
                  href={user.role === "ADMIN" ? "/admin" : user.role === "OFFICER" ? "/officer/queue" : "/citizen"}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                >
                  Open {user.role} Workspace <ArrowRight className="h-4 w-4" />
                </Link>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
                  >
                    Sign In <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    href="/register"
                    className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100"
                  >
                    Citizen Registration
                  </Link>
                </>
              )}
            </div>
          </div>

          <form onSubmit={handleTrack} className="rounded-xl border border-slate-200 bg-slate-50 p-5">
            <h2 className="text-base font-semibold text-slate-900">Public Ticket Tracker</h2>
            <p className="mt-1 text-sm text-slate-600">
              Check live status safely. Sensitive reporter identities are always protected.
            </p>
            <div className="mt-4 flex gap-2">
              <input
                suppressHydrationWarning
                value={trackCode}
                onChange={(e) => setTrackCode(e.target.value)}
                placeholder="e.g. GRV-LIVE-A1B2C3"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-900 focus:outline-none"
              />
              <button
                suppressHydrationWarning
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                <Search className="h-4 w-4" /> Track
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
