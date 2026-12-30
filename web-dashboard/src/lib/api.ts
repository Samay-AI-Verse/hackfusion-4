import type {
  AnalyticsOverviewResponse,
  AttachmentItem,
  AuditLogItem,
  CategoryPolicyRecord,
  DepartmentManagementDetail,
  DepartmentManagementSummary,
  DepartmentRecord,
  DepartmentStaffItem,
  GrievanceDetailResponse,
  GrievanceSummaryItem,
  GoogleAuthStartResponse,
  GoogleLinkStatusResponse,
  HumanApprovalItem,
  IntakeDraftResponse,
  NotificationItem,
  DepartmentOption,
  OfficialAccountItem,
  OfficerRosterItem,
  OfficialRegistrationResponse,
  PasswordResetResponse,
  PublicTrackResponse,
  SLAAlertItem,
  TokenResponse,
  UserProfile,
} from "@/types/api";

function normalizeApiBase(raw: string | undefined): string {
  const cleaned = (raw || "").trim().replace(/\/+$/, "");
  if (!cleaned) return "";
  if (/\/api\/v1$/i.test(cleaned)) return cleaned;
  return `${cleaned}/api/v1`;
}

const configuredApiBase = normalizeApiBase(process.env.NEXT_PUBLIC_API_URL);
const isLocalApiBase = /^https?:\/\/(?:localhost|127\.0\.0\.1):8000\/api\/v1$/i.test(
  configuredApiBase
);
const API_BASE =
  process.env.NODE_ENV === "development" && (!configuredApiBase || isLocalApiBase)
    ? "/api/v1"
    : configuredApiBase || "http://localhost:8000/api/v1";

async function fetchBackend(url: string, init: RequestInit, timeoutMs = 25_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const externalSignal = init.signal;
  const onAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(
        "Request timed out. The server may be waking up or busy — please try again."
      );
    }
    if (error instanceof TypeError) {
      throw new Error(
        `Could not reach the backend at ${url}. Check that the backend is running, the frontend API URL is correct, and CORS allows this frontend.`
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem("samadhan_token");
}

export function getStoredUser(): UserProfile | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem("samadhan_user");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as UserProfile;
  } catch {
    return null;
  }
}

export function setStoredUser(user: UserProfile | null): void {
  if (typeof window === "undefined") return;
  if (user) {
    window.sessionStorage.setItem("samadhan_user", JSON.stringify(user));
  } else {
    window.sessionStorage.removeItem("samadhan_user");
  }
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.sessionStorage.setItem("samadhan_token", token);
  } else {
    window.sessionStorage.removeItem("samadhan_token");
  }
}

export function getStoredRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem("samadhan_refresh_token");
}

export function setStoredRefreshToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.sessionStorage.setItem("samadhan_refresh_token", token);
  } else {
    window.sessionStorage.removeItem("samadhan_refresh_token");
  }
}

let refreshInFlight: Promise<TokenResponse> | null = null;

