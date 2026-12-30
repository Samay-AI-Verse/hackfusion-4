"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, RefreshCw } from "lucide-react";
import { AdminShell } from "@/components/AdminShell";

export default function GrievanceDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <AdminShell
      requiredRoles={["OFFICER", "ADMIN", "DEPARTMENT"]}
      title="Case View Error"
      headerActions={
        <Link
          href="/officer/queue"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#e2e8f0] bg-[#f7f9fc] px-3 py-1.5 text-xs font-semibold text-[#1f2937] hover:bg-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Complaints
        </Link>
      }
    >
      <div className="mx-auto max-w-lg rounded-2xl border border-rose-200 bg-rose-50/90 p-6 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-100 text-rose-700">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h2 className="mt-3 text-base font-bold text-rose-950">
          Could not display this complaint page
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-rose-800">
          {error?.message || "A temporary rendering error occurred while loading the case."}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#121316] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5a8bd6]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Try Again
          </button>
          <Link
            href="/officer/queue"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white px-4 py-2 text-xs font-semibold text-[#1f2937] hover:border-[#5a8bd6]"
          >
            Back to All Complaints
          </Link>
        </div>
      </div>
    </AdminShell>
  );
}
