# SamadhanSetu REST API Contracts (`/api/v1`)

Unified REST contract consumed identically by `samadhan-setu/web-dashboard/` and `samadhan-mobile/`.

## Communications & WhatsApp
- `GET /api/v1/communications/preferences` / `PATCH /api/v1/communications/preferences` — Read or update email/phone grievance notification preferences. The WhatsApp opt-in is completed separately through the verified WhatsApp conversation.
- `POST /api/v1/communications/whatsapp/link-code` — Authenticated endpoint that returns a five-minute, one-time `LINK <code>` command for the account's registered phone number. Send it from that WhatsApp number to link the contact; codes allow at most five guesses, and requests are limited to one per minute.
- `GET /api/v1/integrations/whatsapp/webhook` — Meta webhook verification using `WHATSAPP_VERIFY_TOKEN`.
- `POST /api/v1/integrations/whatsapp/webhook` — Signature-verified Meta inbound event endpoint for consent, complaint drafting/submission, public tracking, opt-out, and secured staff assignment acknowledgement.
- Outbound email/WhatsApp deliveries are persisted and retried through `notification_deliveries`; WhatsApp provider credentials and approved templates are required for real delivery.
- WhatsApp complaint/chat endpoints do not bypass backend RBAC, policy gates, or idempotent grievance submission.

## Authentication & Catalog
- `POST /api/v1/auth/register` — Register citizen account (email + bcrypt password + preferred language `en|hi|mr`).
- `GET /api/v1/auth/departments` — Public department ID/name options used by official registration.
- `POST /api/v1/auth/register-official` — Register a `DEPARTMENT` or `OFFICER` account (name, 10-digit mobile, email, password, department, optional designation/employee ID); creates a locked `PENDING` account.
- `POST /api/v1/auth/login` — Standard email/password login returning JWT + `UserProfile`.
- `POST /api/v1/auth/google/mobile` — JSON body: `{"id_token":"<native Google ID token>"}`. Verifies signature, audience, issuer, expiry, and verified email against backend `GOOGLE_CLIENT_ID`, then returns a normal session response. New users become Citizens; a verified email may link an eligible existing account. Admin, pending, and inactive accounts are denied. The mobile client uses the same Web OAuth client ID as Flutter's `GOOGLE_SERVER_CLIENT_ID`; it must never send the Google client secret.
- `GET /api/v1/auth/google/start`, `GET /api/v1/auth/google/callback` — Start Google OAuth/OpenID Connect and verify Google's callback; configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and the exact `GOOGLE_REDIRECT_URI` in the backend environment.
- `POST /api/v1/auth/google/complete-registration` — Complete a first-time, Google-verified account registration with profile details, password, and optional official designation/employee ID.
- `GET /api/v1/auth/google/link/status`, `POST /api/v1/auth/google/link/start` — Authenticated non-admin users can inspect/link one Google identity. The callback is bound to the current account and requires Google's verified email to match the account email.
- `POST /api/v1/auth/password/forgot`, `POST /api/v1/auth/password/reset` — Request a generic, enumeration-safe reset response, then consume a one-time reset token. Tokens are stored hashed, expire, and reset revokes active access and refresh sessions; the email link keeps its token in the URL fragment so it is not sent in HTTP requests.
- `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout` — Rotate or revoke a refresh session created by Google sign-in/registration.
- `GET /api/v1/auth/department-requests`, `PATCH /api/v1/auth/department-requests/{account_id}` — Admin-only department access approval/rejection.
- `GET /api/v1/auth/officer-requests`, `PATCH /api/v1/auth/officer-requests/{account_id}` — Approved department manager reviews officers for their own department only.
- `POST /api/v1/auth/demo-login` — **Disabled by default (`403 Forbidden`)** unless `ENABLE_DEMO_AUTH=true` and `APP_ENV in {development, demo}`.
- `GET /api/v1/auth/me` — Current authenticated user profile.
- Non-approved accounts cannot log in or use existing tokens; account status and role are reloaded from the database on each authenticated request.
- Password reset email requires SMTP configuration (`SMTP_HOST`, `SMTP_FROM_EMAIL`, and optional paired `SMTP_USERNAME`/`SMTP_PASSWORD`). The endpoint returns `503` for all requests when SMTP is not configured; reset tokens are never returned by the API. Configure these values in the backend environment (`infrastructure/.env`) before offering password recovery to users.
- Never expose the Google client secret or SMTP password to the browser; a Google OAuth API key is not required.
- `GET /api/v1/categories` / `PATCH /api/v1/categories/{category_id}` (`ADMIN` only; enforces `NOT (sensitive AND auto_resolution_allowed)`).
- `GET /api/v1/departments` — Department directory with mock webhooks (`is_real_contact=false`).

## Grievance Lifecycle & HITL
- `POST /api/v1/grievances/intake-draft` — Phase A: Accepts multipart text and/or audio (`Groq Whisper + Llama 3.3 70B`), saves `GrievanceDraft`, returns localized confirmation prompt & missing fields.
- `POST /api/v1/grievances` — Phase B: Idempotent submission (`idempotency_key`), stores `pgvector` embedding, executes LangGraph triage (`PolicyGate` -> routine auto-route OR `interrupt()` HITL pause), logs `AI_SYSTEM` audit entry.
- `GET /api/v1/grievances/my` — Citizen's grievances.
- `GET /api/v1/grievances/track/{tracking_code}` — Public redacted timeline (`identity_hiding` hides identity & taluka).
- `GET /api/v1/grievances`, `GET /api/v1/grievances/{id}` — RBAC-scoped queue and detail; Department accounts see only their department, and PII is masked when `identity_hiding=true`.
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
