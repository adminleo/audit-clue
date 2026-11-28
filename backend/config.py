"""Runtime config from environment / .env. The dataset name is never hard-coded elsewhere."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")

DATASETS = ("practice", "final")


@dataclass(frozen=True)
class Config:
    dataset: str
    base_url: str
    token: str | None
    dry_run: bool
    budget: int

    @property
    def data_dir(self) -> Path:
        return ROOT / "data" / self.dataset

    @property
    def cache_dir(self) -> Path:
        return ROOT / "cache" / self.dataset

    @property
    def state_dir(self) -> Path:
        return ROOT / "state" / self.dataset

    @property
    def log_dir(self) -> Path:
        return ROOT / "logs" / self.dataset


def load(dataset: str | None = None) -> Config:
    ds = dataset or os.getenv("AUDIT_CLUE_DATASET", "practice")
    if ds not in DATASETS:
        raise ValueError(f"unknown dataset {ds!r}, expected one of {DATASETS}")
    return Config(
        dataset=ds,
        base_url=os.getenv("AUDIT_CLUE_BASE_URL", "https://audit-clue.exe.xyz").rstrip("/"),
        token=os.getenv("AUDIT_CLUE_TOKEN") or None,
        dry_run=os.getenv("AUDIT_CLUE_DRY_RUN", "1") != "0",
        budget=int(os.getenv(f"AUDIT_CLUE_BUDGET_{ds.upper()}", "0")),
    )
