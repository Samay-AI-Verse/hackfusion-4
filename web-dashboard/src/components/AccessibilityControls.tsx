"use client";

import React, { useEffect, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";

const STORAGE_KEY = "jansparsh_font_scale";

/**
 * Color-preserving Accessibility Toolbar:
 * - Adjusts root font scale (A- / A / A+) for readability without changing theme colors.
 * - Provides Read Aloud (Text-to-Speech) using the browser's native speechSynthesis API.
 */
export function AccessibilityControls() {
  const [scale, setScale] = useState<number>(100);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(STORAGE_KEY) || "100");
      if ([90, 100, 112, 125].includes(saved)) {
        setScale(saved);
        document.documentElement.style.fontSize = `${saved}%`;
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const applyScale = (next: number) => {
    const clamped = Math.min(125, Math.max(90, next));
    setScale(clamped);
    document.documentElement.style.fontSize = `${clamped}%`;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  };

  const toggleReadAloud = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const main = document.querySelector("main") || document.body;
    const text = (main?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 1200);
    if (!text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.95;
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  return (
    <div
      role="group"
      aria-label="Accessibility controls"
      className="inline-flex items-center gap-0.5 rounded-full bg-white px-1.5 py-1 shadow-[0_1px_6px_rgba(17,24,39,0.06)]"
    >
      <button
        suppressHydrationWarning
        type="button"
        onClick={() => applyScale(scale <= 100 ? 90 : scale === 112 ? 100 : 112)}
        aria-label="Decrease text size"
        title="Decrease text size"
        className="rounded-full px-2 py-1 text-[11px] font-bold text-[#4b5563] transition hover:bg-[#edf2fa] hover:text-[#14161a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5a8bd6]"
      >
        A−
      </button>
      <button
        suppressHydrationWarning
        type="button"
        onClick={() => applyScale(100)}
        aria-label="Reset text size to default"
        title="Reset text size"
        className="rounded-full px-2 py-1 text-[11px] font-bold text-[#14161a] transition hover:bg-[#edf2fa] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5a8bd6]"
      >
        {scale}%
      </button>
      <button
        suppressHydrationWarning
        type="button"
        onClick={() => applyScale(scale < 100 ? 100 : scale === 100 ? 112 : 125)}
        aria-label="Increase text size"
        title="Increase text size"
        className="rounded-full px-2 py-1 text-[11px] font-bold text-[#4b5563] transition hover:bg-[#edf2fa] hover:text-[#14161a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5a8bd6]"
      >
        A+
      </button>
      <span className="mx-0.5 h-4 w-px bg-[#e9edf3]" aria-hidden="true" />
      <button
        suppressHydrationWarning
        type="button"
        onClick={toggleReadAloud}
        aria-label={speaking ? "Stop reading page aloud" : "Read page aloud"}
        aria-pressed={speaking}
        title={speaking ? "Stop reading aloud" : "Read page aloud"}
        className="flex h-7 w-7 items-center justify-center rounded-full text-[#4b5563] transition hover:bg-[#edf2fa] hover:text-[#14161a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5a8bd6]"
      >
        {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}
