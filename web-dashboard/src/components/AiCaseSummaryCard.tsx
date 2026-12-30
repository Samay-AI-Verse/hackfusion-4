"use client";

import React, { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Globe, RefreshCw, Sparkles } from "lucide-react";
import { api } from "@/lib/api";

type SummaryLang = "en" | "hi" | "mr";

const LANG_OPTIONS: Array<{ code: SummaryLang; label: string }> = [
  { code: "en", label: "EN" },
  { code: "hi", label: "हिंदी" },
  { code: "mr", label: "मराठी" },
];

// Session cache per `${grievanceId}:${lang}` so toggling languages or reopening a ticket is instant
const sessionSummaryCache = new Map<string, string>();
const autoAttemptedIds = new Set<string>();

function isDetailedSummary(text: string | null | undefined): boolean {
  const t = (text || "").trim();
  return t.length >= 120 && (t.includes(". ") || t.endsWith("."));
}

export function AiCaseSummaryCard({
  grievanceId,
  title,
  categoryLabel,
  departmentLabel,
  initialSummary,
  normalizedTextEn,
  complaintText,
  reviewReason,
  submittedDateLabel,
  large = false,
}: {
  grievanceId: string;
  title?: string | null;
  categoryLabel?: string | null;
  departmentLabel?: string | null;
  initialSummary?: string | null;
  normalizedTextEn?: string | null;
  complaintText?: string | null;
  reviewReason?: string | null;
  submittedDateLabel?: string | null;
  large?: boolean;
}) {
  const qc = useQueryClient();
  const [lang, setLang] = useState<SummaryLang>("en");
  const [summaryText, setSummaryText] = useState<string>(() => {
    const cached = sessionSummaryCache.get(`${grievanceId}:en`);
    return cached || (initialSummary || "").trim();
  });
  const [showOriginal, setShowOriginal] = useState(false);

  // Sync state when switching grievance or language
  useEffect(() => {
    const cached = sessionSummaryCache.get(`${grievanceId}:${lang}`);
    if (cached) {
      setSummaryText(cached);
    } else if (lang === "en") {
      setSummaryText((initialSummary || "").trim());
    } else {
      setSummaryText("");
    }
    setShowOriginal(false);
  }, [grievanceId, lang, initialSummary]);

  const genMut = useMutation({
    mutationFn: ({ force, targetLang }: { force: boolean; targetLang: SummaryLang }) =>
      api.generateSummary(grievanceId, force, targetLang),
    onSuccess: (res, vars) => {
      if (res?.ai_summary) {
        const next = res.ai_summary.trim();
        sessionSummaryCache.set(`${grievanceId}:${vars.targetLang}`, next);
        if (vars.targetLang === lang) {
          setSummaryText(next);
        }
        if (vars.targetLang === "en") {
          qc.invalidateQueries({ queryKey: ["grievances-list"] });
          qc.invalidateQueries({ queryKey: ["complaint-drawer-detail", grievanceId] });
          qc.invalidateQueries({ queryKey: ["officer-detail", grievanceId] });
          qc.invalidateQueries({ queryKey: ["graph-complaint-detail", grievanceId] });
        }
      }
    },
  });

  // Automatically upgrade short/title-only English summaries once per ticket
  useEffect(() => {
    if (!grievanceId || lang !== "en") return;
    if (sessionSummaryCache.has(`${grievanceId}:en`)) return;
    if (isDetailedSummary(initialSummary)) {
      sessionSummaryCache.set(`${grievanceId}:en`, (initialSummary || "").trim());
      return;
    }
    if (autoAttemptedIds.has(grievanceId)) return;
    if (genMut.isPending) return;
    autoAttemptedIds.add(grievanceId);
    genMut.mutate({ force: false, targetLang: "en" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grievanceId, lang]);

  const handleLangChange = (nextLang: SummaryLang) => {
    if (nextLang === lang) return;
    setLang(nextLang);
    const cached = sessionSummaryCache.get(`${grievanceId}:${nextLang}`);
    if (cached) {
      setSummaryText(cached);
      return;
    }
    if (nextLang === "en" && isDetailedSummary(initialSummary)) {
      const enVal = (initialSummary || "").trim();
      sessionSummaryCache.set(`${grievanceId}:en`, enVal);
      setSummaryText(enVal);
      return;
    }
    genMut.mutate({ force: false, targetLang: nextLang });
  };

  const displaySummary =
    summaryText ||
    (lang === "en" ? (normalizedTextEn || "").trim() || (complaintText || "").trim() : "") ||
    "Summary unavailable.";

  const rawText = (complaintText || "").trim();
  const hasDistinctOriginal =
    Boolean(rawText) && rawText.toLowerCase() !== displaySummary.toLowerCase();

  const headerTitle = (title || "").trim();
  const metaLine = [departmentLabel, categoryLabel]
    .map((v) => (v || "").trim())
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      className={
        large
          ? "mt-5"
          : "space-y-3 rounded-xl border border-[#edf1f7] bg-[#f7f9fc] p-4"
      }
    >
      {/* Top Category / Department & Problem Title */}
      {(headerTitle || metaLine) && (
        <div className={large ? "mb-4 border-b border-[#edf1f7] pb-4" : "border-b border-[#edf1f7] pb-2.5"}>
          {metaLine && (
            <p
              className={`font-semibold text-[#6e7682] ${
                large ? "text-xs" : "text-[11px]"
              }`}
            >
              {metaLine}
            </p>
          )}
          {headerTitle && (
            <h2
              className={
                large
                  ? "mt-1 text-2xl font-bold leading-snug tracking-tight text-[#14161a] sm:text-[26px]"
                  : "mt-0.5 text-base font-bold leading-snug text-[#14161a]"
              }
            >
              {headerTitle}
            </h2>
          )}
        </div>
      )}

      {/* AI Case Summary header + Language Switcher + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          className={`inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-[#4273be] ${
            large ? "text-[11px]" : "text-[10px]"
          }`}
        >
          <Sparkles className={large ? "h-3.5 w-3.5" : "h-3 w-3"} />
          AI Case Summary
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          {submittedDateLabel && (
            <span className="mr-0.5 font-mono text-[10px] text-[#6e7682]">
              {submittedDateLabel}
            </span>
          )}

          {/* Language Pills: EN / हिंदी / मराठी */}
          <div
            className="inline-flex items-center gap-0.5 rounded-full border border-[#e3e8f0] bg-white p-0.5"
            role="group"
            aria-label="Summary language"
          >
            <Globe className="ml-1.5 mr-0.5 h-2.5 w-2.5 text-[#8b93a1]" />
            {LANG_OPTIONS.map((opt) => {
              const active = lang === opt.code;
              return (
                <button
                  key={opt.code}
                  suppressHydrationWarning
                  type="button"
                  onClick={() => handleLangChange(opt.code)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                    active
                      ? "bg-[#121316] text-white"
                      : "text-[#5f6773] hover:bg-[#f4f6f9] hover:text-[#14161a]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            suppressHydrationWarning
            type="button"
            disabled={genMut.isPending}
            onClick={() => {
              autoAttemptedIds.add(grievanceId);
              genMut.mutate({ force: true, targetLang: lang });
            }}
            title="Regenerate AI summary"
            className="inline-flex items-center gap-1 rounded-full border border-[#e3e8f0] bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#5f6773] transition hover:border-[#5a8bd6] hover:text-[#4273be] disabled:opacity-50"
          >
            <RefreshCw className={`h-2.5 w-2.5 ${genMut.isPending ? "animate-spin" : ""}`} />
            {genMut.isPending ? "…" : "Refresh"}
          </button>
        </div>
      </div>

      {genMut.isPending && !summaryText ? (
        <div className="mt-2.5 space-y-2">
          <div className="h-4 w-full animate-pulse rounded bg-[#edf1f7]" />
          <div className="h-4 w-11/12 animate-pulse rounded bg-[#edf1f7]" />
          <div className="h-4 w-3/4 animate-pulse rounded bg-[#edf1f7]" />
        </div>
      ) : large ? (
        <p className="mt-2 text-[16px] font-medium leading-relaxed text-[#1f2937] sm:text-[17px]">
          {displaySummary}
        </p>
      ) : (
        <p className="break-words text-[13.5px] font-medium leading-relaxed text-[#1f2937]">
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
        <div className={large ? "mt-4 border-t border-[#edf1f7] pt-3.5" : "border-t border-[#edf1f7] pt-2.5"}>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => setShowOriginal((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#e2e8f0] bg-white px-3 py-1 text-[11px] font-semibold text-[#374151] transition hover:border-[#5a8bd6] hover:text-[#4273be]"
          >
            {showOriginal
              ? "Hide original citizen message"
              : "View original citizen message"}
          </button>
          {showOriginal && (
            <div className="mt-2.5 rounded-lg border border-[#edf1f7] bg-white p-3.5">
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#6e7682]">
                Original Citizen Message
              </p>
              <p className="whitespace-pre-line break-words text-xs leading-relaxed text-[#374151]">
                {rawText}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
