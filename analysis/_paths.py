"""Portable path resolution for zero-unit offline Audit Clue analysis scripts.

Respects `AUDIT_CLUE_DATASET` (default: `practice`) and `AUDIT_CLUE_DATA_DIR`
so scripts work across Windows, macOS, and Linux without hardcoded user paths.
"""

from __future__ import annotations

import os
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
ANALYSIS_DIR = Path(__file__).resolve().parent


def get_dataset() -> str:
    return os.environ.get("AUDIT_CLUE_DATASET", "practice").strip() or "practice"


def get_data_dir() -> Path:
    override = os.environ.get("AUDIT_CLUE_DATA_DIR", "").strip()
    if override:
        return Path(override)
    ds = get_dataset()
    for candidate in (
        REPO_ROOT / "data" / ds / "raw",
        REPO_ROOT / "training",
        REPO_ROOT.parent / "training",
    ):
        if (candidate / "ledger.csv.gz").exists():
            return candidate
    return REPO_ROOT / "data" / ds / "raw"


def get_ledger_path() -> Path:
    return get_data_dir() / "ledger.csv.gz"


def get_records_zip_path() -> Path:
    return get_data_dir() / "records.zip"


def get_cache_dir() -> Path:
    override = os.environ.get("AUDIT_CLUE_CACHE_DIR", "").strip()
    if override:
        return Path(override)
    ds = get_dataset()
    for candidate in (
        REPO_ROOT / "cache" / ds,
        ANALYSIS_DIR / "pbc_cache",
    ):
        if candidate.exists():
            return candidate
    return REPO_ROOT / "cache" / ds
