const MISSING_FIELD_LABELS: Record<string, string> = {
  duration_text: "how long the issue has lasted",
  duration: "how long the issue has lasted",
  detailed_description: "more details about the problem",
  broad_location_taluka: "the taluka name",
  broad_location_locality: "the exact area or landmark",
  category: "the issue category",
  issue_subtype: "the specific issue type",
  affected_scope: "who is affected",
};

export function formatReviewReason(raw: string | null | undefined): string | null {
  const txt = (raw || "").trim();
  if (!txt) return null;

  if (txt.includes("MISSING_FIELDS:")) {
    const after = txt.split("MISSING_FIELDS:")[1]?.split(/[;|,]/).map((s) => s.trim()).filter(Boolean) || [];
    const readable = after.map((f) => MISSING_FIELD_LABELS[f] || f.replaceAll("_", " "));
    if (readable.length > 0) {
      return `Needs officer check — citizen did not specify ${readable.join(", ")}.`;
    }
    return "Needs officer check — some details were missing from the report.";
  }

  if (txt.includes("VECTOR_RAG_UNAVAILABLE") || txt.toLowerCase().includes("vector similarity")) {
    return "Queued for manual verification by an officer.";
  }
  if (txt.includes("POLICY_SENSITIVE")) {
    return "Sensitive complaint — routed for private officer review.";
  }
  if (txt.includes("LOW_CONFIDENCE")) {
    return "Queued for officer verification before routing.";
  }
  if (txt.includes("DUPLICATE")) {
    return "A similar complaint was found nearby — please verify.";
  }
  return null;
}

export function formatTimelineTitle(actionType: string): string {
  const key = (actionType || "").toUpperCase();
  if (key.includes("HITL_APPROVE") || key.includes("APPROVE")) return "Approved for Action";
  if (key.includes("HITL_GATE_PAUSED") || key.includes("GATE_PAUSED")) return "Sent for Officer Review";
  if (key.includes("TRIAGE_AND_ROUTE") || key.includes("ROUTE")) return "Assigned to Department";
  if (key.includes("REASSIGN")) return "Transferred to Department";
  if (key.includes("ESCALAT")) return "Escalated for Priority Action";
  if (key.includes("RESOLV")) return "Marked as Resolved";
  if (key.includes("CLOSE")) return "Complaint Closed";
  if (key.includes("REOPEN")) return "Reopened by Citizen";
  if (key.includes("SUBMIT") || key.includes("CREATED")) return "Complaint Submitted";
  if (key.includes("WORK_ORDER")) return "Action Order Created";
  return (actionType || "Update")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatTimelineActor(actor: string): string {
  const key = (actor || "").toUpperCase();
  if (key === "AI_SYSTEM" || key === "SYSTEM") return "System";
  if (key.includes("ADMIN")) return "District Admin";
  if (key.includes("DEPARTMENT")) return "Department";
  if (key.includes("OFFICER")) return "Officer";
  if (key.includes("CITIZEN")) return "Citizen";
  return "Update";
}

export function formatReasoningSummary(raw: string): string {
  const txt = (raw || "").trim();
  if (!txt) return "";

  if (txt.includes("MISSING_FIELDS:")) {
    return formatReviewReason(txt) || "Queued for officer verification — missing details.";
  }
  if (txt.includes("VECTOR_RAG_UNAVAILABLE") || txt.toLowerCase().includes("vector similarity check")) {
    return "This complaint was queued for manual verification by an officer.";
  }
  if (/Gate=|AutoResolved=|Precedents=|Duplicates=/i.test(txt)) {
    return "Complaint details were checked and routed to the concerned department.";
  }
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(txt)) {
    return txt
      .replace(/Officer\s+[0-9a-f-]{36}\s+executed\s+APPROVE\.?/i, "An officer reviewed and approved this complaint.")
      .replace(/Officer\s+[0-9a-f-]{36}\s+executed\s+REASSIGN\.?/i, "An officer transferred this complaint to another department.")
      .replace(/Officer\s+[0-9a-f-]{36}\s+executed\s+ESCALATE\.?/i, "An officer escalated this complaint for urgent action.")
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "")
      .trim();
  }
  return txt
    .replaceAll("HUMAN_VERIFICATION_RECOMMENDED", "Queued for officer review.")
    .replaceAll("POLICY_SENSITIVE_HITL", "Sensitive complaint — sent for private officer review.")
    .replaceAll("LOW_CONFIDENCE_HITL", "Queued for officer verification before routing.")
    .replaceAll("DUPLICATE_CANDIDATE_FOUND", "Similar complaint found nearby — linked for review.");
}
