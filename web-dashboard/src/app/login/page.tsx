"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { Role } from "@/types/api";

const DEMO_ENABLED = process.env.NEXT_PUBLIC_ENABLE_DEMO_AUTH === "true";

function routeForRole(role: Role): string {
  if (role === "ADMIN") return "/admin";
  if (role === "OFFICER") return "/officer/queue";
  return "/citizen";
}

export default function LoginPage() {
  const { setSession } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login(email, password);
      setSession(res.access_token, res.user);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemo = async (persona: "CITIZEN" | "OFFICER_PWD" | "OFFICER_WOMEN" | "ADMIN") => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.demoLogin(persona);
      setSession(res.access_token, res.user);
      router.push(routeForRole(res.user.role));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login unavailable");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto mt-12 max-w-md px-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-blue-900" />
          <h1 className="text-xl font-bold text-slate-900">Sign in to SamadhanSetu</h1>
        </div>
        <p className="mt-1 text-sm text-slate-600">Enter your registered credentials.</p>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700">Email</label>
            <input
              suppressHydrationWarning
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-900 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Password</label>
            <input
              suppressHydrationWarning
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-900 focus:outline-none"
            />
          </div>
          <button
            suppressHydrationWarning
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-slate-900 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-slate-600">
          New citizen?{" "}
          <Link href="/register" className="font-medium text-blue-900 hover:underline">
            Create an account
          </Link>
        </p>

        {DEMO_ENABLED && (
          <div className="mt-6 border-t border-slate-200 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Non-Production Demo Personas
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                suppressHydrationWarning
                type="button"
                disabled={submitting}
                onClick={() => handleDemo("CITIZEN")}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                Demo Citizen
              </button>
              <button
                suppressHydrationWarning
                type="button"
                disabled={submitting}
                onClick={() => handleDemo("OFFICER_PWD")}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                Officer (D001 PWD)
              </button>
              <button
                suppressHydrationWarning
                type="button"
                disabled={submitting}
                onClick={() => handleDemo("OFFICER_WOMEN")}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                Officer (D017 Women)
              </button>
              <button
                suppressHydrationWarning
                type="button"
                disabled={submitting}
                onClick={() => handleDemo("ADMIN")}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                District Admin (D020)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
