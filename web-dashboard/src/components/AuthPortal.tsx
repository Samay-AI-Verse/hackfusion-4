"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { Role } from "@/types/api";

const DEMO_ENABLED = process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === "true";

type PortalType = "citizen" | "organization";
type CitizenMode = "login" | "register" | "google-profile-preview";
type LanguageOption = "mr" | "hi" | "en";

interface SlideItem {
  badge: string;
  headline: string;
  subtitle: string;
}

const CITIZEN_SLIDES: SlideItem[] = [
  {
    badge: "Multilingual AI Intake",
    headline: "Voice Your Issue,\nBuild a Better District",
    subtitle: "Report grievances effortlessly in Marathi, Hindi, or English.",
  },
  {
    badge: "Privacy First",
    headline: "Transparent Tracking,\nProtected Identity",
    subtitle: "Track live SLA progress while sensitive reports stay confidential.",
  },
  {
    badge: "Smart Redressal",
    headline: "Faster Resolution,\nCitizen-First Service",
    subtitle: "Policy-gated routing connects your concern to the right department.",
  },
];

const ORG_SLIDES: SlideItem[] = [
  {
    badge: "Official Workspace",
    headline: "Unified Oversight,\nAccountable Governance",
    subtitle: "Review escalations, manage department queues, and uphold SLAs.",
  },
  {
    badge: "Human-in-the-Loop",
    headline: "Policy-Gated Decisions,\nFull Audit Trail",
    subtitle: "Every sensitive case is verified by authorized officers before dispatch.",
  },
  {
    badge: "District Analytics",
    headline: "Real-Time Insights,\nProactive Resolution",
    subtitle: "Spot taluka hotspots early and resolve citizen issues before breach.",
  },
];

function routeForRole(role: Role): string {
  if (role === "ADMIN") return "/admin";
  if (role === "OFFICER") return "/officer/queue";
  return "/citizen";
}

function GoogleIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function AuthPortal({ initialMode = "login" }: { initialMode?: "login" | "register" }) {
  const { setSession } = useAuth();
  const router = useRouter();

  const [portal, setPortal] = useState<PortalType>("citizen");
  const [citizenMode, setCitizenMode] = useState<CitizenMode>(initialMode);
  const [slideIndex, setSlideIndex] = useState(0);

  // Shared form fields
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [lang, setLang] = useState<LanguageOption>("mr");
  const [agreedTerms, setAgreedTerms] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  // UI feedback states
  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showGoogleModal, setShowGoogleModal] = useState(false);

  const slides = portal === "citizen" ? CITIZEN_SLIDES : ORG_SLIDES;
  const activeSlide = slides[slideIndex % slides.length];

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slides.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  const resetMessages = () => {
    setError(null);
    setInfoNotice(null);
  };

  const handlePortalSwitch = (next: PortalType) => {
    setPortal(next);
    setSlideIndex(0);
    setShowPassword(false);
    resetMessages();
  };

  const handleCitizenModeSwitch = (next: CitizenMode) => {
    setCitizenMode(next);
    setShowPassword(false);
    resetMessages();
  };

  const normalizeMobile = (value: string) => value.replace(/\D/g, "").slice(0, 10);

  const handleCitizenLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      setSession(res.access_token, res.user);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in. Please check your credentials.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleOrganizationLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      if (res.user.role === "CITIZEN") {
        setError(
          "This email belongs to a Citizen account. Please switch to the Citizen tab to sign in."
        );
        return;
      }
      setSession(res.access_token, res.user);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid official credentials.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCitizenRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanFirst = firstName.trim();
    const cleanLast = lastName.trim();
    const fullName = [cleanFirst, cleanLast].filter(Boolean).join(" ");

    if (fullName.length < 2) {
      setError("Please enter your first and last name.");
      return;
    }
    if (mobile && mobile.length !== 10) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (!agreedTerms) {
      setError("Please agree to the Terms & Conditions to create your account.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.register({
        full_name: fullName,
        email: email.trim().toLowerCase(),
        password,
        preferred_language: lang,
      });
      setSession(res.access_token, res.user);
      router.push("/citizen");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleProfilePreviewSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (firstName.trim().length < 2) {
      setError("Please enter your first name.");
      return;
    }
    if (mobile.length !== 10) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }
    setInfoNotice(
      "Profile step validated! Connect backend Google OAuth (/auth/google) and mobile number persistence to complete live Google signup."
    );
  };

  const handleDemo = async (persona: "CITIZEN" | "OFFICER_PWD" | "OFFICER_WOMEN" | "ADMIN") => {
    resetMessages();
    setSubmitting(true);
    try {
      const res = await api.demoLogin(persona);
      setSession(res.access_token, res.user);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login unavailable in this environment.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputBase =
    "w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-all focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-600/10";

  return (
    <div className="min-h-screen bg-[#f4f6fa] px-4 py-6 sm:px-6 sm:py-10 flex items-center justify-center">
      {/* Main white split card */}
      <div className="w-full max-w-[1060px] rounded-[26px] border border-slate-200/80 bg-white p-3 shadow-[0_24px_64px_-24px_rgba(15,23,42,0.14)] sm:p-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-0">
          {/* LEFT VISUAL PANEL */}
          <div className="relative flex min-h-[260px] flex-col justify-between overflow-hidden rounded-[18px] bg-slate-900 p-6 sm:p-8 lg:col-span-5 lg:min-h-[640px]">
            <img
              src="/images/auth-hero.jpg"
              alt="SamadhanSetu civic platform landscape"
              className="absolute inset-0 h-full w-full object-cover object-center transition-transform duration-700"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  portal === "citizen"
                    ? "linear-gradient(180deg, rgba(15,23,42,0.38) 0%, rgba(15,23,42,0.12) 42%, rgba(15,23,42,0.86) 100%)"
                    : "linear-gradient(180deg, rgba(15,23,42,0.52) 0%, rgba(15,23,42,0.28) 42%, rgba(15,23,42,0.92) 100%)",
              }}
            />

            {/* Top bar */}
            <div className="relative z-10 flex items-center justify-between gap-3">
              <Link href="/" className="group flex items-center gap-2.5 text-white">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 backdrop-blur-md ring-1 ring-white/25 transition-colors group-hover:bg-white/25">
                  <ShieldCheck className="h-5 w-5 text-white" />
                </span>
                <div className="leading-tight">
                  <span className="block text-[15px] font-bold tracking-tight">SamadhanSetu</span>
                  <span className="block text-[10px] font-medium uppercase tracking-wider text-white/75">
                    समाधान सेतु
                  </span>
                </div>
              </Link>

              <Link
                href="/"
                className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur-md ring-1 ring-white/25 transition-all hover:bg-white/25"
              >
                Back to website
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {/* Bottom carousel text & dots */}
            <div className="relative z-10 mt-14 lg:mt-0">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md ring-1 ring-white/20">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {activeSlide.badge}
              </span>

              <h2 className="mt-4 whitespace-pre-line text-2xl font-semibold leading-snug tracking-tight text-white sm:text-[28px]">
                {activeSlide.headline}
              </h2>
              <p className="mt-2.5 max-w-xs text-sm leading-relaxed text-white/80">
                {activeSlide.subtitle}
              </p>

              {/* Carousel indicator bars */}
              <div className="mt-6 flex items-center gap-2" role="tablist" aria-label="Highlights">
                {slides.map((s, idx) => {
                  const isActive = idx === slideIndex;
                  return (
                    <button
                      key={s.badge}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={`Slide ${idx + 1}: ${s.badge}`}
                      onClick={() => setSlideIndex(idx)}
                      className={`h-1.5 rounded-full transition-all duration-300 ${
                        isActive ? "w-8 bg-white" : "w-4 bg-white/40 hover:bg-white/65"
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT WHITE FORM PANEL */}
          <div className="flex flex-col justify-center px-3 py-4 sm:px-8 sm:py-6 lg:col-span-7 lg:px-12 lg:py-8">
            <div className="mx-auto w-full max-w-[420px]">
              {/* Role Toggle Pill (Citizen vs Organization / Admin) */}
              <div
                className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1"
                role="tablist"
                aria-label="Account portal selector"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={portal === "citizen"}
                  onClick={() => handlePortalSwitch("citizen")}
                  className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-all sm:text-[13px] ${
                    portal === "citizen"
                      ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/70"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <User className="h-3.5 w-3.5" />
                  Citizen
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={portal === "organization"}
                  onClick={() => handlePortalSwitch("organization")}
                  className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-all sm:text-[13px] ${
                    portal === "organization"
                      ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/70"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5" />
                  Organization / Admin
                </button>
              </div>

              {/* Error / Info Alerts */}
              {error && (
                <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs leading-relaxed text-rose-800 sm:text-sm">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{error}</span>
                </div>
              )}

              {infoNotice && (
                <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs leading-relaxed text-blue-900 sm:text-sm">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                  <span>{infoNotice}</span>
                </div>
              )}

              {/* ========== CITIZEN PORTAL ========== */}
              {portal === "citizen" && citizenMode === "register" && (
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
                    Create an account
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-500">
                    Already have an account?{" "}
                    <button
                      type="button"
                      onClick={() => handleCitizenModeSwitch("login")}
                      className="font-semibold text-blue-700 hover:text-blue-800 hover:underline"
                    >
                      Log in
                    </button>
                  </p>

                  <form onSubmit={handleCitizenRegister} className="mt-6 space-y-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          First name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          suppressHydrationWarning
                          type="text"
                          required
                          autoComplete="given-name"
                          placeholder="Aarav"
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          className={inputBase}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Last name
                        </label>
                        <input
                          suppressHydrationWarning
                          type="text"
                          autoComplete="family-name"
                          placeholder="Deshmukh"
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          className={inputBase}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Email <span className="text-rose-500">*</span>
                      </label>
                      <input
                        suppressHydrationWarning
                        type="email"
                        required
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className={inputBase}
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                      <div className="sm:col-span-3">
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Mobile number
                        </label>
                        <div className="flex items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 transition-all focus-within:border-blue-600 focus-within:bg-white focus-within:ring-4 focus-within:ring-blue-600/10">
                          <span className="select-none border-r border-slate-200 bg-slate-100/80 px-3 py-2.5 text-xs font-medium text-slate-600">
                            +91
                          </span>
                          <input
                            suppressHydrationWarning
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel-national"
                            placeholder="98765 43210"
                            value={mobile}
                            onChange={(e) => setMobile(normalizeMobile(e.target.value))}
                            className="w-full bg-transparent px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                          />
                        </div>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Language
                        </label>
                        <select
                          suppressHydrationWarning
                          value={lang}
                          onChange={(e) => setLang(e.target.value as LanguageOption)}
                          className={inputBase}
                        >
                          <option value="mr">मराठी</option>
                          <option value="hi">हिन्दी</option>
                          <option value="en">English</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Password <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <input
                          suppressHydrationWarning
                          type={showPassword ? "text" : "password"}
                          required
                          minLength={8}
                          autoComplete="new-password"
                          placeholder="Enter your password (min. 8 characters)"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className={`${inputBase} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    {/* Terms checkbox */}
                    <label className="flex cursor-pointer items-center gap-2.5 pt-0.5 text-xs text-slate-600 select-none">
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                          agreedTerms
                            ? "border-blue-700 bg-blue-700 text-white"
                            : "border-slate-300 bg-white"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={agreedTerms}
                          onChange={(e) => setAgreedTerms(e.target.checked)}
                          className="sr-only"
                        />
                        {agreedTerms && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>
                      <span>
                        I agree to the{" "}
                        <button
                          type="button"
                          onClick={() => setShowTermsModal(true)}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          Terms &amp; Conditions
                        </button>
                      </span>
                    </label>

                    <button
                      suppressHydrationWarning
                      type="submit"
                      disabled={submitting}
                      className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-800 active:scale-[0.99] disabled:opacity-60"
                    >
                      {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                      {submitting ? "Creating account..." : "Create account"}
                    </button>
                  </form>

                  <div className="my-5 flex items-center gap-3">
                    <div className="h-px flex-1 bg-slate-200" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Or register with
                    </span>
                    <div className="h-px flex-1 bg-slate-200" />
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowGoogleModal(true)}
                    className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-700 shadow-sm transition-all hover:border-slate-300 hover:bg-slate-50 active:scale-[0.99]"
                  >
                    <GoogleIcon />
                    Continue with Google
                  </button>
                </div>
              )}

              {/* ========== CITIZEN LOGIN ========== */}
              {portal === "citizen" && citizenMode === "login" && (
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
                    Welcome back
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-500">
                    New citizen?{" "}
                    <button
                      type="button"
                      onClick={() => handleCitizenModeSwitch("register")}
                      className="font-semibold text-blue-700 hover:text-blue-800 hover:underline"
                    >
                      Create an account
                    </button>
                  </p>

                  <form onSubmit={handleCitizenLogin} className="mt-6 space-y-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
                      <input
                        suppressHydrationWarning
                        type="email"
                        required
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className={inputBase}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          suppressHydrationWarning
                          type={showPassword ? "text" : "password"}
                          required
                          autoComplete="current-password"
                          placeholder="Enter your password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className={`${inputBase} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      suppressHydrationWarning
                      type="submit"
                      disabled={submitting}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-800 active:scale-[0.99] disabled:opacity-60"
                    >
                      {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                      {submitting ? "Signing in..." : "Sign in"}
                    </button>
                  </form>

                  <div className="my-5 flex items-center gap-3">
                    <div className="h-px flex-1 bg-slate-200" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Or continue with
                    </span>
                    <div className="h-px flex-1 bg-slate-200" />
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowGoogleModal(true)}
                    className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-700 shadow-sm transition-all hover:border-slate-300 hover:bg-slate-50 active:scale-[0.99]"
                  >
                    <GoogleIcon />
                    Continue with Google
                  </button>

                  {DEMO_ENABLED && (
                    <div className="mt-6 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Quick Demo Access (Non-Prod)
                      </p>
                      <button
                        suppressHydrationWarning
                        type="button"
                        disabled={submitting}
                        onClick={() => handleDemo("CITIZEN")}
                        className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-50"
                      >
                        <User className="h-3.5 w-3.5" />
                        Enter as Demo Citizen (Marathi)
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* ========== POST-GOOGLE PROFILE COMPLETION (UI PREVIEW) ========== */}
              {portal === "citizen" && citizenMode === "google-profile-preview" && (
                <div>
                  <button
                    type="button"
                    onClick={() => handleCitizenModeSwitch("register")}
                    className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Back to registration
                  </button>

                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
                    Complete your profile
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-500">
                    Just two quick details so officers can update you on your complaint.
                  </p>

                  {/* Preview badge */}
                  <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
                        <GoogleIcon />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          Google Verified Account
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {email.trim() || "citizen.name@gmail.com"}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      UI Preview
                    </span>
                  </div>

                  <form onSubmit={handleGoogleProfilePreviewSubmit} className="mt-5 space-y-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          First name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Aarav"
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          className={inputBase}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Last name
                        </label>
                        <input
                          type="text"
                          placeholder="Deshmukh"
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          className={inputBase}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Mobile number <span className="text-rose-500">*</span>
                      </label>
                      <div className="flex items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 transition-all focus-within:border-blue-600 focus-within:bg-white focus-within:ring-4 focus-within:ring-blue-600/10">
                        <span className="select-none border-r border-slate-200 bg-slate-100/80 px-3 py-2.5 text-xs font-medium text-slate-600">
                          +91
                        </span>
                        <input
                          type="tel"
                          required
                          inputMode="numeric"
                          placeholder="98765 43210"
                          value={mobile}
                          onChange={(e) => setMobile(normalizeMobile(e.target.value))}
                          className="w-full bg-transparent px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Preferred language
                      </label>
                      <select
                        value={lang}
                        onChange={(e) => setLang(e.target.value as LanguageOption)}
                        className={inputBase}
                      >
                        <option value="mr">मराठी (Marathi)</option>
                        <option value="hi">हिन्दी (Hindi)</option>
                        <option value="en">English</option>
                      </select>
                    </div>

                    <button
                      type="submit"
                      className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-800 active:scale-[0.99]"
                    >
                      Save &amp; continue
                    </button>
                  </form>
                </div>
              )}

              {/* ========== ORGANIZATION / ADMIN LOGIN ========== */}
              {portal === "organization" && (
                <div>
                  <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                    <Lock className="h-3 w-3 text-slate-600" />
                    Restricted Official Portal
                  </div>

                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">
                    Organization login
                  </h1>
                  <p className="mt-1.5 text-sm text-slate-500">
                    For authorized department officers and district administrators only.
                  </p>

                  <form onSubmit={handleOrganizationLogin} className="mt-6 space-y-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Official email
                      </label>
                      <input
                        suppressHydrationWarning
                        type="email"
                        required
                        autoComplete="email"
                        placeholder="officer@district.gov.in"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-all focus:border-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-slate-900/10"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          suppressHydrationWarning
                          type={showPassword ? "text" : "password"}
                          required
                          autoComplete="current-password"
                          placeholder="Enter your official password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 transition-all focus:border-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-slate-900/10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      suppressHydrationWarning
                      type="submit"
                      disabled={submitting}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
                    >
                      {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                      {submitting ? "Verifying access..." : "Sign in to Console"}
                    </button>
                  </form>

                  <p className="mt-4 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-500">
                    Public registration is disabled for official accounts. Contact your district
                    system administrator if you need access credentials.
                  </p>

                  {DEMO_ENABLED && (
                    <div className="mt-5 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Quick Demo Personas (Non-Prod)
                      </p>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <button
                          suppressHydrationWarning
                          type="button"
                          disabled={submitting}
                          onClick={() => handleDemo("OFFICER_PWD")}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50"
                        >
                          Officer (PWD)
                        </button>
                        <button
                          suppressHydrationWarning
                          type="button"
                          disabled={submitting}
                          onClick={() => handleDemo("OFFICER_WOMEN")}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50"
                        >
                          Officer (Women)
                        </button>
                        <button
                          suppressHydrationWarning
                          type="button"
                          disabled={submitting}
                          onClick={() => handleDemo("ADMIN")}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 transition-colors hover:border-slate-900 hover:bg-slate-100 disabled:opacity-50"
                        >
                          District Admin
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Subtle bottom public tracker link */}
              <div className="mt-6 border-t border-slate-100 pt-4 text-center text-xs text-slate-500">
                Want to check a complaint without signing in?{" "}
                <Link href="/" className="font-medium text-slate-700 underline underline-offset-2 hover:text-blue-700">
                  Track by ticket ID
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Terms & Conditions Modal */}
      {showTermsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
          onClick={() => setShowTermsModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Terms &amp; Privacy Notice</h3>
              <button
                type="button"
                onClick={() => setShowTermsModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-slate-600">
              <li>• Your contact details are used solely for grievance status updates and follow-ups.</li>
              <li>• Sensitive complaints keep reporter identity hidden on public tracking views.</li>
              <li>• Submitting knowingly false complaints may lead to account restriction.</li>
            </ul>
            <button
              type="button"
              onClick={() => {
                setAgreedTerms(true);
                setShowTermsModal(false);
              }}
              className="mt-5 w-full rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
            >
              I understand &amp; agree
            </button>
          </div>
        </div>
      )}

      {/* Google OAuth Info + Profile Preview Modal */}
      {showGoogleModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
          onClick={() => setShowGoogleModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
                  <GoogleIcon className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Google Sign-In</h3>
                  <p className="text-xs text-slate-500">Backend OAuth configuration needed</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGoogleModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-slate-600">
              Live Google authentication is not yet enabled on the backend server. To activate it,
              add Google OAuth verification at{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-800">
                POST /api/v1/auth/google
              </code>{" "}
              and configure your client ID.
            </p>

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowGoogleModal(false);
                  handleCitizenModeSwitch("google-profile-preview");
                }}
                className="w-full rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
              >
                Preview post-Google profile step
              </button>
              <button
                type="button"
                onClick={() => setShowGoogleModal(false)}
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Continue with email &amp; password
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
