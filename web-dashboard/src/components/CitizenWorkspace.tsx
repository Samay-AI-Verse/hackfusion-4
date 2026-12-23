"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Bell,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Droplets,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  HeartPulse,
  ImagePlus,
  LayoutDashboard,
  Link2,
  Loader2,
  LogOut,
  MapPin,
  Maximize2,
  Menu,
  MessageSquarePlus,
  Mic,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { PolicyGateBadge, PriorityBadge, StatusBadge } from "@/components/Badges";
import { NANDED_TALUKAS } from "@/lib/i18n";
import type {
  AttachmentItem,
  GrievanceSummaryItem,
  IntakeDraftResponse,
  PublicTrackResponse,
} from "@/types/api";

type WorkspaceView = "home" | "chat" | "records" | "detail" | "notifications";
type UILangPref = "auto" | "mr" | "hi" | "en";

interface ChatMessage {
  id: string;
  sender: "assistant" | "citizen";
  text: string;
  isGuardrail?: boolean;
  trackingPreview?: PublicTrackResponse | null;
}

const WELCOME_MESSAGES: Record<UILangPref, string> = {
  auto: "Hello / नमस्कार / नमस्ते! Tell me about your civic issue in Marathi, Hindi, Hinglish, or English — by text, voice, or photo. I'll structure all details on the right.",
  mr: "नमस्कार! तुमची नागरी तक्रार मराठीमध्ये टाइप करा, बोला किंवा फोटो जोडा. सर्व तपशील उजव्या बाजूला आपोआप तयार होतील.",
  hi: "नमस्ते! अपनी नागरिक शिकायत हिंदी में लिखें, बोलें या फ़ोटो जोड़ें। सभी विवरण दाईं ओर अपने आप तैयार होंगे।",
  en: "Hello! Describe your civic issue by typing, recording voice, or attaching a photo. I'll structure your complaint details on the right.",
};

const QUICK_PROMPTS = [
  {
    id: "water",
    label: "Water supply issue",
    icon: Droplets,
    prompt: "In our area there is a water supply problem for the past 4 days. Please help register this complaint.",
  },
  {
    id: "road",
    label: "Road & pothole damage",
    icon: AlertTriangle,
    prompt: "भोकर बस स्टँडसमोर रस्त्यावर मोठे खड्डे पडले आहेत, कृपया दुरुस्ती करा.",
  },
  {
    id: "safety",
    label: "Confidential safety report",
    icon: ShieldCheck,
    prompt: "I want to report a sensitive safety issue and keep my identity confidential.",
  },
];

const ONBOARDING_LANGUAGES: {
  code: "mr" | "en" | "hi";
  glyph: string;
  nativeLabel: string;
  englishLabel: string;
}[] = [
  { code: "mr", glyph: "म", nativeLabel: "मराठी", englishLabel: "Marathi" },
  { code: "en", glyph: "En", nativeLabel: "English", englishLabel: "English" },
  { code: "hi", glyph: "अ", nativeLabel: "हिन्दी", englishLabel: "Hindi" },
];

const MISSING_FIELD_LABELS: Record<string, string> = {
  detailed_description: "More details about the issue",
  broad_location_taluka: "Taluka or area name",
  broad_location_locality: "Locality or landmark",
  category: "Issue category",
  duration: "How long it has lasted",
  duration_text: "How long it has lasted",
  issue_subtype: "Exact issue type",
  affected_scope: "Who is affected",
};

function formatMissingField(key: string): string {
  return MISSING_FIELD_LABELS[key] || key.replace(/_/g, " ");
}

function getCategoryIcon(label: string) {
  const lower = label.toLowerCase();
  if (/water|pani|supply|pipeline|leak/.test(lower)) return Droplets;
  if (/road|pothole|bridge|street|rasta|drain/.test(lower)) return AlertTriangle;
  if (/electric|power|light|transformer/.test(lower)) return Zap;
  if (/women|safety|harass|police|threat|child|crime/.test(lower)) return ShieldAlert;
  if (/health|hospital|clinic|medical|sanit/.test(lower)) return HeartPulse;
  if (/garbage|waste|clean/.test(lower)) return Trash2;
  return Folder;
}

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "C"
  );
}

function formatShortDate(date: Date): string {
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function formatDateGroupLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown date";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((today - target) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return formatShortDate(d);
}

function formatTimeOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${formatShortDate(d)} · ${formatTimeOnly(iso)}`;
}

function ComplaintDonut({
  total,
  active,
  review,
  resolved,
}: {
  total: number;
  active: number;
  review: number;
  resolved: number;
}) {
  const size = 140;
  const cx = size / 2;
  const cy = size / 2;
  const r = 58;

  const slices = [
    { key: "resolved", value: resolved, color: "#16a34a" },
    { key: "review", value: review, color: "#44403c" },
    { key: "active", value: active, color: "#cf6d39" },
  ].filter((s) => s.value > 0);

  const safeTotal = total > 0 ? total : 1;
  const polar = (angleDeg: number) => {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  let cursor = 0;
  const paths = slices.map((s) => {
    const sweep = (s.value / safeTotal) * 360;
    const start = cursor;
    const end = cursor + sweep;
    cursor = end;
    if (sweep >= 359.99) {
      return (
        <circle key={s.key} cx={cx} cy={cy} r={r} fill={s.color} />
      );
    }
    const p1 = polar(start);
    const p2 = polar(end);
    const largeArc = sweep > 180 ? 1 : 0;
    const d = `M ${cx} ${cy} L ${p1.x} ${p1.y} A ${r} ${r} 0 ${largeArc} 1 ${p2.x} ${p2.y} Z`;
    return (
      <path
        key={s.key}
        d={d}
        fill={s.color}
        stroke="#faf8f4"
        strokeWidth={2.5}
        strokeLinejoin="round"
        className="transition-all duration-500"
      />
    );
  });

  const resolvedPct = total > 0 ? Math.round((resolved / total) * 100) : 0;

  return (
    <div className="relative flex h-[140px] w-[140px] shrink-0 items-center justify-center">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        {total === 0 ? (
          <circle cx={cx} cy={cy} r={r} fill="#e6dfd4" />
        ) : (
          paths
        )}
        <circle cx={cx} cy={cy} r={24} fill="#faf8f4" />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="font-mono text-sm font-bold text-[#161614]">
          {total > 0 ? `${resolvedPct}%` : "0"}
        </span>
        <span className="mt-0.5 text-[9px] font-medium uppercase tracking-wide text-[#78716c]">
          done
        </span>
      </div>
    </div>
  );
}

function ChatMessageSkeleton() {
  return (
    <div className="flex items-start gap-3">
      <div className="w-full max-w-[440px] space-y-2.5 rounded-[14px] border border-[#e3ddd2] bg-[#faf8f4] px-4 py-3.5">
        <div className="h-2.5 w-[86%] animate-pulse rounded-full bg-[#e4ddd1]" />
        <div className="h-2.5 w-[68%] animate-pulse rounded-full bg-[#ebe5da]" />
        <div className="h-2.5 w-[44%] animate-pulse rounded-full bg-[#f0ebe2]" />
      </div>
    </div>
  );
}

function DetailsPanelSkeleton() {
  return (
    <div className="space-y-4 px-5 py-5">
      <div className="space-y-2">
        <div className="h-2.5 w-16 animate-pulse rounded-full bg-[#e4ddd1]" />
        <div className="h-4 w-40 animate-pulse rounded-full bg-[#dcd4c7]" />
      </div>
      <div className="space-y-2">
        <div className="h-2.5 w-20 animate-pulse rounded-full bg-[#e4ddd1]" />
        <div className="h-3 w-full animate-pulse rounded-full bg-[#e6dfd4]" />
        <div className="h-3 w-4/5 animate-pulse rounded-full bg-[#ece6dc]" />
      </div>
      <div className="space-y-2">
        <div className="h-2.5 w-14 animate-pulse rounded-full bg-[#e4ddd1]" />
        <div className="h-4 w-28 animate-pulse rounded-full bg-[#e4ddd1]" />
      </div>
    </div>
  );
}

export function CitizenWorkspace({ initialGrievanceId }: { initialGrievanceId?: string } = {}) {
  const { user, loading: authLoading, logout } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();

  // Layout state
  const [view, setView] = useState<WorkspaceView>(initialGrievanceId ? "detail" : "home");
  const [selectedGrievanceId, setSelectedGrievanceId] = useState<string | null>(
    initialGrievanceId || null
  );
  const [justSubmittedTickets, setJustSubmittedTickets] = useState<GrievanceSummaryItem[]>([]);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  // First-time language onboarding modal (ONLY shown once per user!)
  const [showLangOnboarding, setShowLangOnboarding] = useState(false);
  const [selectedOnboardingLang, setSelectedOnboardingLang] = useState<"mr" | "en" | "hi">("mr");
  const [officialRequestOpen, setOfficialRequestOpen] = useState(false);
  const [officialRequestRole, setOfficialRequestRole] = useState<"DEPARTMENT" | "OFFICER">("OFFICER");
  const [officialRequestDepartmentId, setOfficialRequestDepartmentId] = useState("");
  const [officialRequestDesignation, setOfficialRequestDesignation] = useState("");
  const [officialRequestEmployeeId, setOfficialRequestEmployeeId] = useState("");
  const [googleLinkNotice, setGoogleLinkNotice] = useState<string | null>(null);

  // Queries
  const grievancesQ = useQuery({
    queryKey: ["my-grievances"],
    queryFn: api.myGrievances,
    enabled: Boolean(user),
  });
  const notifsQ = useQuery({
    queryKey: ["my-notifications"],
    queryFn: api.listNotifications,
    enabled: Boolean(user),
  });
  const categoriesQ = useQuery({
    queryKey: ["categories"],
    queryFn: api.listCategories,
    enabled: Boolean(user),
  });
  const detailQ = useQuery({
    queryKey: ["grievance-detail", selectedGrievanceId],
    queryFn: () => api.getGrievance(selectedGrievanceId || ""),
    enabled: Boolean(user && selectedGrievanceId && view === "detail"),
  });
  const registrationDepartmentsQ = useQuery({
    queryKey: ["registration-departments"],
    queryFn: api.registrationDepartments,
    enabled: officialRequestOpen,
  });
  const googleLinkStatusQ = useQuery({
    queryKey: ["google-link-status", user?.id],
    queryFn: api.googleLinkStatus,
    enabled: Boolean(user && user.role !== "ADMIN"),
  });

  const markReadMut = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-notifications"] }),
  });

  const feedbackMut = useMutation({
    mutationFn: (outcome: "CONFIRMED" | "DISPUTED") =>
      api.submitFeedback(selectedGrievanceId || "", { outcome, comment: feedbackComment }),
    onSuccess: () => {
      setFeedbackComment("");
      setFeedbackError(null);
      qc.invalidateQueries({ queryKey: ["grievance-detail", selectedGrievanceId] });
      qc.invalidateQueries({ queryKey: ["my-grievances"] });
    },
    onError: (err) => setFeedbackError(err instanceof Error ? err.message : "Action failed"),
  });
  const officialRequestMut = useMutation({
    mutationFn: () =>
      api.requestOfficialUpgrade({
        role: officialRequestRole,
        department_id: officialRequestDepartmentId,
        designation: officialRequestDesignation.trim() || undefined,
        employee_id: officialRequestEmployeeId.trim() || undefined,
      }),
    onSuccess: () => {
      setOfficialRequestOpen(false);
      logout();
      router.replace("/login?status=official-pending");
    },
  });
  const googleLinkMut = useMutation({
    mutationFn: api.startGoogleLink,
    onSuccess: (result) => {
      window.sessionStorage.setItem(
        "samadhan_google_link_return",
        `${window.location.pathname}${window.location.search}`
      );
      window.location.assign(result.authorization_url);
    },
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [trackModalOpen, setTrackModalOpen] = useState(false);

  // Records filter & sort state
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");

  // Track modal state
  const [trackInput, setTrackInput] = useState("");
  const [trackResult, setTrackResult] = useState<PublicTrackResponse | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);

  // Chat & Intake draft state
  const [uiLang, setUiLang] = useState<UILangPref>("auto");
  const [complaintText, setComplaintText] = useState("");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [recording, setRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [draft, setDraft] = useState<IntakeDraftResponse | null>(null);
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState<string>("Waiting to start");
  const [createdDateLabel, setCreatedDateLabel] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "welcome", sender: "assistant", text: WELCOME_MESSAGES.auto },
  ]);

  // Editable draft fields
  const [isEditingDraft, setIsEditingDraft] = useState(false);
  const [confirmedCatId, setConfirmedCatId] = useState("");
  const [confirmedTaluka, setConfirmedTaluka] = useState("");
  const [confirmedLocality, setConfirmedLocality] = useState("");
  const [confirmedDuration, setConfirmedDuration] = useState("");
  const [confirmedAffectedScope, setConfirmedAffectedScope] = useState("");
  const [confirmedDesc, setConfirmedDesc] = useState("");

  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  useEffect(() => {
    const savedNotice = window.sessionStorage.getItem("samadhan_google_link_notice");
    if (savedNotice) {
      setGoogleLinkNotice(savedNotice);
      window.sessionStorage.removeItem("samadhan_google_link_notice");
    }
  }, []);

  const getCraftedDescription = (ext: IntakeDraftResponse["extraction"]) =>
    (ext.problem_understanding_summary || ext.ai_summary || ext.normalized_text_en || ext.original_text).trim();

  // Check first-time language onboarding for this specific user
  useEffect(() => {
    if (!user || typeof window === "undefined") return;
    // Language is fully automatic (follows citizen's actual message language & script)
    setUiLang("auto");
    setShowLangOnboarding(false);
    setMessages((prev) =>
      prev.length === 1 && prev[0].id === "welcome"
        ? [{ id: "welcome", sender: "assistant", text: WELCOME_MESSAGES.auto }]
        : prev
    );
  }, [user]);

  const handleConfirmOnboardingLang = () => {
    if (!user || typeof window === "undefined") return;
    const storageKey = `samadhan_lang_onboarded_${user.id}`;
    window.localStorage.setItem(storageKey, selectedOnboardingLang);
    setUiLang(selectedOnboardingLang);
    setMessages([
      { id: "welcome", sender: "assistant", text: WELCOME_MESSAGES[selectedOnboardingLang] },
    ]);
    setShowLangOnboarding(false);
  };

  useEffect(() => {
    if (view === "chat") {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, view, chatLoading]);

  const applyDraftState = (res: IntakeDraftResponse) => {
    setDraft(res);
    setConfirmedCatId(res.extraction.suggested_category_id);
    setConfirmedTaluka(
      res.extraction.broad_location_taluka && res.extraction.broad_location_taluka !== "Unspecified"
        ? res.extraction.broad_location_taluka
        : ""
    );
    setConfirmedLocality(res.extraction.broad_location_locality || "");
    setConfirmedDuration(res.extraction.duration_text || "");
    setConfirmedAffectedScope(res.extraction.affected_scope || "");
    setConfirmedDesc(getCraftedDescription(res.extraction));
    if (res.attachments && res.attachments.length > 0) {
      setAttachments(res.attachments);
    }
    if (!createdDateLabel) {
      setCreatedDateLabel(formatShortDate(new Date()));
    }
    setLastUpdatedLabel("Just now");
    setIsEditingDraft(false);
  };

  const resetChat = (nextLang: UILangPref = uiLang) => {
    setDraft(null);
    setAttachments([]);
    setPendingPhoto(null);
    setAudioBlob(null);
    setComplaintText("");
    setChatError(null);
    setIsEditingDraft(false);
    setCreatedDateLabel("");
    setLastUpdatedLabel("Waiting to start");
    setMobileDetailsOpen(false);
    setMessages([{ id: "welcome", sender: "assistant", text: WELCOME_MESSAGES[nextLang] }]);
  };

  const handleDiscardDraft = async (targetDraftId: string) => {
    setChatError(null);
    setChatLoading(true);
    try {
      await api.cancelDraft(targetDraftId);
      resetChat();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Failed to discard draft.");
    } finally {
      setChatLoading(false);
    }
  };

  const toggleRecording = async () => {
    setMicError(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicError("Voice recording is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        stream.getTracks().forEach((t) => t.stop());
        setAudioBlob(blob);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setMicError("Microphone access denied.");
    }
  };

  const handlePhotoPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setChatError("Photo must be 5 MB or smaller.");
      return;
    }
    setChatError(null);
    if (draft?.draft_id) {
      setChatLoading(true);
      try {
        const fd = new FormData();
        fd.append("draft_id", draft.draft_id);
        fd.append("file", file);
        const uploaded = await api.uploadAttachment(fd);
        setAttachments((prev) => [...prev, uploaded]);
        setLastUpdatedLabel("Just now");
      } catch (err) {
        setChatError(err instanceof Error ? err.message : "Failed to upload photo.");
      } finally {
        setChatLoading(false);
      }
    } else {
      setPendingPhoto(file);
    }
  };

  const sendPromptMessage = async (overrideText?: string) => {
    const textToSend = (overrideText ?? complaintText).trim();
    if (!textToSend && !audioBlob && !pendingPhoto) return;

    setChatError(null);
    setView("chat");
    setChatLoading(true);

    const userMsgText =
      textToSend ||
      (audioBlob
        ? "Voice grievance recording attached"
        : `Photo evidence attached (${pendingPhoto?.name || "image"})`);

    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: "citizen", text: userMsgText },
    ]);
    if (!overrideText) {
      setComplaintText("");
    }

    try {
      const fd = new FormData();
      if (textToSend) fd.append("text", textToSend);
      fd.append("language_mode", "auto");
      if (draft?.draft_id) fd.append("draft_id", draft.draft_id);
      if (audioBlob) fd.append("audio_file", audioBlob, "complaint.webm");
      if (pendingPhoto) fd.append("image_file", pendingPhoto, pendingPhoto.name);

      const res = await api.createIntakeDraft(fd);
      const isOffTopic = res.extraction.intent_scope === "OUT_OF_SCOPE";
      const isTrack = res.extraction.intent_scope === "TRACK_GRIEVANCE";
      const isCancelled = res.extraction.intent_scope === "CANCEL_GRIEVANCE";

      if (res.submitted_grievance) {
        qc.invalidateQueries({ queryKey: ["my-grievances"] });
        qc.invalidateQueries({ queryKey: ["my-notifications"] });
        setJustSubmittedTickets([
          res.submitted_grievance.grievance,
          ...(res.submitted_grievance.additional_grievances || []),
        ]);
        setSelectedGrievanceId(res.submitted_grievance.grievance.id);
        setView("detail");
        return;
      }

      setPendingPhoto(null);
      setAudioBlob(null);

      if (isCancelled) {
        setDraft(null);
        setAttachments([]);
        setConfirmedCatId("");
        setConfirmedTaluka("");
        setConfirmedLocality("");
        setConfirmedDuration("");
        setConfirmedAffectedScope("");
        setConfirmedDesc("");
        setLastUpdatedLabel("Draft cancelled");
      } else if (!isOffTopic && !isTrack && res.draft_id) {
        applyDraftState(res);
      }

      const replyText =
        res.extraction.assistant_reply_localized || res.extraction.confirmation_prompt_localized;

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: "assistant",
          text: replyText,
          isGuardrail: isOffTopic,
          trackingPreview: res.tracking_preview,
        },
      ]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Failed to analyze your message.");
    } finally {
      setChatLoading(false);
    }
  };

  const handleComposerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPromptMessage();
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!chatLoading && (complaintText.trim() || audioBlob || pendingPhoto)) {
        void sendPromptMessage();
      }
    }
  };

  const handleConfirmSubmit = async () => {
    if (!draft?.draft_id) return;
    setChatError(null);
    setChatLoading(true);
    try {
      const idempotencyKey =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? `web-${crypto.randomUUID()}`
          : `web-${Date.now()}`;
      const descParts = [confirmedDesc.trim()];
      if (confirmedDuration.trim() && !confirmedDesc.toLowerCase().includes(confirmedDuration.trim().toLowerCase())) {
        descParts.push(`Duration: ${confirmedDuration.trim()}`);
      }
      if (confirmedAffectedScope.trim() && !confirmedDesc.toLowerCase().includes(confirmedAffectedScope.trim().toLowerCase())) {
        descParts.push(`Affected: ${confirmedAffectedScope.trim()}`);
      }
      const res = await api.submitGrievance({
        draft_id: draft.draft_id,
        idempotency_key: idempotencyKey,
        confirmed_category_id: confirmedCatId || undefined,
        confirmed_taluka: confirmedTaluka || undefined,
        confirmed_locality: confirmedLocality || undefined,
        confirmed_description: descParts.filter(Boolean).join(" | ") || undefined,
        submit_additional_issues: true,
      });
      qc.invalidateQueries({ queryKey: ["my-grievances"] });
      qc.invalidateQueries({ queryKey: ["my-notifications"] });
      const createdExtra = res.additional_grievances || [];
      const allCreated = [res.grievance, ...createdExtra];
      setJustSubmittedTickets(allCreated);
      setDetailsExpanded(false);
      resetChat();
      setSelectedGrievanceId(res.grievance.id);
      setFeedbackComment("");
      setFeedbackError(null);
      setView("detail");
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Submission failed. Please try again.");
    } finally {
      setChatLoading(false);
    }
  };

  const handleTrackLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = trackInput.trim();
    if (!code) return;
    setTrackError(null);
    setTrackResult(null);
    setTrackingLoading(true);
    try {
      const res = await api.trackPublic(code);
      setTrackResult(res);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : "Ticket not found.");
    } finally {
      setTrackingLoading(false);
    }
  };

  // Derived data
  const grievances = grievancesQ.data || [];
  const notifications = notifsQ.data || [];
  const unreadNotifs = notifications.filter((n) => !n.is_read).length;

  const stats = useMemo(() => {
    const total = grievances.length;
    const resolved = grievances.filter((g) => g.status === "Resolved" || g.status === "Closed").length;
    const review = grievances.filter((g) => g.status === "Pending Human Review").length;
    const active = Math.max(0, total - resolved - review);
    return { total, active, review, resolved };
  }, [grievances]);

  const filteredGrievances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = grievances.filter((g) => {
      if (statusFilter !== "ALL" && g.status !== statusFilter) return false;
      if (!q) return true;
      return (
        g.tracking_code.toLowerCase().includes(q) ||
        (g.ai_summary || "").toLowerCase().includes(q) ||
        g.broad_location_taluka.toLowerCase().includes(q) ||
        g.department_id.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const ta = new Date(a.created_at).getTime() || 0;
      const tb = new Date(b.created_at).getTime() || 0;
      return sortOrder === "newest" ? tb - ta : ta - tb;
    });
  }, [grievances, searchQuery, statusFilter, sortOrder]);

  const groupedGrievances = useMemo(() => {
    const groups: { label: string; items: GrievanceSummaryItem[] }[] = [];
    for (const g of filteredGrievances) {
      const label = formatDateGroupLabel(g.created_at);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(g);
      } else {
        groups.push({ label, items: [g] });
      }
    }
    return groups;
  }, [filteredGrievances]);

  const openComplaintDetail = (id: string, fromSubmitted?: GrievanceSummaryItem[]) => {
    setSelectedGrievanceId(id);
    setJustSubmittedTickets(fromSubmitted || []);
    setFeedbackComment("");
    setFeedbackError(null);
    setView("detail");
  };

  // Auth guards
  if (authLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#121210] text-sm text-[#9a968e]">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#121210] p-4">
        <div className="w-full max-w-md rounded-[16px] bg-[#f3efe8] p-6 text-center shadow-xl">
          <h2 className="text-lg font-bold text-[#161614]">Sign in required</h2>
          <p className="mt-1 text-sm text-[#57534e]">
            Please sign in with your SamadhanSetu account to continue.
          </p>
          <Link
            href="/login"
            className="mt-4 inline-block rounded-[10px] bg-[#cf6d39] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#b95c2b]"
          >
            Go to Login
          </Link>
        </div>
      </div>
    );
  }

  const firstName = user.full_name.split(/\s+/)[0] || "Citizen";
  const selectedCategory = categoriesQ.data?.find((c) => c.category_id === confirmedCatId);
  const draftReady = Boolean(
    draft?.draft_id &&
      (draft.extraction.ready_to_submit || draft.extraction.draft_stage === "READY_FOR_REVIEW")
  );
  const hasRealCategory = Boolean(
    draft?.draft_id &&
      !(
        draft.extraction.confidence <= 0.6 &&
        draft.extraction.missing_fields.includes("detailed_description") &&
        (!draft.extraction.broad_location_taluka || draft.extraction.broad_location_taluka === "Unspecified")
      )
  );
  const categoryTitle = hasRealCategory
    ? `${selectedCategory?.category || draft?.extraction.suggested_category_name || "Complaint"}`
    : "New complaint";
  const rawSubtype = draft?.extraction.issue_subtype?.trim();
  const formattedSubtype = rawSubtype
    ? rawSubtype.replace(/_/g, " ").replace(/^\w/, (ch) => ch.toUpperCase())
    : "";
  const subcategoryTitle = hasRealCategory
    ? formattedSubtype || selectedCategory?.subcategory || draft?.extraction.suggested_subcategory || ""
    : "";
  const CategoryIcon = getCategoryIcon(hasRealCategory ? `${categoryTitle} ${subcategoryTitle}` : "");

  const navItems: {
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    active: boolean;
    badge?: number;
    onClick: () => void;
  }[] = [
    {
      id: "home",
      label: "Dashboard",
      icon: LayoutDashboard,
      active: view === "home",
      onClick: () => {
        setView("home");
        setMobileMenuOpen(false);
      },
    },
    {
      id: "chat",
      label: "New Complaint",
      icon: MessageSquarePlus,
      active: view === "chat",
      onClick: () => {
        setView("chat");
        setMobileMenuOpen(false);
      },
    },
    {
      id: "records",
      label: "My Complaints",
      icon: Folder,
      active: view === "records" || view === "detail",
      badge: grievances.length || undefined,
      onClick: () => {
        setJustSubmittedTickets([]);
        setView("records");
        setMobileMenuOpen(false);
      },
    },
    {
      id: "notifications",
      label: "Updates",
      icon: Bell,
      active: view === "notifications",
      badge: unreadNotifs || undefined,
      onClick: () => {
        setView("notifications");
        setMobileMenuOpen(false);
      },
    },
    {
      id: "track",
      label: "Track Ticket",
      icon: Search,
      active: false,
      onClick: () => {
        setTrackModalOpen(true);
        setTrackError(null);
        setMobileMenuOpen(false);
      },
    },
  ];

  // Right-side Warm Cream `Details` Panel (Exact SPACE Reference Aesthetic)
  const renderDetailsContent = (isMobileOverlay = false) => {
    const ext = draft?.extraction;
    const confidencePct = ext ? Math.round((ext.confidence || 0) * 100) : 0;

    return (
      <div className="flex h-full flex-col bg-[#f3efe8]">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#dfd9ce] px-5">
          <h2 className="text-[15px] font-semibold tracking-tight text-[#161614]">Details</h2>
          <div className="flex items-center gap-1.5">
            {draft?.draft_id && (
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => {
                  if (isMobileOverlay) setMobileDetailsOpen(false);
                  setDetailsExpanded(true);
                }}
                title="Expand full view"
                aria-label="Expand details"
                className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] transition-colors hover:border-[#cf6d39]/50 hover:text-[#cf6d39]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => (isMobileOverlay ? setMobileDetailsOpen(false) : setDetailsOpen(false))}
              title="Collapse details"
              className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] transition-colors hover:bg-[#e9e3d8] hover:text-[#161614]"
            >
              {isMobileOverlay ? (
                <X className="h-3.5 w-3.5" />
              ) : (
                <PanelRightClose className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="no-scrollbar flex-1 overflow-y-auto divide-y divide-[#dfd9ce]">
          {chatLoading && !draft ? (
            <DetailsPanelSkeleton />
          ) : !draft?.draft_id ? (
            <div className="space-y-4 px-5 py-5">
              <div>
                <p className="font-mono text-[11px] text-[#78716c]">Complaint</p>
                <p className="mt-1 flex items-center gap-2 text-sm font-medium text-[#161614]">
                  <FolderOpen className="h-4 w-4 text-[#cf6d39]" />
                  New grievance
                </p>
              </div>
              <div>
                <p className="font-mono text-[11px] text-[#78716c]">Description</p>
                <p className="mt-1 font-mono text-xs leading-relaxed text-[#44403c]">
                  Describe your issue in the chat using text, voice, or a photo. Category,
                  location, summary, and urgency appear here automatically.
                </p>
              </div>
              <div>
                <p className="font-mono text-[11px] text-[#78716c]">Status</p>
                <p className="mt-1 inline-flex items-center gap-2 text-xs font-medium text-[#44403c]">
                  <span className="h-2 w-2 rounded-full bg-[#a8a29e]" />
                  Waiting to start
                </p>
              </div>
              <div>
                <p className="font-mono text-[11px] text-[#78716c]">Language</p>
                <p className="mt-1 text-xs font-medium text-[#161614]">
                  Auto-detect (MR / HI / Hinglish / EN)
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Section 1: Metadata */}
              <div className="space-y-3.5 px-5 py-4">
                <div>
                  <p className="font-mono text-[11px] text-[#78716c]">Category</p>
                  <div className="mt-1 flex items-start gap-2 text-sm font-semibold text-[#161614]">
                    <CategoryIcon className="mt-0.5 h-4 w-4 shrink-0 text-[#cf6d39]" />
                    <div className="min-w-0 leading-snug">
                      <span className="block">
                        {hasRealCategory ? categoryTitle : "Identifying issue..."}
                      </span>
                      {subcategoryTitle && (
                        <span className="block text-xs font-normal text-[#57534e]">
                          {subcategoryTitle}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[11px] text-[#78716c]">Description</p>
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setIsEditingDraft((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#cf6d39] hover:underline"
                    >
                      <Pencil className="h-3 w-3" />
                      {isEditingDraft ? "Done" : "Edit"}
                    </button>
                  </div>

                  {!isEditingDraft ? (
                    <p className="mt-1 whitespace-pre-line font-mono text-[12px] leading-relaxed text-[#292524]">
                      {hasRealCategory
                        ? confirmedDesc
                        : "Tell me what civic problem you are facing and where it is located."}
                    </p>
                  ) : (
                    <div className="mt-2 space-y-2.5">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#57534e]">Category</label>
                        <select
                          suppressHydrationWarning
                          value={confirmedCatId}
                          onChange={(e) => setConfirmedCatId(e.target.value)}
                          className="w-full rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                        >
                          {categoriesQ.data?.map((c) => (
                            <option key={c.category_id} value={c.category_id}>
                              {c.category} — {c.subcategory}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#57534e]">Taluka</label>
                        <select
                          suppressHydrationWarning
                          value={confirmedTaluka}
                          onChange={(e) => setConfirmedTaluka(e.target.value)}
                          className="w-full rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                        >
                          <option value="">Select Taluka...</option>
                          {NANDED_TALUKAS.map((tal) => (
                            <option key={tal} value={tal}>
                              {tal}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#57534e]">
                          Locality / Landmark
                        </label>
                        <input
                          suppressHydrationWarning
                          value={confirmedLocality}
                          onChange={(e) => setConfirmedLocality(e.target.value)}
                          placeholder="Area, ward, or landmark"
                          className="w-full rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] text-[#57534e]">Duration</label>
                          <input
                            suppressHydrationWarning
                            value={confirmedDuration}
                            onChange={(e) => setConfirmedDuration(e.target.value)}
                            placeholder="e.g. 5 days"
                            className="w-full rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-[#57534e]">
                            Affected scope
                          </label>
                          <input
                            suppressHydrationWarning
                            value={confirmedAffectedScope}
                            onChange={(e) => setConfirmedAffectedScope(e.target.value)}
                            placeholder="e.g. 20 families"
                            className="w-full rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-[#57534e]">Summary</label>
                        <textarea
                          suppressHydrationWarning
                          rows={3}
                          value={confirmedDesc}
                          onChange={(e) => setConfirmedDesc(e.target.value)}
                          className="w-full rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] p-2 text-xs text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <p className="font-mono text-[11px] text-[#78716c]">Location</p>
                  <p className="mt-1 flex items-center gap-1.5 font-mono text-xs font-medium text-[#161614]">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#cf6d39]" />
                    {confirmedLocality && confirmedTaluka
                      ? `${confirmedLocality}, ${confirmedTaluka}`
                      : confirmedLocality ||
                        confirmedTaluka ||
                        ext?.citizen_provided_location ||
                        "Not specified yet"}
                  </p>
                </div>

                <div>
                  <p className="font-mono text-[11px] text-[#78716c]">Status</p>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#161614]">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          draftReady ? "bg-[#22c55e]" : "bg-[#cf6d39]"
                        }`}
                      />
                      {draftReady ? "Ready to submit" : "Collecting details"}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="font-mono text-[11px] text-[#78716c]">Urgency</p>
                    <div className="mt-1">
                      <PriorityBadge priority={ext?.urgency || "MEDIUM"} />
                    </div>
                  </div>
                  <div>
                    <p className="font-mono text-[11px] text-[#78716c]">Created</p>
                    <p className="mt-1.5 flex items-center gap-1 font-mono text-xs font-medium text-[#292524]">
                      <Calendar className="h-3 w-3 text-[#78716c]" />
                      {createdDateLabel || "Today"}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="font-mono text-[11px] text-[#78716c]">Last Update</p>
                  <p className="mt-1 font-mono text-xs font-medium text-[#292524]">
                    {lastUpdatedLabel}
                  </p>
                </div>
              </div>

              {/* Section 2: Safety / Missing Info */}
              {(ext?.safety_advisory ||
                (ext?.missing_fields && ext.missing_fields.length > 0)) && (
                <div className="space-y-3 px-5 py-4">
                  {ext?.safety_advisory && (
                    <div className="flex items-start gap-2 rounded-[10px] border border-rose-300/80 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      <span>{ext.safety_advisory}</span>
                    </div>
                  )}

                  {ext?.missing_fields && ext.missing_fields.length > 0 && (
                    <div>
                      <p className="font-mono text-[11px] text-[#78716c]">Needed next</p>
                      <ul className="mt-2 space-y-1.5">
                        {ext.missing_fields.map((field) => (
                          <li
                            key={field}
                            className="flex items-center gap-2 text-xs text-[#292524]"
                          >
                            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#cf6d39]" />
                            <span>{formatMissingField(field)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Section 2b: Additional Detected Independent Complaints */}
              {ext?.additional_issue_records && ext.additional_issue_records.length > 0 && (
                <div className="space-y-2 px-5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#cf6d39]">
                      Also Detected ({ext.additional_issue_records.length})
                    </p>
                    <span className="rounded-[6px] bg-[#cf6d39]/10 px-2 py-0.5 text-[10px] font-semibold text-[#c2410c]">
                      Separate ticket
                    </span>
                  </div>
                  {ext.additional_issue_records.map((sec, idx) => (
                    <div
                      key={`${sec.category_id}-${idx}`}
                      className="rounded-[10px] border border-[#e0d9cc] bg-[#faf8f4] px-3 py-2.5 text-xs"
                    >
                      <p className="font-semibold text-[#161614]">
                        {idx + 2}. {sec.category_name}
                        {sec.subcategory ? ` → ${sec.subcategory}` : ""}
                      </p>
                      <p className="mt-1 font-mono text-[11px] leading-relaxed text-[#44403c]">
                        {sec.description}
                      </p>
                      <p className="mt-1.5 flex items-center gap-1 text-[11px] text-[#78716c]">
                        <MapPin className="h-3 w-3 shrink-0 text-[#cf6d39]" />
                        <span>
                          {confirmedLocality && confirmedTaluka
                            ? `${confirmedLocality}, ${confirmedTaluka}`
                            : confirmedTaluka || sec.location || "Pending"}
                        </span>
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {/* Section 3: Evidence Attachments */}
              <div className="px-5 py-4">
                <p className="font-mono text-[11px] text-[#78716c]">
                  Evidence {attachments.length > 0 ? `(${attachments.length})` : ""}
                </p>
                {attachments.length > 0 ? (
                  <div className="mt-2">
                    <AttachmentGallery attachments={attachments} />
                  </div>
                ) : (
                  <p className="mt-1.5 text-xs text-[#78716c]">No evidence attached</p>
                )}
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={chatLoading}
                  onClick={() => photoInputRef.current?.click()}
                  className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#cf6d39] hover:text-[#b95c2b] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add photo
                </button>
              </div>
            </>
          )}
        </div>

        {/* Bottom Submit Actions */}
        {draft?.draft_id && draft?.submitted_grievance ? (
          <div className="shrink-0 space-y-2 border-t border-[#dfd9ce] bg-[#faf8f4] px-5 py-3.5">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
              Submitted (
              {1 + (draft.submitted_grievance.additional_grievances?.length || 0)})
            </p>
            <div className="space-y-1.5">
              {[
                draft.submitted_grievance.grievance,
                ...(draft.submitted_grievance.additional_grievances || []),
              ].map((g) => (
                <button
                  suppressHydrationWarning
                  key={g.id}
                  type="button"
                  onClick={() => openComplaintDetail(g.id)}
                  className="flex w-full items-center justify-between rounded-[10px] border border-[#d6cfc2] bg-white px-3 py-2 text-left text-xs transition hover:border-[#cf6d39]"
                >
                  <span className="font-mono font-semibold text-[#161614]">{g.tracking_code}</span>
                  <ExternalLink className="h-3.5 w-3.5 text-[#cf6d39]" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          draft?.draft_id && (
            <div className="shrink-0 space-y-2 border-t border-[#dfd9ce] bg-[#f3efe8] px-5 py-3.5">
              <button
                suppressHydrationWarning
                type="button"
                disabled={chatLoading || !hasRealCategory}
                onClick={handleConfirmSubmit}
                className={`flex w-full items-center justify-center gap-2 rounded-[10px] py-2.5 text-xs font-semibold text-white transition-all disabled:cursor-not-allowed disabled:bg-[#d6cfc2] disabled:text-[#78716c] ${
                  draftReady
                    ? "bg-[#15803d] hover:bg-[#166534]"
                    : "bg-[#23211e] hover:bg-[#3a3631]"
                }`}
              >
                {chatLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                {draftReady
                  ? ext?.additional_issue_records && ext.additional_issue_records.length > 0
                    ? `Confirm & Submit All (${1 + ext.additional_issue_records.length})`
                    : "Confirm & Submit"
                  : "Submit Draft"}
              </button>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                {draft.langfuse_trace_url ? (
                  <a
                    href={draft.langfuse_trace_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[#78716c] hover:text-[#cf6d39]"
                  >
                    AI trace <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span />
                )}
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={chatLoading}
                  onClick={() => draft.draft_id && handleDiscardDraft(draft.draft_id)}
                  className="font-medium text-[#78716c] hover:text-rose-600 disabled:opacity-50"
                >
                  Discard draft
                </button>
              </div>
            </div>
          )
        )}
      </div>
    );
  };

  // Composer bar — warm cream card matching exact SPACE reference!
  const renderComposer = (docked: boolean) => (
    <div
      className={
        docked
          ? "shrink-0 rounded-[16px] bg-[#f3efe8] px-4 py-3"
          : "mx-auto w-full max-w-2xl px-4 pb-6 pt-2 sm:px-6"
      }
    >
      {(pendingPhoto || audioBlob || micError) && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {audioBlob && (
            <span className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] px-2.5 py-1 text-xs font-medium text-[#292524]">
              <Mic className="h-3 w-3 text-[#cf6d39]" />
              Voice clip ({Math.max(1, Math.round(audioBlob.size / 1024))} KB)
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setAudioBlob(null)}
                className="ml-0.5 hover:text-[#161614]"
                aria-label="Remove audio"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {pendingPhoto && (
            <span className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#cf6d39]/30 bg-[#cf6d39]/10 px-2.5 py-1 text-xs font-medium text-[#c2410c]">
              <ImagePlus className="h-3 w-3" />
              <span className="max-w-[180px] truncate">{pendingPhoto.name}</span>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setPendingPhoto(null)}
                className="ml-0.5 hover:text-[#161614]"
                aria-label="Remove photo"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {micError && <span className="text-xs text-rose-600">{micError}</span>}
        </div>
      )}

      {/* Mode chips row (compact SPACE-style chips above input when docked) */}
      {docked && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e0d9cc] bg-[#faf8f4] px-2.5 py-1 text-[11px] font-medium text-[#292524]">
            <Sparkles className="h-3 w-3 text-[#cf6d39]" />
            Civic Intake
          </span>
          {draftReady && attachments.length === 0 && !pendingPhoto && (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#cf6d39]/40 bg-[#cf6d39]/10 px-2.5 py-1 text-[11px] font-semibold text-[#c2410c] transition hover:bg-[#cf6d39]/20"
            >
              <ImagePlus className="h-3 w-3" />
              Upload photo evidence (optional)
            </button>
          )}
        </div>
      )}

      <form
        onSubmit={handleComposerSubmit}
        className={
          docked
            ? "flex items-end gap-2"
            : "flex items-end gap-2 rounded-[14px] border border-[#ddd6ca] bg-[#faf8f4] px-3 py-2 transition-colors focus-within:border-[#cf6d39]/70"
        }
      >
        <input
          suppressHydrationWarning
          ref={photoInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handlePhotoPicked}
          className="hidden"
        />

        <div className="flex shrink-0 items-center gap-0.5 pb-0.5">
          <button
            suppressHydrationWarning
            type="button"
            disabled={chatLoading}
            onClick={() => photoInputRef.current?.click()}
            title="Attach photo evidence"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#57534e] transition-colors hover:bg-[#e8e2d7] hover:text-[#161614] disabled:opacity-40"
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <button
            suppressHydrationWarning
            type="button"
            disabled={chatLoading}
            onClick={toggleRecording}
            title={recording ? "Stop recording" : "Record voice (MR / HI / EN)"}
            className={`flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors disabled:opacity-40 ${
              recording
                ? "bg-rose-600 text-white animate-pulse"
                : "text-[#57534e] hover:bg-[#e8e2d7] hover:text-[#161614]"
            }`}
          >
            {recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
          </button>
        </div>

        <textarea
          suppressHydrationWarning
          rows={2}
          value={complaintText}
          onChange={(e) => setComplaintText(e.target.value)}
          onKeyDown={handleComposerKeyDown}
          placeholder={
            draft?.draft_id && !draftReady
              ? "Add location, duration, or reply..."
              : "Describe your complaint in Marathi, Hindi, or English..."
          }
          className="max-h-24 min-h-[40px] flex-1 resize-none bg-transparent px-1 py-1.5 font-mono text-[13px] leading-5 text-[#161614] placeholder:text-[#8c857a] focus:outline-none"
        />

        <button
          suppressHydrationWarning
          type="submit"
          disabled={chatLoading || (!complaintText.trim() && !audioBlob && !pendingPhoto)}
          aria-label="Send message"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#cf6d39] text-white transition-all hover:bg-[#b95c2b] disabled:bg-[#dfd8cc] disabled:text-[#8c857a]"
        >
          {docked ? <Send className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );

  // Dark Warm Charcoal Sidebar (Exact SPACE reference!)
  const renderSidebarInner = (isMobile = false) => {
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
              <Sparkles className="h-5 w-5 shrink-0 text-white" />
              <span className="truncate text-[16px] font-bold tracking-[0.06em] text-white uppercase">
                SETU
              </span>
            </div>
          )}
          {!isMobile ? (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setSidebarCollapsed((p) => !p)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="rounded-[8px] p-1.5 text-[#8f8a82] transition-colors hover:bg-white/[0.06] hover:text-white"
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
              className="rounded-[8px] p-1.5 text-[#8f8a82] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Navigation */}
        <nav className="mt-1 space-y-1 px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                suppressHydrationWarning
                key={item.id}
                type="button"
                title={collapsed ? item.label : undefined}
                onClick={item.onClick}
                className={`flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-[13px] font-medium transition-all ${
                  collapsed ? "justify-center" : "justify-between"
                } ${
                  item.active
                    ? "bg-[#3a332d] text-[#f2aa82]"
                    : "text-[#b6afa5] hover:bg-white/[0.06] hover:text-[#f3efe8]"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      item.active ? "text-[#cf6d39]" : "text-[#8a857d]"
                    }`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && item.badge !== undefined && (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      item.id === "notifications"
                        ? "bg-[#cf6d39] text-white"
                        : "bg-white/[0.08] text-[#cfcac2]"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Profile + Language + Rounded Sign Out */}
        <div className="mt-auto space-y-2.5 border-t border-white/[0.06] px-2.5 py-3.5">
          {!collapsed && (
            <div className="flex items-center gap-2.5 px-1.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#3f3a34] text-[11px] font-bold text-[#f3efe8]">
                {getInitials(user.full_name)}
              </span>
              <span className="truncate text-xs font-medium text-[#e8e3da]">{firstName}</span>
            </div>
          )}

          {user.role === "CITIZEN" && (
            <button
              suppressHydrationWarning
              type="button"
              title={collapsed ? "Request official access" : undefined}
              onClick={() => {
                officialRequestMut.reset();
                setOfficialRequestOpen(true);
              }}
              className={`flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#201e1b] py-2 text-xs font-semibold text-[#d6d1c8] transition-all hover:border-[#cf6d39]/50 hover:bg-[#3a332d] hover:text-[#e89f74] ${
                collapsed ? "px-0" : "px-4"
              }`}
            >
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              {!collapsed && <span>Request official access</span>}
            </button>
          )}

          {user.role !== "ADMIN" && (
            <>
              {!collapsed && googleLinkNotice && (
                <p role="status" className="px-1 text-[10px] leading-relaxed text-emerald-200">
                  {googleLinkNotice}
                </p>
              )}
              {!collapsed && googleLinkStatusQ.isError && (
                <p role="alert" className="px-1 text-[10px] leading-relaxed text-rose-300">
                  Could not load Google account status: {googleLinkStatusQ.error.message}
                </p>
              )}
              <button
                suppressHydrationWarning
                type="button"
                title={
                  collapsed
                    ? googleLinkStatusQ.data?.linked
                      ? "Google account linked"
                      : "Link Google account"
                    : undefined
                }
                disabled={
                  googleLinkStatusQ.isLoading ||
                  googleLinkStatusQ.isError ||
                  googleLinkStatusQ.data?.linked ||
                  googleLinkMut.isPending
                }
                onClick={() => googleLinkMut.mutate()}
                className={`flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#201e1b] py-2 text-xs font-semibold text-[#d6d1c8] transition-all hover:border-[#cf6d39]/50 hover:bg-[#3a332d] hover:text-[#e89f74] disabled:cursor-default disabled:opacity-70 ${
                  collapsed ? "px-0" : "px-4"
                }`}
              >
                <Link2 className="h-3.5 w-3.5 shrink-0" />
                {!collapsed && (
                  <span>
                    {googleLinkStatusQ.data?.linked
                      ? `Google linked${googleLinkStatusQ.data.email ? ` · ${googleLinkStatusQ.data.email}` : ""}`
                      : googleLinkMut.isPending
                        ? "Starting Google..."
                        : "Link Google account"}
                  </span>
                )}
              </button>
              {!collapsed && googleLinkMut.isError && (
                <p role="alert" className="px-1 text-[10px] leading-relaxed text-rose-300">
                  {googleLinkMut.error.message}
                </p>
              )}
            </>
          )}

          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              logout();
              router.push("/login");
            }}
            title={collapsed ? "Sign out" : undefined}
            className={`flex w-full items-center justify-center gap-2 rounded-full border border-white/[0.12] bg-[#201e1b] py-2 text-xs font-semibold text-[#d6d1c8] transition-all hover:border-[#cf6d39]/50 hover:bg-[#3a332d] hover:text-[#e89f74] active:scale-[0.98] ${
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
      {/* Desktop Dark Sidebar */}
      <aside
        className={`hidden shrink-0 transition-all duration-200 lg:block ${
          sidebarCollapsed ? "w-[64px]" : "w-[216px]"
        }`}
      >
        {renderSidebarInner(false)}
      </aside>

      {/* Mobile Dark Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" onClick={() => setMobileMenuOpen(false)}>
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" />
          <div
            className="relative z-10 h-full w-[248px] overflow-hidden rounded-r-[18px] bg-[#282622] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarInner(true)}
          </div>
        </div>
      )}

      {/* Main Content Split (Warm Cream Cards Inside Obsidian Frame) */}
      <div className="relative flex min-w-0 flex-1 gap-2.5 overflow-hidden">
        {/* Center Column */}
        <div
          className={`flex min-w-0 flex-1 flex-col ${
            view === "chat"
              ? "gap-2.5"
              : "overflow-hidden rounded-[16px] bg-[#f3efe8]"
          }`}
        >
          {/* Mobile menu trigger on non-chat views */}
          {view !== "chat" && (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="fixed left-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] text-[#161614] shadow-sm lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}

          {/* ========== CHAT VIEW (Exact SPACE Layout & Colors!) ========== */}
          {view === "chat" && (
            <>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[16px] bg-[#f3efe8]">
                <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#dfd9ce] px-4 sm:px-5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setMobileMenuOpen(true)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] lg:hidden"
                      aria-label="Open menu"
                    >
                      <Menu className="h-4 w-4" />
                    </button>
                    <CategoryIcon className="h-4 w-4 shrink-0 text-[#cf6d39]" />
                    <h1 className="truncate text-[15px] font-semibold tracking-tight text-[#161614]">
                      {categoryTitle}
                    </h1>
                    {draftReady && (
                      <span className="hidden items-center gap-1 rounded-[6px] bg-[#22c55e]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#15803d] sm:inline-flex">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#22c55e]" />
                        Ready
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => resetChat()}
                      className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3 py-1.5 text-xs font-medium text-[#292524] transition-colors hover:bg-[#e9e3d8]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">New chat</span>
                    </button>

                    {!detailsOpen && (
                      <button
                        suppressHydrationWarning
                        type="button"
                        onClick={() => setDetailsOpen(true)}
                        className="hidden items-center gap-1.5 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3 py-1.5 text-xs font-medium text-[#292524] transition-colors hover:bg-[#e9e3d8] lg:inline-flex"
                      >
                        <PanelRightOpen className="h-3.5 w-3.5" />
                        Details
                      </button>
                    )}

                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setMobileDetailsOpen(true)}
                      className={`inline-flex items-center gap-1.5 rounded-[10px] border px-2.5 py-1.5 text-xs font-medium lg:hidden ${
                        draftReady
                          ? "border-[#22c55e]/40 bg-[#22c55e]/15 text-[#15803d]"
                          : "border-[#d6cfc2] bg-[#faf8f4] text-[#292524]"
                      }`}
                    >
                      <PanelRightOpen className="h-3.5 w-3.5" />
                      <span>Details</span>
                    </button>
                  </div>
                </header>

                <main className="no-scrollbar flex-1 overflow-y-auto px-4 py-5 sm:px-6">
                  <div className="mx-auto max-w-2xl space-y-4">
                    {chatError && (
                      <div className="rounded-[12px] border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900">
                        {chatError}
                      </div>
                    )}

                    {!draft && !chatLoading && messages.length === 1 && messages[0].id === "welcome" ? (
                      <div className="flex min-h-[54vh] flex-col items-center justify-center px-4 text-center">
                        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#e8d2c4] bg-[#cf6d39]/12 text-[#cf6d39]">
                          <Sparkles className="h-6 w-6" />
                        </div>
                        <h2 className="text-xl font-bold tracking-tight text-[#161614] sm:text-2xl">
                          Report a Civic Issue
                        </h2>
                        <p className="mt-2 max-w-md text-sm leading-relaxed text-[#57534e]">
                          Describe your problem naturally in{" "}
                          <span className="font-semibold text-[#161614]">
                            Marathi, Hindi, Hinglish, or English
                          </span>{" "}
                          using text, voice, or a photo. Details are structured automatically on the right.
                        </p>
                        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                          {QUICK_PROMPTS.map((item) => {
                            const Icon = item.icon;
                            return (
                              <button
                                suppressHydrationWarning
                                key={item.id}
                                type="button"
                                onClick={() => void sendPromptMessage(item.prompt)}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[#d6cfc2] bg-[#faf8f4] px-3.5 py-2 text-xs font-medium text-[#292524] transition hover:border-[#cf6d39]/60 hover:bg-[#f4e7de]"
                              >
                                <Icon className="h-3.5 w-3.5 text-[#cf6d39]" />
                                {item.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      messages.map((m) => (
                      <div
                        key={m.id}
                        className={`flex items-start gap-2.5 ${
                          m.sender === "citizen" ? "justify-end" : "justify-start"
                        }`}
                      >
                        <div
                          className={`max-w-[85%] space-y-2 rounded-[14px] px-4 py-3 text-[13.5px] leading-relaxed ${
                            m.sender === "citizen"
                              ? "rounded-br-[4px] border border-[#e8d2c4] bg-[#f4e7de] font-medium text-[#3b2113]"
                              : m.isGuardrail
                                ? "rounded-bl-[4px] border border-amber-300 bg-amber-50 font-mono text-xs text-amber-950"
                                : "rounded-bl-[4px] border border-[#e3ddd2] bg-[#faf8f4] font-mono text-[13px] text-[#1c1917]"
                          }`}
                        >
                          <div className="whitespace-pre-line">{m.text}</div>
                          {m.trackingPreview && (
                            <div className="rounded-[10px] border border-[#ddd6ca] bg-[#f3efe8] p-3 text-xs text-[#292524]">
                              <div className="font-mono font-bold text-[#161614]">
                                {m.trackingPreview.tracking_code}
                              </div>
                              <div className="mt-0.5">
                                Status: <strong>{m.trackingPreview.status}</strong> · Dept:{" "}
                                {m.trackingPreview.department_id} · SLA:{" "}
                                {m.trackingPreview.sla_days}d
                              </div>
                            </div>
                          )}
                        </div>

                        {m.sender === "citizen" && (
                          <span className="mt-0.5 hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#e6dfd4] text-[#57534e] sm:flex">
                            <User className="h-3.5 w-3.5" />
                          </span>
                        )}
                      </div>
                    )))}

                    {chatLoading && <ChatMessageSkeleton />}

                    {!chatLoading && draftReady && draft?.draft_id && (
                      <div className="rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8e1d5] pb-2.5">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#161614]">
                            <CheckCircle2 className="h-4 w-4 text-[#22c55e]" />
                            Complaint Draft Ready for Review
                          </span>
                          <span className="rounded-full bg-[#22c55e]/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                            {draft.extraction.additional_issue_records && draft.extraction.additional_issue_records.length > 0
                              ? `${1 + draft.extraction.additional_issue_records.length} tickets`
                              : "1 ticket"}
                          </span>
                        </div>
                        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                          <div>
                            <dt className="font-mono text-[10px] uppercase text-[#78716c]">Category</dt>
                            <dd className="font-medium text-[#161614]">{categoryTitle}</dd>
                          </div>
                          <div>
                            <dt className="font-mono text-[10px] uppercase text-[#78716c]">Issue</dt>
                            <dd className="font-medium text-[#161614]">{subcategoryTitle || "General"}</dd>
                          </div>
                          <div>
                            <dt className="font-mono text-[10px] uppercase text-[#78716c]">Location</dt>
                            <dd className="font-medium text-[#161614]">
                              {confirmedLocality && confirmedTaluka
                                ? `${confirmedLocality}, ${confirmedTaluka}`
                                : confirmedLocality || confirmedTaluka || "Not specified"}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-mono text-[10px] uppercase text-[#78716c]">Duration</dt>
                            <dd className="font-medium text-[#161614]">
                              {confirmedDuration || "Not specified"}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-mono text-[10px] uppercase text-[#78716c]">Affected Scope</dt>
                            <dd className="font-medium text-[#161614]">
                              {confirmedAffectedScope || "Not specified"}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-mono text-[10px] uppercase text-[#78716c]">Evidence</dt>
                            <dd className="font-medium text-[#161614]">
                              {attachments.length > 0
                                ? `${attachments.length} photo(s) attached`
                                : "No evidence attached"}
                            </dd>
                          </div>
                        </dl>
                        {draft.extraction.additional_issue_records && draft.extraction.additional_issue_records.length > 0 && (
                          <div className="mt-3 space-y-2.5">
                            {draft.extraction.additional_issue_records.map((sec, idx) => (
                              <div
                                key={`${sec.category_id}-${idx}`}
                                className="rounded-[12px] border border-[#e0d9cc] bg-white p-3.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#efe9df] pb-2">
                                  <span className="text-xs font-semibold text-[#161614]">
                                    Complaint #{idx + 2} · {sec.category_name}
                                  </span>
                                  <span className="rounded-full bg-[#cf6d39]/12 px-2 py-0.5 text-[10px] font-semibold text-[#c2410c]">
                                    Separate ticket
                                  </span>
                                </div>
                                <dl className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                                  <div>
                                    <dt className="font-mono text-[10px] uppercase text-[#78716c]">Issue</dt>
                                    <dd className="font-medium text-[#161614]">{sec.subcategory}</dd>
                                  </div>
                                  <div>
                                    <dt className="font-mono text-[10px] uppercase text-[#78716c]">Duration</dt>
                                    <dd className="font-medium text-[#161614]">
                                      {sec.duration_text || confirmedDuration || "Not specified"}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt className="font-mono text-[10px] uppercase text-[#78716c]">Location</dt>
                                    <dd className="font-medium text-[#161614]">
                                      {confirmedLocality && confirmedTaluka
                                        ? `${confirmedLocality}, ${confirmedTaluka}`
                                        : confirmedTaluka || sec.location || "Not specified"}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt className="font-mono text-[10px] uppercase text-[#78716c]">Description</dt>
                                    <dd className="font-medium text-[#292524]">{sec.description}</dd>
                                  </div>
                                </dl>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="mt-3 flex flex-wrap items-center gap-2 pt-1">
                          <button
                            suppressHydrationWarning
                            type="button"
                            onClick={() => photoInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-xs font-medium text-[#292524] hover:border-[#cf6d39]"
                          >
                            <ImagePlus className="h-3.5 w-3.5 text-[#cf6d39]" />
                            {attachments.length > 0 ? "Add another photo" : "Upload photo"}
                          </button>
                          <button
                            suppressHydrationWarning
                            type="button"
                            onClick={() => {
                              setDetailsOpen(true);
                              setIsEditingDraft(true);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-xs font-medium text-[#292524] hover:border-[#cf6d39]"
                          >
                            <Pencil className="h-3.5 w-3.5 text-[#cf6d39]" />
                            Edit details
                          </button>
                        </div>
                      </div>
                    )}

                    <div ref={messagesEndRef} />
                  </div>
                </main>
              </div>

              {renderComposer(true)}
            </>
          )}

          {/* ========== HOME VIEW (Calm Warm Cream Dashboard + Snapshot Graph) ========== */}
          {view === "home" && (
            <>
              <main className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col justify-start gap-5 px-4 py-5 sm:justify-center sm:gap-6 sm:px-6">
                  <div className="pt-2">
                    <h1 className="inline-block rounded-[12px] bg-[#cf6d39]/12 px-4 py-1.5 text-2xl font-bold tracking-tight text-[#161614] sm:text-3xl">
                      Welcome, {firstName}!
                    </h1>
                    <p className="mt-2 text-2xl font-semibold tracking-tight text-[#78716c] sm:text-[28px]">
                      How can I help you today?
                    </p>
                  </div>

                  {/* Upgraded Dashboard Snapshot Card with Filled Pie Chart & KPI Tiles */}
                  <div className="rounded-[18px] border border-[#e0d9cc] bg-[#faf8f4] p-5 sm:p-6">
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-[#161614]">
                          Complaint Overview
                        </h2>
                        <p className="text-xs text-[#78716c]">
                          Live status distribution of your submitted grievances
                        </p>
                      </div>
                      <button
                        suppressHydrationWarning
                        type="button"
                        onClick={() => setView("records")}
                        className="inline-flex items-center gap-1 rounded-full border border-[#d6cfc2] bg-white px-3 py-1.5 text-xs font-semibold text-[#cf6d39] transition hover:border-[#cf6d39]"
                      >
                        View all <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-col items-center gap-6 sm:flex-row">
                      <ComplaintDonut
                        total={stats.total}
                        active={stats.active}
                        review={stats.review}
                        resolved={stats.resolved}
                      />

                      <div className="grid w-full flex-1 grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div className="rounded-[12px] border border-[#e8e1d5] bg-white px-3.5 py-3">
                          <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#78716c]">
                            <span className="h-2.5 w-2.5 rounded-full bg-[#cf6d39]" />
                            In Progress
                          </span>
                          <p className="mt-1.5 font-mono text-2xl font-bold text-[#161614]">
                            {stats.active}
                          </p>
                        </div>
                        <div className="rounded-[12px] border border-[#e8e1d5] bg-white px-3.5 py-3">
                          <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#78716c]">
                            <span className="h-2.5 w-2.5 rounded-full bg-[#44403c]" />
                            Pending Review
                          </span>
                          <p className="mt-1.5 font-mono text-2xl font-bold text-[#161614]">
                            {stats.review}
                          </p>
                        </div>
                        <div className="rounded-[12px] border border-[#e8e1d5] bg-white px-3.5 py-3">
                          <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#78716c]">
                            <span className="h-2.5 w-2.5 rounded-full bg-[#16a34a]" />
                            Resolved
                          </span>
                          <p className="mt-1.5 font-mono text-2xl font-bold text-[#161614]">
                            {stats.resolved}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e8e1d5] pt-3 text-xs text-[#57534e]">
                      <span>
                        Total filed:{" "}
                        <strong className="font-mono text-[#161614]">{stats.total}</strong>
                      </span>
                      <span>
                        Resolution rate:{" "}
                        <strong className="font-mono text-[#16a34a]">
                          {stats.total > 0 ? Math.round((stats.resolved / stats.total) * 100) : 0}%
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* Single Clean Line of Starter Pills */}
                  <div className="flex flex-wrap items-center gap-2">
                    {QUICK_PROMPTS.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          suppressHydrationWarning
                          key={item.id}
                          type="button"
                          onClick={() => void sendPromptMessage(item.prompt)}
                          className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#ddd6ca] bg-[#faf8f4] px-3.5 py-2 text-xs font-medium text-[#292524] transition-all hover:border-[#cf6d39]/60 hover:text-[#cf6d39]"
                        >
                          <Icon className="h-3.5 w-3.5 text-[#cf6d39]" />
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </main>
              {renderComposer(false)}
            </>
          )}

          {/* ========== RECORDS VIEW (Date-Sorted & Grouped) ========== */}
          {view === "records" && (
            <main className="no-scrollbar flex-1 overflow-y-auto">
              <div className="mx-auto max-w-3xl space-y-5 px-5 py-7 sm:px-7">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight text-[#161614]">
                      My Complaints
                    </h1>
                    <p className="mt-0.5 font-mono text-xs text-[#78716c]">
                      Sorted by submission date · click any record to open
                    </p>
                  </div>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      resetChat();
                      setView("chat");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#23211e] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3a3631]"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" /> New Complaint
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8c857a]" />
                    <input
                      suppressHydrationWarning
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search ticket code, issue, taluka..."
                      className="w-full rounded-[10px] border border-[#ddd6ca] bg-[#faf8f4] py-2 pl-9 pr-3 text-xs text-[#161614] placeholder:text-[#8c857a] focus:border-[#cf6d39] focus:outline-none"
                    />
                  </div>
                  {["ALL", "Pending Human Review", "In Progress", "Resolved"].map((st) => (
                    <button
                      suppressHydrationWarning
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`rounded-[10px] border px-3 py-1.5 text-[11px] font-medium transition-colors ${
                        statusFilter === st
                          ? "border-[#161614] bg-[#161614] text-white"
                          : "border-[#ddd6ca] bg-[#faf8f4] text-[#44403c] hover:border-[#cf6d39]/50"
                      }`}
                    >
                      {st === "ALL" ? "All" : st === "Pending Human Review" ? "In Review" : st}
                    </button>
                  ))}
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setSortOrder((p) => (p === "newest" ? "oldest" : "newest"))}
                    className="inline-flex items-center gap-1 rounded-[10px] border border-[#ddd6ca] bg-[#faf8f4] px-3 py-1.5 text-[11px] font-medium text-[#292524] transition-colors hover:border-[#cf6d39] hover:text-[#cf6d39]"
                  >
                    <ArrowUpDown className="h-3 w-3" />
                    {sortOrder === "newest" ? "Newest" : "Oldest"}
                  </button>
                </div>

                {grievancesQ.isLoading && (
                  <div className="space-y-2.5">
                    {[1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className="h-24 animate-pulse rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4]"
                      />
                    ))}
                  </div>
                )}
                {grievancesQ.error && (
                  <div className="rounded-[12px] border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
                    {grievancesQ.error.message}
                  </div>
                )}
                {!grievancesQ.isLoading && filteredGrievances.length === 0 && (
                  <div className="rounded-[14px] border border-dashed border-[#d6cfc2] p-10 text-center">
                    <p className="text-sm font-medium text-[#44403c]">No complaints found</p>
                    <p className="mt-1 text-xs text-[#78716c]">
                      Start a new complaint chat or adjust your filter.
                    </p>
                  </div>
                )}

                <div className="space-y-5">
                  {groupedGrievances.map((group) => (
                    <section key={group.label} className="space-y-2.5">
                      <div className="flex items-center gap-2 px-1">
                        <h2 className="font-mono text-xs font-semibold text-[#57534e]">
                          {group.label}
                        </h2>
                        <span className="h-px flex-1 bg-[#dfd9ce]" />
                        <span className="font-mono text-[11px] font-medium text-[#78716c]">
                          {group.items.length}
                        </span>
                      </div>
                      <div className="space-y-2.5">
                        {group.items.map((g) => (
                          <button
                            suppressHydrationWarning
                            key={g.id}
                            type="button"
                            onClick={() => openComplaintDetail(g.id)}
                            className="block w-full rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4 text-left transition-all hover:border-[#cf6d39]/70"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-bold text-[#161614]">
                                  {g.tracking_code}
                                </span>
                                <PriorityBadge priority={g.priority} />
                                <PolicyGateBadge
                                  sensitive={g.sensitive}
                                  identityHiding={g.identity_hiding}
                                />
                              </div>
                              <StatusBadge status={g.status} />
                            </div>
                            <p className="mt-2 text-sm text-[#1c1917]">
                              {g.ai_summary || "Grievance record"}
                            </p>
                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#78716c]">
                              <div className="flex flex-wrap items-center gap-3">
                                <span>Dept: {g.department_id}</span>
                                <span>{g.broad_location_taluka}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-3">
                                <span className="inline-flex items-center gap-1 text-[#57534e]">
                                  <Calendar className="h-3 w-3" />
                                  {formatDateTime(g.created_at)}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  Due: {formatShortDate(new Date(g.due_at))}
                                </span>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            </main>
          )}

          {/* ========== INLINE COMPLAINT DETAIL VIEW ========== */}
          {view === "detail" && (
            <main className="no-scrollbar flex-1 overflow-y-auto">
              <div className="mx-auto max-w-4xl space-y-5 px-5 py-6 sm:px-7">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      setJustSubmittedTickets([]);
                      setView("records");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3.5 py-1.5 text-xs font-semibold text-[#292524] transition-colors hover:border-[#cf6d39] hover:text-[#cf6d39]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    My Complaints
                  </button>

                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      resetChat();
                      setJustSubmittedTickets([]);
                      setView("chat");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#23211e] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#3a3631]"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    New Complaint
                  </button>
                </div>

                {justSubmittedTickets.length > 0 && (
                  <div className="rounded-[14px] border border-emerald-300 bg-emerald-50 px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      {justSubmittedTickets.length > 1
                        ? `All ${justSubmittedTickets.length} complaints submitted as separate tickets!`
                        : "Complaint submitted successfully!"}
                    </div>
                    {justSubmittedTickets.length > 1 && (
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {justSubmittedTickets.map((t, idx) => {
                          const active = t.id === selectedGrievanceId;
                          return (
                            <button
                              suppressHydrationWarning
                              key={t.id}
                              type="button"
                              onClick={() => setSelectedGrievanceId(t.id)}
                              className={`rounded-[8px] px-3 py-1 font-mono text-xs font-semibold transition-all ${
                                active
                                  ? "bg-emerald-700 text-white"
                                  : "border border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-100"
                              }`}
                            >
                              {idx + 1}. {t.tracking_code} · {t.department_id}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {detailQ.isLoading && (
                  <div className="space-y-4">
                    <div className="h-44 animate-pulse rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4]" />
                    <div className="h-32 animate-pulse rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4]" />
                  </div>
                )}

                {detailQ.error && (
                  <div className="rounded-[12px] border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
                    {detailQ.error.message}
                  </div>
                )}

                {detailQ.data &&
                  (() => {
                    const d = detailQ.data;
                    const sortedHistory = [...d.status_history].sort(
                      (a, b) =>
                        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                    );
                    return (
                      <div className="space-y-5">
                        <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-5 sm:p-6">
                          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#dfd9ce] pb-4">
                            <div>
                              <h1 className="font-mono text-xl font-bold tracking-tight text-[#161614]">
                                {d.grievance.tracking_code}
                              </h1>
                              <p className="mt-1 flex flex-wrap items-center gap-3 font-mono text-xs text-[#78716c]">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="h-3.5 w-3.5" />
                                  {formatDateTime(d.submission_date || d.grievance.created_at)}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3.5 w-3.5" />
                                  SLA Due: {formatShortDate(new Date(d.grievance.due_at))}
                                </span>
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <PriorityBadge priority={d.grievance.priority} />
                              <PolicyGateBadge
                                sensitive={d.grievance.sensitive}
                                identityHiding={d.grievance.identity_hiding}
                              />
                              <StatusBadge status={d.grievance.status} />
                            </div>
                          </div>

                          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                              <p className="font-mono text-[10px] uppercase text-[#78716c]">Dept</p>
                              <p className="mt-0.5 font-mono text-xs font-semibold text-[#161614]">
                                {d.grievance.department_id}
                              </p>
                            </div>
                            <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                              <p className="font-mono text-[10px] uppercase text-[#78716c]">
                                Category
                              </p>
                              <p className="mt-0.5 font-mono text-xs font-semibold text-[#161614]">
                                {d.grievance.category_id}
                              </p>
                            </div>
                            <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                              <p className="font-mono text-[10px] uppercase text-[#78716c]">
                                Location
                              </p>
                              <p className="mt-0.5 text-xs font-semibold text-[#161614]">
                                {d.grievance.broad_location_locality
                                  ? `${d.grievance.broad_location_locality}, ${d.grievance.broad_location_taluka}`
                                  : d.grievance.broad_location_taluka}
                              </p>
                            </div>
                            <div className="rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] p-3">
                              <p className="font-mono text-[10px] uppercase text-[#78716c]">
                                Language
                              </p>
                              <p className="mt-0.5 font-mono text-xs font-semibold uppercase text-[#161614]">
                                {d.detected_language || "en"}
                              </p>
                            </div>
                          </div>

                          <div className="mt-5 space-y-3">
                            <div>
                              <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#78716c]">
                                Complaint Description
                              </h2>
                              <p className="mt-1.5 whitespace-pre-line font-mono text-[13px] leading-relaxed text-[#1c1917]">
                                {d.complaint_text}
                              </p>
                            </div>

                            {d.grievance.policy_gate_reason && (
                              <div className="rounded-[10px] border border-[#e0d9cc] bg-[#f3efe8] px-3.5 py-2.5 text-xs text-[#44403c]">
                                <strong className="text-[#161614]">Policy Routing:</strong>{" "}
                                {d.grievance.policy_gate_reason}
                              </div>
                            )}

                            {d.attachments && d.attachments.length > 0 && (
                              <AttachmentGallery attachments={d.attachments} />
                            )}

                            {d.resolution_text && (
                              <div className="rounded-[10px] border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                                <strong className="block font-mono text-xs uppercase tracking-wide text-emerald-700">
                                  Officer Resolution
                                </strong>
                                <span className="mt-1 block">{d.resolution_text}</span>
                              </div>
                            )}
                          </div>

                          {d.grievance.status === "Resolved" && (
                            <div className="mt-5 rounded-[12px] border border-[#dfd9ce] bg-[#f3efe8] p-4">
                              <h3 className="text-sm font-semibold text-[#161614]">
                                Verify Resolution
                              </h3>
                              <p className="mt-0.5 text-xs text-[#57534e]">
                                Confirm if your issue is fixed, or dispute to automatically reopen.
                              </p>
                              {feedbackError && (
                                <p className="mt-2 text-xs text-rose-700">{feedbackError}</p>
                              )}
                              <textarea
                                suppressHydrationWarning
                                rows={2}
                                value={feedbackComment}
                                onChange={(e) => setFeedbackComment(e.target.value)}
                                placeholder="Optional feedback comment..."
                                className="mt-2.5 w-full rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] p-2.5 text-xs focus:border-[#cf6d39] focus:outline-none"
                              />
                              <div className="mt-3 flex flex-wrap gap-2.5">
                                <button
                                  suppressHydrationWarning
                                  type="button"
                                  disabled={feedbackMut.isPending}
                                  onClick={() => feedbackMut.mutate("CONFIRMED")}
                                  className="rounded-[10px] bg-[#16a34a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#15803d] disabled:opacity-50"
                                >
                                  Confirm Resolved
                                </button>
                                <button
                                  suppressHydrationWarning
                                  type="button"
                                  disabled={feedbackMut.isPending}
                                  onClick={() => feedbackMut.mutate("DISPUTED")}
                                  className="rounded-[10px] bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  Dispute &amp; Reopen
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="rounded-[16px] border border-[#e0d9cc] bg-[#faf8f4] p-5 sm:p-6">
                          <h2 className="text-sm font-semibold text-[#161614]">Status History</h2>
                          <div className="mt-4 space-y-2.5">
                            {sortedHistory.map((h) => (
                              <div
                                key={h.id}
                                className="flex flex-wrap items-start justify-between gap-2 rounded-[10px] border border-[#e3ddd2] bg-[#f3efe8] px-3.5 py-2.5 text-xs"
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold text-[#161614]">
                                    {h.old_status
                                      ? `${h.old_status} → ${h.new_status}`
                                      : h.new_status}
                                  </span>
                                  <span className="ml-2 font-mono text-[#78716c]">
                                    ({h.changed_by_actor})
                                  </span>
                                  {h.notes && (
                                    <p className="mt-1 font-mono text-[11px] text-[#44403c]">
                                      {h.notes}
                                    </p>
                                  )}
                                </div>
                                <span className="shrink-0 font-mono text-[11px] text-[#78716c]">
                                  {formatDateTime(h.created_at)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
              </div>
            </main>
          )}

          {/* ========== NOTIFICATIONS VIEW ========== */}
          {view === "notifications" && (
            <main className="no-scrollbar flex-1 overflow-y-auto">
              <div className="mx-auto max-w-2xl space-y-5 px-5 py-7 sm:px-7">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-[#161614]">Updates</h1>
                  <p className="mt-0.5 font-mono text-xs text-[#78716c]">
                    Notifications for your submitted complaints.
                  </p>
                </div>

                {notifications.length === 0 ? (
                  <div className="rounded-[14px] border border-dashed border-[#d6cfc2] p-10 text-center text-xs text-[#78716c]">
                    No updates yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`rounded-[14px] border p-4 text-xs transition-colors ${
                          n.is_read
                            ? "border-[#e0d9cc] bg-[#faf8f4]/70 text-[#57534e]"
                            : "border-[#cf6d39]/40 bg-[#cf6d39]/5 text-[#161614]"
                        }`}
                      >
                        <p className="text-sm leading-relaxed">{n.message}</p>
                        <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-[#78716c]">
                          <span>{n.channel}</span>
                          {!n.is_read && (
                            <button
                              suppressHydrationWarning
                              type="button"
                              onClick={() => markReadMut.mutate(n.id)}
                              className="font-semibold text-[#cf6d39] hover:underline"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </main>
          )}
        </div>

        {/* Right Cream `Details` Panel (Exact SPACE reference card!) */}
        {view === "chat" && detailsOpen && (
          <aside className="hidden h-full w-[304px] shrink-0 overflow-hidden rounded-[16px] bg-[#f3efe8] lg:block xl:w-[328px]">
            {renderDetailsContent(false)}
          </aside>
        )}
      </div>

      {/* First-Time User Dedicated Language Picker Popup (3 Circles: मराठी, English, हिन्दी) */}
      {showLangOnboarding && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#121210]/85 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-[22px] border border-[#dfd9ce] bg-[#f3efe8] p-7 text-center shadow-2xl">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-[12px] bg-[#161614] text-[#cf6d39]">
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-xl font-bold tracking-tight text-[#161614]">
              Choose your language
            </h2>
            <p className="mt-1 font-mono text-xs text-[#78716c]">
              तुमची भाषा निवडा · अपनी भाषा चुनें
            </p>

            {/* 3 Circular Language Selectors */}
            <div className="mt-7 flex items-center justify-center gap-4 sm:gap-6">
              {ONBOARDING_LANGUAGES.map((item) => {
                const active = selectedOnboardingLang === item.code;
                return (
                  <button
                    suppressHydrationWarning
                    key={item.code}
                    type="button"
                    onClick={() => setSelectedOnboardingLang(item.code)}
                    className="group flex flex-col items-center gap-2 focus:outline-none"
                  >
                    <span
                      className={`relative flex h-20 w-20 items-center justify-center rounded-full border-2 text-2xl font-bold transition-all sm:h-24 sm:w-24 sm:text-3xl ${
                        active
                          ? "border-[#cf6d39] bg-[#cf6d39] text-white shadow-[0_10px_24px_-12px_rgba(207,109,57,0.45)] scale-105"
                          : "border-[#d6cfc2] bg-[#faf8f4] text-[#161614] hover:border-[#cf6d39]/70"
                      }`}
                    >
                      {item.glyph}
                      {active && (
                        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#f3efe8] bg-[#161614] text-white">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </span>
                    <span className="text-sm font-semibold text-[#161614]">
                      {item.nativeLabel}
                    </span>
                    <span className="font-mono text-[10px] text-[#78716c]">
                      {item.englishLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              suppressHydrationWarning
              type="button"
              onClick={handleConfirmOnboardingLang}
              className="mt-7 flex w-full items-center justify-center gap-2 rounded-[12px] bg-[#161614] py-3 text-sm font-semibold text-white transition-all hover:bg-[#cf6d39]"
            >
              Continue <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Expanded Full-Screen Complaint Details Modal */}
      {detailsExpanded && draft?.draft_id && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#121210]/75 p-4 backdrop-blur-sm sm:p-6"
          onClick={() => setDetailsExpanded(false)}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-[20px] border border-[#d6cfc2] bg-[#f3efe8] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#dfd9ce] px-6 py-4">
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#cf6d39]/15 text-[#cf6d39]">
                  <CategoryIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-lg font-bold tracking-tight text-[#161614]">
                      {hasRealCategory ? categoryTitle : "Complaint Draft"}
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                        draftReady
                          ? "bg-[#22c55e]/15 text-[#15803d]"
                          : "bg-[#cf6d39]/15 text-[#c2410c]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          draftReady ? "bg-[#22c55e]" : "bg-[#cf6d39]"
                        }`}
                      />
                      {draftReady ? "Ready to submit" : "Collecting details"}
                    </span>
                  </div>
                  {subcategoryTitle && (
                    <p className="truncate text-xs text-[#57534e]">{subcategoryTitle}</p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setIsEditingDraft((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3.5 py-1.5 text-xs font-semibold text-[#292524] hover:border-[#cf6d39]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  {isEditingDraft ? "Done editing" : "Edit details"}
                </button>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setDetailsExpanded(false)}
                  title="Close full view"
                  className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] text-[#44403c] hover:bg-[#e9e3d8]"
                >
                  <Minimize2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="no-scrollbar flex-1 overflow-y-auto p-6">
              <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
                <div className="space-y-4 md:col-span-7">
                  {!isEditingDraft ? (
                    <>
                      <div className="rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
                        <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#78716c]">
                          Description
                        </p>
                        <p className="mt-2 whitespace-pre-line font-mono text-[13px] leading-relaxed text-[#1c1917]">
                          {hasRealCategory
                            ? confirmedDesc
                            : "Describe your civic issue in the chat to craft the full description."}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded-[12px] border border-[#e0d9cc] bg-[#faf8f4] p-3">
                          <p className="font-mono text-[10px] text-[#78716c]">Location</p>
                          <p className="mt-1 flex items-start gap-1 text-xs font-semibold text-[#161614]">
                            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#cf6d39]" />
                            <span>
                              {confirmedLocality && confirmedTaluka
                                ? `${confirmedLocality}, ${confirmedTaluka}`
                                : confirmedLocality || confirmedTaluka || "Pending"}
                            </span>
                          </p>
                        </div>
                        <div className="rounded-[12px] border border-[#e0d9cc] bg-[#faf8f4] p-3">
                          <p className="font-mono text-[10px] text-[#78716c]">Urgency</p>
                          <div className="mt-1">
                            <PriorityBadge priority={draft.extraction.urgency || "MEDIUM"} />
                          </div>
                        </div>
                        <div className="rounded-[12px] border border-[#e0d9cc] bg-[#faf8f4] p-3">
                          <p className="font-mono text-[10px] text-[#78716c]">Match</p>
                          <p className="mt-1 font-mono text-sm font-bold text-[#161614]">
                            {Math.round((draft.extraction.confidence || 0) * 100)}%
                          </p>
                        </div>
                        <div className="rounded-[12px] border border-[#e0d9cc] bg-[#faf8f4] p-3">
                          <p className="font-mono text-[10px] text-[#78716c]">Created</p>
                          <p className="mt-1 font-mono text-xs font-semibold text-[#161614]">
                            {createdDateLabel || "Today"}
                          </p>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-3 rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#57534e]">
                            Category
                          </label>
                          <select
                            suppressHydrationWarning
                            value={confirmedCatId}
                            onChange={(e) => setConfirmedCatId(e.target.value)}
                            className="w-full rounded-[8px] border border-[#d6cfc2] bg-white px-3 py-2 text-xs focus:border-[#cf6d39] focus:outline-none"
                          >
                            {categoriesQ.data?.map((c) => (
                              <option key={c.category_id} value={c.category_id}>
                                {c.category} — {c.subcategory}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#57534e]">
                            Taluka
                          </label>
                          <select
                            suppressHydrationWarning
                            value={confirmedTaluka}
                            onChange={(e) => setConfirmedTaluka(e.target.value)}
                            className="w-full rounded-[8px] border border-[#d6cfc2] bg-white px-3 py-2 text-xs focus:border-[#cf6d39] focus:outline-none"
                          >
                            <option value="">Select Taluka...</option>
                            {NANDED_TALUKAS.map((tal) => (
                              <option key={tal} value={tal}>
                                {tal}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#57534e]">
                          Locality / Landmark
                        </label>
                        <input
                          suppressHydrationWarning
                          value={confirmedLocality}
                          onChange={(e) => setConfirmedLocality(e.target.value)}
                          placeholder="Area, ward, or landmark"
                          className="w-full rounded-[8px] border border-[#d6cfc2] bg-white px-3 py-2 text-xs focus:border-[#cf6d39] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#57534e]">
                          Summary
                        </label>
                        <textarea
                          suppressHydrationWarning
                          rows={4}
                          value={confirmedDesc}
                          onChange={(e) => setConfirmedDesc(e.target.value)}
                          className="w-full rounded-[8px] border border-[#d6cfc2] bg-white p-3 font-mono text-xs leading-relaxed focus:border-[#cf6d39] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {draft.extraction.additional_issue_records &&
                    draft.extraction.additional_issue_records.length > 0 && (
                      <div className="space-y-2.5 rounded-[14px] border border-[#cf6d39]/30 bg-[#cf6d39]/5 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-mono text-xs font-semibold text-[#c2410c]">
                            Also Detected ({draft.extraction.additional_issue_records.length})
                          </p>
                          <span className="rounded-[6px] bg-[#cf6d39]/15 px-2.5 py-0.5 text-[10px] font-semibold text-[#c2410c]">
                            Auto-split tickets
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {draft.extraction.additional_issue_records.map((sec, idx) => (
                            <div
                              key={`${sec.category_id}-${idx}`}
                              className="rounded-[10px] border border-[#e0d9cc] bg-[#faf8f4] p-3 text-xs"
                            >
                              <p className="font-semibold text-[#161614]">
                                {idx + 2}. {sec.category_name}
                                {sec.subcategory ? ` → ${sec.subcategory}` : ""}
                              </p>
                              <p className="mt-1 font-mono text-[11px] leading-relaxed text-[#44403c]">
                                {sec.description}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>

                <div className="space-y-4 md:col-span-5">
                  {draft.extraction.safety_advisory && (
                    <div className="flex items-start gap-2 rounded-[12px] border border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-900">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                      <span>{draft.extraction.safety_advisory}</span>
                    </div>
                  )}

                  {draft.extraction.missing_fields &&
                    draft.extraction.missing_fields.length > 0 && (
                      <div className="rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
                        <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#78716c]">
                          Helpful to add
                        </p>
                        <ul className="mt-2 space-y-1.5">
                          {draft.extraction.missing_fields.map((field) => (
                            <li
                              key={field}
                              className="flex items-center gap-2 text-xs text-[#292524]"
                            >
                              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#cf6d39]" />
                              <span>{formatMissingField(field)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                  <div className="rounded-[14px] border border-[#e0d9cc] bg-[#faf8f4] p-4">
                    <div className="flex items-center justify-between">
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#78716c]">
                        Evidence ({attachments.length})
                      </p>
                      <button
                        suppressHydrationWarning
                        type="button"
                        disabled={chatLoading}
                        onClick={() => photoInputRef.current?.click()}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#cf6d39] hover:underline disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add photo
                      </button>
                    </div>
                    {attachments.length > 0 ? (
                      <div className="mt-2.5">
                        <AttachmentGallery attachments={attachments} />
                      </div>
                    ) : (
                      <p className="mt-2 font-mono text-xs text-[#78716c]">
                        No photos attached yet (optional).
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {!draft.submitted_grievance && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#dfd9ce] bg-[#faf8f4] px-6 py-3.5">
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={chatLoading}
                  onClick={() => {
                    if (draft.draft_id) {
                      setDetailsExpanded(false);
                      void handleDiscardDraft(draft.draft_id);
                    }
                  }}
                  className="rounded-[10px] px-4 py-2 text-xs font-semibold text-[#78716c] hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                >
                  Discard draft
                </button>
                <div className="flex items-center gap-2.5">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setDetailsExpanded(false)}
                    className="rounded-[10px] border border-[#d6cfc2] bg-white px-4 py-2 text-xs font-semibold text-[#292524] hover:bg-[#e9e3d8]"
                  >
                    Back to chat
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    disabled={chatLoading || !hasRealCategory}
                    onClick={handleConfirmSubmit}
                    className={`inline-flex items-center gap-2 rounded-[10px] px-6 py-2 text-xs font-semibold text-white transition-all disabled:opacity-50 ${
                      draftReady
                        ? "bg-[#15803d] hover:bg-[#166534]"
                        : "bg-[#cf6d39] hover:bg-[#b95c2b]"
                    }`}
                  >
                    {chatLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    {draftReady
                      ? draft.extraction.additional_issue_records &&
                        draft.extraction.additional_issue_records.length > 0
                        ? `Confirm & Submit All (${1 + draft.extraction.additional_issue_records.length})`
                        : "Confirm & Submit"
                      : "Submit Draft"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile-only Details Drawer */}
      {view === "chat" && mobileDetailsOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end lg:hidden"
          onClick={() => setMobileDetailsOpen(false)}
        >
          <div className="fixed inset-0 bg-[#121210]/60 backdrop-blur-sm" />
          <div
            className="relative z-10 h-full w-full max-w-[340px] bg-[#f3efe8] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderDetailsContent(true)}
          </div>
        </div>
      )}

      {/* Track Ticket Modal */}
      {trackModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#121210]/70 p-4 backdrop-blur-sm"
          onClick={() => setTrackModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-[18px] border border-[#d6cfc2] bg-[#f3efe8] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#161614]">Track Complaint Ticket</h3>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setTrackModalOpen(false)}
                className="rounded-[8px] p-1 text-[#78716c] hover:bg-[#e5dfd3] hover:text-[#161614]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 font-mono text-xs text-[#78716c]">
              Enter your tracking code (e.g. GRV-LIVE-A1B2C3)
            </p>
            <form onSubmit={handleTrackLookup} className="mt-4 flex gap-2">
              <input
                suppressHydrationWarning
                value={trackInput}
                onChange={(e) => setTrackInput(e.target.value)}
                placeholder="GRV-LIVE-..."
                className="flex-1 rounded-[10px] border border-[#d6cfc2] bg-[#faf8f4] px-3.5 py-2 font-mono text-sm text-[#161614] focus:border-[#cf6d39] focus:outline-none"
              />
              <button
                suppressHydrationWarning
                type="submit"
                disabled={trackingLoading}
                className="rounded-[10px] bg-[#cf6d39] px-5 py-2 text-sm font-semibold text-white hover:bg-[#b95c2b] disabled:opacity-50"
              >
                {trackingLoading ? "..." : "Track"}
              </button>
            </form>

            {trackError && (
              <p className="mt-3 rounded-[10px] border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                {trackError}
              </p>
            )}

            {trackResult && (
              <div className="mt-4 space-y-1.5 rounded-[12px] border border-[#e0d9cc] bg-[#faf8f4] p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#161614]">
                    {trackResult.tracking_code}
                  </span>
                  <StatusBadge status={trackResult.status} />
                </div>
                <p className="font-mono text-[#44403c]">
                  Dept: <strong>{trackResult.department_id}</strong> ·{" "}
                  {trackResult.broad_location_taluka} · SLA: {trackResult.sla_days}d
                </p>
                <Link
                  href={`/track/${encodeURIComponent(trackResult.tracking_code)}`}
                  onClick={() => setTrackModalOpen(false)}
                  className="inline-flex items-center gap-1 pt-1 font-semibold text-[#cf6d39] hover:underline"
                >
                  Open full status timeline <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            )}

            {officialRequestOpen && (
              <div
                className="fixed inset-0 z-[70] flex items-center justify-center bg-[#121210]/75 p-4 backdrop-blur-sm"
                onClick={() => setOfficialRequestOpen(false)}
              >
                <div
                  className="w-full max-w-md rounded-[18px] border border-[#d6cfc2] bg-[#f3efe8] p-6 shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-[#161614]">Request official access</h2>
                    <button
                      type="button"
                      onClick={() => setOfficialRequestOpen(false)}
                      className="rounded-[8px] p-1 text-[#78716c] hover:bg-[#e5dfd3]"
                      aria-label="Close official access request"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#78716c]">
                    Your Citizen access changes while this request is reviewed. You can switch back to
                    Citizen access from the sign-in page if it is still pending or gets rejected.
                  </p>
                  <form
                    className="mt-4 space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      officialRequestMut.mutate();
                    }}
                  >
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#57534e]">Access type</label>
                      <select
                        value={officialRequestRole}
                        onChange={(e) =>
                          setOfficialRequestRole(e.target.value as "DEPARTMENT" | "OFFICER")
                        }
                        className="w-full rounded-[10px] border border-[#d6cfc2] bg-white px-3 py-2 text-sm text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                      >
                        <option value="OFFICER">Department Officer</option>
                        <option value="DEPARTMENT">Department Administrator</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#57534e]">Department</label>
                      <select
                        required
                        value={officialRequestDepartmentId}
                        onChange={(e) => setOfficialRequestDepartmentId(e.target.value)}
                        className="w-full rounded-[10px] border border-[#d6cfc2] bg-white px-3 py-2 text-sm text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                      >
                        <option value="">
                          {registrationDepartmentsQ.isLoading ? "Loading departments..." : "Select department"}
                        </option>
                        {registrationDepartmentsQ.data?.map((department) => (
                          <option key={department.department_id} value={department.department_id}>
                            {department.department_name}
                          </option>
                        ))}
                      </select>
                      {registrationDepartmentsQ.isError && (
                        <p role="alert" className="mt-1 text-xs text-rose-800">
                          {registrationDepartmentsQ.error.message}
                        </p>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#57534e]">
                          Designation <span className="text-[#8a8275]">(optional)</span>
                        </label>
                        <input
                          maxLength={120}
                          value={officialRequestDesignation}
                          onChange={(event) => setOfficialRequestDesignation(event.target.value)}
                          placeholder="e.g. Junior Engineer"
                          className="w-full rounded-[10px] border border-[#d6cfc2] bg-white px-3 py-2 text-sm text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-[#57534e]">
                          Employee ID <span className="text-[#8a8275]">(optional)</span>
                        </label>
                        <input
                          maxLength={80}
                          value={officialRequestEmployeeId}
                          onChange={(event) => setOfficialRequestEmployeeId(event.target.value)}
                          placeholder="Your official ID"
                          className="w-full rounded-[10px] border border-[#d6cfc2] bg-white px-3 py-2 text-sm text-[#161614] focus:border-[#cf6d39] focus:outline-none"
                        />
                      </div>
                    </div>
                    {officialRequestMut.isError && (
                      <p role="alert" className="rounded-[9px] bg-rose-50 px-3 py-2 text-xs text-rose-800">
                        {officialRequestMut.error.message}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={
                        officialRequestMut.isPending ||
                        registrationDepartmentsQ.isLoading ||
                        !officialRequestDepartmentId
                      }
                      className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-[#161614] py-2.5 text-sm font-semibold text-white hover:bg-[#cf6d39] disabled:opacity-50"
                    >
                      {officialRequestMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                      {officialRequestMut.isPending ? "Submitting request..." : "Submit for approval"}
                    </button>
                  </form>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
