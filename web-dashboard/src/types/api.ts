export type Role = "CITIZEN" | "DEPARTMENT" | "OFFICER" | "ADMIN";
export type AccountStatus = "PENDING" | "APPROVED" | "REJECTED";
export type LanguageCode = "en" | "hi" | "mr" | "unknown";
export type ResponseStyle = "en" | "hi" | "mr" | "hinglish" | "marathi_roman";
export type DraftStage =
  | "COLLECTING"
  | "CLARIFYING"
  | "READY_FOR_REVIEW"
  | "CONFIRMED"
  | "CANCELLED"
  | "TRACKING"
  | "OUT_OF_SCOPE";
export type PriorityLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type IntentScope =
  | "NEW_GRIEVANCE"
  | "CLARIFY_GRIEVANCE"
  | "TRACK_GRIEVANCE"
  | "CANCEL_GRIEVANCE"
  | "OUT_OF_SCOPE";

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  department_id: string | null;
  department_ids?: string[];
  preferred_language: string;
  account_status: AccountStatus;
  gender?: string | null;
}

export interface DepartmentOption {
  department_id: string;
  department_name: string;
}

export interface OfficialAccountItem {
  id: string;
  email: string;
  full_name: string;
  phone_number: string | null;
  designation?: string | null;
  employee_id?: string | null;
  role: "DEPARTMENT" | "OFFICER";
  department_id: string;
  department_name: string;
  department_ids?: string[];
  department_names?: string[];
  account_status: AccountStatus;
  created_at: string;
}

export interface OfficerRosterItem extends OfficialAccountItem {
  active_cases: number;
  resolved_cases: number;
}

export interface OfficialRegistrationResponse {
  message: string;
  user: UserProfile;
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string | null;
  token_type: string;
  user: UserProfile;
  pending_approval?: boolean;
  message?: string | null;
}

export interface GoogleAuthStartResponse {
  authorization_url: string;
}

export interface GoogleLinkStatusResponse {
  linked: boolean;
  email: string | null;
}

export interface PasswordResetResponse {
  message: string;
}

export interface CategoryPolicyRecord {
  category_id: string;
  category: string;
  subcategory: string;
  responsible_department_id: string;
  responsible_department: string;
  default_assignee: string;
  sla_days: number;
  sensitive: boolean;
  identity_hiding: boolean;
  default_priority: PriorityLevel;
  auto_resolution_allowed: boolean;
  policy_note: string;
}

export interface DepartmentRecord {
  department_id: string;
  department_name: string;
  service_scope: string;
  jurisdiction_type: string;
  jurisdiction_talukas: string[];
  contact_email_demo: string;
  mock_webhook_id: string;
  is_real_contact: boolean;
}

export interface AttachmentItem {
  id: string;
  filename: string;
  content_type: string;
  file_size_bytes: number;
  url: string;
  created_at: string;
}

export interface ChatMessageItem {
  role: "citizen" | "assistant";
  text: string;
  timestamp?: string | null;
}

export interface ExtractedIssueItem {
  category_id: string;
  category_name: string;
  subcategory: string;
  issue_subtype?: string | null;
  description: string;
  location?: string | null;
  duration_text?: string | null;
  missing_fields?: string[];
  ready?: boolean;
}

export interface IntakeExtraction {
  intent_scope: IntentScope;
  draft_stage?: DraftStage;
  detected_language: LanguageCode;
  response_style?: ResponseStyle;
  original_text: string;
  normalized_text_en: string;
  ai_summary: string;
  problem_understanding_summary?: string;
  suggested_category_id: string;
  suggested_category_name: string;
  suggested_subcategory: string;
  issue_subtype?: string | null;
  broad_location_taluka: string | null;
  broad_location_locality: string | null;
  citizen_provided_location?: string | null;
  duration_text?: string | null;
  affected_scope?: string | null;
  nearby_landmark?: string | null;
  evidence_status?: "not_checked" | "attached" | "unavailable";
  urgency: PriorityLevel;
  sentiment: "CALM" | "CONCERNED" | "URGENT" | "DISTRESSED";
  confidence: number;
  missing_fields: string[];
  needs_essential_clarification?: boolean;
  clarifying_question?: string | null;
  correction_detected?: boolean;
  contradiction_needs_clarification?: boolean;
  additional_issues?: string[];
  additional_issue_records?: ExtractedIssueItem[];
  safety_advisory?: string | null;
  unmatched_category_flag?: boolean;
  confirmation_prompt_localized: string;
  assistant_reply_localized: string;
  ready_to_submit: boolean;
  tracking_code_mentioned?: string | null;
  used_fallback: boolean;
}

export interface IntakeDraftResponse {
  draft_id: string | null;
  model_used: string;
  extraction: IntakeExtraction;
  conversation_history: ChatMessageItem[];
  turn_number: number;
  attachments: AttachmentItem[];
  tracking_preview?: PublicTrackResponse | null;
  submitted_grievance?: {
    grievance: GrievanceSummaryItem;
    triage_status: string;
    follow_up_draft_id?: string | null;
    additional_grievances?: GrievanceSummaryItem[];
    langfuse_trace_url: string | null;
  } | null;
  langfuse_trace_id: string | null;
  langfuse_trace_url: string | null;
}

