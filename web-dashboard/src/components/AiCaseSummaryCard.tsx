"use client";

import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Sparkles } from "lucide-react";
import { api } from "@/lib/api";

function isDetailedSummary(text: string | null | undefined): boolean {
  const t = (text || "").trim();
  return t.length >= 120 && (t.includes(". ") || t.endsWith("."));
}

export function AiCaseSummaryCard({
  grievanceId,
  initialSummary,
  normalizedTextEn,
  complaintText,
  reviewReason,
  submittedDateLabel,
  large = false,
}: {
  grievanceId: string;
  initialSummary?: string | null;
  normalizedTextEn?: string | null;
  complaintText?: string | null;
  reviewReason?: string | null;
  submittedDateLabel?: string | null;
  large?: boolean;
}) {
  const qc = useQueryClient();
  const [summaryText, setSummaryText] = useState<string>(() => (initialSummary || "").trim());
  const [showOriginal, setShowOriginal] = useState(false);

  // Sync state when switching to a different grievance
  useEffect(() => {
    setSummaryText((initialSummary || "").trim());
    setShowOriginal(false);
  }, [grievanceId, initialSummary]);

  const genMut = useMutation({
    mutationFn: (force: boolean) => api.generateSummary(grievanceId, force),
    onSuccess: (res) => {
      if (res?.ai_summary) {
        setSummaryText(res.ai_summary.trim());
        qc.invalidateQueries({ queryKey: ["grievances-list"] });
        qc.invalidateQueries({ queryKey: ["complaint-drawer-detail", grievanceId] });
        qc.invalidateQueries({ queryKey: ["officer-detail", grievanceId] });
        qc.invalidateQueries({ queryKey: ["graph-complaint-detail", grievanceId] });
      }
    },
  });

  // Automatically upgrade short/title-only summaries into a rich 3-4 line executive summary
  useEffect(() => {
    if (!grievanceId) return;
    if (isDetailedSummary(initialSummary)) return;
    if (genMut.isPending) return;
    genMut.mutate(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grievanceId]);

  const displaySummary =
    summaryText ||
    (normalizedTextEn || "").trim() ||
    (complaintText || "").trim() ||
    "Summary unavailable.";

  const rawText = (complaintText || "").trim();
  const hasDistinctOriginal =
    Boolean(rawText) && rawText.toLowerCase() !== displaySummary.toLowerCase();

  return (
    <section
      className={
        large
          ? "mt-5"
          : "space-y-3 rounded-xl border border-[#ece5d8] bg-[#faf8f4] p-4"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          className={`inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-[#b95c2b] ${
            large ? "text-[11px]" : "text-[10px]"
          }`}
        >
          <Sparkles className={large ? "h-3.5 w-3.5" : "h-3 w-3"} />
          AI Case Summary
        </p>
        <div className="flex items-center gap-2">
          {submittedDateLabel && (
            <span className="font-mono text-[10px] text-[#78716c]">{submittedDateLabel}</span>
          )}
          <button
            suppressHydrationWarning
            type="button"
            disabled={genMut.isPending}
            onClick={() => genMut.mutate(true)}
            title="Regenerate AI summary"
            className="inline-flex items-center gap-1 rounded-full border border-[#dfd7c8] bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#57534e] transition hover:border-[#cf6d39] hover:text-[#b95c2b] disabled:opacity-50"
          >
            <RefreshCw className={`h-2.5 w-2.5 ${genMut.isPending ? "animate-spin" : ""}`} />
            {genMut.isPending ? "Summarizing…" : "Refresh"}
          </button>
        </div>
      </div>

      {genMut.isPending && !isDetailedSummary(summaryText) ? (
        <div className="mt-2.5 space-y-2">
          <div className="h-4 w-full animate-pulse rounded bg-[#e8e1d5]" />
          <div className="h-4 w-11/12 animate-pulse rounded bg-[#e8e1d5]" />
          <div className="h-4 w-3/4 animate-pulse rounded bg-[#e8e1d5]" />
        </div>
      ) : large ? (
        <p className="mt-2 text-[17px] font-semibold leading-relaxed text-[#161614] sm:text-[19px]">
          {displaySummary}
        </p>
      ) : (
        <p className="break-words text-[14px] font-semibold leading-relaxed text-[#161614]">
          {displaySummary}
        </p>
      )}

      {reviewReason && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-[12px] leading-relaxed text-amber-950">
          <strong className="font-semibold">Why review is needed: </strong>
          {reviewReason}
        </div>
      )}

      {hasDistinctOriginal && (
        <div className={large ? "mt-4 border-t border-[#e8e1d5] pt-3.5" : "border-t border-[#e8e1d5] pt-2.5"}>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setShowOriginal((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#d6cfc2] bg-white px-3 py-1 text-[11px] font-semibold text-[#44403c] transition hover:border-[#cf6d39] hover:text-[#b95c2b]"
          >
            {showOriginal
              ? "Hide original citizen message"
              : "View original citizen message"}
          </button>
          {showOriginal && (
            <div className="mt-2.5 rounded-lg border border-[#e5ded2] bg-white p-3.5">
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#78716c]">
                Original Citizen Message
              </p>
              <p className="whitespace-pre-line break-words text-xs leading-relaxed text-[#44403c]">
                {rawText}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
