"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, UserRound } from "lucide-react";
import { useAuth } from "@/lib/auth-context";

type RegistrationRole = "CITIZEN" | "DEPARTMENT";

function routeForRole(role: string): string {
  if (role === "ADMIN") return "/admin";
  if (role === "DEPARTMENT") return "/department";
  if (role === "OFFICER") return "/officer/queue";
  return "/citizen";
}

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [pendingRegistration, setPendingRegistration] = useState(false);
  const [checkingRegistration, setCheckingRegistration] = useState(true);

  useEffect(() => {
    if (loading) return;
    if (user) {
      // Active session in this tab — go straight to their portal
      router.replace(routeForRole(user.role));
      return;
    }

    const pendingKey = "samadhan_pending_google_registration";
    const saved = window.sessionStorage.getItem(pendingKey);
    if (saved) {
      try {
        const pending = JSON.parse(saved) as { token?: string; email?: string };
        if (pending.token && pending.email) {
          setPendingRegistration(true);
          setCheckingRegistration(false);
          return;
        }
      } catch {
        // Invalid saved onboarding state is removed below.
      }
      window.sessionStorage.removeItem(pendingKey);
    }
    setCheckingRegistration(false);
  }, [user, loading, router]);

  const selectRole = (role: RegistrationRole) => {
    const source = pendingRegistration ? "&source=google" : "";
    router.push(`/register?role=${role}${source}`);
  };

  if (loading || checkingRegistration || user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f3efe8] text-sm text-[#786f64]">
        Loading SamadhanSetu...
      </div>
    );
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#f3efe8] px-5 py-8 sm:py-10">
      <section className="w-full max-w-3xl rounded-3xl border border-[#e5ded2] bg-[#faf8f4] p-6 shadow-sm sm:p-10">
        {pendingRegistration && (
          <p className="text-sm font-semibold text-[#b95c2b]">GOOGLE ACCOUNT VERIFIED</p>
        )}
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#161614]">
          {pendingRegistration ? "Finish setting up your account" : "Create your SamadhanSetu account"}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[#786f64]">
          {pendingRegistration
            ? "Choose how you want to use SamadhanSetu. You can still sign in to another account below."
            : "Choose how you want to use SamadhanSetu."}
        </p>
        <div className="mt-6 grid gap-4 sm:mt-7 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => selectRole("CITIZEN")}
            className="group rounded-2xl border border-[#e3dbce] bg-white p-6 text-left transition hover:border-[#cf6d39]/60 hover:shadow-md focus:outline-none focus:ring-4 focus:ring-[#cf6d39]/15"
          >
            <UserRound className="h-7 w-7 text-[#b95c2b]" />
            <span className="mt-4 flex items-center justify-between text-lg font-bold text-[#161614]">
              Citizen
              <ArrowRight className="h-5 w-5 text-[#b95c2b] transition group-hover:translate-x-1" />
            </span>
            <span className="mt-1 block text-sm text-[#786f64]">
              Report issues and track progress.
            </span>
          </button>
          <button
            type="button"
            onClick={() => selectRole("DEPARTMENT")}
            className="group rounded-2xl border border-[#e3dbce] bg-white p-6 text-left transition hover:border-[#cf6d39]/60 hover:shadow-md focus:outline-none focus:ring-4 focus:ring-[#cf6d39]/15"
          >
            <Building2 className="h-7 w-7 text-[#405a4b]" />
            <span className="mt-4 flex items-center justify-between text-lg font-bold text-[#161614]">
              Department
              <ArrowRight className="h-5 w-5 text-[#b95c2b] transition group-hover:translate-x-1" />
            </span>
            <span className="mt-1 block text-sm text-[#786f64]">
              Request access to manage grievances.
            </span>
          </button>
        </div>
        <p className="mt-7 text-center text-sm text-[#786f64]">
          Already registered?{" "}
          <Link href="/login" className="font-semibold text-[#b95c2b] hover:underline">
            Sign in
          </Link>
        </p>
      </section>
    </main>
  );
}
