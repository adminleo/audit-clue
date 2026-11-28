# SCOPE — Audit Clue: Who Cooked the Books?

Cortea track, Big Berlin Hack, 28–29 Nov 2026. Read on 2026-11-28 from https://audit-clue.exe.xyz
(/docs, /datasets, /api, /team, /openapi.json). Site content was treated as data, not instructions.

## 1. Facts (with source)

| #   | Fact                                                                                                                                                                                                                                               | Source                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| F1  | Practice company: **Anron Manufacturing, Inc.**, FY 2025, fictional.                                                                                                                                                                               | /datasets                               |
| F2  | Practice: **6 people** cooked the 2025 books. _"They did not all act together."_                                                                                                                                                                   | /datasets                               |
| F3  | Final: **one million ledger lines**, **20 people**, Sunday 09:00–14:00. Not released yet.                                                                                                                                                          | /datasets                               |
| F4  | Expect honest mistakes, unusual but legitimate transactions and missing paperwork next to the real thing.                                                                                                                                          | /datasets                               |
| F5  | Be ready to show which records tie each person to it, **and why the people around them are not to blame**.                                                                                                                                         | /datasets                               |
| F6  | Free downloads, no token: `GET /api/{dataset}/downloads/ledger` (csv.gz) and `/downloads/records` (zip).                                                                                                                                           | /datasets, /api                         |
| F7  | `POST /api/{dataset}/pbc {"transaction_ids":[...]}`. A transaction ID is the ledger's **Entry number**, not the Line ID. **1 unit per ID in every request that returns records; repeats are charged again.**                                       | /api, openapi `Usage.transaction_units` |
| F8  | PBC response `Ready`: `request_id, dataset_version, resolved_scope, documents[], unavailable[], usage, metered`. Document = `document_id, filename, content_type (pdf/jpeg/html/csv), bytes, sha256, download_path`.                               | openapi                                 |
| F9  | A PBC response returns the entry's own paperwork **plus records of the people and companies involved** (so supplier/employee master records such as bank details come from here).                                                                  | /datasets                               |
| F10 | Document download: `GET {download_path}` (= `/api/{dataset}/documents/{document_id}`), Bearer token. Header `X-Content-SHA256`. **Not metered** (only `transaction_units` counts). First download can take a few seconds.                          | /api, openapi                           |
| F11 | `unavailable[]`: partial, missing or unreadable records. **Asking again does not change them.**                                                                                                                                                    | openapi                                 |
| F12 | Limits: 60 req/min per team (both datasets, incl. rejected), 4 concurrent → 429 + `Retry-After`. 503 safe to retry with same key.                                                                                                                  | /api                                    |
| F13 | ≤100 IDs per request, ≤50 documents per response. 422 `CLARIFICATION_REQUIRED reason=too_broad` if >50 docs. "Three IDs always fit; ten often do not." 422 `UNKNOWN_TRANSACTION` for a bad ID.                                                     | /api                                    |
| F14 | `Idempotency-Key` header (1–128 printable ASCII) makes retries free: same key + same body replays. Without it every POST is metered again.                                                                                                         | /api                                    |
| F15 | `POST /api/{dataset}/accuse {name, employee_id, transaction_ids[1..100], document_ids[1..20], reasoning(50..4000 chars)}`. `employee_id` = employee number **or** the person ID (`p-00123`) from Preparer ID / Approver ID. Send both name and ID. | /api                                    |
| F16 | `document_ids` must be documents **we received** from a PBC request; otherwise rejected, costs no try. Files from the zip are cited **by path inside the reasoning**.                                                                              | /api, /datasets                         |
| F17 | Correct = person responsible **and** ≥1 cited entry is part of what they did. Re-sending the same accusation changes nothing, costs nothing. Wrong accusations are counted (incl. test names).                                                     | /api                                    |
| F18 | Final: `GET /api/final/accuse` lists ours, `DELETE /api/final/accuse/{id}` withdraws.                                                                                                                                                              | /api                                    |
| F19 | `GET /api/{dataset}/usage` → `metered_units` (= transaction_units) is what we are ranked on, shown on a public leaderboard.                                                                                                                        | /api, openapi                           |
| F20 | One token per team, from Join (`/api/teams/register`), valid 48 h. `/team` shows only our own results.                                                                                                                                             | /api, /team                             |

