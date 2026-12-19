# SamadhanSetu — Step 0 & Step 1 Technical Reference

## 1. Boundary Architecture
- `ai-core/` (`samadhan_ai`) has **zero imports** from `backend/`.
- External I/O is abstracted via `typing.Protocol` ports in `samadhan_ai/ports.py`:
  - `CategoryCatalogPort`
  - `DepartmentDirectoryPort`
  - `VectorSearchPort`
  - `ActionDispatcherPort`
- All inputs and outputs are strictly typed Pydantic v2 models in `samadhan_ai/contracts.py`.

## 2. Database & Vector Configuration
- PostgreSQL 16 + `pgvector` (`vector(768)` + HNSW `vector_cosine_ops`).
- `grievance_categories` enforces DB-level invariants:
  - `sla_days > 0`
  - `NOT (sensitive = TRUE AND auto_resolution_allowed = TRUE)`
- `grievance_drafts` persists Phase A intake extractions prior to citizen confirmation.
- `work_orders` enforces unique `idempotency_key` and `SIMULATED_SENT` mock dispatch status.

## 3. Two-Layer Langfuse PII Redaction
1. **Pre-trace scrubber (`pii_redactor.py`):** Strips emails, phones, Aadhaar-like 12-digit IDs, PANs, and blocked metadata keys (`citizen_id`, `citizen_email`, `citizen_phone`, `exact_address`).
2. **Export-stage OpenTelemetry hook (`mask_otel_spans`):** Registered on `Langfuse(...)` client; scrubs prompt/completion/tool attributes and hard-masks sensitive/identity-hiding payloads as `[REDACTED_SENSITIVE_CASE_CONTENT]`.

## 4. Verification Commands
```powershell
# 1. Initialize Postgres + pgvector, run Alembic, and seed CSVs + 800 embeddings
.\samadhan-setu\scripts\init-db.ps1

# 2. Run standalone ai-core unit & LangGraph HITL tests
.\samadhan-setu\ai-core\.venv\Scripts\pytest.exe samadhan-setu\ai-core\tests -v
```
