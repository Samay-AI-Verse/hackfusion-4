"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  Clock,
  RefreshCw,
  UserCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { AdminShell } from "@/components/AdminShell";

type FeedTab = "all" | "alerts" | "reviews" | "access" | "unread";

export default function NotificationsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const qc = useQueryClient();
  const [tab, setTab] = useState<FeedTab>("all");

  const notifsQ = useQuery({
    queryKey: ["notifications"],
    queryFn: api.listNotifications,
    refetchInterval: 20_000,
  });
  const slaQ = useQuery({
    queryKey: ["sla-alerts"],
    queryFn: api.listSlaAlerts,
    enabled: isAdmin,
    refetchInterval: 30_000,
  });
  const approvalsQ = useQuery({
    queryKey: ["pending-approvals"],
    queryFn: api.listPendingApprovals,
    enabled: isAdmin || user?.role === "OFFICER",
    refetchInterval: 30_000,
  });
  const deptReqsQ = useQuery({
    queryKey: ["department-access-requests"],
    queryFn: api.pendingDepartmentRequests,
    enabled: isAdmin,
    refetchInterval: 30_000,
  });

  const markReadMut = useMutation({
    mutationFn: api.markNotificationRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const unreadNotifs = (notifsQ.data || []).filter((n) => !n.is_read);
  const items = useMemo(() => {
    const out: {
      id: string;
      kind: "alert" | "review" | "access" | "system";
      title: string;
      body: string;
      time?: string;
      href: string;
      unread?: boolean;
      notifId?: string;
    }[] = [];

    if (tab === "all" || tab === "access") {
      for (const r of deptReqsQ.data || []) {
        out.push({
          id: `acc-${r.id}`,
          kind: "access",
          title: `Department access request · ${r.department_name}`,
          body: `${r.full_name} (${r.email}) is waiting for approval.`,
          time: r.created_at,
          href: "/admin/access",
        });
      }
    }

    if (tab === "all" || tab === "reviews") {
      for (const a of approvalsQ.data || []) {
        out.push({
          id: `rev-${a.id}`,
          kind: "review",
          title: a.sensitive
            ? `Protected case verification · ${a.tracking_code}`
            : `Exception verification · ${a.tracking_code}`,
          body: a.ai_summary || a.reason_code,
          time: a.created_at,
          href: `/officer/grievances/${a.grievance_id}`,
        });
      }
    }

    if (tab === "all" || tab === "alerts") {
      for (const s of (slaQ.data || []).slice(0, 20)) {
        out.push({
          id: `sla-${s.id}`,
          kind: "alert",
          title: `Overdue / high-risk · ${s.tracking_code} (${Math.round(s.risk_score * 100)}% risk)`,
          body: s.recommended_action,
          href: `/officer/grievances/${s.grievance_id}`,
        });
      }
    }

    if (tab === "all" || tab === "unread") {
      const list = tab === "unread" ? unreadNotifs : notifsQ.data || [];
      for (const n of list) {
        out.push({
          id: `ntf-${n.id}`,
          kind: "system",
          title: n.is_read ? "System update" : "New update",
          body: n.message,
          time: n.created_at,
          href: n.grievance_id ? `/officer/grievances/${n.grievance_id}` : "/officer/queue",
          unread: !n.is_read,
          notifId: n.id,
        });
      }
    }

    return out;
  }, [tab, deptReqsQ.data, approvalsQ.data, slaQ.data, notifsQ.data, unreadNotifs]);

  const markAllRead = () => {
    unreadNotifs.forEach((n) => markReadMut.mutate(n.id));
  };

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ["notifications"] });
    qc.invalidateQueries({ queryKey: ["sla-alerts"] });
    qc.invalidateQueries({ queryKey: ["pending-approvals"] });
    qc.invalidateQueries({ queryKey: ["department-access-requests"] });
  };

  return (
    <AdminShell
      requiredRoles={["ADMIN", "DEPARTMENT", "OFFICER"]}
      title="Notifications"
      headerActions={
        <div className="flex items-center gap-2">
          <button
            suppressHydrationWarning
            type="button"
            onClick={refreshAll}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#d6cfc2] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#292524] hover:border-[#cf6d39]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          {unreadNotifs.length > 0 && (
            <button
              suppressHydrationWarning
              type="button"
              onClick={markAllRead}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#24221f] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#cf6d39]"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </button>
          )}
        </div>
      }
    >
      <div className="mx-auto max-w-5xl space-y-5 pb-8">
        {/* Clean Summary Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {([
            { key: "all" as FeedTab, label: "All Updates", count: items.length },
            { key: "unread" as FeedTab, label: "Unread", count: unreadNotifs.length },
            ...(isAdmin
              ? [
                  { key: "reviews" as FeedTab, label: "Pending Reviews", count: approvalsQ.data?.length ?? 0 },
                  { key: "alerts" as FeedTab, label: "Overdue Alerts", count: slaQ.data?.length ?? 0 },
                  { key: "access" as FeedTab, label: "Access Requests", count: deptReqsQ.data?.length ?? 0 },
                ]
              : []),
          ]).map((t) => (
            <button
              key={t.key}
              suppressHydrationWarning
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                tab === t.key
                  ? "bg-[#24221f] text-white"
                  : "border border-[#d6cfc2] bg-white text-[#44403c] hover:border-[#cf6d39]"
              }`}
            >
              {t.label}
              <span
                className={`font-mono text-[11px] ${
                  tab === t.key ? "text-white/80" : "text-[#8e887f]"
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>

        {/* Full-Page Feed */}
        <div className="overflow-hidden rounded-2xl border border-[#e5ded2] bg-white shadow-xs">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
              <Bell className="h-8 w-8 text-[#c8c0b4]" />
              <p className="text-sm font-semibold text-[#44403c]">All caught up</p>
              <p className="text-xs text-[#78716c]">
                Important alerts, reviews, and access requests will appear here live.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#f0ebe2]">
              {items.map((item) => {
                const iconEl =
                  item.kind === "alert" ? (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
                      <AlertTriangle className="h-4 w-4" />
                    </span>
                  ) : item.kind === "review" ? (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#fdf3ec] text-[#b95c2b]">
                      <Clock className="h-4 w-4" />
                    </span>
                  ) : item.kind === "access" ? (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                      <UserCheck className="h-4 w-4" />
                    </span>
                  ) : (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f3efe8] text-[#57534e]">
                      <Bell className="h-4 w-4" />
                    </span>
                  );

                return (
                  <div
                    key={item.id}
                    className={`flex flex-wrap items-start justify-between gap-4 px-5 py-4 transition hover:bg-[#fdfaf5] ${
                      item.unread ? "bg-[#fdf8f3]" : ""
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3.5">
                      {iconEl}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-[#161614]">{item.title}</p>
                          {item.unread && (
                            <span className="h-2 w-2 rounded-full bg-[#cf6d39]" />
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#57534e]">{item.body}</p>
                        {item.time && (
                          <p className="mt-1 font-mono text-[10px] text-[#8e887f]">
                            {new Date(item.time).toLocaleString("en-IN", {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.unread && item.notifId && (
                        <button
                          suppressHydrationWarning
                          type="button"
                          onClick={() => markReadMut.mutate(item.notifId!)}
                          className="rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#57534e] hover:border-[#cf6d39]"
                        >
                          Mark read
                        </button>
                      )}
                      <Link
                        href={item.href}
                        className="inline-flex items-center gap-1 rounded-full bg-[#24221f] px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#cf6d39]"
                      >
                        Open <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