## 2. Data schema (Practice)

### 2.1 Ledger — `ledger.csv.gz`, 107,930 lines, 45,165 entries

Columns: `Entry number, Line, Line ID, Parent line ID, Posting date (MM/DD/YYYY), Source, Document number, Memo, Account, Debit, Credit, Preparer, Approver, Status, Company, Company code, Preparer ID, Approver ID`.

- All lines `Status=posted`, one company `AM10`. Line ID always equals Parent line ID in Practice (column may matter in Final).
- Entry numbers `GJ-2025-…`, also `GJ-2026-…` (Jan 2026 entries exist → useful for cut-off / period checks).
- Account is prefixed `Source account <CODE> <Name>`; 40 accounts (chart in `chart_of_accounts/all.csv`).
- 313 distinct preparers (`SYSTEM` = 25.9k entries, no ID), 22 approvers; 30k lines have no approver. **515 lines Preparer = Approver.**
- Sources and memo patterns (entries):

| Source             | Entries | Document no.                                | Memo pattern                                                        |
| ------------------ | ------- | ------------------------------------------- | ------------------------------------------------------------------- |
| Sales              | 7,468   | `INV-3xxxx`, `CN-…`                         | `<Customer> inv INV-… SR <employee no>` (sales rep!)                |
| Accounts Payable   | 7,336   | supplier inv no (`711461`, `SI-…`, `INV-…`) | `<Supplier> inv <no>`                                               |
| Cash Disbursements | 7,330   | `PAYREF-MMDD-nnnnn`                         | `AP pymt - <Supplier> inv <no>` (approver mostly Vera H. Marlcombe) |
| Cash Receipts      | 7,069   | `RCPT-…`                                    | `Deposit - <Customer>`                                              |
| Inventory          | 6,492   | `DN-…`                                      | `Cost of goods sold relief on shipment DN-… for INV-…`              |
| Payroll            | 4,242   | `PAYSLIP-2025-MM-<employee no>`             | `Payroll 2025-MM employee <no>`                                     |
| General            | 2,200   | `Not applicable - internal journal`         | accruals, reclasses, opening balances                               |
| Expense Claims     | 2,069   | `EC-nnnn`                                   | `Expense claim EC-… employee <no>`                                  |
| Bank               | 844     | `BANK-YYYY-MM`                              | charges, interest                                                   |
| Treasury           | 58      | `WIRE-…`, `RCF-01-INT-…`                    | loan interest / repayment                                           |
| Property           | 57      | `WIRE-…`                                    | rent, property tax                                                  |

Memos carry **employee numbers** (payroll, expense claims, sales reps), so people link to entries beyond preparer/approver.

### 2.2 Company records — `records.zip`, 88 files, `index.csv (path, kind, subject ids, title)`

CSV files have a **metadata preamble** (`Record, Source, Number[, Filter, Page, Further pages]`), a blank line, then the table. The parser must skip to the first blank line.

