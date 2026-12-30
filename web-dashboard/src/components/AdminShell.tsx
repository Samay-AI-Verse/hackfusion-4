"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Building2,
  CheckCheck,
  ChevronRight,
  Clock,
  FolderOpen,
  GitBranch,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  MapPin,
  Menu,
  MessageSquarePlus,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserCheck,
  Wifi,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { AccessibilityControls } from "@/components/AccessibilityControls";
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
  { href: "/admin/graph",        label: "Incident Graph",     icon: GitBranch,         adminOnly: true },
  { href: "/admin/extensions",   label: "Governance",         icon: ShieldCheck,       adminOnly: true },
  { href: "/admin/access",       label: "Access Requests",    icon: UserCheck,         adminOnly: true },
  { href: "/department",        label: "Department Home",   icon: LayoutDashboard,   departmentOnly: true },
  { href: "/officer/queue",     label: "Complaints Queue",  icon: FolderOpen,        departmentOnly: true, matchPrefix: true },
  { href: "/citizen",           label: "Citizen Workspace", icon: MessageSquarePlus, citizenWorkspaceOnly: true },
];

export function JanSparshLogo({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <img
      src="/brand/jansparsh-logo.jpg"
      alt="JanSparsh"
      className={`${className} shrink-0 rounded-xl object-cover`}
    />
  );
}

function getInitials(name: string): string {
  return (
    name.split(/\s+/).filter(Boolean).slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || "").join("") || "U"
  );
}

