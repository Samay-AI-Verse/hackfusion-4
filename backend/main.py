"""Simple standalone runner for SamadhanSetu FastAPI Backend (`python main.py`)."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parent
_MONOREPO_DIR = _BACKEND_DIR.parent
_VENV_PY = _MONOREPO_DIR / "ai-core" / ".venv" / "Scripts" / "python.exe"

# Auto-delegate to project .venv if launched with system/global Python
if __name__ == "__main__" and _VENV_PY.exists():
    if Path(sys.executable).resolve() != _VENV_PY.resolve():
        raise SystemExit(subprocess.call([str(_VENV_PY), str(Path(__file__).resolve()), *sys.argv[1:]]))

_REPO_ROOT = _MONOREPO_DIR.parent
_AI_CORE_DIR = _MONOREPO_DIR / "ai-core"

for p in (str(_REPO_ROOT), str(_MONOREPO_DIR), str(_BACKEND_DIR), str(_AI_CORE_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import uvicorn

if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=True)
