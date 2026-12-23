"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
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
import { api, setStoredRefreshToken, setStoredToken } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { DepartmentOption, Role } from "@/types/api";

type OnboardingRole = "CITIZEN" | "DEPARTMENT" | "OFFICER";

function routeForRole(role: Role): string {
  if (role === "ADMIN") return "/admin";
  if (role === "DEPARTMENT") return "/department";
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
  "w-full rounded-xl border border-[#ddd6ca] bg-[#faf8f4] px-3.5 py-2.5 text-sm text-[#161614] placeholder:text-[#9a9387] transition-all focus:border-[#cf6d39] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#cf6d39]/10";

const ORG_INPUT_BASE =
  "w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-all focus:border-slate-900 focus:bg-white focus:outline-none focus:ring-4 focus:ring-slate-900/10";

export function AuthPortal() {
  const { setSession } = useAuth();
  const router = useRouter();

  const [adminMode, setAdminMode] = useState(false);

  // Login form state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Google new-user onboarding popup state
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [googleEmail, setGoogleEmail] = useState("");
  const [selectedRole, setSelectedRole] = useState<OnboardingRole>("CITIZEN");
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirmPassword, setRegConfirmPassword] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [departmentId, setDepartmentId] = useState("");
  const [designation, setDesignation] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [agreedTerms, setAgreedTerms] = useState(true);
  const [showTermsModal, setShowTermsModal] = useState(false);

  // Feedback states
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [canSwitchToCitizen, setCanSwitchToCitizen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const oauthCallbackHandled = useRef(false);

  const normalizeMobile = (val: string) => val.replace(/\D/g, "").slice(0, 10);

  // Keep the short-lived Google onboarding token through refreshes in this tab only.
  useEffect(() => {
    if (oauthCallbackHandled.current) return;
    oauthCallbackHandled.current = true;
    const pendingKey = "samadhan_pending_google_registration";
    const linkReturnKey = "samadhan_google_link_return";
    const linkNoticeKey = "samadhan_google_link_notice";
    const hash = window.location.hash;

    if (!hash.startsWith("#google_")) {
      const saved = window.sessionStorage.getItem(pendingKey);
      if (saved) {
        try {
          const pending = JSON.parse(saved) as {
            token?: string;
            email?: string;
            fullName?: string;
          };
          if (!pending.token || !pending.email) throw new Error("Invalid onboarding state.");
          setPendingToken(pending.token);
          setGoogleEmail(pending.email);
          setFullName(pending.fullName || "");
        } catch {
          window.sessionStorage.removeItem(pendingKey);
          setNotice("Google setup expired. Click Continue with Google to start again.");
        }
      }
      return;
    }

    const params = new URLSearchParams(hash.slice(1));
    window.history.replaceState(
      {},
      document.title,
      `${window.location.pathname}${window.location.search}`
    );

    const linkReturn = window.sessionStorage.getItem(linkReturnKey);
    const safeLinkReturn =
      linkReturn?.startsWith("/") && !linkReturn.startsWith("//") ? linkReturn : null;
    const linkStatus = params.get("google_link_status");
    if (linkStatus === "success") {
      if (safeLinkReturn) {
        window.sessionStorage.removeItem(linkReturnKey);
        window.sessionStorage.setItem(
          linkNoticeKey,
          `Google account linked: ${params.get("google_link_email") || "verified account"}.`
        );
        router.replace(safeLinkReturn);
      } else {
        setNotice("Google account linked successfully. Return to your workspace.");
      }
      return;
    }

    const googleError = params.get("google_error");
    if (googleError) {
      if (safeLinkReturn) {
        window.sessionStorage.removeItem(linkReturnKey);
        window.sessionStorage.setItem(linkNoticeKey, googleError);
        router.replace(safeLinkReturn);
        return;
      }
      setError(googleError);
      return;
    }

    const accessToken = params.get("google_access_token");
    if (accessToken) {
      window.sessionStorage.removeItem(pendingKey);
      const refreshToken = params.get("google_refresh_token");
      setStoredToken(accessToken);
      setStoredRefreshToken(refreshToken);
      api.me()
        .then((user) => {
          setSession(accessToken, user, refreshToken);
          router.replace(routeForRole(user.role));
        })
        .catch((err: unknown) => {
          setStoredToken(null);
          setStoredRefreshToken(null);
          setError(err instanceof Error ? err.message : "Could not complete Google sign-in.");
        });
      return;
    }

    const tok = params.get("google_pending_registration_token");
    const verifiedEmail = params.get("google_email");
    if (tok && verifiedEmail) {
      window.sessionStorage.setItem(
        pendingKey,
        JSON.stringify({
          token: tok,
          email: verifiedEmail,
          fullName: params.get("google_name") || "",
        })
      );
      setPendingToken(tok);
      setGoogleEmail(verifiedEmail);
      setFullName(params.get("google_name") || "");
      setSelectedRole("CITIZEN");
      setDesignation("");
      setEmployeeId("");
      setError(null);
      setNotice(null);
    }
  }, [router, setSession]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("status") === "official-pending") {
      setNotice("Your official-access request is pending approval. Sign in again after it is reviewed.");
      window.history.replaceState({}, document.title, window.location.pathname);
    } else if (params.get("password-reset") === "success") {
      setNotice("Your password has been reset. Sign in with your new password.");
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  // Load departments only when popup needs Department / Officer selection
  useEffect(() => {
    if (!pendingToken || selectedRole === "CITIZEN" || departments.length > 0) return;
    let active = true;
    api.registrationDepartments()
      .then((items) => {
        if (active) {
          setDepartments(items);
          setDepartmentId((cur) => cur || items[0]?.department_id || "");
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load departments.");
      });
    return () => {
      active = false;
    };
  }, [pendingToken, selectedRole, departments.length]);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCanSwitchToCitizen(false);
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      if (adminMode && res.user.role !== "ADMIN") {
        setError("Access restricted. This account does not have Admin privileges.");
        return;
      }
      setSession(res.access_token, res.user, res.refresh_token);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid email or password.";
      setError(msg);
      if (
        !adminMode &&
        (msg.toLowerCase().includes("pending approval") ||
          msg.toLowerCase().includes("rejected or disabled"))
      ) {
        setCanSwitchToCitizen(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitchToCitizen = async () => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await api.switchPendingToCitizen(email.trim(), password);
      setCanSwitchToCitizen(false);
      setSession(res.access_token, res.user, res.refresh_token);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch account to Citizen.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const response = await api.startGoogleAuth();
      window.location.assign(response.authorization_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start Google sign-in.");
      setSubmitting(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!pendingToken) {
      setError("Registration session expired. Please continue with Google again.");
      return;
    }
    if (fullName.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (selectedRole !== "CITIZEN" && !departmentId) {
      setError("Please select your department.");
      return;
    }
    if (regPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (!agreedTerms) {
      setError("Please agree to the Terms & Conditions to continue.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.completeGoogleRegistration({
        pending_registration_token: pendingToken,
        full_name: fullName.trim(),
        role: selectedRole,
        department_id: selectedRole !== "CITIZEN" ? departmentId : undefined,
        designation: selectedRole !== "CITIZEN" ? designation.trim() || undefined : undefined,
        employee_id: selectedRole !== "CITIZEN" ? employeeId.trim() || undefined : undefined,
        phone_number: mobile,
        preferred_language: "en",
        password: regPassword,
        confirm_password: regConfirmPassword,
      });

      if (res.pending_approval) {
        window.sessionStorage.removeItem("samadhan_pending_google_registration");
        setPendingToken(null);
        setRegPassword("");
        setRegConfirmPassword("");
        setEmail(googleEmail);
        setNotice(
          res.message ||
            "Your access request has been submitted. You can sign in once it is approved."
        );
        return;
      }

      window.sessionStorage.removeItem("samadhan_pending_google_registration");
      setSession(res.access_token, res.user, res.refresh_token);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete registration.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#f3efe8] lg:h-screen lg:flex-row lg:overflow-hidden">
      {/* LEFT VISUAL PANEL — clean responsive rounded card */}
      <aside className="hidden lg:flex lg:w-[44%] xl:w-[42%] lg:shrink-0 lg:p-4 lg:pr-0">
        <div className="relative h-full w-full overflow-hidden rounded-3xl bg-[#16202a] shadow-[0_20px_50px_-20px_rgba(15,23,42,0.35)]">
          <img
            src="/images/auth-hero.jpg"
            alt="District civic landscape"
            className="h-full w-full object-cover object-center"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b1220]/85 via-[#0b1220]/15 to-[#0b1220]/30" />

          {/* Top brand mark */}
          <div className="absolute left-6 top-6 flex items-center gap-2.5 xl:left-7 xl:top-7">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white backdrop-blur-md">
              <ShieldCheck className="h-4.5 w-4.5" />
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-white">
              SamadhanSetu
            </span>
          </div>

          {/* Bottom minimal copy */}
          <div className="absolute inset-x-6 bottom-6 xl:inset-x-7 xl:bottom-7">
            <p className="text-xl font-semibold leading-snug tracking-tight text-white xl:text-2xl">
              Public grievances,
              <br />
              resolved faster.
            </p>
            <p className="mt-1.5 max-w-[300px] text-[13px] leading-relaxed text-white/75">
              Report local issues, track live progress, and stay updated in one place.
            </p>
            <div className="mt-3.5 flex flex-wrap gap-2">
              <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/90 backdrop-blur-md">
                Voice &amp; Photo Intake
              </span>
              <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/90 backdrop-blur-md">
                Live Tracking
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* RIGHT PANEL — seamless on #f3efe8 background (no white box) */}
      <main className="relative flex min-h-screen flex-1 flex-col justify-center bg-[#f3efe8] px-6 py-16 sm:px-10 lg:min-h-0 lg:h-full lg:px-14 lg:py-8 xl:px-20">
        {/* Top-right Admin button */}
        <div className="absolute right-5 top-5 z-10 sm:right-8 sm:top-6">
          {adminMode ? (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => {
                setAdminMode(false);
                setError(null);
                setNotice(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d6cec0] bg-[#faf8f4] px-3.5 py-1.5 text-xs font-medium text-[#3b3732] transition hover:border-[#b9b0a1] hover:bg-white hover:text-[#161614]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              User login
            </button>
          ) : (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => {
                setAdminMode(true);
                setError(null);
                setNotice(null);
                setPassword("");
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d6cec0] bg-[#faf8f4] px-3.5 py-1.5 text-xs font-semibold text-[#292524] transition hover:border-[#b9b0a1] hover:bg-white hover:text-[#161614]"
            >
              <Lock className="h-3.5 w-3.5 text-[#6b655c]" />
              Admin
            </button>
          )}
        </div>

        <div className="mx-auto w-full max-w-[390px]">
          {/* Mobile brand mark */}
          <div className="mb-7 flex items-center gap-2.5 lg:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#23211e] text-white">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span className="text-base font-bold tracking-tight text-[#161614]">
              SamadhanSetu
            </span>
          </div>

          {adminMode ? (
            <div>
              <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[#e8e1d5] px-3 py-1 text-[11px] font-semibold text-[#3f3b36]">
                <Lock className="h-3 w-3" />
                Restricted Admin Access
              </div>

              <h1 className="text-[28px] font-bold tracking-tight text-[#161614]">
                Admin Sign In
              </h1>
              <p className="mt-1.5 text-sm text-[#6b655c]">
                Sign in with your administrator email and password.
              </p>

              {error && (
                <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-rose-800">
                  <div className="flex items-start gap-2">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    <span>{error}</span>
                  </div>
                  {canSwitchToCitizen && (
                    <button
                      suppressHydrationWarning
                      type="button"
                      disabled={submitting}
                      onClick={handleSwitchToCitizen}
                      className="mt-2.5 inline-flex items-center rounded-lg border border-[#23211e]/20 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#23211e] transition hover:bg-[#faf8f4] disabled:opacity-60"
                    >
                      Cancel request &amp; continue as Citizen
                    </button>
                  )}
                </div>
              )}

              <form onSubmit={handlePasswordLogin} className="mt-6 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#3f3b36]">
                    Email
                  </label>
                  <input
                    suppressHydrationWarning
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="admin@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={ORG_INPUT_BASE}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#3f3b36]">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      suppressHydrationWarning
                      type={showPassword ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      placeholder="Enter password"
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
                  <div className="mt-1 text-right">
                    <button
                      type="button"
                      onClick={() => router.push("/forgot-password")}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                </div>

                <button
                  suppressHydrationWarning
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting ? "Verifying..." : "Sign in"}
                </button>
              </form>
            </div>
          ) : (
            <div>
              <h1 className="text-[28px] font-bold tracking-tight text-[#161614] sm:text-[32px]">
                Welcome back
              </h1>
              <p className="mt-1.5 text-sm text-[#6b655c]">
                Sign in with your email or continue with Google.
              </p>

              {notice && (
                <div className="mt-5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-amber-950">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}

              {error && (
                <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-rose-800">
                  <div className="flex items-start gap-2">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    <span>{error}</span>
                  </div>
                  {canSwitchToCitizen && (
                    <button
                      suppressHydrationWarning
                      type="button"
                      disabled={submitting}
                      onClick={handleSwitchToCitizen}
                      className="mt-2.5 inline-flex items-center rounded-lg border border-[#23211e]/20 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#23211e] transition hover:bg-[#faf8f4] disabled:opacity-60"
                    >
                      Cancel request &amp; continue as Citizen
                    </button>
                  )}
                </div>
              )}

              <form onSubmit={handlePasswordLogin} className="mt-6 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#3f3b36]">
                    Email
                  </label>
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
                  <label className="mb-1.5 block text-xs font-semibold text-[#3f3b36]">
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
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9a9387] hover:text-[#3f3b36]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <div className="mt-1 text-right">
                    <button
                      type="button"
                      onClick={() => router.push("/forgot-password")}
                      className="text-xs font-medium text-[#8a8275] hover:text-[#b95c2b] hover:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                </div>

                <button
                  suppressHydrationWarning
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#23211e] py-2.5 text-sm font-semibold text-white transition-all hover:bg-[#3a3631] active:scale-[0.99] disabled:opacity-60"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting ? "Signing in..." : "Sign in"}
                </button>
              </form>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#ded6c8]" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-[#9a9387]">
                  Or
                </span>
                <div className="h-px flex-1 bg-[#ded6c8]" />
              </div>

              <button
                suppressHydrationWarning
                type="button"
                onClick={handleGoogleLogin}
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#d6cec0] bg-[#faf8f4] py-2.5 text-sm font-medium text-[#292524] transition-all hover:border-[#cf6d39]/60 hover:bg-white active:scale-[0.99] disabled:opacity-60"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <GoogleIcon />}
                Continue with Google
              </button>

              <p className="mt-5 text-center text-xs text-[#8a8275]">
                New here? Continue with Google to set up your account.
              </p>
            </div>
          )}
        </div>
      </main>

      {/* FIRST-TIME GOOGLE USER ROLE & REGISTRATION POPUP */}
      {pendingToken && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[#e0d9cc] bg-[#faf8f4] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-[#161614]">Choose your role</h2>
                <div className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800">
                  <MailCheck className="h-3 w-3 shrink-0 text-emerald-600" />
                  <span className="truncate">{googleEmail}</span>
                </div>
              </div>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => {
                  setPendingToken(null);
                  setError(null);
                  setNotice("Setup incomplete. Click Continue with Google anytime to finish your account.");
                }}
                aria-label="Close"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Circular Role Picker (Citizen default, Department, Officer — NO Admin) */}
            <div className="mt-5 grid grid-cols-3 gap-3">
              {([
                { key: "CITIZEN", label: "Citizen", Icon: User },
                { key: "DEPARTMENT", label: "Department", Icon: Building2 },
                { key: "OFFICER", label: "Officer", Icon: ShieldCheck },
              ] as const).map(({ key, label, Icon }) => {
                const active = selectedRole === key;
                return (
                  <button
                    suppressHydrationWarning
                    key={key}
                    type="button"
                    onClick={() => {
                      setSelectedRole(key);
                      setError(null);
                    }}
                    className="group flex flex-col items-center gap-2 focus:outline-none"
                  >
                    <span
                      className={`flex h-14 w-14 items-center justify-center rounded-full border-2 transition-all ${
                        active
                          ? "border-[#cf6d39] bg-[#cf6d39] text-white shadow-md scale-105"
                          : "border-[#d6cfc2] bg-white text-[#57534e] group-hover:border-[#cf6d39]/60"
                      }`}
                    >
                      <Icon className="h-6 w-6" />
                    </span>
                    <span
                      className={`text-xs font-semibold ${
                        active ? "text-[#161614]" : "text-[#78716c]"
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>

            {selectedRole !== "CITIZEN" && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                {selectedRole === "DEPARTMENT"
                  ? "Department accounts require Admin approval before login."
                  : "Officer accounts require Department approval before login."}
              </p>
            )}

            {error && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleCompleteOnboarding} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Full name</label>
                  <input
                    suppressHydrationWarning
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your name"
                    className={INPUT_BASE}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Mobile number</label>
                  <div className="flex items-center overflow-hidden rounded-xl border border-[#ddd6ca] bg-[#faf8f4] focus-within:border-[#cf6d39] focus-within:bg-white focus-within:ring-4 focus-within:ring-[#cf6d39]/10">
                    <span className="border-r border-[#e0d9cc] bg-[#f0ebe2] px-2.5 py-2.5 text-xs font-medium text-slate-600">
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
                      className="w-full bg-transparent px-2.5 py-2.5 text-sm text-[#161614] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {selectedRole !== "CITIZEN" && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Department</label>
                  <select
                    suppressHydrationWarning
                    required
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className={INPUT_BASE}
                  >
                    <option value="">Select department</option>
                    {departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>
                        {d.department_name} ({d.department_id})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedRole !== "CITIZEN" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Designation <span className="text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      placeholder="e.g. Junior Engineer"
                      className={INPUT_BASE}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Employee ID <span className="text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={employeeId}
                      onChange={(e) => setEmployeeId(e.target.value)}
                      placeholder="Your official ID"
                      className={INPUT_BASE}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Create password</label>
                  <div className="relative">
                    <input
                      suppressHydrationWarning
                      type={showRegPassword ? "text" : "password"}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      placeholder="Min. 8 chars"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      className={`${INPUT_BASE} pr-9`}
                    />
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setShowRegPassword((prev) => !prev)}
                      aria-label={showRegPassword ? "Hide password" : "Show password"}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {showRegPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Confirm password</label>
                  <input
                    suppressHydrationWarning
                    type={showRegPassword ? "text" : "password"}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    placeholder="Re-enter password"
                    value={regConfirmPassword}
                    onChange={(e) => setRegConfirmPassword(e.target.value)}
                    className={INPUT_BASE}
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 select-none">
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                    agreedTerms
                      ? "border-[#cf6d39] bg-[#23211e] text-white"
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
                    className="font-semibold text-[#b95c2b] hover:underline"
                  >
                    Terms &amp; Conditions
                  </button>
                </span>
              </label>

              <button
                suppressHydrationWarning
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#23211e] py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#3a3631] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {submitting
                  ? "Submitting..."
                  : selectedRole === "CITIZEN"
                    ? "Complete Registration & Continue"
                    : `Submit ${selectedRole === "DEPARTMENT" ? "Department" : "Officer"} Request`}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Terms Modal */}
      {showTermsModal && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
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
              <li>• Your contact details are used solely for grievance status updates and follow-ups.</li>
              <li>• Sensitive complaints keep reporter identity hidden on public tracking views.</li>
              <li>• Submitting knowingly false complaints may lead to account restriction.</li>
            </ul>
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => {
                setAgreedTerms(true);
                setShowTermsModal(false);
              }}
              className="mt-5 w-full rounded-xl bg-[#23211e] py-2.5 text-sm font-semibold text-white hover:bg-[#3a3631]"
            >
              I understand &amp; agree
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