/* Tracks last expanded state across Next.js App Router page transitions for smooth open/close */
let lastSidebarExpandedState = false;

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
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [profileMenuOpen]);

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
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const markReadMut = useMutation({
    mutationFn: api.markNotificationRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const unreadCount = (notifsQ.data || []).filter((n) => !n.is_read).length;

  /* ── Sidebar smooth cross-route expand/collapse hooks (must stay above early returns) ── */
  const isExpandedSidebar = Boolean(sidebarExtension);
  const [renderedExpanded, setRenderedExpanded] = useState<boolean>(lastSidebarExpandedState);
  const [cachedExtension, setCachedExtension] = useState<React.ReactNode>(sidebarExtension ?? null);

  useEffect(() => {
    if (sidebarExtension) {
      setCachedExtension(sidebarExtension);
    }
    const raf = requestAnimationFrame(() => {
      setRenderedExpanded(isExpandedSidebar);
      lastSidebarExpandedState = isExpandedSidebar;
    });
    if (!isExpandedSidebar) {
      const t = setTimeout(() => setCachedExtension(null), 420);
      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(t);
      };
    }
    return () => cancelAnimationFrame(raf);
  }, [isExpandedSidebar, sidebarExtension]);

  /* ── Guards ── */
  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f4f6f9] text-sm text-[#6e7682]">
        Loading JanSparsh…
      </div>
    );
  }
  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f4f6f9] p-4">
        <div className="rounded-[22px] bg-white p-8 text-center shadow-[0_6px_24px_rgba(17,24,39,0.06)]">
          <h2 className="text-base font-bold text-[#14161a]">Sign in required</h2>
          <Link href="/login" className="mt-4 inline-block rounded-full bg-[#121316] px-6 py-2.5 text-sm font-semibold text-white">
            Go to Login
          </Link>
        </div>
      </div>
    );
  }
  if (!requiredRoles.includes(user.role)) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f4f6f9] p-4">
        <div className="rounded-[22px] bg-white p-8 text-center shadow-[0_6px_24px_rgba(17,24,39,0.06)]">
          <h2 className="text-base font-bold text-rose-700">403 · Access Restricted</h2>
          <p className="mt-1 text-sm text-[#6e7682]">Your role ({user.role}) cannot access this page.</p>
          <button
            suppressHydrationWarning type="button"
            onClick={() => router.push(
              user.role === "ADMIN" ? "/admin" :
              user.role === "DEPARTMENT" ? "/department" :
              user.role === "OFFICER" ? "/officer/queue" : "/citizen"
            )}
            className="mt-4 rounded-full bg-[#121316] px-6 py-2.5 text-sm font-semibold text-white"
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
    user.role === "CITIZEN" ? "Citizen Portal" :
    `Officer${user.department_id ? ` · ${user.department_id}` : ""}`;

  /* ── Sidebar renderer (unified #121316 obsidian rail + smooth cross-route expand/collapse) ── */
  const panelContent = sidebarExtension ?? cachedExtension;
  const renderSidebar = (isMobile = false) => (
    <div
      className={`flex h-full bg-[#121316] text-[#e6e9ef] ${
        isMobile ? "flex-col" : "overflow-hidden rounded-[24px]"
      }`}
    >
      {/* Primary Nav Rail — exact same #121316 obsidian, subtle vertical hairline when expanded */}
      <div
        className={`flex h-full shrink-0 flex-col bg-[#121316] transition-[width,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          !isMobile && renderedExpanded
            ? "w-[68px] items-center border-r border-white/[0.06]"
            : "w-[232px]"
        }`}
      >
        {/* Brand Row */}
        <div
          className={`flex items-center pb-5 pt-5 transition-all duration-300 ${
            !isMobile && renderedExpanded ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <JanSparshLogo className="h-9 w-9" />
            {(!renderedExpanded || isMobile) && (
              <div className="min-w-0 leading-tight">
                <span className="block truncate text-[15px] font-bold tracking-[0.01em] text-white">
                  JanSparsh
                </span>
                <span className="block truncate text-[10px] font-medium text-[#8b93a1]">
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
              className="rounded-xl p-1.5 text-[#8b93a1] hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Nav Links */}
        <nav
          className={`dark-scrollbar mt-1 flex-1 space-y-1.5 overflow-y-auto ${
            !isMobile && renderedExpanded ? "px-2" : "px-3"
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
                className={`flex items-center rounded-[14px] text-[13px] font-semibold transition-all duration-200 ${
                  !isMobile && renderedExpanded
                    ? "h-11 w-11 justify-center"
                    : "w-full gap-3 px-3.5 py-2.5"
                } ${
                  isActive
                    ? "bg-[#8fb3e8] text-[#121316]"
                    : "text-[#9ca3af] hover:bg-white/[0.07] hover:text-white"
                }`}
              >
                <Icon className={`h-[18px] w-[18px] shrink-0 ${isActive ? "text-[#121316]" : "text-[#8b93a1]"}`} />
                {(!renderedExpanded || isMobile) && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}

          {/* Notifications full-page link in sidebar */}
          {(user.role === "DEPARTMENT" || user.role === "OFFICER" || user.role === "ADMIN") && (
            <Link
              href="/admin/notifications"
              title="Notifications"
              onClick={() => setMobileMenuOpen(false)}
              className={`relative flex items-center rounded-[14px] text-[13px] font-semibold transition-all duration-200 ${
                !isMobile && renderedExpanded
                  ? "h-11 w-11 justify-center"
                  : "w-full justify-between px-3.5 py-2.5"
              } ${
                pathname === "/admin/notifications"
                  ? "bg-[#8fb3e8] text-[#121316]"
                  : "text-[#9ca3af] hover:bg-white/[0.07] hover:text-white"
              }`}
            >
              <span className="flex items-center gap-3 truncate">
                <Bell
                  className={`h-[18px] w-[18px] shrink-0 ${
                    pathname === "/admin/notifications" ? "text-[#121316]" : "text-[#8b93a1]"
                  }`}
                />
                {(!renderedExpanded || isMobile) && <span className="truncate">Notifications</span>}
              </span>
              {unreadCount > 0 &&
                (!renderedExpanded || isMobile ? (
                  <span
                    className={`ml-2 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold ${
                      pathname === "/admin/notifications"
                        ? "bg-[#121316] text-white"
                        : "bg-[#8fb3e8] text-[#121316]"
                    }`}
                  >
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                ) : (
                  <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#8fb3e8]" />
                ))}
            </Link>
          )}
        </nav>

        {/* Bottom User Profile Trigger + Click Popover */}
        <div
          ref={profileRef}
          className={`relative mt-auto py-4 ${
            !isMobile && renderedExpanded ? "flex justify-center px-2" : "px-3"
          }`}
        >
          {profileMenuOpen && (
            <div
              className={`absolute bottom-full z-50 mb-2 w-[236px] rounded-[18px] bg-[#1b1d22] p-3.5 text-[#e6e9ef] shadow-2xl ${
                !isMobile && renderedExpanded ? "left-2" : "left-3 right-3 w-auto"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#8fb3e8] text-xs font-bold text-[#121316]">
                  {getInitials(user.full_name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white">{user.full_name}</p>
                  <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-[#8fb3e8]">
                    {user.role}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-white/[0.06] px-2.5 py-2 text-[11px] text-[#c5cbd6]">
                <Mail className="h-3.5 w-3.5 shrink-0 text-[#8b93a1]" />
                <span className="truncate">{user.email}</span>
              </div>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  logout();
                  router.push("/login");
                }}
                className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.08] py-2 text-xs font-semibold text-white transition hover:bg-[#8fb3e8] hover:text-[#121316]"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          )}

          <button
            suppressHydrationWarning
            type="button"
            title={user.full_name}
            onClick={() => setProfileMenuOpen((p) => !p)}
            className={`flex items-center rounded-[14px] transition hover:bg-white/[0.07] ${
              !isMobile && renderedExpanded
                ? "h-11 w-11 justify-center"
                : "w-full gap-2.5 px-2.5 py-2 text-left"
            }`}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.09] text-[11px] font-bold text-[#e6e9ef]">
              {getInitials(user.full_name)}
            </span>
            {(!renderedExpanded || isMobile) && (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-white">
                    {user.full_name.split(/\s+/).slice(0, 2).join(" ")}
                  </span>
                  <span className="block truncate text-[10px] text-[#8b93a1]">{user.role}</span>
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#8b93a1]" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expanded Inner Panel — SAME #121316 obsidian background as rail, smooth width + fade */}
      {!isMobile && (
        <div
          className={`flex h-full shrink-0 flex-col overflow-hidden bg-[#121316] transition-[width,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            renderedExpanded && panelContent
              ? "w-[248px] translate-x-0 opacity-100"
              : "pointer-events-none w-0 -translate-x-3 opacity-0"
          }`}
        >
          <div className="flex h-full w-[248px] flex-col overflow-hidden">
            {panelContent}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-dvh w-full gap-3.5 overflow-hidden bg-[#f4f6f9] p-3.5">
      {/* ── Desktop Sidebar ── */}
      <aside
        className={`hidden shrink-0 transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] lg:block ${
          renderedExpanded ? "w-[316px]" : "w-[232px]"
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* ── Mobile Drawer ── */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" onClick={() => setMobileMenuOpen(false)}>
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" />
          <div
            className="relative z-10 h-full w-[256px] bg-[#121316] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebar(true)}
          </div>
        </div>
      )}

      {/* ── Main Content — clean light #f4f6f9 canvas, NO harsh borders ── */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#f4f6f9]">
        {/* Top header — borderless seamless blend */}
        {!hideHeader && (
          <header className="flex shrink-0 items-center justify-between gap-3 bg-[#f4f6f9] px-5 pt-4 pb-2 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[#14161a] shadow-[0_2px_10px_rgba(17,24,39,0.05)] lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                {title && (
                  <h1 className="truncate text-[24px] font-semibold tracking-tight text-[#14161a]">
                    {title}
                  </h1>
                )}
                {subtitle && (
                  <p className="truncate text-xs text-[#6e7682]">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <AccessibilityControls />
              {headerActions}
            </div>
          </header>
        )}

        {/* Content + notifications side-panel */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main
            className={`no-scrollbar min-w-0 flex-1 transition-all duration-200 ${
              fullBleed ? "overflow-hidden p-0" : "overflow-y-auto px-5 pb-6 pt-3 sm:px-6"
            } ${notifPanelOpen ? "lg:mr-0" : ""}`}
          >
            {children}
          </main>

          {/* ── Notifications side panel ── */}
          {notifPanelOpen && (
            <aside className="flex w-full flex-col rounded-l-[24px] bg-white shadow-[-6px_0_24px_rgba(17,24,39,0.05)] sm:w-[360px] lg:w-[380px]">
              <div className="flex shrink-0 items-center justify-between px-5 py-4">
                <div>
                  <h2 className="text-sm font-bold text-[#14161a]">Notifications</h2>
                  {unreadCount > 0 && (
                    <p className="mt-0.5 text-[11px] text-[#6e7682]">{unreadCount} unread</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {unreadCount > 0 && (
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() =>
                        (notifsQ.data || [])
                          .filter((n) => !n.is_read)
                          .forEach((n) => markReadMut.mutate(n.id))
                      }
                      className="rounded-full bg-[#edf2fa] px-3 py-1 text-[11px] font-semibold text-[#3b6eb5] transition hover:bg-[#dfe9f8]"
                    >
                      Mark all read
                    </button>
                  )}
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setNotifPanelOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f4f6f9] text-[#6e7682] hover:bg-[#edf2fa] hover:text-[#14161a]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="no-scrollbar flex-1 overflow-y-auto px-3 pb-4">
                {notifsQ.isLoading && (
                  <div className="space-y-3 p-2">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-16 animate-pulse rounded-2xl bg-[#f4f6f9]" />
                    ))}
                  </div>
                )}

                {!notifsQ.isLoading && (notifsQ.data || []).length === 0 && (
                  <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                    <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f4f6f9]">
                      <Bell className="h-6 w-6 text-[#9aa2ae]" />
                    </span>
                    <p className="text-sm font-semibold text-[#14161a]">All caught up</p>
                    <p className="max-w-[200px] text-xs text-[#6e7682]">
                      New grievance updates and system alerts will appear here.
                    </p>
                  </div>
                )}

                <div className="space-y-2">
                  {(notifsQ.data || []).map((n) => (
                    <div
                      key={n.id}
                      className={`rounded-2xl px-4 py-3.5 ${!n.is_read ? "bg-[#f4f7fc]" : "bg-white"}`}
                    >
                      <div className="flex items-start gap-3">
                        <div className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${!n.is_read ? "bg-[#5a8bd6]" : "bg-transparent"}`} />
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] leading-relaxed text-[#14161a]">{n.message}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-3">
                            {n.grievance_id && (
                              <Link
                                href={`/officer/grievances/${n.grievance_id}`}
                                onClick={() => setNotifPanelOpen(false)}
                                className="inline-flex items-center gap-1 rounded-full bg-[#eaf1fb] px-2.5 py-1 text-[11px] font-semibold text-[#3b6eb5] transition hover:bg-[#dce8fa]"
                              >
                                View case <ChevronRight className="h-3 w-3" />
                              </Link>
                            )}
                            <span className="font-mono text-[10px] text-[#9aa2ae]">
                              {new Date(n.created_at).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                        </div>

                        {!n.is_read && (
                          <button
                            suppressHydrationWarning
                            type="button"
                            onClick={() => markReadMut.mutate(n.id)}
                            title="Mark as read"
                            className="mt-0.5 shrink-0 rounded-full p-1 text-[#9aa2ae] transition hover:bg-[#eaf1fb] hover:text-[#3b6eb5]"
                          >
                            <CheckCheck className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
