# SamadhanSetu — System Architecture Reference

## 1. High-Level Topology

```mermaid
flowchart LR
    Web["web-dashboard (Next.js 15)"] -->|"HTTPS + JWT"| API["backend (FastAPI + RBAC)"]
    Mob["samadhan-mobile (Flutter / Dart)"] -->|"HTTPS + JWT"| API
    API -->|"Protocol Ports (contracts.py)"| AI["ai-core (LangGraph + Groq + PolicyGate)"]
    AI -->|"mask_otel_spans + CallbackHandler"| LF["Langfuse Cloud (Public Trace Link)"]
    AI -->|"Llama 3.3 70B + Whisper V3"| Groq["Groq Inference API"]
    API <-->|"SQLAlchemy 2.0"| PG["PostgreSQL 16 + pgvector(768)"]
    AI <-->|"HNSW Cosine + PostgresSaver"| PG
```

## 2. Two-Phase LangGraph Lifecycle

```mermaid
stateDiagram-v2
    [*] --> IntakeDraft: Phase A - Text or Audio (Groq Whisper + Llama 3.3)
    IntakeDraft --> CitizenConfirmationGate: Saved to grievance_drafts
    CitizenConfirmationGate --> rag_case_memory: Phase B - Citizen confirms draft
    rag_case_memory --> duplicate_cluster_check: Top-k pgvector precedents
    duplicate_cluster_check --> policy_gate_agent: 14d taluka duplicate check
    policy_gate_agent --> predictive_sla_agent: Category Master rules enforced
    predictive_sla_agent --> hitl_gate: Sensitive OR IdentityHiding OR LowConf OR Missing OR Duplicate
    predictive_sla_agent --> action_execution: Routine AND HighConf AND Complete AND NoDuplicate
    hitl_gate --> action_execution: Officer resumes via Command(resume=...)
    action_execution --> [*]: Assign + WorkOrder + Routine Auto-Resolve (if eligible) + AI_SYSTEM Audit
```

## 3. Non-Negotiable Safety & Privacy Invariants
- `ai-core/` (`samadhan_ai`) has **zero imports** from `backend/`.
- `sensitive=True` or `identity_hiding=True` or `auto_resolution_allowed=False` **never** auto-closes and **always** enters HITL `interrupt()`.
- Duplicate candidates preserve individual tracking IDs (`cluster_members` link without silent merges).
- Two-layer Langfuse PII redaction (`pii_redactor.py` + `mask_otel_spans`) scrubs emails, phones, Gov IDs, PANs, and hard-masks sensitive span bodies.
- `ALLOW_REAL_EXTERNAL_DISPATCH=false` keeps all work-orders (`SIMULATED_SENT`) and notifications (`EMAIL_MOCK` / `IN_APP`) simulated.
