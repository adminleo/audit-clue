import json

import httpx

from backend.config import Config
from backend.pbc.client import PbcClient


def make(tmp_path, monkeypatch, dry_run=False, budget=3):
    monkeypatch.setattr("backend.config.ROOT", tmp_path)
    calls = []

    def handler(req):
        calls.append(json.loads(req.content))
        ids = calls[-1]["transaction_ids"]
        return httpx.Response(200, json={"request_id": "r1", "documents": [{"document_id": f"D-{i}", "filename": "a.pdf", "content_type": "application/pdf", "download_path": "/x"} for i in ids], "unavailable": [], "metered": {"transaction_units": len(ids)}})

    cfg = Config(dataset="practice", base_url="http://t", token="t", dry_run=dry_run, budget=budget)
    c = PbcClient(cfg, http=httpx.Client(transport=httpx.MockTransport(handler)))
    c.pbc_dir = tmp_path / "pbc"; c.doc_dir = tmp_path / "docs"; c.log_path = tmp_path / "pbc.jsonl"
    c.pbc_dir.mkdir(); c.doc_dir.mkdir()
    return c, calls


def test_cache_repeat_budget_dryrun(tmp_path, monkeypatch):
    c, calls = make(tmp_path, monkeypatch)
    assert c.request(["GJ-2025-0000001"], "first look at lead").mode == "live"
    assert c.request(["GJ-2025-0000001"], "same id again").mode == "cache_hit"
    assert c.request(["GJ-2025-0000001", "GJ-2025-0000002"], "mixed request").mode == "blocked_repeat"
    assert c.request(["GJ-2025-0000003", "GJ-2025-0000004", "GJ-2025-0000005"], "too many units").mode == "blocked_budget"
    assert len(calls) == 1 and c.units_used() == 1
    assert c.received_document_ids() == {"D-GJ-2025-0000001"}


def test_dry_run_sends_nothing(tmp_path, monkeypatch):
    c, calls = make(tmp_path, monkeypatch, dry_run=True)
    assert c.request(["GJ-2025-0000009"], "dry run check").mode == "dry_run"
    assert calls == [] and c.units_used() == 0
