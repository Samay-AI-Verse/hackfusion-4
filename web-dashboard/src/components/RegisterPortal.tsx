"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  UserRound,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { DepartmentOption, Role } from "@/types/api";

type RegistrationRole = "CITIZEN" | "DEPARTMENT";

function routeForRole(role: Role): string {
  if (role === "ADMIN") return "/admin";
  if (role === "DEPARTMENT") return "/department";
  if (role === "OFFICER") return "/officer/queue";
  return "/citizen";
}

const INPUT_CLASS =
  "w-full rounded-xl border border-[#e2e8f0] bg-white px-4 py-2.5 text-sm text-[#14161a] placeholder:text-[#a39a8d] outline-none transition focus:border-[#5a8bd6] focus:ring-4 focus:ring-[#5a8bd6]/10";

export function RegisterPortal() {
  const { user, loading, setSession } = useAuth();
  const router = useRouter();
  const [role, setRole] = useState<RegistrationRole | null>(null);
  const [roleReady, setRoleReady] = useState(false);
  const [googleRegistration, setGoogleRegistration] = useState(false);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(false);
  const [departmentId, setDepartmentId] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [designation, setDesignation] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (user) {
      router.replace(routeForRole(user.role));
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const requestedRole = params.get("role");
    const isGoogleRegistration = params.get("source") === "google";
    setGoogleRegistration(isGoogleRegistration);

    if (isGoogleRegistration) {
      try {
        const raw = window.sessionStorage.getItem("samadhan_pending_google_registration");
        const pending = raw
          ? (JSON.parse(raw) as { token?: string; email?: string; fullName?: string })
          : null;
        if (!pending?.token || !pending.email) {
          setError("Your Google registration session expired. Please continue with Google again.");
        } else {
          setPendingToken(pending.token);
          setEmail(pending.email);
          setFullName(pending.fullName || "");
        }
      } catch {
        setError("Could not restore your Google registration. Please continue with Google again.");
      }
    }

    if (requestedRole === "CITIZEN" || requestedRole === "DEPARTMENT") {
      setRole(requestedRole);
    } else {
      setRole(null);
    }
    setRoleReady(true);
  }, [user, loading, router]);

  useEffect(() => {
    if (role !== "DEPARTMENT") return;
    let active = true;
    setDepartmentsLoading(true);
    api
      .registrationDepartments()
      .then((items) => {
        if (active) {
          setDepartments(items);
          setDepartmentId((current) => current || items[0]?.department_id || "");
        }
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load departments.");
      })
      .finally(() => {
        if (active) setDepartmentsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [role]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (!role) return;
    if (fullName.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setError("Please enter a valid 10-digit Indian mobile number.");
      return;
    }
    if (role === "DEPARTMENT" && !departmentId) {
      setError("Please select your department.");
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
    if (!termsAccepted) {
      setError("Please accept the terms and privacy notice to continue.");
      return;
    }
    if (googleRegistration && !pendingToken) {
      setError("Your Google registration session expired. Please continue with Google again.");
      return;
    }

    setSubmitting(true);
    try {
      if (googleRegistration && pendingToken) {
        const response = await api.completeGoogleRegistration({
          pending_registration_token: pendingToken,
          full_name: fullName.trim(),
          role,
          department_id: role === "DEPARTMENT" ? departmentId : undefined,
          designation: role === "DEPARTMENT" ? designation.trim() || undefined : undefined,
          employee_id: role === "DEPARTMENT" ? employeeId.trim() || undefined : undefined,
          phone_number: mobile,
          preferred_language: "en",
          password,
          confirm_password: confirmPassword,
        });
        if (response.pending_approval) {
          window.sessionStorage.removeItem("samadhan_pending_google_registration");
          setPendingToken(null);
          setSuccess(
            response.message ||
              "Your Department access request has been submitted and is awaiting approval."
          );
          return;
        }
        window.sessionStorage.removeItem("samadhan_pending_google_registration");
        setSession(response.access_token, response.user, response.refresh_token);
        router.push(routeForRole(response.user.role));
        return;
      }

      if (role === "CITIZEN") {
        const response = await api.register({
          email: email.trim(),
          password,
          full_name: fullName.trim(),
          phone_number: mobile,
          preferred_language: "en",
        });
        setSession(response.access_token, response.user, response.refresh_token);
        router.push(routeForRole(response.user.role));
        return;
      }

      const response = await api.registerOfficial({
        email: email.trim(),
        password,
        full_name: fullName.trim(),
        phone_number: mobile,
        role: "DEPARTMENT",
        department_id: departmentId,
        designation: designation.trim() || undefined,
        employee_id: employeeId.trim() || undefined,
      });
      setSuccess(
        response.message ||
          "Your Department access request has been submitted and is awaiting approval."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete registration.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !roleReady || user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f4f6f9] text-sm text-[#6e7682]">
        Loading registration...
      </div>
    );
  }

  const selectRole = (nextRole: RegistrationRole) => {
    setError(null);
    setRole(nextRole);
    const nextUrl = googleRegistration
      ? `/register?role=${nextRole}&source=google`
      : `/register?role=${nextRole}`;
    window.history.replaceState({}, document.title, nextUrl);
  };

  if (!role) {
    return (
      <main className="min-h-dvh bg-[#f4f6f9] px-4 py-6 sm:px-6 sm:py-10">
        <div className="mx-auto max-w-3xl overflow-hidden rounded-[2rem] border border-[#edf1f7] bg-[#f7f9fc] shadow-[0_24px_80px_-42px_rgba(45,37,27,0.35)]">
          <header className="flex items-center justify-between border-b border-[#e9e2d7] px-6 py-4 sm:px-8">
            <Link href="/login" className="inline-flex items-center gap-2 text-sm font-semibold text-[#5c554b] hover:text-[#4273be]">
              <ArrowLeft className="h-4 w-4" />
              Back to sign in
            </Link>
            {googleRegistration && email && (
              <span className="truncate rounded-full border border-[#e2e8f0] bg-white px-3 py-1 text-xs font-medium text-[#5c554b]">
                {email}
              </span>
            )}
          </header>

          <div className="px-6 py-8 sm:px-10 sm:py-10">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#4273be]">
              {googleRegistration ? "Complete Google Setup" : "Create Account"}
            </p>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[#14161a] sm:text-3xl">
              Choose how you want to continue
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#6e7682]">
              Select whether you are registering as a Citizen or requesting a Department account.
            </p>

            {error && (
              <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
                {error}
              </div>
            )}

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => selectRole("CITIZEN")}
                className="group flex flex-col items-start rounded-2xl border border-[#dfd7ca] bg-white p-6 text-left transition hover:border-[#5a8bd6] hover:shadow-md"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#f9e7dc] text-[#4273be] transition group-hover:bg-[#5a8bd6] group-hover:text-white">
                  <UserRound className="h-5 w-5" />
                </span>
                <h2 className="mt-4 text-base font-bold text-[#14161a]">Citizen Account</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#6e7682]">
                  Submit civic grievances in Marathi, Hindi, Hinglish, or English and track live progress.
                </p>
                <span className="mt-4 text-xs font-semibold text-[#4273be]">Continue as Citizen →</span>
              </button>

              <button
                suppressHydrationWarning
                type="button"
                onClick={() => selectRole("DEPARTMENT")}
                className="group flex flex-col items-start rounded-2xl border border-[#dfd7ca] bg-white p-6 text-left transition hover:border-[#5a8bd6] hover:shadow-md"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#efebe3] text-[#1f2937] transition group-hover:bg-[#121316] group-hover:text-white">
                  <Building2 className="h-5 w-5" />
                </span>
                <h2 className="mt-4 text-base font-bold text-[#14161a]">Department Account</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#6e7682]">
                  Request official department access to manage assigned grievances and field officers (requires Admin approval).
                </p>
                <span className="mt-4 text-xs font-semibold text-[#1f2937]">Continue as Department →</span>
              </button>
            </div>

            <div className="mt-6 rounded-xl border border-[#edf1f7] bg-[#f6f2eb] px-4 py-3 text-xs leading-relaxed text-[#5c554b]">
              <strong className="text-[#1f2937]">Field Officer?</strong> Officer logins are created by your Department Head or Admin.{" "}
              <Link href="/login" className="font-semibold text-[#4273be] hover:underline">
                Sign in with your email &amp; password
              </Link>
              .
            </div>
          </div>
        </div>
      </main>
    );
  }

  const departmentRole = role === "DEPARTMENT";

  return (
    <main className="h-dvh overflow-y-auto bg-[#f4f6f9] px-3 py-3 sm:px-5 sm:py-4 lg:overflow-hidden">
      <div className="mx-auto flex min-h-full max-w-5xl flex-col overflow-hidden rounded-[2rem] border border-[#edf1f7] bg-[#f7f9fc] shadow-[0_24px_80px_-42px_rgba(45,37,27,0.35)] lg:h-full lg:min-h-0">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#e9e2d7] px-5 py-3 sm:px-8">
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              setError(null);
              setRole(null);
              window.history.replaceState(
                {},
                document.title,
                googleRegistration ? "/register?source=google" : "/register"
              );
            }}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#5c554b] hover:text-[#4273be]"
          >
            <ArrowLeft className="h-4 w-4" />
            Change role
          </button>
          <Link href="/login" className="text-xs font-semibold text-[#6e7682] hover:text-[#4273be]">
            Back to sign in
          </Link>
        </header>

        <div className="flex-1 px-5 py-5 sm:px-8 sm:py-6 lg:flex lg:min-h-0 lg:items-center lg:justify-center lg:overflow-hidden">
          {success ? (
            <div className="mx-auto max-w-xl py-4 text-center">
              <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-8 w-8" />
              </span>
              <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#14161a] sm:text-3xl">
                Request received
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-[#6e7682]">{success}</p>
              <Link
                href="/login"
                className="mt-5 inline-flex items-center justify-center rounded-xl bg-[#121316] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#3a3631]"
              >
                Go to sign in
              </Link>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl">
              <div>
                <p className="text-sm font-semibold text-[#4273be]">
                  {departmentRole ? "DEPARTMENT ACCOUNT" : "CITIZEN ACCOUNT"}
                </p>
                <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#14161a] sm:text-3xl">
                  Create your account
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#6e7682]">
                  {departmentRole
                    ? "Enter your details and select your department. Access is enabled after approval."
                    : "Add your details to report civic issues and follow their progress."}
                </p>
              </div>

              {error && (
                <div role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
                  {error}
                </div>
              )}

              {departmentRole && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-relaxed text-amber-900">
                  Department accounts are reviewed by an administrator. You can sign in after your request is approved.
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-4 grid gap-x-5 gap-y-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="full-name" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                    Full name
                  </label>
                  <input
                    id="full-name"
                    type="text"
                    required
                    minLength={2}
                    autoComplete="name"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    placeholder="Enter your full name"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label htmlFor="email" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                    Email address
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    readOnly={googleRegistration}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className={`${INPUT_CLASS} ${googleRegistration ? "bg-[#f1ede6] text-[#746c61]" : ""}`}
                  />
                </div>
                <div>
                  <label htmlFor="mobile" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                    Mobile number
                  </label>
                  <div className="flex overflow-hidden rounded-xl border border-[#e2e8f0] bg-white transition focus-within:border-[#5a8bd6] focus-within:ring-4 focus-within:ring-[#5a8bd6]/10">
                    <span className="flex items-center border-r border-[#edf1f7] bg-[#f4f0e8] px-4 text-sm font-semibold text-[#71695e]">
                      +91
                    </span>
                    <input
                      id="mobile"
                      type="tel"
                      required
                      inputMode="numeric"
                      autoComplete="tel-national"
                      maxLength={10}
                      value={mobile}
                      onChange={(event) => setMobile(event.target.value.replace(/\D/g, "").slice(0, 10))}
                      placeholder="9876543210"
                      className="w-full bg-transparent px-4 py-2.5 text-sm text-[#14161a] outline-none placeholder:text-[#a39a8d]"
                    />
                  </div>
                </div>

                {departmentRole && (
                  <div>
                    <label htmlFor="department" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                      Department
                    </label>
                    <select
                      id="department"
                      required
                      value={departmentId}
                      onChange={(event) => setDepartmentId(event.target.value)}
                      disabled={departmentsLoading || departments.length === 0}
                      className={`${INPUT_CLASS} disabled:cursor-wait disabled:opacity-60`}
                    >
                      <option value="">
                        {departmentsLoading ? "Loading departments..." : "Select your department"}
                      </option>
                      {departments.map((department) => (
                        <option key={department.department_id} value={department.department_id}>
                          {department.department_name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {departmentRole && (
                  <>
                    <div>
                      <label htmlFor="designation" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                        Designation <span className="font-normal text-[#928a7e]">(optional)</span>
                      </label>
                      <input
                        id="designation"
                        type="text"
                        maxLength={120}
                        value={designation}
                        onChange={(event) => setDesignation(event.target.value)}
                        placeholder="e.g. Department coordinator"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label htmlFor="employee-id" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                        Employee ID <span className="font-normal text-[#928a7e]">(optional)</span>
                      </label>
                      <input
                        id="employee-id"
                        type="text"
                        maxLength={80}
                        value={employeeId}
                        onChange={(event) => setEmployeeId(event.target.value)}
                        placeholder="Your official ID"
                        className={INPUT_CLASS}
                      />
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="password" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                    Create password
                  </label>
                  <div className="relative">
                    <input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="At least 8 characters"
                      className={`${INPUT_CLASS} pr-12`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute inset-y-0 right-0 flex items-center px-4 text-[#928a7e] hover:text-[#3f3b36]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="confirm-password" className="mb-1 block text-sm font-semibold text-[#3f3b36]">
                    Confirm password
                  </label>
                  <input
                    id="confirm-password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Re-enter your password"
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[#6f675c]">
                    <input
                      type="checkbox"
                      required
                      checked={termsAccepted}
                      onChange={(event) => setTermsAccepted(event.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-[#cfc6b8] accent-[#4273be]"
                    />
                    <span>
                      I agree to the Terms &amp; Conditions. My contact details may be used for grievance updates and follow-ups.
                    </span>
                  </label>
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={submitting || (departmentRole && (departmentsLoading || departments.length === 0))}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#121316] px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#3a3631] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {submitting
                      ? "Creating account..."
                      : departmentRole
                        ? "Submit department access request"
                        : "Create citizen account"}
                  </button>
                  <p className="mt-3 text-center text-sm text-[#6e7682]">
                    Already registered?{" "}
                    <Link href="/login" className="font-semibold text-[#4273be] hover:underline">
                      Sign in
                    </Link>
                  </p>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
