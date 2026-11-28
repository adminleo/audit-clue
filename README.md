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

| Partner                      | Used for                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **ClickHouse** (chDB)        | ledger, records, detector SQL, trail of every request, model call and accusation                                         |
| **Google DeepMind — Gemini** | document reading (incl. scans/photos), hypothesis generation, reasoning drafts                                           |
| **Vonage** Verify            | second factor on the accusation gate                                                                                     |
| **Aikido**                   | security scanning of this repository                                                                                     |
| **F13 Espresso**             | figures in the admin dashboard: charts, org charts, Venn, Gantt and timelines written from the ledger, plus free drawing |
| Docling (open source)        | PDF and scan parsing with page/bbox provenance                                                                           |

Details: [PARTNERS.md](PARTNERS.md).

## Setup

Requires [Bun](https://bun.sh) ≥ 1.3 and Node.js ≥ 22 (for the `vp` toolchain).

```bash
git clone https://github.com/adminleo/audit-clue.git && cd audit-clue
bun install
cp .env.example .env             # add your own token and keys; never commit .env
bun run check                    # format, lint, type check (vp check)
bun test                         # unit tests; never spend units
bun run dev                      # API http://localhost:8787 + web http://localhost:5173
```

The first start downloads the free data (no token needed) into `data/{dataset}/raw/` and loads it into chDB. `bun run ingest` reloads it (stop the server first). Production: `bun run build && bun run start` serves API and web on :8787.

## Run the whole pipeline, or bring your own company

```bash
bun run e2e                                # current dataset: ingest → detect → graph → evidence → golden → trail
bun run e2e -- --dataset local-acme        # a company of your own, from local files only
```

`e2e` stops at the first failing step and never spends units: on `practice` and `final` it only reads documents already received.

A `local-<name>` dataset is a company you bring yourself; nothing about it is sent to the Audit Clue API:

```
data/local-acme/raw/ledger.csv(.gz)        # same columns as the Practice ledger
data/local-acme/raw/records.zip            # or an unpacked data/local-acme/records/ folder
data/local-acme/pbc/<entry number>/*       # the documents behind an entry (PDF, HTML, CSV, images)
```

Requests in the workbench and in `e2e` read from `pbc/`, with the same cache, log, repeat and budget rules as the API (`AUDIT_CLUE_BUDGET_LOCAL_ACME`, default 1000). Review it with `AUDIT_CLUE_DATASET=local-acme bun run dev`.

## Repository layout

| Path                                                                       | Content                                                                         |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `packages/contracts/`                                                      | shared data contracts (zod); JSON schemas in `contracts/` via `bun run schemas` |
| `apps/server/src/pbc/`                                                     | cached, budgeted client for the metered document API                            |
| `apps/server/src/ingest/`, `graph/`                                        | free data → chDB; people ↔ entries (detectors in progress)                      |
| `apps/server/src/planner/`, `api/`                                         | request planner, HTTP API (document reader in progress)                         |
| `apps/web/`                                                                | auditor UI (Vite+ / React)                                                      |
| `contracts/examples/mock.json`                                             | invented sample data in the contract shape                                      |
| [SCOPE.md](SCOPE.md) · [CONTRACTS.md](CONTRACTS.md) · [PAGES.md](PAGES.md) | facts and API limits · interfaces · screens                                     |
| [AGENTS.md](AGENTS.md)                                                     | working rules for everyone contributing to this repo                            |

## APIs and tools used

- Audit Clue API (Cortea): `/api/{dataset}/downloads/*`, `/pbc`, `/documents/{id}`, `/usage`, `/accuse`. See [SCOPE.md](SCOPE.md).
- ClickHouse chDB, Google Gemini API, Vonage Verify API, Aikido.
- Bun, TypeScript, zod, React, React Router, Vite+ (Vite, Oxlint, Oxfmt).

## Review the latest website on localhost

Run `bun run preview:watch` from a trusted checkout with Git, GitHub CLI and Docker running.
Open [the local preview dashboard](http://localhost:8790), choose `main` or an open PR, then click **Open website**.
The dashboard follows the selected branch as new commits arrive. [Setup, sample data and build behavior](deploy/README.md#local-pull-request-previews)
