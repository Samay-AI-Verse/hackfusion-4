"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bell,
  Building2,
  CheckCheck,
  ChevronRight,
  FolderOpen,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquarePlus,
  ShieldCheck,
  UserCheck,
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
  { href: "/admin",             label: "Overview",          icon: LayoutDashboard,   adminOnly: true },
  { href: "/admin/departments", label: "Departments",       icon: Building2,         adminOnly: true },
  { href: "/officer/queue",     label: "All Complaints",    icon: FolderOpen,        matchPrefix: true },
  { href: "/admin/graph",       label: "Incident Graph",    icon: GitBranch,         adminOnly: true },
  { href: "/admin/policies",    label: "Policies",          icon: ShieldCheck,       adminOnly: true },
  { href: "/admin/audit",       label: "AI Audit",          icon: Activity,          adminOnly: true },
  { href: "/admin/access",      label: "Access Requests",   icon: UserCheck,         adminOnly: true },
  { href: "/department",        label: "Department Home",   icon: LayoutDashboard,   departmentOnly: true },
  { href: "/officer/queue",     label: "Complaints Queue",  icon: FolderOpen,        departmentOnly: true, matchPrefix: true },
  { href: "/citizen",           label: "Citizen Workspace", icon: MessageSquarePlus, citizenWorkspaceOnly: true },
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
  sidebarExtension,
  hideHeader = false,
  fullBleed = false,
  children,
}: {
  requiredRoles: Role[];
  title?: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
  sidebarExtension?: React.ReactNode;
  hideHeader?: boolean;
  fullBleed?: boolean;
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

  /* ── Sidebar renderer (supports single unified expanded panel for Departments) ── */
  const isExpandedSidebar = Boolean(sidebarExtension);
  const renderSidebar = (isMobile = false) => (
    <div
      className={`flex h-full bg-[#24221f] text-[#e8e3da] ${
        isMobile ? "flex-col" : "overflow-hidden rounded-[22px] shadow-[0_14px_34px_-16px_rgba(28,25,23,0.45)]"
      }`}
    >
      {/* Primary Nav Rail (collapses to sleek icon rail when sidebarExtension is open on desktop) */}
      <div
        className={`flex h-full shrink-0 flex-col ${
          !isMobile && isExpandedSidebar ? "w-[64px] items-center border-r border-white/[0.07]" : "w-full"
        }`}
      >
        {/* Brand Row */}
        <div
          className={`flex items-center pb-4 pt-5 ${
            !isMobile && isExpandedSidebar ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#cf6d39] text-white">
              <ShieldCheck className="h-4 w-4" />
            </span>
            {(!isExpandedSidebar || isMobile) && (
              <div className="min-w-0 leading-tight">
                <span className="block truncate text-[14px] font-bold tracking-[0.05em] text-white uppercase">
                  SETU
                </span>
                <span className="block truncate text-[10px] font-medium uppercase tracking-wider text-[#9c958c]">
                  {sidebarSub}
                </span>
              </div>
            )}
          </div>
          {isMobile ? (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-[8px] p-1.5 text-[#a8a29e] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Nav Links */}
        <nav
          className={`mt-1 flex-1 space-y-1 overflow-y-auto ${
            !isMobile && isExpandedSidebar ? "px-2" : "px-2.5"
          }`}
        >
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.matchPrefix
              ? pathname.startsWith(item.href)
              : pathname === item.href;
            return (
              <Link
                key={item.label}
                href={item.href}
                title={item.label}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center rounded-[10px] text-[13px] font-medium transition-colors ${
                  !isMobile && isExpandedSidebar
                    ? "h-10 w-10 justify-center"
                    : "w-full gap-2.5 px-3 py-2"
                } ${
                  isActive
                    ? "bg-[#352f29] text-[#f4b692]"
                    : "text-[#b6afa5] hover:bg-white/[0.05] hover:text-[#f3efe8]"
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-[#cf6d39]" : "text-[#8e887f]"}`} />
                {(!isExpandedSidebar || isMobile) && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}

          {/* Notifications in sidebar */}
          {(user.role === "DEPARTMENT" || user.role === "OFFICER" || user.role === "ADMIN") && (
            <button
              suppressHydrationWarning
              type="button"
              title="Notifications"
              onClick={() => {
                setNotifPanelOpen((p) => !p);
                setMobileMenuOpen(false);
              }}
              className={`relative flex items-center rounded-[10px] text-[13px] font-medium transition-colors ${
                !isMobile && isExpandedSidebar
                  ? "h-10 w-10 justify-center"
                  : "w-full justify-between px-3 py-2"
              } ${
                notifPanelOpen
                  ? "bg-[#352f29] text-[#f4b692]"
                  : "text-[#b6afa5] hover:bg-white/[0.05] hover:text-[#f3efe8]"
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Bell className={`h-4 w-4 shrink-0 ${notifPanelOpen ? "text-[#cf6d39]" : "text-[#8e887f]"}`} />
                {(!isExpandedSidebar || isMobile) && <span className="truncate">Notifications</span>}
              </span>
              {unreadCount > 0 &&
                (!isExpandedSidebar || isMobile ? (
                  <span className="ml-2 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#cf6d39] px-1.5 text-[10px] font-bold text-white">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                ) : (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#cf6d39]" />
                ))}
            </button>
          )}
        </nav>

        {/* Bottom User Area */}
        <div
          className={`mt-auto space-y-2 border-t border-white/[0.07] py-3.5 ${
            !isMobile && isExpandedSidebar ? "flex flex-col items-center px-2" : "px-3"
          }`}
        >
          <div className="flex items-center gap-2.5 px-1" title={user.full_name}>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3a3530] text-[11px] font-bold text-[#f3efe8]">
              {getInitials(user.full_name)}
            </span>
            {(!isExpandedSidebar || isMobile) && (
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-[#e8e3da]">
                  {user.full_name.split(/\s+/).slice(0, 2).join(" ")}
                </span>
              </span>
            )}
          </div>
          {(!isExpandedSidebar || isMobile) && (
            <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#1c1a18] px-2.5 py-1.5 text-[10px] text-[#a8a29e]">
              <Mail className="h-3 w-3 shrink-0" />
              <span className="truncate">{user.email}</span>
            </div>
          )}
          <button
            suppressHydrationWarning
            type="button"
            title="Sign out"
            onClick={() => {
              logout();
              router.push("/login");
            }}
            className={`flex items-center justify-center rounded-lg border border-white/[0.1] bg-[#1c1a18] text-xs font-semibold text-[#d6d1c8] transition-colors hover:border-[#cf6d39]/50 hover:bg-[#352f29] hover:text-[#f2aa82] ${
              !isMobile && isExpandedSidebar ? "h-9 w-9" : "w-full gap-2 py-2"
            }`}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {(!isExpandedSidebar || isMobile) && <span>Sign out</span>}
          </button>
        </div>
      </div>

      {/* Expanded Inner Panel (Departments list lives INSIDE the same single dark sidebar!) */}
      {!isMobile && sidebarExtension && (
        <div className="flex h-full w-[264px] shrink-0 flex-col overflow-hidden bg-[#1d1c19]">
          {sidebarExtension}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-dvh w-full gap-3 overflow-hidden bg-[#f3efe8] p-3">
      {/* ── Desktop Sidebar (single unified dark rounded card — expands smoothly when sidebarExtension is provided) ── */}
      <aside className={`hidden shrink-0 lg:block ${isExpandedSidebar ? "w-[328px]" : "w-[232px]"}`}>
        {renderSidebar(false)}
      </aside>

      {/* ── Mobile Drawer ── */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" onClick={() => setMobileMenuOpen(false)}>
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" />
          <div
            className="relative z-10 h-full w-[252px] bg-[#24221f] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebar(true)}
          </div>
        </div>
      )}

      {/* ── Main Content — seamless cream background, NO outer border or black frame ── */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#f3efe8]">
        {/* Top header — borderless seamless blend on cream canvas (no harsh navbar line) */}
        {!hideHeader && (
          <header className="flex shrink-0 items-center justify-between gap-3 bg-[#f3efe8] px-5 pt-5 pb-2 sm:px-7">
            <div className="flex min-w-0 items-center gap-3">
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#d6cfc2] bg-white text-[#44403c] lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                {title && (
                  <h1 className="truncate text-2xl font-bold tracking-tight text-[#161614]">
                    {title}
                  </h1>
                )}
              </div>
            </div>

            {headerActions && <div className="flex shrink-0 items-center gap-2">{headerActions}</div>}
          </header>
        )}

        {/* Content + notifications side-panel */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Page content */}
          <main
            className={`no-scrollbar flex-1 transition-all duration-200 ${
              fullBleed ? "overflow-hidden p-0" : "overflow-y-auto p-5 sm:p-6"
            } ${notifPanelOpen ? "lg:mr-0" : ""}`}
          >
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
