"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bell,
  CheckCheck,
  ChevronRight,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquarePlus,
  Network,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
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
  { href: "/admin",          label: "Overview",          icon: LayoutDashboard,  adminOnly: true },
  { href: "/officer/queue",  label: "All Complaints",    icon: FolderOpen,       matchPrefix: true },
  { href: "/admin/graph",    label: "Incident Graph",    icon: Network,          adminOnly: true },
  { href: "/admin/policies", label: "Policies",          icon: ShieldCheck,      adminOnly: true },
  { href: "/admin/audit",    label: "AI Audit",          icon: Activity,         adminOnly: true },
  { href: "/admin/access",   label: "Access Requests",   icon: ShieldCheck,      adminOnly: true },
  { href: "/department",     label: "Department Home",   icon: LayoutDashboard,  departmentOnly: true },
  { href: "/officer/queue",  label: "Complaints Queue",  icon: FolderOpen,       departmentOnly: true, matchPrefix: true },
  { href: "/citizen",        label: "Citizen Workspace", icon: MessageSquarePlus, citizenWorkspaceOnly: true },
];

function getInitials(name: string): string {
  return (
    name.split(/\s+/).filter(Boolean).slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || "").join("") || "U"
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
  const qc = useQueryClient();

  const [mobileMenuOpen,  setMobileMenuOpen]  = useState(false);
  const [notifPanelOpen,  setNotifPanelOpen]  = useState(false);

  /* ── Department name ── */
  const deptQ = useQuery({
    queryKey: ["departments-list"],
    queryFn: api.listDepartments,
    enabled: !!user && user.role === "DEPARTMENT" && !!user.department_id,
    staleTime: 5 * 60_000,
  });
  const deptName = deptQ.data?.find((d) => d.department_id === user?.department_id)?.department_name ?? null;

  /* ── Notifications ── */
  const notifsQ = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
    enabled: !!user && (user.role === "DEPARTMENT" || user.role === "OFFICER" || user.role === "ADMIN"),
    refetchInterval: 30_000,
  });
  const markReadMut = useMutation({
    mutationFn: api.markNotificationRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const unreadCount = (notifsQ.data || []).filter((n) => !n.is_read).length;

  /* ── Guards ── */
  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f3efe8] text-sm text-[#78716c]">
        Loading…
      </div>
    );
  }
  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f3efe8] p-4">
        <div className="rounded-2xl bg-white p-8 text-center shadow-lg">
          <h2 className="text-base font-bold text-[#161614]">Sign in required</h2>
          <Link href="/login" className="mt-4 inline-block rounded-xl bg-[#23211e] px-5 py-2.5 text-sm font-semibold text-white">
            Go to Login
          </Link>
        </div>
      </div>
    );
  }
  if (!requiredRoles.includes(user.role)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f3efe8] p-4">
        <div className="rounded-2xl bg-white p-8 text-center shadow-lg">
          <h2 className="text-base font-bold text-rose-700">403 · Access Restricted</h2>
          <p className="mt-1 text-sm text-[#57534e]">Your role ({user.role}) cannot access this page.</p>
          <button
            suppressHydrationWarning type="button"
            onClick={() => router.push(
              user.role === "ADMIN" ? "/admin" :
              user.role === "DEPARTMENT" ? "/department" :
              user.role === "OFFICER" ? "/officer/queue" : "/citizen"
            )}
            className="mt-4 rounded-xl bg-[#23211e] px-5 py-2.5 text-sm font-semibold text-white"
          >
            Return to My Portal
          </button>
        </div>
      </div>
    );
  }

  /* ── Visible nav ── */
  const visibleItems = NAV_ITEMS.filter(
    (item) =>
      (!item.adminOnly          || user.role === "ADMIN") &&
      (!item.departmentOnly     || user.role === "DEPARTMENT") &&
      (!item.citizenWorkspaceOnly || user.role === "CITIZEN") &&
      (item.adminOnly || item.departmentOnly || item.citizenWorkspaceOnly
        ? true
        : user.role === "OFFICER" || user.role === "ADMIN")
  );

  /* ── Sidebar label ── */
  const sidebarSub =
    user.role === "ADMIN" ? "Admin Console" :
    user.role === "DEPARTMENT" ? (deptName ?? `Dept · ${user.department_id ?? "—"}`) :
    `Officer${user.department_id ? ` · ${user.department_id}` : ""}`;

  /* ── Sidebar renderer ── */
  const renderSidebar = (isMobile = false) => (
    <div
      className={`flex h-full flex-col bg-[#282622] text-[#e8e3da] ${
        isMobile ? "" : "overflow-hidden rounded-[18px] border border-white/[0.10] shadow-lg"
      }`}
    >
      {/* Brand Row */}
      <div className="flex items-center justify-between px-3.5 pb-4 pt-4">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="h-5 w-5 shrink-0 text-[#cf6d39]" />
          <div className="leading-tight min-w-0">
            <span className="block truncate text-[15px] font-bold tracking-[0.06em] text-white uppercase">
              SETU
            </span>
            <span className="block truncate font-mono text-[9px] uppercase tracking-wider text-[#a8a29e]">
              {sidebarSub}
            </span>
          </div>
        </div>
        {isMobile ? (
          <button suppressHydrationWarning type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-[8px] p-1.5 text-[#a8a29e] hover:bg-white/[0.06] hover:text-white">
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {/* Nav Links */}
      <nav className="mt-1 flex-1 space-y-0.5 px-2">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.matchPrefix
            ? pathname.startsWith(item.href)
            : pathname === item.href;
          return (
            <Link
              key={item.label}
              href={item.href}
              onClick={() => setMobileMenuOpen(false)}
              className={`flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-[13px] font-medium transition-all ${
                isActive
                  ? "bg-[#3a332d] text-[#f2aa82]"
                  : "text-[#b6afa5] hover:bg-white/[0.06] hover:text-[#f3efe8]"
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-[#cf6d39]" : "text-[#8e887f]"}`} />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Bottom User Area */}
      <div className="mt-auto space-y-2.5 border-t border-white/[0.06] px-2.5 py-3.5">
        <div className="flex items-center gap-2.5 px-1.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3f3a34] text-[11px] font-bold text-[#f3efe8]">
            {getInitials(user.full_name)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-medium text-[#e8e3da]">
              {user.full_name.split(/\s+/).slice(0, 2).join(" ")}
            </span>
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-white/[0.12] bg-[#201e1b] px-3 py-2 text-[10px] text-[#a8a29e]">
          <Mail className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{user.email}</span>
        </div>
        <button
          suppressHydrationWarning
          type="button"
          onClick={() => {
            logout();
            router.push("/login");
          }}
          className="flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#201e1b] py-2 text-xs font-semibold text-[#d6d1c8] transition-all hover:border-[#cf6d39]/50 hover:bg-[#3a332d] hover:text-[#e89f74] active:scale-[0.98]"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh w-full gap-2.5 overflow-hidden bg-[#1a1916] p-2.5 sm:gap-3 sm:p-3">
      {/* ── Desktop Sidebar ── */}
      <aside className="hidden w-[224px] shrink-0 lg:block">
        {renderSidebar(false)}
      </aside>

      {/* ── Mobile Drawer ── */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" onClick={() => setMobileMenuOpen(false)}>
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" />
          <div
            className="relative z-10 h-full w-[252px] overflow-hidden rounded-r-[18px] bg-[#282622] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebar(true)}
          </div>
        </div>
      )}

      {/* ── Main card ── same rounded-[18px] treatment as sidebar ── */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-[#f3efe8]">

        {/* Top header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#dfd9ce] px-5 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button suppressHydrationWarning type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#d6cfc2] bg-white text-[#44403c] lg:hidden">
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              {title && <h1 className="truncate text-lg font-bold tracking-tight text-[#161614]">{title}</h1>}
              {subtitle && <p className="truncate font-mono text-[11px] text-[#78716c]">{subtitle}</p>}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {headerActions}

            {/* Notification bell */}
            {(user.role === "DEPARTMENT" || user.role === "OFFICER" || user.role === "ADMIN") && (
              <button suppressHydrationWarning type="button"
                onClick={() => setNotifPanelOpen((p) => !p)}
                className="relative flex h-8 w-8 items-center justify-center rounded-xl border border-[#d6cfc2] bg-white text-[#44403c] transition hover:border-[#cf6d39] hover:text-[#cf6d39]"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#cf6d39] px-0.5 font-mono text-[9px] font-bold text-white">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Content + notifications side-panel */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Page content */}
          <main className={`no-scrollbar flex-1 overflow-y-auto p-5 transition-all duration-200 sm:p-6 ${notifPanelOpen ? "lg:mr-0" : ""}`}>
            {children}
          </main>

          {/* ── Notifications side panel ── */}
          {notifPanelOpen && (
            <aside className="flex w-full flex-col border-l border-[#dfd9ce] bg-white sm:w-[360px] lg:w-[380px]">
              {/* Panel header */}
              <div className="flex shrink-0 items-center justify-between border-b border-[#e8e1d8] px-5 py-3.5">
                <div>
                  <h2 className="text-sm font-bold text-[#161614]">Notifications</h2>
                  {unreadCount > 0 && (
                    <p className="mt-0.5 text-[11px] text-[#78716c]">{unreadCount} unread</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {unreadCount > 0 && (
                    <button suppressHydrationWarning type="button"
                      onClick={() =>
                        (notifsQ.data || [])
                          .filter((n) => !n.is_read)
                          .forEach((n) => markReadMut.mutate(n.id))
                      }
                      className="rounded-lg border border-[#d6cfc2] bg-[#f3efe8] px-2.5 py-1 text-[11px] font-semibold text-[#44403c] transition hover:border-[#cf6d39] hover:text-[#cf6d39]"
                    >
                      Mark all read
                    </button>
                  )}
                  <button suppressHydrationWarning type="button"
                    onClick={() => setNotifPanelOpen(false)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[#78716c] hover:bg-[#f0ebe2] hover:text-[#161614]">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Panel body */}
              <div className="no-scrollbar flex-1 overflow-y-auto">
                {notifsQ.isLoading && (
                  <div className="space-y-3 p-5">
                    {[1,2,3].map((i) => (
                      <div key={i} className="h-16 animate-pulse rounded-xl bg-[#f0ebe2]" />
                    ))}
                  </div>
                )}

                {!notifsQ.isLoading && (notifsQ.data || []).length === 0 && (
                  <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                    <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f0ebe2]">
                      <Bell className="h-7 w-7 text-[#c8c0b4]" />
                    </span>
                    <p className="text-sm font-semibold text-[#44403c]">All caught up</p>
                    <p className="max-w-[200px] text-xs text-[#78716c]">
                      New grievance updates and system alerts will appear here.
                    </p>
                  </div>
                )}

                {(notifsQ.data || []).map((n) => (
                  <div
                    key={n.id}
                    className={`border-b border-[#f0ebe2] px-5 py-4 last:border-0 ${!n.is_read ? "bg-[#fdf9f5]" : ""}`}
                  >
                    <div className="flex items-start gap-3">
                      {/* Unread dot */}
                      <div className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${!n.is_read ? "bg-[#cf6d39]" : "bg-transparent"}`} />

                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] leading-relaxed text-[#1c1917]">{n.message}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          {n.grievance_id && (
                            <Link
                              href={`/officer/grievances/${n.grievance_id}`}
                              onClick={() => setNotifPanelOpen(false)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#f3efe8] px-2.5 py-1 text-[11px] font-semibold text-[#cf6d39] transition hover:bg-[#ede5d8]"
                            >
                              View case <ChevronRight className="h-3 w-3" />
                            </Link>
                          )}
                          <span className="font-mono text-[10px] text-[#a8a29e]">
                            {new Date(n.created_at).toLocaleDateString("en-IN", {
                              day: "numeric", month: "short",
                              hour: "2-digit", minute: "2-digit",
                            })}
                          </span>
                        </div>
                      </div>

                      {!n.is_read && (
                        <button suppressHydrationWarning type="button"
                          onClick={() => markReadMut.mutate(n.id)}
                          title="Mark as read"
                          className="mt-0.5 shrink-0 rounded-lg p-1 text-[#a8a29e] transition hover:bg-[#f0ebe2] hover:text-[#cf6d39]">
                          <CheckCheck className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
