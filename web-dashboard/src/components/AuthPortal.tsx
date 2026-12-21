"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  MailCheck,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { Role } from "@/types/api";

type PortalType = "citizen" | "organization";
type CitizenStep = "login" | "google-email" | "complete-profile";
type LanguageOption = "mr" | "hi" | "en";
type GenderOption = "female" | "male" | "other" | "prefer_not_to_say";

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

const INPUT_BASE =
  "w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-all focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-600/10";

const ORG_INPUT_BASE =
  "w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-all focus:border-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-slate-900/10";

export function AuthPortal() {
  const { setSession } = useAuth();
  const router = useRouter();

  const [portal, setPortal] = useState<PortalType>("citizen");
  const [citizenStep, setCitizenStep] = useState<CitizenStep>("login");
  const [slideIndex, setSlideIndex] = useState(0);

  // Form states
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [gender, setGender] = useState<GenderOption>("prefer_not_to_say");
  const [lang, setLang] = useState<LanguageOption>("mr");
  const [agreedTerms, setAgreedTerms] = useState(true);
  const [showPassword, setShowPassword] = useState(false);

  // UI states
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);

  const slides = portal === "citizen" ? CITIZEN_SLIDES : ORG_SLIDES;
  const activeSlide = slides[slideIndex % slides.length];

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % slides.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  const handlePortalSwitch = (next: PortalType) => {
    setPortal(next);
    setSlideIndex(0);
    setError(null);
    setShowPassword(false);
    if (next === "citizen") {
      setCitizenStep("login");
    }
  };

  const handleStepSwitch = (next: CitizenStep) => {
    setCitizenStep(next);
    setError(null);
    setShowPassword(false);
  };

  const normalizeMobile = (val: string) => val.replace(/\D/g, "").slice(0, 10);

  // Returning citizen email + password login
  const handleCitizenLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      setSession(res.access_token, res.user);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Invalid email or password. New here? Continue with Google."
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Restricted official login (blocks citizen accounts)
  const handleOrganizationLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      if (res.user.role === "CITIZEN") {
        setError("This account is registered as a Citizen. Please use the Citizen tab to sign in.");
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

  // Step 1 of first-time Google onboarding: confirm email address
  const handleConfirmGoogleEmail = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleaned)) {
      setError("Please enter a valid Google email address.");
      return;
    }
    setEmail(cleaned);
    setPassword("");
    setConfirmPassword("");
    setCitizenStep("complete-profile");
  };

  // Step 2 of first-time onboarding: simple profile details + password creation for future email logins
  const handleCompleteProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (fullName.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    if (mobile.length !== 10) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (!agreedTerms) {
      setError("Please agree to the Terms & Conditions to continue.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.register({
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        password,
        preferred_language: lang,
      });
      setSession(res.access_token, res.user);
      router.push("/citizen");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not complete registration.";
      if (message.toLowerCase().includes("already exists")) {
        setError(
          "This email is already registered! Please go back to Sign in and use your password."
        );
      } else {
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-white lg:h-dvh lg:overflow-hidden">
      <div className="grid min-h-dvh w-full grid-cols-1 lg:h-full lg:grid-cols-12">
        {/* LEFT VISUAL PANEL (Desktop/Laptop full-height, clean single surface) */}
        <aside className="hidden lg:col-span-5 lg:flex lg:h-full lg:p-3">
          <div className="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[20px] bg-slate-900 p-6 xl:p-8">
            <img
              src="/images/auth-hero.jpg"
              alt="SamadhanSetu civic landscape"
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  portal === "citizen"
                    ? "linear-gradient(180deg, rgba(15,23,42,0.38) 0%, rgba(15,23,42,0.12) 44%, rgba(15,23,42,0.86) 100%)"
                    : "linear-gradient(180deg, rgba(15,23,42,0.52) 0%, rgba(15,23,42,0.28) 44%, rgba(15,23,42,0.92) 100%)",
              }}
            />

            {/* Top Brand */}
            <div className="relative z-10 flex items-center gap-2.5 text-white">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 backdrop-blur-md ring-1 ring-white/25">
                <ShieldCheck className="h-5 w-5 text-white" />
              </span>
              <div className="leading-tight">
                <span className="block text-[15px] font-bold tracking-tight">SamadhanSetu</span>
                <span className="block text-[10px] font-medium uppercase tracking-wider text-white/75">
                  à¤¸à¤®à¤¾à¤§à¤¾à¤¨ à¤¸à¥‡à¤¤à¥
                </span>
              </div>
            </div>

            {/* Bottom Carousel */}
            <div className="relative z-10">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md ring-1 ring-white/20">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {activeSlide.badge}
              </span>

              <h2 className="mt-3 whitespace-pre-line text-2xl font-semibold leading-snug tracking-tight text-white xl:text-[28px]">
                {activeSlide.headline}
              </h2>
              <p className="mt-2 max-w-xs text-xs leading-relaxed text-white/80 xl:text-sm">
                {activeSlide.subtitle}
              </p>

              <div className="mt-5 flex items-center gap-2" role="tablist" aria-label="Highlights">
                {slides.map((s, idx) => {
                  const isActive = idx === slideIndex;
                  return (
                    <button
                      suppressHydrationWarning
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
        </aside>

        {/* RIGHT PURE WHITE FORM PANEL */}
        <main className="flex min-h-dvh flex-col justify-center bg-white px-5 py-4 sm:px-10 lg:col-span-7 lg:min-h-0 lg:h-full lg:overflow-hidden lg:px-12 lg:py-4 xl:px-16">
          {/* Compact Mobile Header (shown only below lg) */}
          <div className="mb-4 flex items-center gap-2 text-slate-900 lg:hidden">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-tight">SamadhanSetu</span>
              <span className="block text-[10px] text-slate-500">à¤¸à¤®à¤¾à¤§à¤¾à¤¨ à¤¸à¥‡à¤¤à¥</span>
            </div>
          </div>

          {/* Centered Form Content */}
          <div className="mx-auto w-full max-w-[420px] py-2 lg:py-0">
            {/* Compact Role Toggle */}
            <div
              className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1"
              role="tablist"
              aria-label="Account portal selector"
            >
              <button
                suppressHydrationWarning
                type="button"
                role="tab"
                aria-selected={portal === "citizen"}
                onClick={() => handlePortalSwitch("citizen")}
                className={`flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all sm:text-[13px] ${
                  portal === "citizen"
                    ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/70"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <User className="h-3.5 w-3.5" />
                Citizen
              </button>
              <button
                suppressHydrationWarning
                type="button"
                role="tab"
                aria-selected={portal === "organization"}
                onClick={() => handlePortalSwitch("organization")}
                className={`flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all sm:text-[13px] ${
                  portal === "organization"
                    ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/70"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Building2 className="h-3.5 w-3.5" />
                Organization / Admin
              </button>
            </div>

            {error && (
              <div className="mb-3.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-800">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            {/* ========== CITIZEN: SIGN IN (NO CREATE ACCOUNT LINK) ========== */}
            {portal === "citizen" && citizenStep === "login" && (
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
                  Sign in to SamadhanSetu
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  Use your registered email &amp; password, or continue with Google.
                </p>

                <form onSubmit={handleCitizenLogin} className="mt-5 space-y-3">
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
                      className={INPUT_BASE}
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
                        className={`${INPUT_BASE} pr-10`}
                      />
                      <button
                        suppressHydrationWarning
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

                <div className="my-4 flex items-center gap-3">
                  <div className="h-px flex-1 bg-slate-200" />
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                    Or continue with
                  </span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>

                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => handleStepSwitch("google-email")}
                  className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-700 shadow-sm transition-all hover:border-blue-300 hover:bg-blue-50/40 active:scale-[0.99]"
                >
                  <GoogleIcon />
                  Continue with Google
                </button>
                <p className="mt-2.5 text-center text-[11px] text-slate-400">
                  First time here? Sign in with Google to set up your profile &amp; password.
                </p>
              </div>
            )}

            {/* ========== CITIZEN: GOOGLE EMAIL CONFIRMATION (STEP 1) ========== */}
            {portal === "citizen" && citizenStep === "google-email" && (
              <div>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => handleStepSwitch("login")}
                  className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to sign in
                </button>

                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50">
                    <GoogleIcon className="h-5 w-5" />
                  </span>
                  <div>
                    <h1 className="text-xl font-bold tracking-tight text-slate-900">
                      Confirm your Google email
                    </h1>
                    <p className="text-xs text-slate-500">Step 1 of 2 Â· New citizen onboarding</p>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border border-amber-200/80 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                  Live Google OAuth verification requires{" "}
                  <code className="rounded bg-amber-100 px-1 font-medium">/auth/google</code> on the
                  backend. Confirm your email below to finish onboarding and create your login
                  password.
                </div>

                <form onSubmit={handleConfirmGoogleEmail} className="mt-4 space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Google email address <span className="text-rose-500">*</span>
                    </label>
                    <input
                      suppressHydrationWarning
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="yourname@gmail.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={INPUT_BASE}
                    />
                  </div>

                  <button
                    suppressHydrationWarning
                    type="submit"
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-800 active:scale-[0.99]"
                  >
                    Continue
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </form>
              </div>
            )}

            {/* ========== CITIZEN: PROFILE & PASSWORD SETUP (STEP 2) ========== */}
            {portal === "citizen" && citizenStep === "complete-profile" && (
              <div>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => handleStepSwitch("google-email")}
                  className="mb-2.5 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Change email
                </button>

                <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                  Complete your details
                </h1>

                {/* Confirmed Email Chip */}
                <div className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
                  <MailCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span className="truncate">{email}</span>
                </div>

                <form onSubmit={handleCompleteProfile} className="mt-4 space-y-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Full name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        suppressHydrationWarning
                        type="text"
                        required
                        autoComplete="name"
                        placeholder="Aarav Deshmukh"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className={INPUT_BASE}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Mobile number <span className="text-rose-500">*</span>
                      </label>
                      <div className="flex items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70 transition-all focus-within:border-blue-600 focus-within:bg-white focus-within:ring-4 focus-within:ring-blue-600/10">
                        <span className="select-none border-r border-slate-200 bg-slate-100/80 px-2.5 py-2 text-xs font-medium text-slate-600">
                          +91
                        </span>
                        <input
                          suppressHydrationWarning
                          type="tel"
                          required
                          inputMode="numeric"
                          placeholder="9876543210"
                          value={mobile}
                          onChange={(e) => setMobile(normalizeMobile(e.target.value))}
                          className="w-full bg-transparent px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Gender <span className="text-rose-500">*</span>
                      </label>
                      <select
                        suppressHydrationWarning
                        value={gender}
                        onChange={(e) => setGender(e.target.value as GenderOption)}
                        className={INPUT_BASE}
                      >
                        <option value="female">Female</option>
                        <option value="male">Male</option>
                        <option value="other">Other</option>
                        <option value="prefer_not_to_say">Prefer not to say</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Language
                      </label>
                      <select
                        suppressHydrationWarning
                        value={lang}
                        onChange={(e) => setLang(e.target.value as LanguageOption)}
                        className={INPUT_BASE}
                      >
                        <option value="mr">à¤®à¤°à¤¾à¤ à¥€ (Marathi)</option>
                        <option value="hi">à¤¹à¤¿à¤¨à¥à¤¦à¥€ (Hindi)</option>
                        <option value="en">English</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Create password <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <input
                          suppressHydrationWarning
                          type={showPassword ? "text" : "password"}
                          required
                          minLength={8}
                          autoComplete="new-password"
                          placeholder="Min. 8 chars"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className={`${INPUT_BASE} pr-9`}
                        />
                        <button
                          suppressHydrationWarning
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        >
                          {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Confirm password <span className="text-rose-500">*</span>
                      </label>
                      <input
                        suppressHydrationWarning
                        type={showPassword ? "text" : "password"}
                        required
                        minLength={8}
                        autoComplete="new-password"
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className={INPUT_BASE}
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Next time you can sign in directly with this email &amp; password.
                  </p>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 select-none">
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                        agreedTerms
                          ? "border-blue-700 bg-blue-700 text-white"
                          : "border-slate-300 bg-white"
                      }`}
                    >
                      <input
                        suppressHydrationWarning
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
                        suppressHydrationWarning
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
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-800 active:scale-[0.99] disabled:opacity-60"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {submitting ? "Setting up account..." : "Save & Continue"}
                  </button>
                </form>
              </div>
            )}

            {/* ========== ORGANIZATION / ADMIN LOGIN ========== */}
            {portal === "organization" && (
              <div>
                <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                  <Lock className="h-3 w-3 text-slate-600" />
                  Restricted Official Portal
                </div>

                <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[26px]">
                  Organization login
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  Authorized department officers and district administrators only.
                </p>

                <form onSubmit={handleOrganizationLogin} className="mt-5 space-y-3">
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
                      className={ORG_INPUT_BASE}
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
                        className={`${ORG_INPUT_BASE} pr-10`}
                      />
                      <button
                        suppressHydrationWarning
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
                  administrator if you need access credentials.
                </p>
              </div>
            )}
          </div>
        </main>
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
                suppressHydrationWarning
                type="button"
                onClick={() => setShowTermsModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-slate-600">
              <li>â€¢ Your contact details are used solely for grievance status updates and follow-ups.</li>
              <li>â€¢ Sensitive complaints keep reporter identity hidden on public tracking views.</li>
              <li>â€¢ Submitting knowingly false complaints may lead to account restriction.</li>
            </ul>
            <button
              suppressHydrationWarning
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
    </div>
  );
}
