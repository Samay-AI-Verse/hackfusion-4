"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.hash.slice(1)).get("token") || "");
  }, []);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await api.confirmPasswordReset(token, password, confirmPassword);
      router.replace("/login?password-reset=success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset your password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#f3efe8] px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-[#e0d9cc] bg-[#faf8f4] p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold tracking-tight text-[#161614]">Choose a new password</h1>
        {!token ? (
          <div className="mt-4">
            <p role="alert" className="text-sm leading-relaxed text-rose-800">
              This password reset link is missing or invalid. Request a new link to continue.
            </p>
            <Link href="/forgot-password" className="mt-4 inline-block text-sm font-medium text-[#b95c2b] hover:underline">
              Request another link
            </Link>
          </div>
        ) : (
          <>
            <p className="mt-2 text-sm text-[#6b655c]">
              Use at least 8 characters. Resetting your password signs out other sessions.
            </p>
            {error && (
              <p role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                {error}
              </p>
            )}
            <form onSubmit={submit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="new-password" className="mb-1.5 block text-xs font-semibold text-[#3f3b36]">
                  New password
                </label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="w-full rounded-xl border border-[#ddd6ca] bg-white px-3.5 py-2.5 text-sm text-[#161614] focus:border-[#cf6d39] focus:outline-none focus:ring-4 focus:ring-[#cf6d39]/10"
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className="mb-1.5 block text-xs font-semibold text-[#3f3b36]">
                  Confirm password
                </label>
                <input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={128}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="w-full rounded-xl border border-[#ddd6ca] bg-white px-3.5 py-2.5 text-sm text-[#161614] focus:border-[#cf6d39] focus:outline-none focus:ring-4 focus:ring-[#cf6d39]/10"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-[#23211e] py-2.5 text-sm font-semibold text-white transition hover:bg-[#3a3631] disabled:opacity-60"
              >
                {submitting ? "Updating..." : "Reset password"}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
