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
  Calendar,
  CheckCircle2,
  Clock,
  Droplets,
  ExternalLink,
  FileText,
  FolderOpen,
  HeartPulse,
  Home,
  ImagePlus,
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
  return FolderOpen;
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
  const size = 104;
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const safeTotal = total > 0 ? total : 1;
  const resolvedLen = total > 0 ? (resolved / safeTotal) * circumference : 0;
  const activeLen = total > 0 ? (active / safeTotal) * circumference : 0;
  const reviewLen = total > 0 ? (review / safeTotal) * circumference : 0;
  const resolvedPct = total > 0 ? Math.round((resolved / total) * 100) : 0;

  return (
    <div className="relative flex h-[104px] w-[104px] shrink-0 items-center justify-center">
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#e2e8f0" strokeWidth={stroke} />
        {total > 0 && (
          <>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="#10b981"
              strokeWidth={stroke}
              strokeDasharray={`${resolvedLen} ${circumference}`}
              strokeDashoffset={0}
              strokeLinecap="butt"
              className="transition-all duration-500"
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="#1d4ed8"
              strokeWidth={stroke}
              strokeDasharray={`${activeLen} ${circumference}`}
              strokeDashoffset={-resolvedLen}
              strokeLinecap="butt"
              className="transition-all duration-500"
            />
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="#64748b"
              strokeWidth={stroke}
              strokeDasharray={`${reviewLen} ${circumference}`}
              strokeDashoffset={-(resolvedLen + activeLen)}
              strokeLinecap="butt"
              className="transition-all duration-500"
            />
          </>
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
        <span className="text-xl font-bold text-slate-900">{total}</span>
        <span className="text-[10px] font-medium text-slate-400">
          {total > 0 ? `${resolvedPct}% done` : "Total"}
        </span>
      </div>
    </div>
  );
}

function ChatMessageSkeleton() {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600">
        <Sparkles className="h-3.5 w-3.5 animate-pulse" />
      </span>
      <div className="w-full max-w-[420px] space-y-2.5 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5">
        <div className="h-3 w-[88%] animate-pulse rounded-full bg-slate-200/80" />
        <div className="h-3 w-[72%] animate-pulse rounded-full bg-slate-200/70" />
        <div className="h-3 w-[48%] animate-pulse rounded-full bg-slate-100" />
      </div>
    </div>
  );
}