export interface GrievanceSummaryItem {
  id: string;
  tracking_code: string;
  category_id: string;
  department_id: string;
  assigned_to_label: string | null;
  broad_location_taluka: string;
  broad_location_locality: string;
  status: string;
  priority: string;
  sla_days: number;
  due_at: string;
  sensitive: boolean;
  identity_hiding: boolean;
  ai_confidence: number | null;
  ai_summary: string | null;
  sentiment: string | null;
  policy_gate_reason: string | null;
  citizen_display_name: string;
  data_origin: string;
  created_at: string;
}

export interface SimilarCaseMatch {
  grievance_id: string;
  tracking_code: string;
  category_id: string;
  broad_location_taluka: string;
  broad_location_locality: string;
  status: string;
  resolution_text: string | null;
  resolution_actor: string;
  citizen_feedback: string;
  similarity_score: number;
  submission_date: string;
}

export interface DuplicateCandidate {
  grievance_id: string;
  tracking_code: string;
  broad_location_taluka: string;
  broad_location_locality: string;
  similarity_score: number;
  days_apart: number;
  rationale: string;
}

export interface HumanApprovalItem {
  id: string;
  grievance_id: string;
  tracking_code: string;
  department_id: string;
  category_id: string;
  ai_summary: string | null;
  sensitive: boolean;
  identity_hiding: boolean;
  thread_id: string;
  reason_code: string;
  gate_payload: Record<string, unknown>;
  status: string;
  reviewer_notes: string | null;
  created_at: string;
}

export interface WorkOrderItem {
  id: string;
  department_id: string;
  mock_webhook_id: string;
  idempotency_key: string;
  dispatch_status: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface StatusHistoryItem {
  id: string;
  old_status: string | null;
  new_status: string;
  changed_by_actor: string;
  notes: string | null;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  grievance_id: string | null;
  actor: string;
  model_name: string | null;
  confidence: number | null;
  action_type: string;
  policy_rule: string | null;
  affected_record: string;
  reasoning_summary: string;
  langfuse_trace_id: string | null;
  langfuse_trace_url: string | null;
  created_at: string;
}

export interface GrievanceDetailResponse {
  grievance: GrievanceSummaryItem;
  complaint_text: string;
  normalized_text_en: string | null;
  detected_language: string;
  resolution_text: string | null;
  resolution_actor: string;
  citizen_feedback: string;
  ai_auto_closed: boolean;
  submission_date: string;
  resolution_date: string | null;
  langfuse_trace_url: string | null;
  similar_cases: SimilarCaseMatch[];
  duplicate_candidates: DuplicateCandidate[];
  pending_approval: HumanApprovalItem | null;
  work_orders: WorkOrderItem[];
  attachments: AttachmentItem[];
  status_history: StatusHistoryItem[];
  audit_logs: AuditLogItem[];
}

export interface PublicTrackResponse {
  tracking_code: string;
  status: string;
  priority: string;
  department_id: string;
  broad_location_taluka: string;
  sla_days: number;
  due_at: string;
  identity_protected: boolean;
  status_history: StatusHistoryItem[];
}

export interface SLAAlertItem {
  id: string;
  grievance_id: string;
  tracking_code: string;
  department_id: string;
  broad_location_taluka: string;
  alert_type: string;
  risk_score: number;
  recommended_action: string;
  acknowledged_by: string | null;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  grievance_id: string;
  recipient_role: string;
  channel: string;
  language: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export interface AnalyticsOverviewResponse {
  total_grievances: number;
  live_grievances: number;
  open_grievances: number;
  pending_hitl_approvals: number;
  sensitive_cases_total: number;
  sla_alerts_active: number;
  ai_auto_routed_count: number;
  department_workload: {
    department_id: string;
    department_name: string;
    open_count: number;
    sensitive_count: number;
    sla_breached_count: number;
  }[];
  taluka_hotspots: {
    taluka: string;
    total_count: number;
    open_count: number;
  }[];
}

export interface DepartmentHeadInfo {
  id: string;
  full_name: string;
  email: string;
  phone_number?: string | null;
  designation?: string | null;
  employee_id?: string | null;
  account_status: string;
}

export interface DepartmentStaffItem {
  id: string;
  full_name: string;
  email: string;
  phone_number?: string | null;
  role: string;
  designation?: string | null;
  employee_id?: string | null;
  account_status: string;
  active_cases: number;
  resolved_cases: number;
  overdue_cases: number;
  created_at: string;
}

export interface TalukaWorkloadItem {
  taluka: string;
  total: number;
  active: number;
  pending_review: number;
  in_progress: number;
  resolved: number;
  overdue: number;
  critical: number;
}

export interface MonthlyTrendItem {
  month: string;
  assigned: number;
  resolved: number;
}

export interface DepartmentManagementSummary {
  department_id: string;
  department_name: string;
  service_scope: string;
  jurisdiction_type: string;
  jurisdiction_talukas: string[];
  contact_email_demo: string;
  contact_channel: string;
  notes?: string | null;
  operational_status: "ACTIVE" | "ATTENTION" | "CRITICAL";
  department_head: DepartmentHeadInfo | null;
  total_staff: number;
  approved_officers: number;
  pending_staff_requests: number;
  total_cases: number;
  active_cases: number;
  pending_review_cases: number;
  in_progress_cases: number;
  resolved_cases: number;
  overdue_cases: number;
  critical_cases: number;
  resolution_rate: number;
  sla_compliance_rate: number;
  avg_resolution_hours: number | null;
  taluka_workload: TalukaWorkloadItem[];
}

export interface DepartmentManagementDetail extends DepartmentManagementSummary {
  staff: DepartmentStaffItem[];
  monthly_trends: MonthlyTrendItem[];
  categories: CategoryPolicyRecord[];
}
