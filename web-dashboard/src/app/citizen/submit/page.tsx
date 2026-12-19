"use client";

import React, { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Bot, CheckCircle2, ExternalLink, ImagePlus, RotateCcw, Send, ShieldAlert, User } from "lucide-react";
import { api } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { VoiceRecorderButton } from "@/components/VoiceRecorder";
import { NANDED_TALUKAS, UI_STRINGS } from "@/lib/i18n";
import type { AttachmentItem, IntakeDraftResponse, PublicTrackResponse } from "@/types/api";

interface ChatMessage {
  id: string;
  sender: "assistant" | "citizen";
  text: string;
  isGuardrail?: boolean;
  trackingPreview?: PublicTrackResponse | null;
}

const WELCOME_MSG =
  "नमस्कार! मी SamadhanSetu जिल्हा तक्रार सहाय्यक आहे. कृपया तुमची नागरी तक्रार मराठी, हिंदी किंवा इंग्रजीमध्ये टाइप करा, आवाज रेकॉर्ड करा, किंवा GRV-... ट्रॅकिंग कोड पाठवा.";

const SAMPLE_CHIPS = [
  { label: "मराठी (रस्ता खड्डे)", lang: "mr" as const, text: "भोकर बस स्टँडसमोर रस्त्यावर मोठे खड्डे पडले आहेत, कृपया दुरुस्ती करा." },
  { label: "Incomplete (Multi-Turn)", lang: "mr" as const, text: "आमच्या भागात ३ दिवसांपासून पाणी येत नाही." },
  { label: "Sensitive (Marathi)", lang: "mr" as const, text: "वजिराबाद, नांदेड येथे संध्याकाळी महिलांची छेडछाड होत आहे. कृपया माझी ओळख गुप्त ठेवा." },
  { label: "Off-topic Test", lang: "en" as const, text: "Write Python code and tell me a joke" },
];

