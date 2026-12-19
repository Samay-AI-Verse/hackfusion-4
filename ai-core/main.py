"""Independent runnable FastAPI service & CLI eval entrypoint for SamadhanSetu AI Core."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

_THIS_DIR = Path(__file__).resolve().parent
_VENV_PY = _THIS_DIR / ".venv" / "Scripts" / "python.exe"

# Auto-delegate to local .venv if launched with system/global Python (e.g. IDE Run button)
if __name__ == "__main__" and _VENV_PY.exists():
    if Path(sys.executable).resolve() != _VENV_PY.resolve():
        raise SystemExit(subprocess.call([str(_VENV_PY), str(Path(__file__).resolve()), *sys.argv[1:]]))

import argparse

_REPO_ROOT = _THIS_DIR.parents[1]
for p in (str(_REPO_ROOT), str(_THIS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from fastapi import FastAPI

from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import (
    HumanReviewDecision,
    IntakeDraftInput,
    IntakeDraftOutput,
    TriageInput,
    TriageOutput,
)
from samadhan_ai.engine import SamadhanAIEngine
from tests.fakes import (
    CsvCategoryCatalog,
    CsvDepartmentDirectory,
    Fake768Encoder,
    FakeVectorSearchPort,
    InMemoryActionDispatcher,
)

app = FastAPI(title="SamadhanSetu AI Core Service", version="0.1.0")


def _build_standalone_engine() -> SamadhanAIEngine:
    settings = AICoreSettings()
    return SamadhanAIEngine(
        settings=settings,
        catalog_port=CsvCategoryCatalog(),
        department_port=CsvDepartmentDirectory(),
        vector_port=FakeVectorSearchPort(),
        dispatcher_port=InMemoryActionDispatcher(),
        encoder=Fake768Encoder(),
    )


@app.get("/health")
def health() -> dict[str, str | bool]:
    s = AICoreSettings()
    return {
        "status": "ok",
        "service": "ai-core",
        "llm_model": s.groq_llm_model,
        "groq_configured": bool(s.groq_api_key),
        "langfuse_configured": bool(s.langfuse_public_key and s.langfuse_secret_key),
    }


@app.post("/api/ai/extract-draft", response_model=IntakeDraftOutput)
def extract_draft(payload: IntakeDraftInput) -> IntakeDraftOutput:
    return _build_standalone_engine().extract_intake_draft(payload)


@app.post("/api/ai/triage", response_model=TriageOutput)
def run_triage(payload: TriageInput) -> TriageOutput:
    return _build_standalone_engine().run_triage(payload)


@app.post("/api/ai/resume", response_model=TriageOutput)
def resume_triage(
    thread_id: str,
    tracking_code: str,
    decision: HumanReviewDecision,
    sensitive: bool = False,
) -> TriageOutput:
    return _build_standalone_engine().resume_triage(
        thread_id=thread_id,
        tracking_code=tracking_code,
        decision=decision,
        sensitive=sensitive,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="SamadhanSetu AI Core runner")
    parser.add_argument("--eval", action="store_true", help="Run unseen Marathi/Hindi evaluation suite")
    parser.add_argument("--port", type=int, default=8001, help="HTTP port for standalone AI Core API")
    args = parser.parse_args()

    if args.eval:
        # pyrefly: ignore[missing-import]
        from Data.eval.run_eval import main as run_eval_main

        run_eval_main()
    else:
        import uvicorn

        uvicorn.run("main:app", host="0.0.0.0", port=args.port, reload=True)