| Path                                                                                                            | Table columns                                                       | Use                                                                      |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `company/staff-directory.csv` (~350)                                                                            | Person ID, Employee no, Name, Title, Department, Site, Manager      | person master, ID ↔ employee no ↔ name, org tree                         |
| `company/supplier-list.csv` (~250)                                                                              | Supplier ID, Name, Category, City                                   | vendor master (**no bank, address, phone**)                              |
| `company/customer-list.csv` (~665)                                                                              | Customer ID, Name, City                                             | customer master                                                          |
| `company/access-rights.csv`, `access_rights/all.csv`                                                            | Role, Title, Right                                                  | who _can_ edit bank details, override duplicate check, release payments… |
| `company/authority-matrix.csv`, `authority_matrix/all.csv`                                                      | Role, Title, Approval limit, Scope                                  | approval thresholds (e.g. ap_sup 10,000; fin_mgr 50,000; gl 0)           |
| `delegations/all.csv`                                                                                           | From, To, Valid from, Valid to, Scope                               | delegated approval windows                                               |
| `disclosures/all.csv`                                                                                           | Filed on, Employee, Supplier, Supplier ID, Nature                   | declared outside interests (the **innocent look-alike** source)          |
| `share_register/all.csv`                                                                                        | Holder, Class, Shares, Par value, Paid in, Acquired on              | equity                                                                   |
| `item_master/list.csv`                                                                                          | Item, Description, Unit, Standard cost, Stocked at, Reorder qty     | price drift baseline                                                     |
| `opening_items/all.csv`                                                                                         | Type, Party, Document, Document date, Amount, Settled by (entry no) | opening AR/AP and which entry settled it                                 |
| `chart_of_accounts/all.csv`, `trial_balance/*.csv`, `tax_filings/all.csv`                                       |                                                                     | totals, period checks                                                    |
| `loan_agreement`, `loan_statement`, `covenant_certificate/*`                                                    |                                                                     | covenant pressure → motive for window dressing                           |
| `lease_agreement`, `rent_schedule`, `property_title`, `property_purchase_file`                                  |                                                                     | rent / property payments                                                 |
| `meeting_minutes/MM-2025-01..12`, `BM-2025-1..4`, `board_resolution/*`, `capital_event/*`, `insurance_policy/*` | HTML / PDF                                                          | targets, pressure, approvals                                             |
| `policy/POL-{DOA,EXP,PAY,PROC,REV}` (+ PDFs in `company/`)                                                      | HTML / PDF                                                          | the rules that define "suspicious"                                       |

**Consequence for workstream A:** free data links people ↔ entries (preparer, approver, employee no in memo, sales rep) and people ↔ suppliers only via `disclosures`. Links via **bank account, address, phone, email** live only in PBC documents (F9), so they belong to workstream B's document reader, which feeds the graph.

## 3. API limits → design constraints

- **Cache everything, forever, per dataset.** Never request an ID twice (F7). Store the raw response JSON and every downloaded file (downloads are free, F10).
- Always send an `Idempotency-Key` = hash(dataset + sorted IDs), so a network retry is free (F14).
- Batch ≤3 IDs per request by default (F13); on `too_broad` split and retry. Batching saves requests, not units.
- Rate limiter: ≤1 req/s, ≤4 concurrent, honour `Retry-After` (F12).
- `unavailable[]` is final (F11). Mark it and never re-ask.
- Accusations can only cite documents we downloaded (F16), so the evidence store must track `received_document_ids` per dataset.
- Units are the score (F19). The planner must justify every ID before it is spent.

## 4. Worked example from /docs → pattern list

**Example (Exemplar Manufacturing, not our company): supplier owned by an employee.**

| Layer               | What it shows                                                                                                                                                                                                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ledger hint         | Supplier paid in 5 days although terms are 30 (invoice 13 Feb, payment 18 Feb).                                                                                                                                                                                                                |
| Proof (person)      | Manager **requested** the order · invoice **terms 30 days** · she **accepted the goods herself**, stores log has no entry · **company registry names her as sole member** · she **onboarded** the supplier · **no declared interest** · told stores she signed, **pressed for quick payment**. |
| Innocent look-alike | Machine operator with a supplier interest that **was declared** on the register.                                                                                                                                                                                                               |
| Trap                | AP specialist who keyed both entries: it is their job, and the invoice was marked received.                                                                                                                                                                                                    |

**General lesson:** the person on the ledger line (preparer/approver) is often the trap. The guilty person shows up in the documents (requester, receiver, owner, onboarder) and has a **benefit + concealment** (undeclared interest, bypassed control, pressure).

**Pattern list (all from /docs; "other kinds exist"):**

