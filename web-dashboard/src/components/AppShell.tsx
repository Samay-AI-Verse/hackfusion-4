"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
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
      <div className="flex min-h-screen items-center justify-center bg-[#f4f6f9] text-sm text-[#6e7682]">
        Verifying session...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-[22px] bg-white p-6 text-center shadow-[0_6px_24px_rgba(17,24,39,0.06)]">
        <h2 className="text-lg font-semibold text-[#14161a]">Sign in required</h2>
        <p className="mt-1 text-sm text-[#6e7682]">
          Please sign in with your JanSparsh account to access this workspace.
        </p>
        <Link
          href="/login"
          className="mt-4 inline-block rounded-full bg-[#121316] px-5 py-2 text-sm font-semibold text-white hover:bg-[#1f2228]"
        >
          Go to Login
        </Link>
      </div>
    );
  }

  if (!requiredRoles.includes(user.role)) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-[22px] bg-white p-6 text-center shadow-[0_6px_24px_rgba(17,24,39,0.06)]">
        <h2 className="text-lg font-semibold text-rose-700">403 · Access Restricted</h2>
        <p className="mt-1 text-sm text-[#6e7682]">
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
          className="mt-4 rounded-full bg-[#121316] px-5 py-2 text-sm font-semibold text-white"
        >
          Return to My Portal
        </button>
      </div>
    );
  }

  const navLinks = NAV_BY_ROLE[user.role];

  return (
    <div className="min-h-screen bg-[#f4f6f9]">
      <header className="bg-white/90 backdrop-blur-sm shadow-[0_2px_12px_rgba(17,24,39,0.03)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <img
              src="/brand/jansparsh-logo.jpg"
              alt="JanSparsh"
              className="h-8 w-8 rounded-lg object-cover"
            />
            <div className="flex items-center gap-2">
              <span className="text-base font-bold tracking-tight text-[#14161a]">JanSparsh</span>
              <span className="rounded-full bg-[#eaf1fb] px-2.5 py-0.5 text-[11px] font-semibold text-[#3b6eb5]">
                {user.role}
                {user.department_id ? ` · ${user.department_id}` : ""}
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-1.5 overflow-x-auto">
            {navLinks.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-[#8fb3e8] text-[#121316] font-semibold"
                      : "text-[#6e7682] hover:bg-[#edf2fa] hover:text-[#14161a]"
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
              className="inline-flex items-center gap-1.5 rounded-full bg-[#f4f6f9] px-3.5 py-1.5 text-sm font-medium text-[#14161a] transition hover:bg-[#edf2fa]"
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
