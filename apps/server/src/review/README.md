# Expense review

From the repository root, run `bun apps/server/src/review/import.ts <cache-directory> [Entry-number]` to import previously received documents. The source directory contains `tx/<Entry-number>.json` and `docs/<document-id>__<filename>`. Use the matching `AUDIT_CLUE_DATASET`. Imported documents and generated case files stay in the ignored cache and state directories.

The reader matches a single-line HTML claim against its one HTML receipt from a single-entry grant. It checks merchant, expense date, currency, and adjustments. Positive differences appear on the lead board and at `GET /api/reviews`. A new single-entry request through the planner uses the same reader.

An auditor can check any draft through `POST /api/drafts/:draft_id/validate`. Expense reviews also accept `POST /api/reviews/:tx_id/validate` and require both originals plus the matching ledger claim number. Both local routes return the exact five-field API payload and check staff identity, ledger entries, and the scope of the team's PBC grants. A valid payload still requires the auditor to assess knowing involvement.

Run `bun test apps/server/src/review` for source matching, validation, and an offline cache replay with zero metered requests.
