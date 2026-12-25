# SamadhanSetu

> **Agentic AI Grievance Redressal Platform** — Transforming traditional submit-and-wait civic portals into an autonomous, multilingual, policy-enforced, and fully observable redressal ecosystem.

SamadhanSetu acts like an expert district grievance officer: it understands **Marathi, Hindi, and English** text or voice complaints through a guardrailed multi-turn conversational intake, retrieves historical precedents via **PostgreSQL `pgvector` RAG**, clusters geo-temporal duplicates without silent ticket drops, enforces the **Grievance Category Master** deterministically in Python (`Sensitive` cases are **never** auto-closed), predicts **SLA breach risks**, and executes idempotent backend actions with full **Langfuse observability** and **`AI_SYSTEM` audit logging**.

---

## Architecture Overview

```text
+---------------------------------------------------------------------------------+
|                   Web Application (`web-dashboard/` — Next.js 15)               |
|         Citizen Chat Portal  |  Department Officer Workbench  |  Admin View     |
+----------------------------------------+----------------------------------------+
                                         | REST / JWT (`/api/v1/*`)
                                         v
+---------------------------------------------------------------------------------+
|                     FastAPI Backend (`backend/` — Python 3.12)                  |
|   Auth & RBAC  |  Catalog & Policy  |  Grievance Lifecycle  |  HITL  |  SLA     |
+----------------------------------------+----------------------------------------+
                                         | Clean Port Interfaces
                                         v
+---------------------------------------------------------------------------------+
|                       Independent AI Core (`ai-core/`)                          |
|  1. Guardrailed Multi-Turn IntakeAgent (`whisper-large-v3` + `gpt-oss-120b`)    |
|  2. LangGraph 6-Node Triage Workflow + `interrupt()` Human-in-the-Loop Pause    |
|     rag_case_memory -> duplicate_cluster_check -> policy_gate_agent ->          |
|     predictive_sla_agent -> [hitl_gate | action_execution]                      |
|  3. Two-Layer PII Redaction -> Langfuse Cloud Traces                            |
+----------------------------------------+----------------------------------------+
                                         |
                                         v
+---------------------------------------------------------------------------------+
|                   PostgreSQL 16 + `pgvector` (`database/`)                      |
|    15 Tables (Relational Master/Operational Data + `vector(768)` HNSW Index)    |
+---------------------------------------------------------------------------------+
```

---

## Core Agentic Capabilities

| # | Capability | Implementation | Execution Model |
| :--- | :--- | :--- | :--- |
| **01** | **Guardrailed Conversational Intake** | Multilingual voice/text intake (`whisper-large-v3` + `openai/gpt-oss-120b`), strict civic-scope guardrail (`OUT_OF_SCOPE` refusal), bounded multi-turn clarification, inline `GRV-...` tracking, and citizen confirmation gate | **1 Groq LLM call / turn** (+ optional Whisper STT) |
| **02** | **Safety & Policy Gatekeeper** | Deterministic `PolicyGate` enforcing Category Master rules (`sensitive`, `identity_hiding`, `auto_resolution_allowed`, `confidence >= 0.80`) | **100% Deterministic Python** (0 LLM calls; sensitive cases **never** auto-close) |
| **03** | **Case Memory (RAG)** | Local `l3cube-pune/indic-sentence-similarity-sbert` (`768-dim`) + `pgvector` HNSW cosine similarity search + optional precedent synthesis | Local embedding + SQL + **0–1 short LLM call** |
| **04** | **Duplicate Detection & Clustering** | Cosine similarity (`>= 0.85`) + same `taluka` + `14-day` window; groups related incidents while preserving every citizen's unique tracking code | **100% Deterministic Math** (Zero silent drops) |
| **05** | **Predictive SLA Intelligence** | Analyzes configured SLA days, historical resolution durations, and backlog to predict breach risk and raise pre-emptive escalation alerts | **100% Deterministic Arithmetic** |
| **06** | **Autonomous Actions + HITL** | LangGraph `interrupt()` pauses high-risk cases; approved/safe cases execute idempotent department assignment, mock work-orders, simulated notifications, and `AI_SYSTEM` audit logs | **Idempotent Backend Tools** |

---

## Monorepo Structure

```text
samadhan-setu/
├── ai-core/            # Independent LangGraph + Groq + Langfuse engine (standalone service on :8001)
├── backend/            # FastAPI REST API server, RBAC, APScheduler SLA scanner (:8000)
├── database/           # SQLAlchemy 2.0 schema, Alembic migrations (`pgvector` HNSW), seed runner
├── web-dashboard/      # Next.js 15 TypeScript web app (Citizen, Officer, and Admin portals, :3000)
├── infrastructure/     # Docker Compose (`postgres`, `backend`, `web-dashboard`, `ai-runner`) & `.env.example`
├── scripts/            # PowerShell automation scripts (`init-db.ps1`, `dev.ps1`, `check-all.ps1`)
└── docs/               # Architecture blueprint, ER diagram, API contracts, and developer guide
```

> **Note:** The standalone Flutter mobile client (`samadhan-mobile`) is maintained in a separate repository and consumes the same `/api/v1/*` REST APIs.

---

## API Reference

### Main Backend API (`http://localhost:8000/api/v1` · Swagger: `/docs`)

| Domain | Endpoints | Description |
| :--- | :--- | :--- |
| **Authentication & Access** | `POST /auth/register`, `POST /auth/register-official`, `POST /auth/login`, `POST /auth/google/mobile`, `GET /auth/me`, `GET /auth/department-requests`, `PATCH /auth/department-requests/{id}`, `GET /auth/officer-requests`, `PATCH /auth/officer-requests/{id}` | Citizen, Department, Officer, and Admin roles; department access is approved by Admin, officer access by its Department |
| **Catalog & Policy** | `GET /categories`, `PATCH /categories/{category_id}`, `GET /departments` | Category Master policies, SLAs, and department directory |
| **Intake & Attachments** | `POST /grievances/intake-draft`, `POST /grievances/attachments`, `GET /grievances/attachments/{id}`, `POST /grievances` | Guardrailed multi-turn chat intake, raw photo evidence upload (non-AI), and grievance submission |
| **Tracking & Feedback** | `GET /grievances/my`, `GET /grievances/track/{tracking_code}`, `POST /grievances/{id}/feedback` | Citizen history, public tracker, resolution confirmation or dispute-reopen loop |
| **Department & Officer Workbench** | `GET /grievances`, `GET /grievances/{id}`, `PATCH /grievances/{id}/assign`, `PATCH /grievances/{id}/status`, `GET /grievances/history/search` | Department-scoped queue, approved officer routing, resolution submission, and `pgvector` precedent search |
| **HITL & Operations** | `GET /approvals/pending`, `POST /approvals/{id}/decide`, `POST /work-orders` | Human-in-the-loop LangGraph checkpoint resume and idempotent mock work-orders |
| **SLA & Governance** | `GET /sla/alerts`, `POST /sla/scan`, `GET /notifications`, `PATCH /notifications/{id}/read`, `GET /analytics/overview`, `GET /audit-logs` | Predictive SLA alerts, notifications, district analytics, and `AI_SYSTEM` audit logs |
| **Health** | `GET /health`, `GET /health/ready` | Service liveness and PostgreSQL/`pgvector` readiness checks |

Official account access follows a two-step approval: a new Department account remains locked until an Admin approves it; an Officer account remains locked until an approved Department manager approves it. New grievances are routed to their policy-selected department and, when an approved officer is available, assigned to the least-loaded officer in that department.

### WhatsApp & Notification Setup

The platform includes a separate, opt-in Meta WhatsApp Cloud API integration. It supports:

- Citizen WhatsApp opt-in, complaint drafting/submission, status tracking, and `STOP` opt-out.
- Automatic submission confirmation and status email/WhatsApp delivery.
- Least-loaded approved officer assignment plus department/officer WhatsApp assignment notifications.
- Signed WhatsApp `ACCEPT <token>` / `ACK <token>` staff actions with expiry and one-time use.
- Durable `notification_deliveries` with retry state and duplicate-event protection.

Configure these values in `infrastructure/.env`:

```env
SMTP_HOST=
SMTP_PORT=587
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM_EMAIL=
SMTP_STARTTLS=true
SMTP_USE_SSL=false

WHATSAPP_VERIFY_TOKEN=
WHATSAPP_APP_SECRET=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_GRAPH_API_VERSION=v23.0
WHATSAPP_TEMPLATE_CITIZEN_SUBMITTED=
WHATSAPP_TEMPLATE_CITIZEN_STATUS=
WHATSAPP_TEMPLATE_STAFF_ASSIGNMENT=
WHATSAPP_TEMPLATE_STAFF_STATUS=
WHATSAPP_TEMPLATE_LANGUAGE=en_US
```

Create and approve the WhatsApp templates in Meta, register the public HTTPS webhook at `POST /api/v1/integrations/whatsapp/webhook`, and configure the matching `GET` verification URL. Meta requires a public HTTPS callback; use a tunnel such as ngrok only for local testing. Real delivery stays disabled until access token, phone number ID, app secret, and templates are configured.

### Standalone AI Core API (`http://localhost:8001` · Swagger: `/docs`)

- `GET /health` — Verifies Groq and Langfuse configuration
- `POST /api/ai/extract-draft` — Runs `IntakeAgent` (Whisper STT + guardrailed multi-turn draft extraction)
- `POST /api/ai/triage` — Runs the 6-node LangGraph triage workflow
- `POST /api/ai/resume` — Resumes paused HITL thread with human decision

---

## Local Setup & Quick Start

### Prerequisites
- **Docker Desktop** (PostgreSQL 16 + `pgvector`)
- **Python 3.12+** (`ai-core` and `backend`)
- **Node.js 20+** (`web-dashboard`)

### 1. Configure Environment Variables
```powershell
Copy-Item infrastructure\.env.example infrastructure\.env
```
Populate `infrastructure/.env` with:
- `GROQ_API_KEY`
- `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, and `LANGFUSE_HOST`
- `JWT_SECRET_KEY`
- `ENABLE_DEMO_AUTH=true` *(for local/hackathon demo logins only)*
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` *(optional; for Google sign-in)*

#### Configure Google sign-in
1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and configure the OAuth consent screen.
2. Create an **OAuth client ID** of type **Web application**.
3. Add `http://localhost:3000` as an authorized JavaScript origin and `http://localhost:8000/api/v1/auth/google/callback` as an authorized redirect URI.
4. Copy the client ID and client secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `infrastructure/.env`. Keep the secret backend-only; do not add it to any `NEXT_PUBLIC_*` variable.
5. Set `GOOGLE_REDIRECT_URI` to the exact redirect URI registered in Google Cloud Console. Set `GOOGLE_FRONTEND_REDIRECT_URI=http://localhost:3000/login` (or your deployed login URL).

This login flow uses Google OAuth/OpenID Connect and does **not** need a Google API key. Google sign-in is optional; citizen email/password login remains available.

For native mobile sign-in, configure Android/iOS OAuth clients for the app identifiers and signing configuration. Set `GOOGLE_SERVER_CLIENT_ID` in the Flutter build to the same Web application client ID configured as backend `GOOGLE_CLIENT_ID`. The app posts the native ID token to `POST /api/v1/auth/google/mobile`; the backend verifies it and issues a normal session. New users become Citizens; a verified email may link an eligible existing account. Admin, pending, and inactive accounts are denied. Never put `GOOGLE_CLIENT_SECRET` in the app.

> If your host machine already runs a local PostgreSQL instance on port `5432`, set `POSTGRES_PORT=5434` (and `@localhost:5434` in `DATABASE_URL` / `SYNC_DATABASE_URL` / `CHECKPOINTER_DATABASE_URL`) in `infrastructure/.env`.

### 2. Initialize Database & Run Full Stack
```powershell
# Initialize PostgreSQL + pgvector and apply Alembic migrations
.\scripts\init-db.ps1

# Start Postgres, FastAPI Backend (:8000), and Next.js Web Dashboard (:3000)
.\scripts\dev.ps1
```

In `development` and `demo`, starting the backend also applies pending Alembic migrations before serving requests. Initial database seeding is still performed by `.\scripts\init-db.ps1`.

### 3. Run Standalone AI Core (`:8001`)
```powershell
.\ai-core\.venv\Scripts\python.exe ai-core\main.py
```

---

## Verification & Testing

```powershell
# AI Core & Backend integration tests (20 tests)
.\ai-core\.venv\Scripts\pytest.exe ai-core\tests backend\tests -v

# Web Dashboard typecheck and production build
npm --prefix web-dashboard run typecheck
npm --prefix web-dashboard run build
```

---

## Security & Responsible AI

- **Zero Auto-Closure of Sensitive Cases:** Sensitive or identity-hiding categories (`C010`, `C017`, `C018`, `C026`, `C030`), low AI confidence (`< 0.80`), missing taluka, or degraded RAG deterministically pause at `Pending Human Review`.
- **Two-Layer PII Redaction:** Personal phone numbers, emails, ID-like strings, and sensitive-case descriptions are scrubbed before traces reach Langfuse.
- **Evidence Integrity:** Citizen-uploaded photo attachments are stored purely as raw officer evidence and are never analyzed or overstated by AI vision models.
- **Simulated External Actions:** All department contacts and webhook dispatches remain safely simulated in demo mode (`is_real_contact=false`).