async function refreshStoredSession(): Promise<TokenResponse> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) throw new Error("Your session has expired. Please sign in again.");

  if (!refreshInFlight) {
    refreshInFlight = fetchBackend(`${API_BASE}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) {
          setStoredToken(null);
          setStoredRefreshToken(null);
          setStoredUser(null);
          const errorBody = await res.json().catch(() => ({ detail: res.statusText }));
          const detail = errorBody?.detail;
          throw new Error(typeof detail === "string" ? detail : "Your session has expired. Please sign in again.");
        }
        const nextSession = (await res.json()) as TokenResponse;
        setStoredToken(nextSession.access_token);
        setStoredRefreshToken(nextSession.refresh_token || null);
        return nextSession;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const isMultipart = init.body instanceof FormData;
  if (!isMultipart && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const timeoutMs =
    isMultipart || path.startsWith("/grievances/intake-draft") ? 90_000 : 25_000;

  let res = await fetchBackend(
    `${API_BASE}${path}`,
    {
      ...init,
      headers,
      cache: "no-store",
    },
    timeoutMs
  );

  if (
    res.status === 401 &&
    !path.startsWith("/auth/login") &&
    !path.startsWith("/auth/refresh") &&
    getStoredRefreshToken()
  ) {
    const refreshed = await refreshStoredSession();
    headers.set("Authorization", `Bearer ${refreshed.access_token}`);
    res = await fetchBackend(
      `${API_BASE}${path}`,
      {
        ...init,
        headers,
        cache: "no-store",
      },
      timeoutMs
    );
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ detail: res.statusText }));
    const rawDetail = errBody?.detail;
    const message = Array.isArray(rawDetail)
      ? rawDetail.map((d: { msg?: string }) => d?.msg || JSON.stringify(d)).join("; ")
      : typeof rawDetail === "string"
        ? rawDetail
        : res.statusText;
    throw new Error(message || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  login: (email: string, password: string) =>
    apiFetch<TokenResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (payload: {
    email: string;
    password: string;
    full_name: string;
    phone_number?: string;
    preferred_language: "en" | "hi" | "mr";
  }) =>
    apiFetch<TokenResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  startGoogleAuth: () => apiFetch<GoogleAuthStartResponse>("/auth/google/start"),
  googleLinkStatus: () => apiFetch<GoogleLinkStatusResponse>("/auth/google/link/status"),
  startGoogleLink: () =>
    apiFetch<GoogleAuthStartResponse>("/auth/google/link/start", { method: "POST" }),
  requestPasswordReset: (email: string) =>
    apiFetch<PasswordResetResponse>("/auth/password/forgot", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  confirmPasswordReset: (token: string, password: string, confirm_password: string) =>
    apiFetch<PasswordResetResponse>("/auth/password/reset", {
      method: "POST",
      body: JSON.stringify({ token, password, confirm_password }),
    }),
  completeGoogleRegistration: (payload: {
    pending_registration_token: string;
    full_name: string;
    role: "CITIZEN" | "DEPARTMENT" | "OFFICER";
    department_id?: string;
    gender?: "Male" | "Female" | "Other" | "Prefer not to say";
    phone_number: string;
    designation?: string;
    employee_id?: string;
    preferred_language: "en" | "hi" | "mr";
    password: string;
    confirm_password: string;
  }) =>
    apiFetch<TokenResponse>("/auth/google/complete-registration", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  switchPendingToCitizen: (email: string, password: string) =>
    apiFetch<TokenResponse>("/auth/switch-to-citizen", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  requestOfficialUpgrade: (payload: {
    role: "DEPARTMENT" | "OFFICER";
    department_id: string;
    designation?: string;
    employee_id?: string;
  }) =>
    apiFetch<OfficialRegistrationResponse>("/auth/request-official-upgrade", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  logout: async (refreshToken: string): Promise<void> => {
    const res = await fetch(`${API_BASE}/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
    });
    if (!res.ok) {
      const errorBody = await res.json().catch(() => ({ detail: res.statusText }));
      const detail = errorBody?.detail;
      throw new Error(typeof detail === "string" ? detail : "Could not revoke the server session.");
    }
  },
  registrationDepartments: () => apiFetch<DepartmentOption[]>("/auth/departments"),
  registerOfficial: (payload: {
    email: string;
    password: string;
    full_name: string;
    phone_number: string;
    role: "DEPARTMENT" | "OFFICER";
    department_id: string;
    designation?: string;
    employee_id?: string;
  }) =>
    apiFetch<OfficialRegistrationResponse>("/auth/register-official", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  pendingDepartmentRequests: () => apiFetch<OfficialAccountItem[]>("/auth/department-requests"),
  decideDepartmentRequest: (id: string, decision: "APPROVE" | "REJECT") =>
    apiFetch<OfficialAccountItem>(`/auth/department-requests/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ decision }),
    }),
  pendingOfficerRequests: (departmentId?: string) =>
    apiFetch<OfficialAccountItem[]>(
      departmentId ? `/auth/officer-requests?department_id=${encodeURIComponent(departmentId)}` : "/auth/officer-requests"
    ),
  departmentOfficers: (departmentId?: string) =>
    apiFetch<OfficerRosterItem[]>(
      departmentId ? `/auth/officers?department_id=${encodeURIComponent(departmentId)}` : "/auth/officers"
    ),
  createOfficer: (payload: {
    full_name: string;
    email: string;
    password: string;
    phone_number: string;
    department_id?: string;
    designation?: string;
    employee_id?: string;
  }) =>
    apiFetch<OfficerRosterItem>("/auth/officers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  decideOfficerRequest: (id: string, decision: "APPROVE" | "REJECT") =>
    apiFetch<OfficialAccountItem>(`/auth/officer-requests/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ decision }),
    }),
  updateOfficialAccount: (
    id: string,
    payload: {
      full_name?: string;
      phone_number?: string;
      designation?: string;
      employee_id?: string;
      role?: "DEPARTMENT" | "OFFICER";
      department_id?: string;
      department_ids?: string[];
      account_status?: "PENDING" | "APPROVED" | "REJECTED";
    }
  ) =>
    apiFetch<OfficerRosterItem>(`/auth/users/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  demoLogin: (demo_persona: "CITIZEN" | "OFFICER_PWD" | "OFFICER_WOMEN" | "ADMIN") =>
    apiFetch<TokenResponse>("/auth/demo-login", {
      method: "POST",
      body: JSON.stringify({ demo_persona }),
    }),
  me: () => apiFetch<UserProfile>("/auth/me"),

  listCategories: () => apiFetch<CategoryPolicyRecord[]>("/categories"),
  updateCategory: (categoryId: string, body: Partial<CategoryPolicyRecord>) =>
    apiFetch<CategoryPolicyRecord>(`/categories/${categoryId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  listDepartments: () => apiFetch<DepartmentRecord[]>("/departments"),

  createIntakeDraft: (formData: FormData) =>
    apiFetch<IntakeDraftResponse>("/grievances/intake-draft", {
      method: "POST",
      body: formData,
    }),
  getActiveDraft: () => apiFetch<IntakeDraftResponse | null>("/grievances/drafts/active"),
  cancelDraft: (draftId: string) =>
    apiFetch<{ status: string; draft_id: string }>(`/grievances/drafts/${draftId}/cancel`, {
      method: "POST",
    }),
  uploadAttachment: (formData: FormData) =>
    apiFetch<AttachmentItem>("/grievances/attachments", {
      method: "POST",
      body: formData,
    }),
  fetchAttachmentBlobUrl: async (attachmentId: string): Promise<string> => {
    const token = getStoredToken();
    const res = await fetch(`${API_BASE}/grievances/attachments/${attachmentId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      cache: "no-store",
    });
    if (!res.ok) throw new Error("Failed to load photo evidence");
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
  submitGrievance: (payload: {
    draft_id: string;
    idempotency_key: string;
    confirmed_category_id?: string;
    confirmed_taluka?: string;
    confirmed_locality?: string;
    confirmed_description?: string;
    create_follow_up_draft?: boolean;
    submit_additional_issues?: boolean;
  }) =>
    apiFetch<{
      grievance: GrievanceSummaryItem;
      triage_status: string;
      follow_up_draft_id?: string | null;
      additional_grievances?: GrievanceSummaryItem[];
      langfuse_trace_url: string | null;
    }>(
      "/grievances",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  myGrievances: () => apiFetch<GrievanceSummaryItem[]>("/grievances/my"),
  listGrievances: (params?: URLSearchParams) =>
    apiFetch<GrievanceSummaryItem[]>(`/grievances${params ? `?${params.toString()}` : ""}`),
  getGrievance: (id: string) => apiFetch<GrievanceDetailResponse>(`/grievances/${id}`),
  generateSummary: (id: string, force = false, lang: "en" | "hi" | "mr" = "en") => {
    const qs = new URLSearchParams();
    if (force) qs.set("force", "true");
    if (lang !== "en") qs.set("lang", lang);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{
      grievance_id: string;
      ai_summary: string;
      model_used: string;
      cached: boolean;
    }>(`/grievances/${id}/generate-summary${suffix}`, {
      method: "POST",
    });
  },
  trackPublic: (trackingCode: string) =>
    apiFetch<PublicTrackResponse>(`/grievances/track/${encodeURIComponent(trackingCode)}`),
  updateStatus: (id: string, body: { new_status: string; resolution_text?: string; notes?: string }) =>
    apiFetch<GrievanceSummaryItem>(`/grievances/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  reassignGrievance: (id: string, body: { department_id: string; reason: string }) =>
    apiFetch<GrievanceSummaryItem>(`/grievances/${id}/assign`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  submitFeedback: (id: string, body: { outcome: "CONFIRMED" | "DISPUTED"; comment: string }) =>
    apiFetch<GrievanceSummaryItem>(`/grievances/${id}/feedback`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  listPendingApprovals: () => apiFetch<HumanApprovalItem[]>("/approvals/pending"),
  decideApproval: (
    approvalId: string,
    body: { decision: "APPROVE" | "REASSIGN" | "ESCALATE"; override_department_id?: string; notes?: string }
  ) =>
    apiFetch<{ new_grievance_status: string; triage_status: string }>(`/approvals/${approvalId}/decide`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  listSlaAlerts: () => apiFetch<SLAAlertItem[]>("/sla/alerts"),
  triggerSlaScan: () => apiFetch<{ alerts_created: number }>("/sla/scan", { method: "POST" }),
  listNotifications: () => apiFetch<NotificationItem[]>("/notifications"),
  listDepartmentsManagement: () =>
    apiFetch<DepartmentManagementSummary[]>("/departments/management"),
  getDepartmentManagement: (departmentId: string) =>
    apiFetch<DepartmentManagementDetail>(`/departments/${encodeURIComponent(departmentId)}/management`),
  createDepartment: (body: {
    department_id: string;
    department_name: string;
    service_scope: string;
    jurisdiction_type?: string;
    jurisdiction_talukas: string[];
    contact_email_demo: string;
    contact_channel?: string;
    notes?: string;
  }) =>
    apiFetch<DepartmentRecord>("/departments", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateDepartmentConfig: (
    departmentId: string,
    body: {
      department_name?: string;
      service_scope?: string;
      contact_email_demo?: string;
      contact_channel?: string;
      jurisdiction_talukas?: string[];
      notes?: string;
    }
  ) =>
    apiFetch<DepartmentRecord>(`/departments/${encodeURIComponent(departmentId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  updateDepartmentStaff: (
    departmentId: string,
    userId: string,
    body: {
      account_status?: "APPROVED" | "PENDING" | "REJECTED";
      role?: "DEPARTMENT" | "OFFICER";
      designation?: string;
    }
  ) =>
    apiFetch<DepartmentStaffItem>(
      `/departments/${encodeURIComponent(departmentId)}/staff/${encodeURIComponent(userId)}`,
      { method: "PATCH", body: JSON.stringify(body) }
    ),
  markNotificationRead: (id: string) =>
    apiFetch<NotificationItem>(`/notifications/${id}/read`, { method: "PATCH" }),
  getAnalytics: () => apiFetch<AnalyticsOverviewResponse>("/analytics/overview"),
  listAuditLogs: () => apiFetch<AuditLogItem[]>("/audit-logs"),
};
