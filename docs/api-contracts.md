# SamadhanSetu REST API Contracts (`/api/v1`)

Unified REST contract consumed identically by `samadhan-setu/web-dashboard/` and `samadhan-mobile/`.

## Authentication & Catalog
- `POST /api/v1/auth/register` — Register citizen account (email + bcrypt password + preferred language `en|hi|mr`).
- `POST /api/v1/auth/login` — Standard email/password login returning JWT + `UserProfile`.
- `POST /api/v1/auth/demo-login` — **Disabled by default (`403 Forbidden`)** unless `ENABLE_DEMO_AUTH=true` and `APP_ENV in {development, demo}`.
- `GET /api/v1/auth/me` — Current authenticated user profile.
- `GET /api/v1/categories` / `PATCH /api/v1/categories/{category_id}` (`ADMIN` only; enforces `NOT (sensitive AND auto_resolution_allowed)`).
- `GET /api/v1/departments` — Department directory with mock webhooks (`is_real_contact=false`).

## Grievance Lifecycle & HITL
- `POST /api/v1/grievances/intake-draft` — Phase A: Accepts multipart text and/or audio (`Groq Whisper + Llama 3.3 70B`), saves `GrievanceDraft`, returns localized confirmation prompt & missing fields.
- `POST /api/v1/grievances` — Phase B: Idempotent submission (`idempotency_key`), stores `pgvector` embedding, executes LangGraph triage (`PolicyGate` -> routine auto-route OR `interrupt()` HITL pause), logs `AI_SYSTEM` audit entry.
- `GET /api/v1/grievances/my` — Citizen's grievances.
- `GET /api/v1/grievances/track/{tracking_code}` — Public redacted timeline (`identity_hiding` hides identity & taluka).
- `GET /api/v1/grievances`, `GET /api/v1/grievances/{id}` — RBAC-scoped queue and detail (masks PII when `identity_hiding=true`).
- `GET /api/v1/grievances/history/search` — Semantic/keyword precedent search.
- `PATCH /api/v1/grievances/{id}/assign`, `PATCH /api/v1/grievances/{id}/status` — Officer assignment & resolution evidence submission.
- `POST /api/v1/grievances/{id}/feedback` — Citizen `CONFIRMED` (closes) or `DISPUTED` (automatically reopens ticket).
- `GET /api/v1/approvals/pending`, `POST /api/v1/approvals/{id}/decide` — Resume paused LangGraph HITL checkpoint via `Command(resume=...)`.

## Operations, Governance & Health
- `POST /api/v1/work-orders` — Idempotent mock work-order dispatch.
- `GET /api/v1/sla/alerts`, `POST /api/v1/sla/scan` — Proactive SLA breach & recurrence hotspot scanner.
- `GET /api/v1/notifications`, `PATCH /api/v1/notifications/{id}/read` — Simulated notifications.
- `GET /api/v1/analytics/overview`, `GET /api/v1/audit-logs` — Live DB metrics and `AI_SYSTEM` / `HUMAN_OFFICER` audit trail with Langfuse trace links.
- `GET /api/v1/health`, `GET /api/v1/health/ready` — Liveness & Postgres/`pgvector`/seed readiness probe.
