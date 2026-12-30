"use client";

import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      const response = await api.requestPasswordReset(email.trim());
      setMessage(response.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not request a password reset.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#f4f6f9] px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-[#edf1f7] bg-[#f7f9fc] p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight text-[#14161a]">Reset your password</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#6b655c]">
          Enter your account email and we will send a one-time reset link if an account matches.
        </p>
        {message && (
          <p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            {error}
          </p>
        )}
        <form onSubmit={submit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="reset-email" className="mb-1.5 block text-xs font-semibold text-[#3f3b36]">
              Email
            </label>
            <input
              id="reset-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2.5 text-sm text-[#14161a] focus:border-[#5a8bd6] focus:outline-none focus:ring-4 focus:ring-[#5a8bd6]/10"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#121316] py-2.5 text-sm font-semibold text-white transition hover:bg-[#3a3631] disabled:opacity-60"
          >
            {submitting ? "Sending..." : "Send reset link"}
          </button>
        </form>
        <Link href="/login" className="mt-5 inline-block text-sm font-medium text-[#4273be] hover:underline">
          Back to sign in
        </Link>
      </section>
    </main>
  );
}
