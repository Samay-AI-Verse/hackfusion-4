"""Backend application package."""

from __future__ import annotations

import sys
from pathlib import Path

_MONOREPO_DIR = Path(__file__).resolve().parents[2]
_REPO_ROOT = _MONOREPO_DIR.parent
for _p in (str(_REPO_ROOT), str(_MONOREPO_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)
