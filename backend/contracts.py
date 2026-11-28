"""Shared contracts. Source of truth for contracts/*.schema.json (see scripts/dump_schemas.py)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, Field

Dataset = Literal["practice", "final"]
PatternId = Literal["P0", "P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10", "P11", "P12", "P13", "PX"]
LeadStatus = Literal["open", "suspect", "proven", "cleared"]
Stance = Literal["supports", "refutes", "neutral"]
DraftStatus = Literal["draft", "ready", "approved", "sent", "rejected", "withdrawn"]
PbcMode = Literal["live", "dry_run", "cache_hit", "blocked_budget", "blocked_repeat", "error"]

TX_PATTERN = r"^GJ-\d{4}-\d{7}$"


def now() -> datetime:
    return datetime.now(timezone.utc)


class Activity(BaseModel):
    entries_prepared: int = 0
    entries_approved: int = 0
    entries_named_in_memo: int = 0


class Person(BaseModel):
    person_id: str = Field(pattern=r"^p-\d+$")
    employee_no: Optional[str] = None
    name: str
    title: Optional[str] = None
    department: Optional[str] = None
    site: Optional[str] = None
    manager_id: Optional[str] = None
    roles: list[str] = []
    approval_limit: Optional[str] = None
    activity: Activity = Activity()


class Signal(BaseModel):
    detector_id: str
    pattern_id: PatternId
    summary: str
    tx_ids: list[str] = []
    zip_paths: list[str] = []
    weight: float = Field(ge=0, le=1)
    base_rate: float = Field(ge=0, le=1, description="Share of comparable people with the same signal")


class CandidateTx(BaseModel):
    tx_id: str = Field(pattern=TX_PATTERN)
    reason: str
    expected_value: float = Field(ge=0, le=1)


class Neighbour(BaseModel):
    person_id: str
    relation: str
    why_not_to_blame: Optional[str] = None


class Lead(BaseModel):
    lead_id: str
    dataset: Dataset
    person_id: str
    pattern_id: PatternId
    hypothesis: str
    signals: list[Signal] = []
    suspicion_score: float = Field(ge=0, le=1)
    status: LeadStatus = "open"
    candidate_tx: list[CandidateTx] = Field(default=[], max_length=3)
    evidence_ids: list[str] = []
    neighbours: list[Neighbour] = []
    created_at: datetime = Field(default_factory=now)
    updated_at: datetime = Field(default_factory=now)


class ComparedTo(BaseModel):
    source: str
    value: str


class EvidenceItem(BaseModel):
    evidence_id: str
    dataset: Dataset
    lead_id: Optional[str] = None
    person_id: Optional[str] = None
    source: Literal["pbc", "zip"]
    document_id: Optional[str] = None
    zip_path: Optional[str] = None
    tx_id: Optional[str] = None
    field: str
    extracted_value: Optional[str] = None
    compared_to: Optional[ComparedTo] = None
    stance: Stance
    quote: str = Field(max_length=500)
    extractor: Literal["rule", "llm", "human"]
    confidence: float = Field(ge=0, le=1)
    page: Optional[int] = None


class Document(BaseModel):
    document_id: str
    dataset: Dataset
    tx_ids: list[str] = []
    filename: str
    content_type: str
    sha256: Optional[str] = None
    bytes: Optional[int] = None
    local_path: Optional[str] = None
    downloaded_at: Optional[datetime] = None


class Budget(BaseModel):
    limit: int
    used_before: int
    used_after: int


class Unavailable(BaseModel):
    reference: str
    status: str
    reason: str


class PbcLogEntry(BaseModel):
    ts: datetime = Field(default_factory=now)
    dataset: Dataset
    tx_ids: list[str]
    reason: str
    lead_id: Optional[str] = None
    mode: PbcMode
    units_charged: int = 0
    budget: Budget
    idempotency_key: str
    http_status: Optional[int] = None
    request_id: Optional[str] = None
    document_ids: list[str] = []
    unavailable: list[Unavailable] = []
    error: Optional[str] = None


class SecondFactor(BaseModel):
    provider: Literal["vonage_verify"] = "vonage_verify"
    request_id: str
    verified_at: Optional[datetime] = None


class Approval(BaseModel):
    phrase: str
    approved_by: str
    approved_at: datetime = Field(default_factory=now)
    second_factor: Optional[SecondFactor] = None


class AccusationResponse(BaseModel):
    accusation_id: Optional[str] = None
    correct: Optional[bool] = None
    raw: dict = {}


class NeighbourCleared(BaseModel):
    person_id: str
    reason: str


class AccusationDraft(BaseModel):
    draft_id: str
    dataset: Dataset
    lead_id: str
    name: str
    employee_id: str
    person_id: str
    transaction_ids: list[str] = Field(min_length=1, max_length=100)
    document_ids: list[str] = Field(min_length=1, max_length=20)
    zip_paths: list[str] = []
    evidence_ids: list[str] = []
    neighbours_cleared: list[NeighbourCleared] = []
    reasoning: str = Field(min_length=50, max_length=4000)
    status: DraftStatus = "draft"
    approval: Optional[Approval] = None
    response: Optional[AccusationResponse] = None
    created_at: datetime = Field(default_factory=now)


class LlmCall(BaseModel):
    """One Gemini call, written to the ClickHouse trail table llm_calls."""
    call_id: str
    ts: datetime = Field(default_factory=now)
    dataset: Dataset
    purpose: Literal["extract", "hypothesis", "reasoning"]
    model: str
    lead_id: Optional[str] = None
    document_id: Optional[str] = None
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: int = 0
    ok: bool = True
    error: Optional[str] = None


SCHEMAS = {
    "person": Person,
    "lead": Lead,
    "evidence": EvidenceItem,
    "document": Document,
    "pbc_log": PbcLogEntry,
    "accusation": AccusationDraft,
    "llm_call": LlmCall,
}