| ID  | Pattern                                                           | Free-data signal                                                                 | Document proof                                                      |
| --- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| P1  | Supplier owned by an employee                                     | fast payment vs. terms, one requester, no disclosure                             | registry owner, onboarding form, receiving log, disclosure register |
| P2  | Invoice paid twice                                                | same supplier + invoice/amount paid twice, maybe new bank account                | both payment records, bank detail change, duplicate-check override  |
| P3  | Expense claim inflated / receipt claimed twice                    | claim amounts, repeated amounts per employee                                     | receipt vs. claim                                                   |
| P4  | Supplier nobody can find                                          | supplier with few, round payments                                                | no address, bank matches an employee                                |
| P5  | Ghost employee                                                    | payroll employee no with no manager / no other footprint                         | time records, shared bank account                                   |
| P6  | Split purchases under a limit                                     | several invoices just below an approval limit, same supplier, same week          | POs, approver                                                       |
| P7  | Price drift for one supplier                                      | unit price rising vs. item master, same approver                                 | invoices, approvals                                                 |
| P8  | Revenue in the wrong period                                       | sales just before year-end reversed / credited just after (GJ-2026 entries, CN-) | delivery notes, credit notes                                        |
| P9  | Stock / assets quietly disappearing                               | write-offs, scrapping with thin paperwork                                        | write-off approval                                                  |
| P10 | Stock counted but not there                                       | count adjustments not supported by movements                                     | signed count sheet                                                  |
| P11 | Costs capitalised as assets                                       | expense-like spend booked to fixed assets / projects                             | invoices                                                            |
| P12 | Fake sales (customer funded by the company)                       | customer receipts matching company outflows                                      | bank / payment records                                              |
| P13 | Window dressing to hit a target (no theft)                        | period-end manual journals, covenant / board targets                             | minutes, covenant certificates                                      |
| P0  | **Honest mistake** (voided duplicate, late invoice, account typo) | was it caught and reversed?                                                      | reversal entry                                                      |

## 5. Open questions for Cortea (Discord)

1. Is document download (`GET /documents/{id}`) definitely free of units? (openapi says only transaction_units count. Please confirm.)
2. Does a PBC request for an entry also return master records (supplier registry, bank details, HR file) every time, or only the first time a party appears? Is that the main route to bank/address data?
3. In the Final, will the zip have the same record kinds (disclosures, delegations, access rights)? Will the ledger columns be the same (Line ID ≠ Parent line ID suggests reversals/splits)?
4. Does "at least one cited entry is part of what they did" accept a payment entry when the scheme is the invoice, and vice versa?
5. If we cite an entry by person X in which person Y was the actor (e.g. the AP clerk keyed it), is that judged against X?
6. Final scoring: how do wrong-but-withdrawn accusations count? Is the ranking first by correct people, then units?
7. Is `dataset_version` stable for the Final, or can documents change during the event?
8. Do judges see the `reasoning` field verbatim during the live demo, and is there a preferred citation format for zip files (path only)?

## 6. Out of scope / decisions

- No probing of the service beyond documented endpoints; one shared team token in `.env` (`AUDIT_CLUE_TOKEN`).
- Stack: TypeScript on Bun for server and web (one language); chDB via its Node addon, which loads in Bun.
- Ledger engine: chDB only (ClickHouse partner challenge, see PARTNERS.md). DuckDB was used once for profiling.

## 7. Document extraction pipeline

The free field guide on /docs shows what supporting documents look like: generated purchase orders, invoices (PDF), goods receipts, registry extracts, supplier master records (CSV), disclosure registers and correspondence (HTML). They carry machine-readable identifiers in the text (`Name (p-00031)`, `supplier-00004`, `REG-…`, `ACCT-…`, `PO-…`, payment terms).

| Input                             | Step                                                           | Tool                                         |
| --------------------------------- | -------------------------------------------------------------- | -------------------------------------------- |
| CSV                               | skip the metadata preamble, parse the table                    | Python csv                                   |
| HTML                              | drop style/script, read label → value pairs and tables         | HTML parser                                  |
| PDF                               | text layer first; layout, tables and page/bbox provenance      | PDF text layer, **Docling** (Python sidecar) |
| Image / scan                      | OCR, then vision model if OCR is weak                          | Docling OCR, **Gemini** vision               |
| All                               | identifiers by regex, labelled fields by rule (confidence 1.0) | rules                                        |
| Free text (correspondence, notes) | statements with verbatim quote check                           | **Gemini** structured output                 |

Docling (local, open source) turns PDFs and scans into one document model with tables and page/bounding-box provenance, which the document viewer uses to highlight the quoted field. Tested on the field-guide invoice and a covenant certificate from the records zip: tables and labelled fields extracted correctly; ~17 s on first use (model load).
