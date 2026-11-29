# Audit Clue — forensic workbench

Our entry to the Cortea track **"Audit Clue: Who Cooked the Books?"** at Big Berlin Hack 2026.

From a company's free records (general ledger + company records), the workbench ranks who may have manipulated the books, spends as few metered document requests as possible to prove it, and lets an auditor click from every conclusion back to the ledger entry and the document — before an auditor sends the accusation from the case page.

**Live:** https://audit-clue.creativate.tech (accounts are approved by an admin; sign-up confirms the phone by SMS).

> Status: submitted at Big Berlin Hack 2026 (28–29 Nov 2026).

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
        case page: verdict → admin/auditor sends (gates: proven, documents received) → withdraw
```

- **Deterministic first.** Free data narrows suspects, documents prove, the language model extracts and drafts. It never decides guilt.
- **Units are the score.** Every document request is cached, logged with a reason and checked against a per-dataset budget.
- **Traceable.** Every claim links to a ledger entry, a document field or a file in the records zip.

## Partner technologies

| Partner                       | Used for                                                                                                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ClickHouse** (chDB + Cloud) | ledger, records, detector SQL, trail of every request, model call and accusation (chDB); the team's shared ClickHouse Cloud service for requests, documents, drafts and evaluation runs |
| **Google DeepMind — Gemini**  | document reading (incl. scans/photos), hypothesis generation, reasoning drafts                                                                                                          |
| **Vonage** Verify             | phone confirmation at sign-up and second factor at login                                                                                                                                |
| **Aikido**                    | security scanning of this repository                                                                                                                                                    |
| **F13 Espresso**              | figure drawing from the ledger (server API; no screen since the admin became Evaluation)                                                                                                |
| Docling (open source)         | PDF and scan parsing with page/bbox provenance                                                                                                                                          |

Details: [PARTNERS.md](PARTNERS.md).

## How we ran the Final

1. **Free data first.** Detectors in chDB ranked every suspect by suspicion; nothing cost units.
2. **Staged document requests from production.** Stage 1 sent one entry per distinct fraud mechanism (10 units), then the planned entry of every prepared accusation draft (30 units in total). Every request carries a written reason, is cached, never sent twice and is written to the team's request log in ClickHouse Cloud, so every machine sees the same requests and documents.
3. **Drafts and proof.** A draft per suspect picks up its documents automatically; the proof check reads only documents already received and says proven, strong or insufficient.
4. **Verdict on the case page.** An admin or auditor sends a proven accusation; the server re-checks the gates (token, `AUDIT_CLUE_ACCUSE=on`, proven, every cited document received, reasoning length, staff directory). A sent accusation can be withdrawn at the challenge.

Production and development share one code base: `AUDIT_CLUE_ENV=production` on the server, `local` on a laptop (separate ClickHouse databases, shared team tables). Releases deploy automatically from a `v*.*.*` tag.

## Setup

Requires [Bun](https://bun.sh) ≥ 1.3, Node.js ≥ 22 for the `vp` toolchain, and `unzip` for ingesting company records. On Windows, run the server and its native chDB dependency in WSL2 Linux.

```bash
git clone https://github.com/adminleo/audit-clue.git && cd audit-clue
bun install
cp .env.example .env             # add your own token and keys; never commit .env
bun run check                    # format, lint, type check (vp check)
bun test                         # unit tests; never spend units
bun run dev                      # API http://localhost:8787 + web http://localhost:5173
```

The first start downloads the free data (no token needed) into `data/{dataset}/raw/` and loads it into chDB. `bun run ingest` reloads it (stop the server first). Production: `bun run build && bun run start` serves API and web on :8787.

### Rehearse an investigation

1. Set `AUDIT_CLUE_DATASET=practice`, `AUDIT_CLUE_DRY_RUN=1`, `AUDIT_CLUE_ENV=local`, and `VONAGE_MODE=mock` in the local environment. Run `bun run user:dev-admin` for the development login. Its password is in `state/DEV-CREDENTIALS.txt` and the local login code appears in the server console.
2. If your team has a saved PBC cache with `tx/` and `docs/` folders, run `bun apps/server/src/review/import.ts <cache-directory>` from the repo root. The importer records the original grants and documents locally. See the [review reader](apps/server/src/review/README.md).
3. Start the app, sign in, and open **Evidence reviews**. Select a comparison, open each original, check the claimant and approver, then validate the draft. Remove a required citation to see the reviewer feedback. Validation displays the payload locally.
4. Open **Request planner** to inspect the next evidence question and its unit cost. Search the cached entries to reopen the paperwork. The lead board loads the free-data detectors on first use. See the [detector guide](apps/server/src/detectors/README.md).

### Final on Sunday, 29 November 2026

At 09:00 Berlin time, select the Final dataset and confirm the free ledger and company policies have loaded. Prioritize open questions that one entry could settle for multiple people. Record the source of each amount and any plausible innocent explanation. Keep Practice and Final grants in their own dataset.

Use 13:30 as the team's internal review target. A second reviewer should open the cited entries and original documents, check which action each person took, and resolve missing citations. The designated human releases the reviewed accusations through the organizer's API, checks the standing list and completes the event opt-in by 14:00. For the 15:30 finalist demos, select one Final case with a live evidence question and a traceable source. [Cortea brief](https://audit-clue.exe.xyz/) · [Event schedule](https://luma.com/bbh)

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

## Evaluate

`bun run eval` scores the detect pipeline on synthetic companies (default, hardened and never-tuned holdout seeds): culprits found, innocents and look-alikes accused, units per culprit, and whether the biggest damage is planned first. Locally it adds the golden replay and, with the gitignored answer key, where the known Practice culprits land among the leads (counts only). Results go to `state/eval/scorecard.json`.
CI runs `bun run eval --synthetic-only --check`: any wrong accusation, fewer culprits found or more than 5 % extra units per culprit against `eval/baseline.json` fails the PR. After an intended improvement, `bun run eval --update-baseline` and commit the new baseline.
Never tune on the holdout companies; if a change is made because a holdout number moved, give them new seeds.

## Repository layout

| Path                                                | Content                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| `packages/contracts/`                               | shared data contracts (zod); JSON schemas in `contracts/` via `bun run schemas` |
| `apps/server/src/pbc/`                              | cached, budgeted client for the metered document API                            |
| `apps/server/src/ingest/`, `graph/`                 | free data → chDB; people ↔ entries (detectors in progress)                      |
| `apps/server/src/planner/`, `api/`                  | request planner, HTTP API (document reader in progress)                         |
| `apps/web/`                                         | auditor UI (Vite+ / React)                                                      |
| [`desktop/`](desktop/README.md)                     | macOS app (DMG): bring your own keys, data local; `bun run desktop:build`       |
| `contracts/examples/mock.json`                      | invented sample data in the contract shape                                      |
| [SCOPE.md](SCOPE.md) · [CONTRACTS.md](CONTRACTS.md) | facts and API limits · interfaces                                               |
| [AGENTS.md](AGENTS.md)                              | working rules for everyone contributing to this repo                            |

## APIs and tools used

- Audit Clue API (Cortea): `/api/{dataset}/downloads/*`, `/pbc`, `/documents/{id}`, `/usage`, `/accuse`. See [SCOPE.md](SCOPE.md).
- ClickHouse chDB, Google Gemini API, Vonage Verify API, Aikido.
- Bun, TypeScript, zod, React, React Router, Vite+ (Vite, Oxlint, Oxfmt).

## Review the latest website on localhost

Run `bun run preview:watch` from a trusted checkout with Git, GitHub CLI and Docker running.
Open [the local preview dashboard](http://localhost:8790), choose `main` or an open PR, then click **Open website**.
The dashboard follows the selected branch as new commits arrive. [Setup, sample data and build behavior](deploy/README.md#local-pull-request-previews)
