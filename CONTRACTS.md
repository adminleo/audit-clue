# CONTRACTS

These are the interfaces the lead and sub-sessions A (data/detectors), B (evidence/planner) and C (frontend) build against.
JSON Schemas live in `contracts/*.schema.json` (draft 2020-12). Python mirrors them as Pydantic models in `backend/contracts.py`, TypeScript in `frontend/src/contracts.ts`.
Changes go through the lead: write problems into `CONTRACT-ISSUES.md` and leave the contract as it is.

## Conventions

- `dataset`: `"practice" | "final"`. Always taken from config (`AUDIT_CLUE_DATASET`), never a literal in code.
- IDs: `person_id` = `p-00123` (ledger Preparer/Approver ID, staff directory "Person ID"); `employee_no` = 6 digits; `tx_id` = ledger **Entry number** `GJ-2025-0001234`; `document_id` = as returned by PBC; `zip_path` = path inside the records zip, e.g. `disclosures/all.csv`.
- Timestamps: ISO 8601 UTC. Money: decimal string (`"2524.28"`), never float.
- `pattern_id` from SCOPE.md §4: `P0`…`P13`, or `PX` for a hypothesis outside the list.
- Every object carries `dataset`. Nothing from practice may leak into a final decision.

## Objects

### Person — `person.schema.json`
Master record, built by A from the staff directory plus ledger.
`person_id, employee_no, name, title, department, site, manager_id, roles[] (access role codes, e.g. ap), approval_limit, activity {entries_prepared, entries_approved, entries_named_in_memo}`.

### Signal (embedded in Lead)
One detector hit. `detector_id, pattern_id, summary, tx_ids[], zip_paths[], weight (0..1), base_rate (0..1: share of comparable people with the same signal; routine work → high base_rate → low weight)`.

### Lead — `lead.schema.json`
A hypothesis that one person knowingly did something.
`lead_id, dataset, person_id, pattern_id, hypothesis (one sentence), signals[], suspicion_score (0..1), status, candidate_tx[] (top 3: tx_id, reason, expected_value), evidence_ids[], neighbours[] (person_id, relation, why_not_to_blame), created_at, updated_at`.

`status`:
- `open`: free data points here, no document yet.
- `suspect`: ≥1 supporting EvidenceItem.
- `proven`: ≥2 independent supporting documents and **no** refuting EvidenceItem → an AccusationDraft may be created.
- `cleared`: refuted (e.g. disclosed interest, reversal found) or 2 non-supporting documents.

Transitions belong to the planner (B). The detectors (A) only create `open` leads.

### EvidenceItem — `evidence.schema.json`
One fact read from one document, tied to one field.
`evidence_id, dataset, lead_id|null, person_id|null, source ("pbc"|"zip"), document_id|null, zip_path|null, tx_id|null, field (e.g. "registry.owner", "invoice.payment_terms", "bank_account"), extracted_value, compared_to {source, value}|null, stance ("supports"|"refutes"|"neutral"), quote (verbatim text from the document, ≤500 chars), extractor ("rule"|"llm"|"human"), confidence (0..1), page|null`.
Rule: an LLM-extracted item with `confidence < 0.7` cannot by itself move a lead to `proven`.

### Document (cache record) — `document.schema.json`
`document_id, dataset, tx_ids[] (entries whose request returned it), filename, content_type, sha256, bytes, local_path, downloaded_at`.

### PbcLogEntry — `pbc_log.schema.json`
One line per **attempted** PBC call, appended to `logs/{dataset}/pbc.jsonl`.
`ts, dataset, tx_ids[], reason, lead_id|null, mode ("live"|"dry_run"|"cache_hit"|"blocked_budget"|"blocked_repeat"|"error"), units_charged, budget {limit, used_before, used_after}, idempotency_key, http_status|null, request_id|null, document_ids[], unavailable[] ({reference, status, reason})`.
The cached client never sends a `tx_id` that already appears in a `live` entry for the same dataset.

### AccusationDraft — `accusation.schema.json`
`draft_id, dataset, lead_id, name, employee_id, person_id, transaction_ids[1..100], document_ids[1..20] (each must be in the received set), zip_paths[], evidence_ids[], neighbours_cleared[] (person_id, reason), reasoning (50..4000 chars), status, approval {phrase, approved_by, approved_at}|null, response {accusation_id, correct|null, raw}|null, created_at`.

