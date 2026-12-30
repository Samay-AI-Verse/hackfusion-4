"use client";

import { getStoredToken } from "@/lib/api";

const API_BASE =
  typeof window !== "undefined" && process.env.NODE_ENV === "development"
    ? "/api/v1"
    : (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1").replace(/\/+$/, "");

export async function extFetch<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API_BASE}/extensions${path}`, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof data?.detail === "string"
        ? data.detail
        : data?.detail?.error || JSON.stringify(data?.detail || data || `HTTP ${res.status}`);
    throw new Error(msg);
  }
  return data as T;
}

export interface RecentCaseItem {
  id: string;
  tracking_code: string;
  category_id: string;
  department_id: string;
  taluka: string;
  locality: string;
  status: string;
  sla_days: number;
  due_at: string;
  policy_version: string;
  escalation_level: string;
  missing_required_fields: string[];
}
