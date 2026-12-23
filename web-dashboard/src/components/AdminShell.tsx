"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquarePlus,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import type { Role } from "@/types/api";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPrefix?: boolean;
  adminOnly?: boolean;
  departmentOnly?: boolean;
  citizenWorkspaceOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, adminOnly: true },
  { href: "/officer/queue", label: "All Complaints", icon: FolderOpen, matchPrefix: true },
  { href: "/admin/graph", label: "Incident Graph", icon: Network, adminOnly: true },
  { href: "/admin/policies", label: "Policies", icon: ShieldCheck, adminOnly: true },
  { href: "/admin/audit", label: "AI Audit", icon: Activity, adminOnly: true },
  { href: "/admin/access", label: "Access Requests", icon: ShieldCheck, adminOnly: true },
  { href: "/department", label: "Department Home", icon: LayoutDashboard, departmentOnly: true },
  { href: "/citizen", label: "Citizen Workspace", icon: MessageSquarePlus, citizenWorkspaceOnly: true },
];

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "A"
  );
}

export function AdminShell({
  requiredRoles,
  title,
  subtitle,
  headerActions,
  children,
}: {
  requiredRoles: Role[];
  title?: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#1a1916] text-sm text-[#a8a29e]">
        Verifying session...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#1a1916] p-4">
        <div className="w-full max-w-md rounded-[18px] bg-[#f3efe8] p-6 text-center shadow-xl">
          <h2 className="text-lg font-bold text-[#161614]">Sign in required</h2>
          <p className="mt-1 text-sm text-[#57534e]">
            Please sign in with your official SamadhanSetu credentials.
          </p>
          <Link
            href="/login"
            className="mt-4 inline-block rounded-[10px] bg-[#23211e] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#3a3631]"
          >
            Go to Login
          </Link>
        </div>
      </div>
    );
  }

  if (!requiredRoles.includes(user.role)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#1a1916] p-4">
        <div className="w-full max-w-md rounded-[18px] bg-[#f3efe8] p-6 text-center shadow-xl">
          <h2 className="text-lg font-bold text-rose-700">403 · Access Restricted</h2>
          <p className="mt-1 text-sm text-[#57534e]">
            Your role ({user.role}) does not have permission for this portal.
          </p>
          <button
            suppressHydrationWarning
            type="button"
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
            className="mt-4 rounded-[10px] bg-[#23211e] px-5 py-2 text-sm font-semibold text-white"
          >
            Return to My Portal
          </button>
        </div>
      </div>
    );
  }

  const visibleItems = NAV_ITEMS.filter(
    (item) =>
      (!item.adminOnly || user.role === "ADMIN") &&
      (!item.departmentOnly || user.role === "DEPARTMENT") &&
      (!item.citizenWorkspaceOnly || user.role !== "CITIZEN") &&
      (!item.adminOnly && !item.departmentOnly && !item.citizenWorkspaceOnly
        ? user.role === "OFFICER" || user.role === "ADMIN"
        : true)
  );

  const renderSidebar = (isMobile = false) => {
    const collapsed = !isMobile && sidebarCollapsed;

    return (
      <div
        className={`flex h-full flex-col bg-[#282622] text-[#e8e3da] ${
          isMobile ? "" : "overflow-hidden rounded-[18px] border border-white/[0.10] shadow-lg"
        }`}
      >
        {/* Brand Row */}
        <div
          className={`flex items-center px-3.5 pb-4 pt-4 ${
            collapsed ? "justify-center" : "justify-between"
          }`}
        >
          {!collapsed && (
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="h-5 w-5 shrink-0 text-[#cf6d39]" />
              <div className="leading-tight min-w-0">
                <span className="block truncate text-[15px] font-bold tracking-[0.06em] text-white uppercase">
                  SETU
                </span>
                <span className="block font-mono text-[9px] uppercase tracking-wider text-[#a8a29e]">
                  {user.role === "ADMIN" ? "Admin Console" : `Dept · ${user.department_id || "Officer"}`}
                </span>
              </div>
            </div>
          )}
          {!isMobile ? (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setSidebarCollapsed((p) => !p)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="rounded-[8px] p-1.5 text-[#a8a29e] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          ) : (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-[8px] p-1.5 text-[#a8a29e] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Nav Links */}
        <nav className="mt-1 space-y-1 px-2">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.matchPrefix
              ? pathname === item.href || pathname.startsWith("/officer/grievances/")
              : pathname === item.href;

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                title={collapsed ? item.label : undefined}
                className={`flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-[13px] font-medium transition-all ${
                  collapsed ? "justify-center" : ""
                } ${
                  isActive
                    ? "bg-[#3a332d] text-[#f2aa82]"
                    : "text-[#b6afa5] hover:bg-white/[0.06] hover:text-[#f3efe8]"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? "text-[#cf6d39]" : "text-[#8e887f]"
                  }`}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        {/* Bottom User Profile & Sign Out */}
        <div className="mt-auto space-y-2.5 border-t border-white/[0.06] px-2.5 py-3.5">
          {!collapsed && (
            <div className="flex items-center gap-2.5 px-1.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3f3a34] text-[11px] font-bold text-[#f3efe8]">
                {getInitials(user.full_name)}
              </span>
              <div className="min-w-0 leading-tight">
                <p className="truncate text-xs font-medium text-[#e8e3da]">
                  {user.full_name.split(/\s+/).slice(0, 2).join(" ")}
                </p>
                <p className="truncate font-mono text-[10px] text-[#9a948b]">
                  {user.role}
                  {user.department_id ? ` · ${user.department_id}` : ""}
                </p>
              </div>
            </div>
          )}
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              logout();
              router.push("/login");
            }}
            title={collapsed ? "Sign out" : undefined}
            className={`flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#201e1b] py-2 text-xs font-semibold text-[#d6d1c8] transition-all hover:border-[#cf6d39]/50 hover:bg-[#3a332d] hover:text-[#f2aa82] active:scale-[0.98] ${
              collapsed ? "px-0" : "px-4"
            }`}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>Sign out</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-dvh w-full gap-2.5 overflow-hidden bg-[#1a1916] p-2.5 sm:p-3 lg:gap-3">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 transition-all duration-200 lg:block ${
          sidebarCollapsed ? "w-[64px]" : "w-[224px]"
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" />
          <div
            className="relative z-10 h-full w-[252px] overflow-hidden rounded-r-[18px] bg-[#282622] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebar(true)}
          </div>
        </div>
      )}

      {/* Main Warm Cream Content Card */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-[#f3efe8]">
        {(title || headerActions) && (
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#dfd9ce] px-5 py-3.5 sm:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] lg:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                {title && (
                  <h1 className="truncate text-lg font-bold tracking-tight text-[#161614]">
                    {title}
                  </h1>
                )}
                {subtitle && (
                  <p className="truncate font-mono text-[11px] text-[#78716c]">{subtitle}</p>
                )}
              </div>
            </div>
            {headerActions && <div className="flex flex-wrap items-center gap-2">{headerActions}</div>}
          </header>
        )}

        <main className="no-scrollbar flex-1 overflow-y-auto p-5 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