function DetailsPanelSkeleton() {
  return (
    <div className="space-y-4 px-5 py-4">
      <div className="space-y-2">
        <div className="h-2.5 w-16 animate-pulse rounded-full bg-slate-200/80" />
        <div className="h-4 w-40 animate-pulse rounded-full bg-slate-200" />
      </div>
      <div className="space-y-2">
        <div className="h-2.5 w-20 animate-pulse rounded-full bg-slate-200/80" />
        <div className="h-3 w-full animate-pulse rounded-full bg-slate-200/70" />
        <div className="h-3 w-4/5 animate-pulse rounded-full bg-slate-100" />
      </div>
      <div className="space-y-2">
        <div className="h-2.5 w-14 animate-pulse rounded-full bg-slate-200/80" />
        <div className="h-4 w-28 animate-pulse rounded-full bg-slate-200/80" />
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

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Desktop docked Details panel stays calmly open (NO popup blur!)
  const [detailsOpen, setDetailsOpen] = useState(true);
  // Separate mobile-only drawer toggle — NEVER auto-opens on prompt!
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  // Fullscreen expanded view of the Details / Complaint Review card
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

  // Editable draft fields in Details panel
  const [isEditingDraft, setIsEditingDraft] = useState(false);
  const [confirmedCatId, setConfirmedCatId] = useState("");
  const [confirmedTaluka, setConfirmedTaluka] = useState("");
  const [confirmedLocality, setConfirmedLocality] = useState("");
  const [confirmedDesc, setConfirmedDesc] = useState("");

  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const getCraftedDescription = (ext: IntakeDraftResponse["extraction"]) =>
    (ext.problem_understanding_summary || ext.ai_summary || ext.normalized_text_en || ext.original_text).trim();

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
      fd.append("language_mode", uiLang === "auto" ? "auto" : "locked");
      if (uiLang !== "auto") fd.append("language_hint", uiLang);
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
      const res = await api.submitGrievance({
        draft_id: draft.draft_id,
        idempotency_key: idempotencyKey,
        confirmed_category_id: confirmedCatId || undefined,
        confirmed_taluka: confirmedTaluka || undefined,
        confirmed_locality: confirmedLocality || undefined,
        confirmed_description: confirmedDesc || undefined,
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
      <div className="flex min-h-dvh items-center justify-center bg-white text-sm text-slate-400">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Sign in required</h2>
          <p className="mt-1 text-sm text-slate-600">
            Please sign in with your SamadhanSetu account to continue.
          </p>
          <Link
            href="/login"
            className="mt-4 inline-block rounded-full bg-blue-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
          >
            Go to Login
          </Link>
        </div>
      </div>
    );
  }

  if (user.role !== "CITIZEN" && user.role !== "ADMIN") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-rose-800">403 · Access Restricted</h2>
          <p className="mt-1 text-sm text-slate-600">
            Your role ({user.role}) cannot access the citizen workspace.
          </p>
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => router.push(user.role === "OFFICER" ? "/officer/queue" : "/admin")}
            className="mt-4 rounded-full bg-slate-900 px-5 py-2 text-sm font-medium text-white"
          >
            Return to My Portal
          </button>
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
  // Treat early greeting-only turns honestly instead of showing a misleading fallback category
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
  const subcategoryTitle = hasRealCategory
    ? selectedCategory?.subcategory || draft?.extraction.suggested_subcategory || ""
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
      label: "Home",
      icon: Home,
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
      icon: FileText,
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

  // Clean flat Image-3-inspired Details Panel
  const renderDetailsContent = (isMobileOverlay = false) => {
    const ext = draft?.extraction;
    const confidencePct = ext ? Math.round((ext.confidence || 0) * 100) : 0;

    return (
      <div className="flex h-full flex-col bg-white">
        {/* Header (clean Image 1 style with Expand + Collapse buttons) */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-100 px-4">
          <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">Details</h2>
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
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200/80 bg-slate-50 text-slate-500 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => (isMobileOverlay ? setMobileDetailsOpen(false) : setDetailsOpen(false))}
              title="Collapse details"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200/80 bg-slate-50 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              {isMobileOverlay ? (
                <X className="h-3.5 w-3.5" />
              ) : (
                <PanelRightClose className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Body (smooth scrolling, hidden scrollbar) */}
        <div className="no-scrollbar flex-1 overflow-y-auto divide-y divide-slate-100">
          {chatLoading && !draft ? (
            <DetailsPanelSkeleton />
          ) : !draft?.draft_id ? (
            <div className="px-4 py-5 space-y-4">
              <div>
                <p className="text-[11px] font-medium text-slate-400">Complaint</p>
                <p className="mt-1 flex items-center gap-2 text-sm font-medium text-slate-800">
                  <FolderOpen className="h-4 w-4 text-blue-700" />
                  New grievance
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-400">Description</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Describe your issue in the chat using text, voice, or a photo. Category,
                  location, summary, and urgency will appear here automatically.
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-400">Status</p>
                <p className="mt-1 inline-flex items-center gap-2 text-xs font-medium text-slate-600">
                  <span className="h-2 w-2 rounded-full bg-slate-300" />
                  Waiting to start
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-slate-400">Language</p>
                <p className="mt-1 text-xs font-medium text-slate-700">
                  {uiLang === "auto"
                    ? "Auto (MR / HI / EN)"
                    : uiLang === "mr"
                      ? "Marathi"
                      : uiLang === "hi"
                        ? "Hindi"
                        : "English"}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Section 1: Flat Metadata Overview (compact, zero-clutter) */}
              <div className="space-y-3 px-4 py-3.5">
                <div>
                  <p className="text-[11px] font-medium text-slate-400">Category</p>
                  <div className="mt-1 flex items-start gap-2 text-sm font-medium text-slate-900">
                    <CategoryIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                    <div className="min-w-0 leading-snug">
                      <span className="block">
                        {hasRealCategory ? categoryTitle : "Identifying issue..."}
                      </span>
                      {subcategoryTitle && (
                        <span className="block text-xs font-normal text-slate-500">
                          {subcategoryTitle}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-medium text-slate-400">Description</p>
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setIsEditingDraft((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                    >
                      <Pencil className="h-3 w-3" />
                      {isEditingDraft ? "Done" : "Edit"}
                    </button>
                  </div>

                  {!isEditingDraft ? (
                    <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-slate-700">
                      {hasRealCategory
                        ? confirmedDesc
                        : "Tell me what civic problem you are facing and where it is located."}
                    </p>
                  ) : (
                    <div className="mt-2 space-y-2.5">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">Category</label>
                        <select
                          suppressHydrationWarning
                          value={confirmedCatId}
                          onChange={(e) => setConfirmedCatId(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                        >
                          {categoriesQ.data?.map((c) => (
                            <option key={c.category_id} value={c.category_id}>
                              {c.category} — {c.subcategory}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">Taluka</label>
                        <select
                          suppressHydrationWarning
                          value={confirmedTaluka}
                          onChange={(e) => setConfirmedTaluka(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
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
                        <label className="mb-1 block text-[11px] text-slate-500">
                          Locality / Landmark
                        </label>
                        <input
                          suppressHydrationWarning
                          value={confirmedLocality}
                          onChange={(e) => setConfirmedLocality(e.target.value)}
                          placeholder="Area, ward, or landmark"
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-500">Summary</label>
                        <textarea
                          suppressHydrationWarning
                          rows={3}
                          value={confirmedDesc}
                          onChange={(e) => setConfirmedDesc(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-[11px] font-medium text-slate-400">Location</p>
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-slate-800">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    {confirmedLocality && confirmedTaluka
                      ? `${confirmedLocality}, ${confirmedTaluka}`
                      : confirmedLocality ||
                        confirmedTaluka ||
                        ext?.citizen_provided_location ||
                        "Not specified yet"}
                  </p>
                </div>

                <div>
                  <p className="text-[11px] font-medium text-slate-400">Status</p>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          draftReady ? "bg-emerald-500" : "bg-blue-600"
                        }`}
                      />
                      {draftReady ? "Ready to submit" : "Collecting details"}
                    </span>
                    {hasRealCategory && (
                      <span className="text-[11px] font-medium text-slate-400">
                        {confidencePct}% match
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] font-medium text-slate-400">Urgency</p>
                    <div className="mt-1">
                      <PriorityBadge priority={ext?.urgency || "MEDIUM"} />
                    </div>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-400">Created</p>
                    <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-slate-700">
                      <Calendar className="h-3 w-3 text-slate-400" />
                      {createdDateLabel || "Today"}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-medium text-slate-400">Last Update</p>
                  <p className="mt-1 text-xs font-medium text-slate-700">{lastUpdatedLabel}</p>
                </div>
              </div>

              {/* Section 2: Safety / Missing Info (human-readable labels!) */}
              {(ext?.safety_advisory ||
                (ext?.missing_fields && ext.missing_fields.length > 0)) && (
                <div className="space-y-2.5 px-4 py-3">
                  {ext?.safety_advisory && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      <span>{ext.safety_advisory}</span>
                    </div>
                  )}

                  {ext?.missing_fields && ext.missing_fields.length > 0 && (
                    <div>
                      <p className="text-[11px] font-medium text-slate-400">Needed next</p>
                      <ul className="mt-2 space-y-1.5">
                        {ext.missing_fields.map((field) => (
                          <li
                            key={field}
                            className="flex items-center gap-2 text-xs text-slate-700"
                          >
                            <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                            <span>{formatMissingField(field)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Section 2b: Additional Detected Independent Complaints (Single Submit -> Separate Backend Tickets) */}
              {ext?.additional_issue_records && ext.additional_issue_records.length > 0 && (
                <div className="space-y-2 bg-blue-50/40 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-800">
                      Also Detected ({ext.additional_issue_records.length})
                    </p>
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-medium text-blue-800">
                      Separate ticket
                    </span>
                  </div>
                  {ext.additional_issue_records.map((sec, idx) => (
                    <div
                      key={`${sec.category_id}-${idx}`}
                      className="rounded-xl border border-blue-200/70 bg-white px-3 py-2.5 text-xs"
                    >
                      <p className="font-semibold text-slate-900">
                        {idx + 2}. {sec.category_name}
                        {sec.subcategory ? ` → ${sec.subcategory}` : ""}
                      </p>
                      <p className="mt-1 leading-relaxed text-slate-600">{sec.description}</p>
                      <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500">
                        <MapPin className="h-3 w-3 shrink-0 text-blue-600" />
                        <span>
                          Same verified location:{" "}
                          {confirmedLocality && confirmedTaluka
                            ? `${confirmedLocality}, ${confirmedTaluka}`
                            : confirmedTaluka || sec.location || "Pending"}
                        </span>
                      </p>
                    </div>
                  ))}
                  <p className="text-[11px] text-slate-500">
                    Clicking Submit once registers each issue as an independent ticket routed to its own department.
                  </p>
                </div>
              )}

              {/* Section 3: Evidence Attachments (exact Image 3 Connections section style!) */}
              <div className="px-4 py-3">
                <p className="text-[11px] font-medium text-slate-400">
                  Evidence {attachments.length > 0 ? `(${attachments.length})` : ""}
                </p>
                {attachments.length > 0 && (
                  <div className="mt-2">
                    <AttachmentGallery attachments={attachments} />
                  </div>
                )}
                <button
                  suppressHydrationWarning
                  type="button"
                  disabled={chatLoading}
                  onClick={() => photoInputRef.current?.click()}
                  className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add photo evidence
                </button>
              </div>
            </>
          )}
        </div>

        {/* Bottom Submit Actions (only when draft has real complaint info) */}
        {draft?.draft_id && draft?.submitted_grievance ? (
          <div className="shrink-0 space-y-2.5 border-t border-emerald-200 bg-emerald-50/70 px-5 py-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
              Submitted Ticket{1 + (draft.submitted_grievance.additional_grievances?.length || 0) > 1 ? "s" : ""} ({1 + (draft.submitted_grievance.additional_grievances?.length || 0)})
            </p>
            <div className="space-y-1.5">
              {[
                draft.submitted_grievance.grievance,
                ...(draft.submitted_grievance.additional_grievances || []),
              ].map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => openComplaintDetail(g.id)}
                  className="flex w-full items-center justify-between rounded-lg border border-emerald-200 bg-white px-3 py-2 text-left text-xs transition hover:border-emerald-400"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{g.tracking_code}</span>
                    <span className="ml-2 text-[11px] text-slate-500">
                      {g.status} • Dept {g.department_id}
                    </span>
                  </div>
                  <ExternalLink className="h-3.5 w-3.5 text-emerald-700" />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => resetChat()}
              className="flex w-full items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              File another complaint
            </button>
          </div>
        ) : draft?.draft_id && (
          <div className="shrink-0 space-y-2 border-t border-slate-200/80 bg-white px-5 py-3.5">
            <button
              suppressHydrationWarning
              type="button"
              disabled={chatLoading || !hasRealCategory}
              onClick={handleConfirmSubmit}
              className={`flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-xs font-semibold text-white transition-all disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 ${
                draftReady ? "bg-emerald-600 hover:bg-emerald-700" : "bg-blue-700 hover:bg-blue-800"
              }`}
            >
              {chatLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              {draftReady
                ? ext?.additional_issue_records && ext.additional_issue_records.length > 0
                  ? `Confirm & Submit All (${1 + ext.additional_issue_records.length} Complaints)`
                  : "Confirm & Submit Complaint"
                : "Submit Draft"}
            </button>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              {draft.langfuse_trace_url ? (
                <a
                  href={draft.langfuse_trace_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-blue-700"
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
                className="font-medium text-slate-400 hover:text-rose-600 disabled:opacity-50"
              >
                Discard draft
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  // Composer bar — separate curved card in Chat view (exact Image 1 gap & curve!), sleek pill in Home view
  const renderComposer = (docked: boolean) => (
    <div
      className={
        docked
          ? "shrink-0 rounded-[20px] border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-[0_4px_20px_-12px_rgba(15,23,42,0.1)]"
          : "mx-auto w-full max-w-2xl px-4 pb-6 pt-2 sm:px-6"
      }
    >
      {(pendingPhoto || audioBlob || micError) && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {audioBlob && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700">
              <Mic className="h-3 w-3 text-blue-700" />
              Voice clip ({Math.max(1, Math.round(audioBlob.size / 1024))} KB)
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setAudioBlob(null)}
                className="ml-0.5 hover:text-slate-950"
                aria-label="Remove audio"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {pendingPhoto && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800">
              <ImagePlus className="h-3 w-3" />
              <span className="max-w-[180px] truncate">{pendingPhoto.name}</span>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setPendingPhoto(null)}
                className="ml-0.5 hover:text-blue-950"
                aria-label="Remove photo"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {micError && <span className="text-xs text-rose-600">{micError}</span>}
        </div>
      )}

      <form
        onSubmit={handleComposerSubmit}
        className={
          docked
            ? "flex items-end gap-2"
            : "flex items-end gap-2 rounded-full border border-slate-200/90 bg-white px-3 py-2 shadow-[0_10px_30px_-14px_rgba(15,23,42,0.14)] transition-all focus-within:border-blue-300"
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
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-blue-700 disabled:opacity-40"
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <button
            suppressHydrationWarning
            type="button"
            disabled={chatLoading}
            onClick={toggleRecording}
            title={recording ? "Stop recording" : "Record voice (MR / HI / EN)"}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
              recording
                ? "bg-rose-600 text-white animate-pulse"
                : "text-slate-400 hover:bg-slate-100 hover:text-blue-700"
            }`}
          >
            {recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
          </button>
        </div>

        <textarea
          suppressHydrationWarning
          rows={1}
          value={complaintText}
          onChange={(e) => setComplaintText(e.target.value)}
          onKeyDown={handleComposerKeyDown}
          placeholder={
            draft?.draft_id && !draftReady
              ? "Add location, duration, or reply..."
              : "Describe your complaint in Marathi, Hindi, or English..."
          }
          className="max-h-24 min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />

        {docked ? (
          <button
            suppressHydrationWarning
            type="submit"
            disabled={chatLoading || (!complaintText.trim() && !audioBlob && !pendingPhoto)}
            aria-label="Send message"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white transition-all hover:bg-blue-800 disabled:bg-slate-100 disabled:text-slate-400"
          >
            <Send className="h-4 w-4" />
          </button>
        ) : (
          <button
            suppressHydrationWarning
            type="submit"
            disabled={chatLoading || (!complaintText.trim() && !audioBlob && !pendingPhoto)}
            aria-label="Send message"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-700 text-white transition-all hover:bg-blue-800 disabled:bg-slate-100 disabled:text-slate-400"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        )}
      </form>
    </div>
  );

  // Minimal clean sidebar (curved white card floating on mist background)
  const renderSidebarInner = (isMobile = false) => {
    const collapsed = !isMobile && sidebarCollapsed;

    return (
      <div
        className={`flex h-full flex-col bg-white ${
          isMobile
            ? ""
            : "rounded-[22px] border border-slate-200/80 shadow-[0_4px_20px_-12px_rgba(15,23,42,0.08)] overflow-hidden"
        }`}
      >
        <div
          className={`flex items-center gap-2.5 px-3.5 py-4 ${
            collapsed ? "justify-center" : "justify-between"
          }`}
        >
          {!collapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-700 text-xs font-bold text-white">
                {getInitials(user.full_name)}
              </span>
              <span className="truncate text-sm font-semibold text-slate-900">{firstName}</span>
            </div>
          )}
          {!isMobile ? (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setSidebarCollapsed((p) => !p)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="rounded-full p-1.5 text-slate-400 transition-colors hover:bg-slate-200/60 hover:text-slate-700"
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
              className="rounded-full p-1.5 text-slate-400 hover:bg-slate-200/60"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <nav className="mt-1 space-y-1 px-2.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                suppressHydrationWarning
                key={item.id}
                type="button"
                title={collapsed ? item.label : undefined}
                onClick={item.onClick}
                className={`flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-[13px] font-medium transition-all ${
                  collapsed ? "justify-center" : "justify-between"
                } ${
                  item.active
                    ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/70"
                    : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      item.active ? "text-blue-700" : "text-slate-400"
                    }`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && item.badge !== undefined && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      item.id === "notifications"
                        ? "bg-blue-700 text-white"
                        : "bg-slate-200/80 text-slate-600"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto p-3 space-y-2">
          {!collapsed && (
            <select
              suppressHydrationWarning
              value={uiLang}
              onChange={(e) => {
                const next = e.target.value as UILangPref;
                setUiLang(next);
                if (!draft && messages.length === 1 && messages[0].id === "welcome") {
                  setMessages([{ id: "welcome", sender: "assistant", text: WELCOME_MESSAGES[next] }]);
                }
              }}
              aria-label="Assistant language"
              className="w-full rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="auto">Auto · MR / HI / EN</option>
              <option value="mr">मराठी (Marathi)</option>
              <option value="hi">हिन्दी (Hindi)</option>
              <option value="en">English</option>
            </select>
          )}
          <button
            suppressHydrationWarning
            type="button"
            onClick={() => {
              logout();
              router.push("/login");
            }}
            title={collapsed ? "Sign out" : undefined}
            className={`flex w-full items-center justify-center gap-2 rounded-full border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 shadow-sm transition-all hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 active:scale-[0.98] ${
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
    <div className="flex h-dvh w-full gap-2.5 overflow-hidden bg-[#eef2f7] p-2 sm:p-2.5 lg:gap-3 lg:p-3">
      {/* Desktop Left Sidebar */}
      <aside
        className={`hidden shrink-0 transition-all duration-200 lg:block ${
          sidebarCollapsed ? "w-[68px]" : "w-[228px]"
        }`}
      >
        {renderSidebarInner(false)}
      </aside>

      {/* Mobile Left Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" onClick={() => setMobileMenuOpen(false)}>
          <div className="fixed inset-0 bg-slate-950/35 backdrop-blur-sm" />
          <div
            className="relative z-10 h-full w-[256px] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarInner(true)}
          </div>
        </div>
      )}

      {/* Main Content Split (Curved Bento Panes with Crisp Gaps — EXACT Image 1!) */}
      <div className="relative flex min-w-0 flex-1 gap-2.5 overflow-hidden lg:gap-3">
        {/* Center Column */}
        <div
          className={`flex min-w-0 flex-1 flex-col ${
            view === "chat"
              ? "gap-2.5"
              : "overflow-hidden rounded-[22px] border border-slate-200/80 bg-white shadow-[0_4px_20px_-12px_rgba(15,23,42,0.08)]"
          }`}
        >
          {/* Mobile menu icon on non-chat views */}
          {view !== "chat" && (
            <button
              suppressHydrationWarning
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="fixed left-5 top-5 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}

          {/* ========== CHAT VIEW (Curved Chat Card + Separate Curved Composer Card!) ========== */}
          {view === "chat" && (
            <>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[22px] border border-slate-200/80 bg-white shadow-[0_4px_20px_-12px_rgba(15,23,42,0.08)]">
              <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-100 bg-white px-4 sm:px-5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setMobileMenuOpen(true)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 lg:hidden"
                    aria-label="Open menu"
                  >
                    <Menu className="h-4 w-4" />
                  </button>
                  <CategoryIcon className="h-4 w-4 shrink-0 text-blue-700" />
                  <h1 className="truncate text-[15px] font-semibold tracking-tight text-slate-900">
                    {categoryTitle}
                  </h1>
                  {draftReady && (
                    <span className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 sm:inline-flex">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Ready
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => resetChat()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50/80 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">New chat</span>
                  </button>

                  {/* Desktop toggle when Details panel is collapsed */}
                  {!detailsOpen && (
                    <button
                      suppressHydrationWarning
                      type="button"
                      onClick={() => setDetailsOpen(true)}
                      className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50/80 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 lg:inline-flex"
                    >
                      <PanelRightOpen className="h-3.5 w-3.5" />
                      Details
                    </button>
                  )}

                  {/* Mobile manual Details button (NEVER auto-pops on prompt!) */}
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setMobileDetailsOpen(true)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium lg:hidden ${
                      draftReady
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-slate-50/80 text-slate-700"
                    }`}
                  >
                    <PanelRightOpen className="h-3.5 w-3.5" />
                    <span>Details</span>
                  </button>
                </div>
              </header>

              <main className="no-scrollbar flex-1 overflow-y-auto bg-white px-4 py-5 sm:px-6">
                <div className="mx-auto max-w-2xl space-y-4">
                  {chatError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
                      {chatError}
                    </div>
                  )}

                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex items-start gap-2.5 ${
                        m.sender === "citizen" ? "justify-end" : "justify-start"
                      }`}
                    >
                      {m.sender === "assistant" && (
                        <span
                          className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                            m.isGuardrail
                              ? "bg-amber-100 text-amber-700"
                              : "bg-blue-50 text-blue-700"
                          }`}
                        >
                          {m.isGuardrail ? (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                        </span>
                      )}

                      <div
                        className={`max-w-[84%] space-y-2 rounded-[18px] px-4 py-3 text-sm leading-relaxed ${
                          m.sender === "citizen"
                            ? "rounded-br-[6px] bg-blue-700 text-white shadow-sm"
                            : m.isGuardrail
                              ? "rounded-bl-[6px] border border-amber-200 bg-amber-50 text-amber-950"
                              : "rounded-bl-[6px] border border-slate-200/70 bg-[#f5f7fb] text-slate-800"
                        }`}
                      >
                        <div className="whitespace-pre-line">{m.text}</div>
                        {m.trackingPreview && (
                          <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700">
                            <div className="font-mono font-bold text-slate-900">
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
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                          <User className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </div>
                  ))}

                  {/* Shimmer skeleton instead of plain spinner */}
                  {chatLoading && <ChatMessageSkeleton />}

                  <div ref={messagesEndRef} />
                </div>
              </main>
              </div>

              {renderComposer(true)}
            </>
          )}

          {/* ========== HOME VIEW (Calm, Zero-Scroll + Snapshot Graph) ========== */}
          {view === "home" && (
            <>
              <main className="flex flex-1 flex-col justify-center overflow-hidden">
                <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 sm:px-6">
                  <div className="pt-2">
                    <h1 className="inline-block rounded-2xl bg-sky-100 px-4 py-1.5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                      Welcome, {firstName}!
                    </h1>
                    <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-400 sm:text-[28px]">
                      How can I help you today?
                    </p>
                  </div>

                  {/* Single Clickable Complaint Snapshot Card with Donut & Bars */}
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setView("records")}
                    className="group flex w-full flex-col items-center gap-5 rounded-3xl border border-slate-200/90 bg-white p-5 text-left shadow-[0_6px_28px_-16px_rgba(15,23,42,0.12)] transition-all hover:border-blue-300 hover:shadow-[0_10px_32px_-16px_rgba(29,78,216,0.2)] sm:flex-row sm:p-6"
                  >
                    <ComplaintDonut
                      total={stats.total}
                      active={stats.active}
                      review={stats.review}
                      resolved={stats.resolved}
                    />

                    <div className="w-full flex-1 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          Complaint Snapshot
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 transition-transform group-hover:translate-x-0.5">
                          View all <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </div>

                      <div className="space-y-2 text-xs">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-slate-600">
                            <span className="flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-full bg-blue-700" />
                              In Progress
                            </span>
                            <span className="font-semibold text-slate-900">{stats.active}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-blue-700 transition-all duration-500"
                              style={{
                                width: `${stats.total > 0 ? Math.max(stats.active > 0 ? 10 : 0, (stats.active / stats.total) * 100) : 0}%`,
                              }}
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-slate-600">
                            <span className="flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-full bg-slate-500" />
                              Pending Review
                            </span>
                            <span className="font-semibold text-slate-900">{stats.review}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-slate-500 transition-all duration-500"
                              style={{
                                width: `${stats.total > 0 ? Math.max(stats.review > 0 ? 10 : 0, (stats.review / stats.total) * 100) : 0}%`,
                              }}
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-slate-600">
                            <span className="flex items-center gap-1.5">
                              <span className="h-2 w-2 rounded-full bg-emerald-500" />
                              Resolved
                            </span>
                            <span className="font-semibold text-slate-900">{stats.resolved}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                              style={{
                                width: `${stats.total > 0 ? Math.max(stats.resolved > 0 ? 10 : 0, (stats.resolved / stats.total) * 100) : 0}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </button>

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
                          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-all hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-800"
                        >
                          <Icon className="h-3.5 w-3.5 text-blue-700" />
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

          {/* ========== RECORDS VIEW ========== */}
          {view === "records" && (
            <main className="no-scrollbar flex-1 overflow-y-auto">
              <div className="mx-auto max-w-3xl space-y-5 px-5 py-8 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                      My Complaints
                    </h1>
                    <p className="mt-0.5 text-xs text-slate-500">
                      View, search, and open any grievance you have submitted.
                    </p>
                  </div>
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      resetChat();
                      setView("chat");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" /> New Complaint
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      suppressHydrationWarning
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search ticket code, issue, taluka..."
                      className="w-full rounded-full border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-4 text-xs focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  {["ALL", "Pending Human Review", "In Progress", "Resolved"].map((st) => (
                    <button
                      suppressHydrationWarning
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors ${
                        statusFilter === st
                          ? "border-blue-700 bg-blue-700 text-white"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {st === "ALL" ? "All" : st === "Pending Human Review" ? "In Review" : st}
                    </button>
                  ))}
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setSortOrder((p) => (p === "newest" ? "oldest" : "newest"))}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-700"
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
                        className="h-24 animate-pulse rounded-2xl border border-slate-200/70 bg-slate-50"
                      />
                    ))}
                  </div>
                )}
                {grievancesQ.error && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                    {grievancesQ.error.message}
                  </div>
                )}
                {!grievancesQ.isLoading && filteredGrievances.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-10 text-center">
                    <p className="text-sm font-medium text-slate-700">No complaints found</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Start a new complaint chat or adjust your filter.
                    </p>
                  </div>
                )}

                <div className="space-y-5">
                  {groupedGrievances.map((group) => (
                    <section key={group.label} className="space-y-2.5">
                      <div className="flex items-center gap-2 px-1">
                        <h2 className="text-xs font-semibold text-slate-500">{group.label}</h2>
                        <span className="h-px flex-1 bg-slate-100" />
                        <span className="text-[11px] font-medium text-slate-400">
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
                            className="block w-full rounded-2xl border border-slate-200/80 bg-white p-4 text-left transition-all hover:border-blue-300 hover:shadow-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-bold text-slate-900">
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
                            <p className="mt-2 text-sm text-slate-800">
                              {g.ai_summary || "Grievance record"}
                            </p>
                            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                              <div className="flex flex-wrap items-center gap-3">
                                <span>Dept: {g.department_id}</span>
                                <span>{g.broad_location_taluka}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-3">
                                <span className="inline-flex items-center gap-1 text-slate-500">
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

          {/* ========== INLINE COMPLAINT DETAIL VIEW (Persistent Sidebar — NO Old AppShell Header!) ========== */}
          {view === "detail" && (
            <main className="no-scrollbar flex-1 overflow-y-auto">
              <div className="mx-auto max-w-4xl space-y-5 px-5 py-6 sm:px-7">
                {/* Compact Back Row */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => {
                      setJustSubmittedTickets([]);
                      setView("records");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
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
                    className="inline-flex items-center gap-1.5 rounded-full bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    New Complaint
                  </button>
                </div>

                {/* Freshly Submitted Confirmation Banner (with multi-ticket switcher if 2+ tickets!) */}
                {justSubmittedTickets.length > 0 && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      {justSubmittedTickets.length > 1
                        ? `All ${justSubmittedTickets.length} complaints submitted successfully as separate tickets!`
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
                              className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                                active
                                  ? "bg-emerald-700 text-white shadow-sm"
                                  : "border border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-100"
                              }`}
                            >
                              {idx + 1}. {t.tracking_code} · Dept {t.department_id}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {detailQ.isLoading && (
                  <div className="space-y-4">
                    <div className="h-44 animate-pulse rounded-2xl border border-slate-200/70 bg-slate-50" />
                    <div className="h-32 animate-pulse rounded-2xl border border-slate-200/70 bg-slate-50" />
                  </div>
                )}

                {detailQ.error && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
                    {detailQ.error.message}
                  </div>
                )}

                {detailQ.data && (
                  (() => {
                    const d = detailQ.data;
                    const sortedHistory = [...d.status_history].sort(
                      (a, b) =>
                        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
                    );
                    return (
                      <div className="space-y-5">
                        {/* Primary Complaint Card */}
                        <div className="rounded-2xl border border-slate-200/80 bg-[#fbfcfd] p-5 sm:p-6">
                          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/70 pb-4">
                            <div>
                              <h1 className="font-mono text-xl font-bold tracking-tight text-slate-900">
                                {d.grievance.tracking_code}
                              </h1>
                              <p className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="h-3.5 w-3.5 text-slate-400" />
                                  Submitted: {formatDateTime(d.submission_date || d.grievance.created_at)}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3.5 w-3.5 text-slate-400" />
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

                          {/* Clean Metadata Strip */}
                          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <p className="text-[11px] text-slate-400">Department</p>
                              <p className="mt-0.5 text-xs font-semibold text-slate-900">
                                {d.grievance.department_id}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <p className="text-[11px] text-slate-400">Category</p>
                              <p className="mt-0.5 text-xs font-semibold text-slate-900">
                                {d.grievance.category_id}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <p className="text-[11px] text-slate-400">Location</p>
                              <p className="mt-0.5 text-xs font-semibold text-slate-900">
                                {d.grievance.broad_location_locality
                                  ? `${d.grievance.broad_location_locality}, ${d.grievance.broad_location_taluka}`
                                  : d.grievance.broad_location_taluka}
                              </p>
                            </div>
                            <div className="rounded-xl border border-slate-200/70 bg-white p-3">
                              <p className="text-[11px] text-slate-400">Language</p>
                              <p className="mt-0.5 text-xs font-semibold uppercase text-slate-900">
                                {d.detected_language || "en"}
                              </p>
                            </div>
                          </div>

                          {/* Description */}
                          <div className="mt-5 space-y-3">
                            <div>
                              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                                Complaint Description
                              </h2>
                              <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-800">
                                {d.complaint_text}
                              </p>
                            </div>

                            {d.grievance.policy_gate_reason && (
                              <div className="rounded-xl border border-slate-200/70 bg-white px-3.5 py-2.5 text-xs text-slate-600">
                                <strong className="text-slate-800">Policy Routing:</strong>{" "}
                                {d.grievance.policy_gate_reason}
                              </div>
                            )}

                            {d.attachments && d.attachments.length > 0 && (
                              <AttachmentGallery attachments={d.attachments} />
                            )}

                            {d.resolution_text && (
                              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                                <strong className="block text-xs uppercase tracking-wide text-emerald-700">
                                  Officer Resolution
                                </strong>
                                <span className="mt-1 block">{d.resolution_text}</span>
                              </div>
                            )}
                          </div>

                          {/* Citizen Verification Feedback */}
                          {d.grievance.status === "Resolved" && (
                            <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-4">
                              <h3 className="text-sm font-semibold text-slate-900">
                                Verify Resolution
                              </h3>
                              <p className="mt-0.5 text-xs text-slate-500">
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
                                className="mt-2.5 w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs focus:border-blue-600 focus:bg-white focus:outline-none"
                              />
                              <div className="mt-3 flex flex-wrap gap-2.5">
                                <button
                                  suppressHydrationWarning
                                  type="button"
                                  disabled={feedbackMut.isPending}
                                  onClick={() => feedbackMut.mutate("CONFIRMED")}
                                  className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  Confirm Resolved (Close)
                                </button>
                                <button
                                  suppressHydrationWarning
                                  type="button"
                                  disabled={feedbackMut.isPending}
                                  onClick={() => feedbackMut.mutate("DISPUTED")}
                                  className="rounded-full bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  Dispute &amp; Reopen
                                </button>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Status Timeline Card */}
                        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6">
                          <h2 className="text-sm font-semibold text-slate-900">Status History</h2>
                          <div className="mt-4 space-y-3">
                            {sortedHistory.map((h) => (
                              <div
                                key={h.id}
                                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200/70 bg-[#f8fafc] px-3.5 py-2.5 text-xs"
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold text-slate-900">
                                    {h.old_status
                                      ? `${h.old_status} → ${h.new_status}`
                                      : h.new_status}
                                  </span>
                                  <span className="ml-2 text-slate-400">
                                    ({h.changed_by_actor})
                                  </span>
                                  {h.notes && <p className="mt-1 text-slate-600">{h.notes}</p>}
                                </div>
                                <span className="shrink-0 text-[11px] text-slate-400">
                                  {formatDateTime(h.created_at)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })()
                )}
              </div>
            </main>
          )}

          {/* ========== NOTIFICATIONS VIEW ========== */}
          {view === "notifications" && (
            <main className="no-scrollbar flex-1 overflow-y-auto">
              <div className="mx-auto max-w-2xl space-y-5 px-5 py-8 sm:px-6">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900">Updates</h1>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Notifications for your submitted complaints.
                  </p>
                </div>

                {notifications.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-10 text-center text-xs text-slate-400">
                    No updates yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`rounded-2xl border p-4 text-xs transition-colors ${
                          n.is_read
                            ? "border-slate-200/80 bg-slate-50/70 text-slate-600"
                            : "border-blue-200 bg-blue-50/70 text-slate-900"
                        }`}
                      >
                        <p className="text-sm leading-relaxed">{n.message}</p>
                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                          <span>{n.channel}</span>
                          {!n.is_read && (
                            <button
                              suppressHydrationWarning
                              type="button"
                              onClick={() => markReadMut.mutate(n.id)}
                              className="font-semibold text-blue-700 hover:underline"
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

        {/* Docked Right Details Card on Desktop Chat View (Curved Bento Card with Crisp Gap!) */}
        {view === "chat" && detailsOpen && (
          <aside className="hidden h-full w-[308px] shrink-0 overflow-hidden rounded-[22px] border border-slate-200/80 bg-white shadow-[0_4px_20px_-12px_rgba(15,23,42,0.08)] lg:block xl:w-[332px]">
            {renderDetailsContent(false)}
          </aside>
        )}
      </div>

      {/* Expanded Full-Screen Complaint Details Modal (No Cramped Scrolling!) */}
      {detailsExpanded && draft?.draft_id && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm sm:p-6"
          onClick={() => setDetailsExpanded(false)}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-[26px] border border-slate-200/90 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Expanded Modal Header */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 bg-white px-6 py-4">
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
                  <CategoryIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-lg font-bold tracking-tight text-slate-900">
                      {hasRealCategory ? categoryTitle : "Complaint Draft"}
                    </h2>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        draftReady
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-blue-50 text-blue-700"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          draftReady ? "bg-emerald-500" : "bg-blue-600"
                        }`}
                      />
                      {draftReady ? "Ready to submit" : "Collecting details"}
                    </span>
                  </div>
                  {subcategoryTitle && (
                    <p className="truncate text-xs text-slate-500">{subcategoryTitle}</p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setIsEditingDraft((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  {isEditingDraft ? "Done editing" : "Edit details"}
                </button>
                <button
                  suppressHydrationWarning
                  type="button"
                  onClick={() => setDetailsExpanded(false)}
                  title="Close full view"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <Minimize2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Expanded 2-Column Body */}
            <div className="no-scrollbar flex-1 overflow-y-auto p-6">
              <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
                {/* Left Column: Structured Info */}
                <div className="space-y-5 md:col-span-7">
                  {!isEditingDraft ? (
                    <>
                      <div className="rounded-2xl border border-slate-200/80 bg-[#f8fafc] p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Description
                        </p>
                        <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-800">
                          {hasRealCategory
                            ? confirmedDesc
                            : "Describe your civic issue in the chat to craft the full description."}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
                          <p className="text-[11px] text-slate-400">Location</p>
                          <p className="mt-1 flex items-start gap-1 text-xs font-semibold text-slate-800">
                            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                            <span>
                              {confirmedLocality && confirmedTaluka
                                ? `${confirmedLocality}, ${confirmedTaluka}`
                                : confirmedLocality || confirmedTaluka || "Pending"}
                            </span>
                          </p>
                        </div>
                        <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
                          <p className="text-[11px] text-slate-400">Urgency</p>
                          <div className="mt-1">
                            <PriorityBadge priority={draft.extraction.urgency || "MEDIUM"} />
                          </div>
                        </div>
                        <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
                          <p className="text-[11px] text-slate-400">Match</p>
                          <p className="mt-1 text-sm font-bold text-slate-900">
                            {Math.round((draft.extraction.confidence || 0) * 100)}%
                          </p>
                        </div>
                        <div className="rounded-2xl border border-slate-200/80 bg-white p-3">
                          <p className="text-[11px] text-slate-400">Created</p>
                          <p className="mt-1 text-xs font-semibold text-slate-800">
                            {createdDateLabel || "Today"}
                          </p>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-[#f8fafc] p-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600">
                            Category
                          </label>
                          <select
                            suppressHydrationWarning
                            value={confirmedCatId}
                            onChange={(e) => setConfirmedCatId(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                          >
                            {categoriesQ.data?.map((c) => (
                              <option key={c.category_id} value={c.category_id}>
                                {c.category} — {c.subcategory}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600">
                            Taluka
                          </label>
                          <select
                            suppressHydrationWarning
                            value={confirmedTaluka}
                            onChange={(e) => setConfirmedTaluka(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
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
                        <label className="mb-1 block text-xs font-medium text-slate-600">
                          Locality / Landmark
                        </label>
                        <input
                          suppressHydrationWarning
                          value={confirmedLocality}
                          onChange={(e) => setConfirmedLocality(e.target.value)}
                          placeholder="Area, ward, or landmark"
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-600">
                          Summary
                        </label>
                        <textarea
                          suppressHydrationWarning
                          rows={4}
                          value={confirmedDesc}
                          onChange={(e) => setConfirmedDesc(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Also Detected Separate Complaints */}
                  {draft.extraction.additional_issue_records &&
                    draft.extraction.additional_issue_records.length > 0 && (
                      <div className="space-y-2.5 rounded-2xl border border-blue-200/80 bg-blue-50/40 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-blue-900">
                            Also Detected ({draft.extraction.additional_issue_records.length})
                          </p>
                          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-semibold text-blue-800">
                            Auto-split into separate tickets
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {draft.extraction.additional_issue_records.map((sec, idx) => (
                            <div
                              key={`${sec.category_id}-${idx}`}
                              className="rounded-xl border border-blue-200/70 bg-white p-3 text-xs"
                            >
                              <p className="font-semibold text-slate-900">
                                {idx + 2}. {sec.category_name}
                                {sec.subcategory ? ` → ${sec.subcategory}` : ""}
                              </p>
                              <p className="mt-1 leading-relaxed text-slate-600">
                                {sec.description}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>

                {/* Right Column: Safety, Needed Next, Evidence */}
                <div className="space-y-4 md:col-span-5">
                  {draft.extraction.safety_advisory && (
                    <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                      <span>{draft.extraction.safety_advisory}</span>
                    </div>
                  )}

                  {draft.extraction.missing_fields &&
                    draft.extraction.missing_fields.length > 0 && (
                      <div className="rounded-2xl border border-slate-200/80 bg-[#f8fafc] p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Helpful to add
                        </p>
                        <ul className="mt-2 space-y-1.5">
                          {draft.extraction.missing_fields.map((field) => (
                            <li
                              key={field}
                              className="flex items-center gap-2 text-xs text-slate-700"
                            >
                              <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                              <span>{formatMissingField(field)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                  <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Evidence ({attachments.length})
                      </p>
                      <button
                        suppressHydrationWarning
                        type="button"
                        disabled={chatLoading}
                        onClick={() => photoInputRef.current?.click()}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add photo
                      </button>
                    </div>
                    {attachments.length > 0 ? (
                      <div className="mt-2.5">
                        <AttachmentGallery attachments={attachments} />
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-slate-400">
                        No photos attached yet (optional).
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Expanded Modal Footer */}
            {!draft.submitted_grievance && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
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
                  className="rounded-full px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                >
                  Discard draft
                </button>
                <div className="flex items-center gap-2.5">
                  <button
                    suppressHydrationWarning
                    type="button"
                    onClick={() => setDetailsExpanded(false)}
                    className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Back to chat
                  </button>
                  <button
                    suppressHydrationWarning
                    type="button"
                    disabled={chatLoading || !hasRealCategory}
                    onClick={async () => {
                      await handleConfirmSubmit();
                      setDetailsExpanded(false);
                    }}
                    className={`inline-flex items-center gap-2 rounded-full px-6 py-2 text-xs font-semibold text-white shadow-sm transition-all disabled:opacity-50 ${
                      draftReady
                        ? "bg-emerald-600 hover:bg-emerald-700"
                        : "bg-blue-700 hover:bg-blue-800"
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
                        : "Confirm & Submit Complaint"
                      : "Submit Draft"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile-only Details Drawer (Opens ONLY when user clicks Details button) */}
      {view === "chat" && mobileDetailsOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end lg:hidden"
          onClick={() => setMobileDetailsOpen(false)}
        >
          <div className="fixed inset-0 bg-slate-950/35 backdrop-blur-sm" />
          <div
            className="relative z-10 h-full w-full max-w-[340px] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderDetailsContent(true)}
          </div>
        </div>
      )}

      {/* Track Ticket Modal */}
      {trackModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
          onClick={() => setTrackModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Track Complaint Ticket</h3>
              <button
                suppressHydrationWarning
                type="button"
                onClick={() => setTrackModalOpen(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Enter your tracking code (e.g. GRV-LIVE-A1B2C3) to check live status.
            </p>
            <form onSubmit={handleTrackLookup} className="mt-4 flex gap-2">
              <input
                suppressHydrationWarning
                value={trackInput}
                onChange={(e) => setTrackInput(e.target.value)}
                placeholder="GRV-LIVE-..."
                className="flex-1 rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm focus:border-blue-600 focus:bg-white focus:outline-none"
              />
              <button
                suppressHydrationWarning
                type="submit"
                disabled={trackingLoading}
                className="rounded-full bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {trackingLoading ? "..." : "Track"}
              </button>
            </form>

            {trackError && (
              <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {trackError}
              </p>
            )}

            {trackResult && (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">
                    {trackResult.tracking_code}
                  </span>
                  <StatusBadge status={trackResult.status} />
                </div>
                <p className="text-slate-600">
                  Dept: <strong>{trackResult.department_id}</strong> · Taluka:{" "}
                  {trackResult.broad_location_taluka} · SLA: {trackResult.sla_days}d
                </p>
                <Link
                  href={`/track/${encodeURIComponent(trackResult.tracking_code)}`}
                  onClick={() => setTrackModalOpen(false)}
                  className="inline-flex items-center gap-1 pt-1 font-semibold text-blue-700 hover:underline"
                >
                  Open full status timeline <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