`approval.second_factor`: `{provider: "vonage_verify", request_id, verified_at}`. Bound to one draft_id; valid 10 minutes after `verified_at`.

`status`: `draft → ready → approved → sent` (or `rejected` by a human, `withdrawn` after DELETE).
- `ready` requires: every document_id was received, ≥1 tx_id appears in a supporting EvidenceItem, reasoning length is valid.
- **Both datasets:** `approved` requires a logged-in user (password) **and** a verified Vonage Verify code for **this** draft_id (2FA, see PARTNERS.md).
- **Final:** additionally `approval.phrase == "Freigeben"` typed by a human for **this** draft_id, then a second confirm. The sender refuses anything else.
- **Practice:** the evidence is shown first, then the 2FA, then send.

### LlmCall — `llm_call.schema.json`
Every Gemini call, appended to the ClickHouse trail table `llm_calls`: `call_id, ts, dataset, purpose ("extract"|"hypothesis"|"reasoning"), model, lead_id, document_id, input_tokens, output_tokens, latency_ms, ok, error`.

## Backend HTTP API (FastAPI, `backend/api/`, consumed by C)

All responses are JSON objects matching the schemas above. Query `?dataset=` defaults to config.

| Method | Path | Returns |
|---|---|---|
| GET | `/api/config` | `{dataset, dry_run, budget:{limit, used, remaining}}` |
| GET | `/api/leads` | `Lead[]` sorted by suspicion_score |
| GET | `/api/leads/{lead_id}` | `Lead` |
| GET | `/api/persons/{person_id}` | `{person: Person, leads: Lead[], entries: LedgerEntry[], graph: {nodes[], edges[]}}` |
| GET | `/api/entries/{tx_id}` | `LedgerEntry` (lines[] + linked people + cached document_ids) |
| GET | `/api/documents/{document_id}` | `{document: Document, evidence: EvidenceItem[]}`; `/raw` serves the file |
| GET | `/api/zip/{zip_path}` | raw zip file + `evidence: EvidenceItem[]` |
| GET | `/api/planner/next` | `{tx_ids[], lead_id, reason, expected_value, units}` |
| POST | `/api/pbc` | body `{tx_ids[], reason, lead_id}` → `PbcLogEntry` (goes through the cached client) |
| GET | `/api/drafts` / POST `/api/drafts` (`{lead_id}`) | `AccusationDraft[]` / `AccusationDraft` |
| POST | `/api/login` | body `{user, password}` → session cookie |
| POST | `/api/drafts/{draft_id}/approve` | body `{phrase, approved_by}` → starts Vonage Verify, returns draft (`approval.second_factor.request_id`) |
| POST | `/api/drafts/{draft_id}/verify` | body `{code}` → draft `approved` |
| POST | `/api/drafts/{draft_id}/send` | body `{confirm: true}` → draft with response |
| POST | `/api/drafts/{draft_id}/withdraw` | final only → draft |
| GET | `/api/log` | `{pbc: PbcLogEntry[], accusations: AccusationDraft[], llm: LlmCall[]}` (queried from ClickHouse) |

`LedgerEntry`: `{tx_id, posting_date, source, document_number, memo, preparer_id, approver_id, lines:[{line, account, debit, credit}], persons:[{person_id, relation:"preparer"|"approver"|"memo_employee"|"sales_rep"|"document"}], document_ids[]}`.

Graph: `nodes:[{id, type:"person"|"supplier"|"customer"|"entry"|"document"|"bank_account"|"address", label}]`, `edges:[{source, target, relation, evidence_id|null, tx_id|null}]`. Every edge carries the record it comes from (`evidence_id` or `tx_id`), so the auditor can click back to it.

## Storage layout (all gitignored)

```
data/{dataset}/raw/            ledger.csv.gz, records.zip (free)
data/{dataset}/records/        unpacked zip
data/{dataset}/chdb/           chDB session: ledger, persons, suppliers, customers, ... + trail tables pbc_log, llm_calls, evidence, accusations
cache/{dataset}/pbc/{tx_id}.json     raw PBC response per transaction ID
cache/{dataset}/docs/{document_id}   downloaded files
state/{dataset}/leads.json, evidence.jsonl, drafts.json
logs/{dataset}/pbc.jsonl, accusations.jsonl
```
