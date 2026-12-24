"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import type { Role } from "@/types/api";

interface NavLink {
  href: string;
  label: string;
}

const NAV_BY_ROLE: Record<Role, NavLink[]> = {
  CITIZEN: [
    { href: "/citizen", label: "My Grievances" },
    { href: "/citizen/submit", label: "New Complaint" },
  ],
  OFFICER: [
    { href: "/officer/queue", label: "Department Queue" },
  ],
  DEPARTMENT: [
    { href: "/department", label: "Department Dashboard" },
  ],
  ADMIN: [
    { href: "/admin", label: "District Overview" },
    { href: "/admin/policies", label: "Policies & Directory" },
    { href: "/admin/audit", label: "AI Audit & Traces" },
    { href: "/officer/queue", label: "Officer Queue" },
  ],
};

export function AppShell({
  requiredRoles,
  children,
}: {
  requiredRoles: Role[];
  children: React.ReactNode;
}) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Verifying session...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Sign in required</h2>
        <p className="mt-1 text-sm text-slate-600">
          Please sign in with your SamadhanSetu account to access this workspace.
        </p>
        <Link
          href="/login"
          className="mt-4 inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          Go to Login
        </Link>
      </div>
    );
  }

  if (!requiredRoles.includes(user.role)) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-xl border border-rose-200 bg-white p-6 text-center shadow-sm">
        <h2 className="text-lg font-semibold text-rose-800">403 · Access Restricted</h2>
        <p className="mt-1 text-sm text-slate-600">
          Your role ({user.role}) does not have permission for this portal.
        </p>
        <button
          onClick={() => {
            const dest =
              user.role === "ADMIN"
                ? "/admin"
                : user.role === "DEPARTMENT"
                  ? "/department"
                  : user.role === "OFFICER"
                    ? "/officer/queue"
                    : "/citizen";
            router.push(dest);
          }}
          className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
        >
          Return to My Portal
        </button>
      </div>
    );
  }

  const navLinks = NAV_BY_ROLE[user.role];

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-6 w-6 text-blue-900" />
            <div>
              <span className="text-base font-bold tracking-tight text-slate-900">SamadhanSetu</span>
              <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                {user.role}
                {user.department_id ? ` · ${user.department_id}` : ""}
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-2 overflow-x-auto">
            {navLinks.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-slate-900 text-white"
                      : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
            <button
              onClick={() => {
                logout();
                router.push("/login");
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
