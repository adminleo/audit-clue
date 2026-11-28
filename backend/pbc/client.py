"""The only way to call /pbc. Caches every response per transaction ID, never repeats an ID,
logs every attempt with a reason, enforces a per-dataset unit budget and supports dry-run.

Units are counted from our own log of live requests (one per tx_id), which mirrors the
server's transaction_units for everything sent through this client.
"""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import httpx

from backend.config import Config, load
from backend.contracts import Budget, Document, PbcLogEntry, Unavailable

MAX_IDS_PER_REQUEST = 3  # "Three IDs always fit" (SCOPE F13)


class PbcClient:
    def __init__(self, cfg: Config | None = None, http: httpx.Client | None = None):
        self.cfg = cfg or load()
        self.http = http or httpx.Client(timeout=60)
        self.pbc_dir = self.cfg.cache_dir / "pbc"
        self.doc_dir = self.cfg.cache_dir / "docs"
        self.log_path = self.cfg.log_dir / "pbc.jsonl"
        for d in (self.pbc_dir, self.doc_dir, self.cfg.log_dir):
            d.mkdir(parents=True, exist_ok=True)

    # ---- state -----------------------------------------------------------
    def log(self) -> list[PbcLogEntry]:
        if not self.log_path.exists():
            return []
        return [PbcLogEntry.model_validate_json(l) for l in self.log_path.read_text().splitlines() if l.strip()]

    def units_used(self) -> int:
        return sum(e.units_charged for e in self.log() if e.mode == "live")

    def requested_ids(self) -> set[str]:
        return {t for e in self.log() if e.mode == "live" for t in e.tx_ids}

    def cached(self, tx_id: str) -> dict | None:
        p = self.pbc_dir / f"{tx_id}.json"
        return json.loads(p.read_text()) if p.exists() else None

    def received_document_ids(self) -> set[str]:
        return {d["document_id"] for p in self.pbc_dir.glob("*.json") for d in json.loads(p.read_text()).get("documents", [])}

    def _append(self, entry: PbcLogEntry) -> PbcLogEntry:
        with self.log_path.open("a") as f:
            f.write(entry.model_dump_json() + "\n")
        return entry

    def _headers(self) -> dict:
        if not self.cfg.token:
            raise RuntimeError("AUDIT_CLUE_TOKEN missing in .env")
        return {"Authorization": f"Bearer {self.cfg.token}"}

    # ---- request ---------------------------------------------------------
    def request(self, tx_ids: list[str], reason: str, lead_id: str | None = None) -> PbcLogEntry:
        """Request documents for tx_ids. Cached IDs are served from disk and cost nothing."""
        if not reason or len(reason.strip()) < 10:
            raise ValueError("every request needs a written reason (>= 10 chars)")
        tx_ids = list(dict.fromkeys(tx_ids))
        if len(tx_ids) > MAX_IDS_PER_REQUEST:
            raise ValueError(f"at most {MAX_IDS_PER_REQUEST} IDs per request")
        used = self.units_used()
        key = "ac-" + hashlib.sha256(f"{self.cfg.dataset}|{','.join(sorted(tx_ids))}".encode()).hexdigest()[:40]
        base = dict(dataset=self.cfg.dataset, tx_ids=tx_ids, reason=reason, lead_id=lead_id, idempotency_key=key)

        cached = [t for t in tx_ids if self.cached(t) is not None]
        repeat = [t for t in tx_ids if t in self.requested_ids() and t not in cached]
        if cached and len(cached) == len(tx_ids):
            docs = [d["document_id"] for t in cached for d in self.cached(t).get("documents", [])]
            return self._append(PbcLogEntry(**base, mode="cache_hit", budget=Budget(limit=self.cfg.budget, used_before=used, used_after=used), document_ids=docs))
        if cached or repeat:
            return self._append(PbcLogEntry(**base, mode="blocked_repeat", budget=Budget(limit=self.cfg.budget, used_before=used, used_after=used),
                                            error=f"already requested: {sorted(set(cached) | set(repeat))}; request only new IDs"))
        if used + len(tx_ids) > self.cfg.budget:
            return self._append(PbcLogEntry(**base, mode="blocked_budget", budget=Budget(limit=self.cfg.budget, used_before=used, used_after=used),
                                            error=f"budget {self.cfg.budget} would be exceeded ({used} used)"))
        if self.cfg.dry_run:
            return self._append(PbcLogEntry(**base, mode="dry_run", budget=Budget(limit=self.cfg.budget, used_before=used, used_after=used)))

        url = f"{self.cfg.base_url}/api/{self.cfg.dataset}/pbc"
        for attempt in range(5):
            r = self.http.post(url, json={"transaction_ids": tx_ids}, headers={**self._headers(), "Idempotency-Key": key})
            if r.status_code in (429, 503):
                time.sleep(float(r.headers.get("Retry-After", 2 ** attempt)))
                continue
            break
        if r.status_code != 200:
            body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {"message": r.text[:300]}
            return self._append(PbcLogEntry(**base, mode="error", http_status=r.status_code, budget=Budget(limit=self.cfg.budget, used_before=used, used_after=used),
                                            error=f"{body.get('code')}: {body.get('message')} {body.get('reason') or ''}".strip()))
        data = r.json()
        units = int((data.get("metered") or {}).get("transaction_units", len(tx_ids)) or len(tx_ids))
        # Cache the whole response under each ID; documents are attributed per ID when the server says so.
        for t in tx_ids:
            (self.pbc_dir / f"{t}.json").write_text(json.dumps({**data, "_requested_ids": tx_ids}, indent=2))
        return self._append(PbcLogEntry(**base, mode="live", units_charged=units, http_status=200, request_id=data.get("request_id"),
                                        budget=Budget(limit=self.cfg.budget, used_before=used, used_after=used + units),
                                        document_ids=[d["document_id"] for d in data.get("documents", [])],
                                        unavailable=[Unavailable(**u) for u in data.get("unavailable", [])]))

    # ---- documents (downloads are not metered, SCOPE F10) -----------------
    def download(self, document: dict) -> Path:
        meta = Document(dataset=self.cfg.dataset, **{k: document.get(k) for k in ("document_id", "filename", "content_type", "sha256", "bytes")})
        path = self.doc_dir / f"{meta.document_id}__{Path(meta.filename).name}"
        if path.exists():
            return path
        r = self.http.get(f"{self.cfg.base_url}{document['download_path']}", headers=self._headers())
        r.raise_for_status()
        sha = r.headers.get("X-Content-SHA256")
        if sha and hashlib.sha256(r.content).hexdigest() != sha.lower():
            raise RuntimeError(f"checksum mismatch for {meta.document_id}")
        path.write_bytes(r.content)
        return path

    def usage(self) -> dict:
        r = self.http.get(f"{self.cfg.base_url}/api/{self.cfg.dataset}/usage", headers=self._headers())
        r.raise_for_status()
        return r.json()