export default function CitizenSubmitPage() {
  const router = useRouter();
  const categoriesQ = useQuery({ queryKey: ["categories"], queryFn: api.listCategories });
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [uiLang, setUiLang] = useState<"en" | "hi" | "mr">("mr");
  const [complaintText, setComplaintText] = useState("");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [draft, setDraft] = useState<IntakeDraftResponse | null>(null);
  const [forceShowGate, setForceShowGate] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: "welcome", sender: "assistant", text: WELCOME_MSG },
  ]);

  const [confirmedCatId, setConfirmedCatId] = useState("");
  const [confirmedTaluka, setConfirmedTaluka] = useState("");
  const [confirmedLocality, setConfirmedLocality] = useState("");
  const [confirmedDesc, setConfirmedDesc] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = UI_STRINGS[uiLang];

  const handleResetChat = () => {
    setDraft(null);
    setForceShowGate(false);
    setAttachments([]);
    setPendingPhoto(null);
    setAudioBlob(null);
    setComplaintText("");
    setError(null);
    setMessages([{ id: "welcome", sender: "assistant", text: WELCOME_MSG }]);
  };

  const uploadPhotoToDraft = async (file: File, targetDraftId: string) => {
    const fd = new FormData();
    fd.append("draft_id", targetDraftId);
    fd.append("file", file);
    const uploaded = await api.uploadAttachment(fd);
    setAttachments((prev) => [...prev, uploaded]);
  };

  const handlePhotoPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Photo must be at most 5 MB.");
      return;
    }
    setError(null);
    if (draft?.draft_id) {
      setLoading(true);
      try {
        await uploadPhotoToDraft(file, draft.draft_id);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to upload photo.");
      } finally {
        setLoading(false);
      }
    } else {
      setPendingPhoto(file);
    }
  };

  const handleExtractDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!complaintText.trim() && !audioBlob) return;
    setError(null);
    setLoading(true);

    const userMsgText = complaintText.trim() || "Voice grievance recording attached";
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: "citizen", text: userMsgText },
    ]);

    try {
      const fd = new FormData();
      if (complaintText.trim()) fd.append("text", complaintText.trim());
      fd.append("language_hint", uiLang);
      if (draft?.draft_id) fd.append("draft_id", draft.draft_id);
      if (audioBlob) fd.append("audio_file", audioBlob, "complaint.webm");

      const res = await api.createIntakeDraft(fd);
      const isOffTopic = res.extraction.intent_scope === "OUT_OF_SCOPE";
      const isTrack = res.extraction.intent_scope === "TRACK_GRIEVANCE";

      if (!isOffTopic && !isTrack && res.draft_id) {
        setDraft(res);
        setConfirmedCatId(res.extraction.suggested_category_id);
        setConfirmedTaluka(res.extraction.broad_location_taluka || "");
        setConfirmedLocality(res.extraction.broad_location_locality || "");
        setConfirmedDesc(res.extraction.original_text);
        if (res.attachments && res.attachments.length > 0) {
          setAttachments(res.attachments);
        }
        if (pendingPhoto) {
          await uploadPhotoToDraft(pendingPhoto, res.draft_id);
          setPendingPhoto(null);
        }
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
      setComplaintText("");
      setAudioBlob(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to analyze complaint.");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!draft?.draft_id) return;
    setError(null);
    setLoading(true);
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
      });
      router.push(`/citizen/grievances/${res.grievance.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed.");
    } finally {
      setLoading(false);
    }
  };

  const showConfirmationGate = Boolean(
    draft?.draft_id && (draft.extraction.ready_to_submit || forceShowGate)
  );

  return (
    <AppShell requiredRoles={["CITIZEN", "ADMIN"]}>
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{t.submitTitle} · Guardrailed Chat</h1>
            <p className="text-sm text-slate-600">
              {t.submitSubtitle} (Civic grievance &amp; tracking scope only · Optional photo evidence for officers)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetChat}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" /> New Chat
            </button>
            <select
              value={uiLang}
              onChange={(e) => setUiLang(e.target.value as "en" | "hi" | "mr")}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              <option value="mr">मराठी (MR)</option>
              <option value="hi">हिन्दी (HI)</option>
              <option value="en">English (EN)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {SAMPLE_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => {
                setUiLang(chip.lang);
                setComplaintText(chip.text);
              }}
              className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              {chip.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex items-start gap-2.5 ${m.sender === "citizen" ? "justify-end" : "justify-start"}`}
              >
                {m.sender === "assistant" && (
                  <div className={`rounded-full p-1.5 text-white ${m.isGuardrail ? "bg-amber-700" : "bg-blue-900"}`}>
                    {m.isGuardrail ? <ShieldAlert className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                  </div>
                )}
                <div
                  className={`max-w-[82%] space-y-2 rounded-2xl px-4 py-2.5 text-sm ${
                    m.sender === "citizen"
                      ? "bg-slate-900 text-white"
                      : m.isGuardrail
                        ? "border border-amber-300 bg-amber-50 text-amber-950"
                        : "border border-slate-200 bg-slate-50 text-slate-800"
                  }`}
                >
                  <div>{m.text}</div>
                  {m.trackingPreview && (
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-700">
                      <div className="font-mono font-bold text-slate-900">{m.trackingPreview.tracking_code}</div>
                      <div>
                        Status: <strong>{m.trackingPreview.status}</strong> · Dept: {m.trackingPreview.department_id} · SLA:{" "}
                        {m.trackingPreview.sla_days}d
                      </div>
                    </div>
                  )}
                </div>
                {m.sender === "citizen" && (
                  <div className="rounded-full bg-slate-200 p-1.5 text-slate-800">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={handleExtractDraft} className="border-t border-slate-200 pt-3">
            <textarea
              rows={3}
              value={complaintText}
              onChange={(e) => setComplaintText(e.target.value)}
              placeholder={
                draft?.draft_id && !draft.extraction.ready_to_submit
                  ? "कृपया वरील प्रश्नाचे उत्तर लिहा (उदा. भोकर, बस स्टँड जवळ)..."
                  : "उदा. भोकर बस स्टँडसमोर रस्त्यावर मोठे खड्डे पडले आहेत..."
              }
              className="w-full rounded-xl border border-slate-300 p-3 text-sm focus:border-blue-900 focus:outline-none"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <VoiceRecorderButton onAudioCaptured={(blob) => setAudioBlob(blob)} disabled={loading} />
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePhotoPicked}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <ImagePlus className="h-4 w-4 text-blue-900" />
                  Attach Photo (Evidence)
                </button>
                {audioBlob && (
                  <span className="text-xs font-medium text-emerald-700">
                    Audio ({Math.round(audioBlob.size / 1024)} KB)
                  </span>
                )}
                {pendingPhoto && (
                  <span className="text-xs font-medium text-blue-800">
                    Photo queued: {pendingPhoto.name}
                  </span>
                )}
                {attachments.length > 0 && (
                  <span className="text-xs font-medium text-emerald-700">
                    {attachments.length} photo attached
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {draft?.draft_id && !draft.extraction.ready_to_submit && !forceShowGate && (
                  <button
                    type="button"
                    onClick={() => setForceShowGate(true)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Fill Form Manually
                  </button>
                )}
                <button
                  type="submit"
                  disabled={loading || (!complaintText.trim() && !audioBlob)}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-900 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {loading ? "Analyzing..." : draft?.draft_id ? "Send Reply" : t.confirmDraft}
                </button>
              </div>
            </div>
          </form>
        </div>

        {showConfirmationGate && draft && (
          <div className="rounded-2xl border border-blue-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-blue-900" />
                <h2 className="text-base font-semibold text-slate-900">
                  Citizen Confirmation Gate (Turn {draft.turn_number})
                </h2>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-500">
                <span>Model: {draft.model_used}</span>
                <span>Confidence: {(draft.extraction.confidence * 100).toFixed(0)}%</span>
                {draft.langfuse_trace_url && (
                  <a
                    href={draft.langfuse_trace_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline"
                  >
                    Trace <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>

            {draft.extraction.missing_fields.length > 0 && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Missing details detected: <strong>{draft.extraction.missing_fields.join(", ")}</strong>. Please complete below before submitting.
              </div>
            )}

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">Category</label>
                <select
                  value={confirmedCatId}
                  onChange={(e) => setConfirmedCatId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {categoriesQ.data?.map((c) => (
                    <option key={c.category_id} value={c.category_id}>
                      {c.category_id} · {c.category} — {c.subcategory}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Taluka</label>
                <select
                  value={confirmedTaluka}
                  onChange={(e) => setConfirmedTaluka(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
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
                <label className="block text-xs font-medium text-slate-700">Locality / Area</label>
                <input
                  value={confirmedLocality}
                  onChange={(e) => setConfirmedLocality(e.target.value)}
                  placeholder="Town, ward, or landmark"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Detected Language &amp; Urgency</label>
                <input
                  readOnly
                  value={`${draft.extraction.detected_language.toUpperCase()} · ${draft.extraction.urgency} · ${draft.extraction.sentiment}`}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600"
                />
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-medium text-slate-700">Confirmed Description</label>
              <textarea
                rows={3}
                value={confirmedDesc}
                onChange={(e) => setConfirmedDesc(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"
              />
            </div>

            <AttachmentGallery attachments={attachments} />

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={handleConfirmSubmit}
                disabled={loading}
                className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {loading ? "Submitting..." : t.submitFinal}
              </button>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
