# SamadhanSetu — Step-by-Step Developer & Operator Walkthrough

Use this guide to understand every module in order and run the full system cleanly.

---

## 1. How the 5 Pieces Fit Together (Read in This Order)

1. **`Data/` (Input Data & Evaluation)**
   - `Data/raw/`: The 3 supplied synthetic CSVs (`department_directory.csv`, `grievance_category_master.csv`, `mock_grievance_history.csv`).
   - `Data/ingestion/`: Validates CSV headers/FKs (`validator.py`), generates 768-dim Marathi/Hindi/English vectors (`embedder.py`), and loads Postgres (`loader.py`).
   - `Data/eval/`: Unseen Marathi/Hindi/adversarial test cases (`unseen_multilingual_eval.json`) + `run_eval.py`.
2. **`samadhan-setu/database/` (Persistence Layer)**
   - `schema.py`: All 14 SQLAlchemy tables including `grievance_drafts` and `grievance_embeddings` (`vector(768)`).
   - `migrations/`: Alembic schema migration (`0001_initial_schema.py`).
   - `seeds/run_seed.py`: Loads CSVs + 800 vectors + 4 demo accounts.
3. **`samadhan-setu/ai-core/` (The Brain — Independent Python Package)**
   - `contracts.py` & `ports.py`: Clean DTOs and `Protocol` interfaces (zero FastAPI/ORM imports).
   - `nodes/intake_node.py`: Groq `whisper-large-v3` audio transcription + `llama-3.3-70b-versatile` structured draft extraction (with deterministic keyword fallback).
   - `rag/retriever.py` & `nodes/intel_node.py`: `pgvector` precedent lookup + 14-day taluka duplicate candidate detection + SLA risk estimation.
   - `policy/policy_gate.py`: Deterministic gatekeeper enforcing Category Master (`sensitive=True` NEVER auto-closes).
   - `nodes/hitl_node.py` & `graph/workflow.py`: LangGraph `interrupt()` pause + `Command(resume=...)` backed by `PostgresSaver`.
   - `observability/pii_redactor.py`: Pre-trace + OpenTelemetry `mask_otel_spans` PII scrubbing for Langfuse.
4. **`samadhan-setu/backend/` (FastAPI REST Server)**
   - `app/repositories/ai_ports.py`: Implements `ai-core` ports against PostgreSQL/`pgvector`.
   - `app/services/grievance_service.py`: Phase A draft -> Phase B triage -> HITL resume -> Citizen dispute auto-reopen + `identity_hiding` PII masking.
   - `app/api/v1/`: Authenticated REST routes shared by Web and Mobile.
5. **Clients (`samadhan-setu/web-dashboard/` + `../samadhan-mobile/`)**
   - `web-dashboard/`: Next.js portal for Citizens, Department Officers, and District Admins.
   - `samadhan-mobile/`: Separate Flutter (Android/iOS) Citizen App hitting the exact same `/api/v1/*` backend.

---

## 2. Exact Steps You Need to Do Next

### Step A — Create `.env` (2 minutes)
1. Copy `samadhan-setu/infrastructure/.env.example` to `samadhan-setu/infrastructure/.env`.
2. Fill in:
   - `GROQ_API_KEY` (from Groq Console)
   - `LANGFUSE_PUBLIC_KEY` & `LANGFUSE_SECRET_KEY` (from Langfuse Cloud)
   - `JWT_SECRET_KEY` (any 32+ char random string)
   - For local demo quick-login buttons: `ENABLE_DEMO_AUTH=true` and `NEXT_PUBLIC_ENABLE_DEMO_AUTH=true`.

### Step B — Start Docker Desktop & Initialize Database
1. Open **Docker Desktop** from the Windows Start Menu and wait until it says **Engine running**.
2. Run:
   ```powershell
   .\samadhan-setu\scripts\init-db.ps1
   ```
   This starts `postgres` (`pgvector:pg16`), runs Alembic migrations, and loads all `20` departments, `30` categories, `800` history records, and `800` embeddings.

### Step C — Launch Backend + Web Dashboard
```powershell
.\samadhan-setu\scripts\dev.ps1
```
- Open Web Portal: `http://localhost:3000`
- Open Swagger Docs: `http://localhost:8000/docs`
- Verify Readiness: `http://localhost:8000/api/v1/health/ready`

### Step D — Run Flutter Citizen Mobile App (Optional Emulator / Device)
```powershell
cd samadhan-mobile
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8000/api/v1 --dart-define=ENABLE_DEMO_AUTH=true
```
*(Use your PC's LAN IP instead of `10.0.2.2` when testing on a physical phone.)*

### Step E — Run All Automated Checks & Live Eval
```powershell
.\samadhan-setu\scripts\check-all.ps1
```
Then run `Data/eval/run_eval.py` with your `.env` loaded to benchmark live Groq Marathi/Hindi accuracy and verify public Langfuse trace links in an incognito browser before recording your 2–5 minute demo video.
