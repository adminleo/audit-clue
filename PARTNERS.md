# Partner technologies and side challenges

Each partner sits in the **live core path** of the demo, not in a side demo. Same rule as everywhere: deterministic first; Gemini reads and drafts, it never decides guilt.

| Partner                      | Side challenge           | Where it runs in our core path                                                                                                                                                                                                                                                            | Owner                                    |
| ---------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **Google DeepMind / Gemini** | Best use of Gemini       | Reads every PBC document (PDF, scan, photo, HTML) → field extraction with verbatim quotes → EvidenceItems. Proposes testable hypotheses ("if X did P1, the registry record should name X"). Drafts the accusation reasoning from the evidence chain.                                      | B (reader, hypotheses), lead (reasoning) |
| **ClickHouse (chDB)**        | Best Build on ClickHouse | The ledger, records and all detector SQL run in chDB (1M Final lines, in process). The same engine stores the **agent trail**: every PBC request, every Gemini call (tokens, latency, cost), every evidence item and accusation → the audit log page and unit dashboard query ClickHouse. | A (ledger + detectors), B (trail tables) |
| **Vonage**                   | Lock It Down with 2FA    | The accusation gate. Sending an accusation needs **password login + Vonage Verify code** to the approver's phone. On the Final: the typed `Freigeben` + Verify OTP for that exact draft + a second confirm. The 2FA guards the one action that cannot be undone.                          | C (UI), lead (backend gate)              |
| **Aikido**                   | Most Secure Build        | The public repo is connected to Aikido (SAST, secrets, dependencies, IaC). Fix the findings, add a CI gate, take the report screenshot before 14:00 Sunday.                                                                                                                               | lead                                     |
| **F13 Espresso**             | —                        | The admin dashboard's figures: the server writes each request from chDB (entries by source, self-approvals, Finance org chart, payment-rights Venn, delegations Gantt, disclosures timeline…), Espresso draws the SVG. Plus a free "draw anything" studio. Never in the decision path.    | lead                                     |
| Tavily (optional, 5th)       | —                        | Only if time allows: public-web check of supplier names, framed explicitly as a demo of "outside-in" verification. Never needed for the decision (the datasets are fictional).                                                                                                            | —                                        |

Hackathon minimum of 4 partner technologies: Gemini, ClickHouse, Vonage, Aikido.

## Gemini — design

- Model from config: `GEMINI_MODEL` (default: the newest Flash model for extraction, Pro for reasoning drafts). Key `GEMINI_API_KEY` in `.env`.
- **Extraction contract:** input = document file + the lead hypothesis + the fields we expect; output = JSON list of `{field, extracted_value, quote, page, confidence}` (structured output / response schema). A rule then compares `extracted_value` against ledger/master data and sets `stance`. Gemini never sets `stance` alone.
- **Quote check:** every `quote` must appear verbatim in the document text (or the OCR text for images); if not, `confidence` drops to 0.3 → it can't prove anything.
- **Hypothesis loop (Final is a different problem):** Gemini reads the policies, minutes and covenant certificates once and proposes candidate patterns beyond P0–P13 as `PX` hypotheses with a detector SQL sketch; a human or the lead accepts them before they run.
- **Reasoning draft:** from the proven lead's EvidenceItems only, every sentence cites a tx_id, document_id or zip path. The sender checks that each cited ID exists in the draft.
- Every call is logged to the ClickHouse trail (`llm_calls`).

## ClickHouse — design

- chDB is the only analytical engine (DuckDB dropped, so the story stays one engine). Tables: `ledger`, `persons`, `suppliers`, `customers`, `disclosures`, `delegations`, `authority`, `access_rights`, plus trail tables `pbc_log`, `llm_calls`, `evidence`, `accusations`.
- Session file at `data/{dataset}/chdb/` (persistent chDB session), so the API and scripts share it.
- Showcase query for the judges: "units spent per proven person" and "signal base rates per job title", live.
- If time allows: the same schema on ClickHouse Cloud for the shared team view (config switch, no code change).

## Vonage — design

- Vonage Verify API (SMS/voice/WhatsApp fallback chain). Official Vonage Node SDK (`@vonage/verify2`): application ID + private key path in `.env` (`VONAGE_APPLICATION_ID`, `VONAGE_PRIVATE_KEY_PATH`); approver phone numbers in `.env` as `APPROVER_PHONES=name:+49...`, never in the repo.
- Flow: login (password) → session. `POST /api/drafts/{id}/approve` with `Freigeben` starts a Verify request bound to that draft_id → `POST /api/drafts/{id}/verify {code}` → `approved`. `send` refuses any draft without a verified second factor less than 10 minutes old.
- Practice uses the same flow (that's our 2FA demo); Final adds the second confirm.

## Aikido — design

- Needs the public GitHub repo (`adminleo/audit-clue`). Connect it in Aikido, scan, fix, re-scan.
- Hygiene from the start: `.env` gitignored, no tokens in logs, pinned dependencies, no `eval`, CORS limited to the local UI, `/raw` document serving restricted to the cache directory (path traversal).

## F13 Espresso — design

- OpenAI Chat Completions shape at `ESPRESSO_BASE_URL`, model `espresso`; key `ESPRESSO_API_KEY` in `.env`, valid 48 h (`ESPRESSO_KEY_EXPIRES` shows the deadline). Called only from the server (`apps/server/src/espresso/`); the browser never sees the key.
- At most 2 requests start per second and 2 run at once; a 429 waits `Retry-After`. Requests run in the background (up to 300 s) and the UI polls the figure.
- Every figure is cached under `cache/{dataset}/espresso/`: the same words and options are drawn once unless redrawn. Failed drawings are shown but never reused.
- The SVG is third-party content: shown through `<img>` and served with `Content-Security-Policy: default-src 'none'`, so it can't run scripts or load anything.
- Data first: ledger figures carry their numbers in the request text (Espresso looks up real-world figures you leave out; ours are never left out). Figures illustrate; they never set a lead's status.
