# Audit Clue — forensic workbench

Our entry to the Cortea track **"Audit Clue: Who Cooked the Books?"** at Big Berlin Hack 2026.

From a company's free records (general ledger + company records), the workbench ranks who may have manipulated the books, spends as few metered document requests as possible to prove it, and lets an auditor click from every conclusion back to the ledger entry and the document — before a human releases the accusation with two-factor approval.

> Status: work in progress during the hackathon (28–29 Nov 2026).

## How it works

```
free data (ledger + records zip) ──► detectors in ClickHouse (chDB) ──► ranked leads
                                                                          │
                     request planner: next entry + written reason ◄───────┘
                                                                          │
     cached document client (1 unit per entry, never twice, budget guard) ▼
                                                                          │
         Gemini reads documents → fields + verbatim quotes → rules decide support/refute
                                                                          │
               lead proven → accusation draft (every sentence cites a source)
                                                                          │
                     human approval: "Freigeben" + Vonage Verify code → send
```

- **Deterministic first.** Free data narrows suspects, documents prove, the language model extracts and drafts. It never decides guilt.
- **Units are the score.** Every document request is cached, logged with a reason and checked against a per-dataset budget.
- **Traceable.** Every claim links to a ledger entry, a document field or a file in the records zip.

## Partner technologies

| Partner / tool | Used for |
|---|---|
| **ClickHouse** (chDB) | ledger, records, detector SQL, trail of every request, model call and accusation |
| **Google DeepMind — Gemini** | document reading (incl. scans/photos), hypothesis generation, reasoning drafts |
| **Vonage** Verify | second factor on the accusation gate |
| **Aikido** | security scanning of this repository |
| Docling (open source) | PDF and scan parsing with page/bbox provenance |

Details: [PARTNERS.md](PARTNERS.md).

## Setup

```bash
git clone https://github.com/adminleo/audit-clue.git && cd audit-clue
python3 -m venv .venv            # Python 3.11–3.13 (chDB has no 3.15 wheels yet)
.venv/bin/pip install duckdb chdb fastapi uvicorn httpx python-dotenv pydantic pytest
cp .env.example .env             # add your own token and keys; never commit .env
.venv/bin/python -m pytest -q tests
```

Free data (no token needed):

```bash
mkdir -p data/practice/raw && cd data/practice/raw
for f in ledger records; do curl -fsS -OJ "https://audit-clue.exe.xyz/api/practice/downloads/$f"; done
```

## Repository layout

| Path | Content |
|---|---|
| `backend/contracts.py` | shared data contracts (Pydantic); JSON schemas in `contracts/` via `scripts/dump_schemas.py` |
| `backend/pbc/` | cached, budgeted client for the metered document API |
| `backend/ingest/`, `detectors/`, `graph/` | data loading and detectors (in progress) |
| `backend/evidence/`, `planner/`, `api/` | document reader, request planner, HTTP API (in progress) |
| `frontend/` | auditor UI (in progress) |
| `contracts/examples/mock.json` | invented sample data in the contract shape |
| [SCOPE.md](SCOPE.md) · [CONTRACTS.md](CONTRACTS.md) · [PAGES.md](PAGES.md) | facts and API limits · interfaces · screens |
| [AGENTS.md](AGENTS.md) | working rules for everyone contributing to this repo |

## APIs and tools used

- Audit Clue API (Cortea): `/api/{dataset}/downloads/*`, `/pbc`, `/documents/{id}`, `/usage`, `/accuse`. See [SCOPE.md](SCOPE.md).
- ClickHouse chDB, Google Gemini API, Vonage Verify API, Aikido.
- FastAPI, Pydantic, httpx, Next.js, Tailwind CSS.
