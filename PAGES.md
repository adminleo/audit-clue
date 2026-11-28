# PAGES

Six working pages under `/app`, plus a landing page at `/` (workbench or admin) and an admin dashboard at `/admin`. Every conclusion links back to a ledger entry and a document in at most two clicks.
Demo path (target < 60 s): **Lead board → Person case file → entry → Document viewer → Accusation review**.
A header on every page shows: dataset badge (PRACTICE grey / FINAL red), dry-run flag, unit meter `used / limit`.

## (a) Lead board — `/app`

- **Purpose:** see which people the free data points at, and how strongly, before spending units.
- **Reads:** `GET /api/leads`, `GET /api/config`.
- **Shows:** one row per lead: person name + title, pattern (P-code + label), suspicion score bar, status chip, top signal summary, # evidence, base-rate hint ("12 % of AP staff show this" for routine signals).
- **Actions:** filter by status/pattern, sort, open the person case file, mark a lead cleared with a reason (writes a `human` EvidenceItem).

## (b) Person case file — `/app/person/{person_id}`

- **Purpose:** the full story for one person: what links them, what they touched, and why their neighbours are not to blame.
- **Reads:** `GET /api/persons/{person_id}`.
- **Shows:** header (Person), the person's leads with status; a **graph** (person ↔ suppliers/customers/bank accounts/entries/documents; each edge labelled with its source record); an **entries table** (tx_id, date, source, memo, amount, role: preparer/approver/memo/document); the evidence list grouped supports/refutes; **neighbours** with "why not to blame" (e.g. "AP clerk keyed it: it is their job"; "interest declared on disclosures/all.csv").
- **Actions:** click an entry → entry drawer (lines, linked people, cached documents); click an edge or evidence → Document viewer; "Plan next request" → Request planner pre-filtered to this lead; "Draft accusation" (enabled only when the lead is `proven`).

## (c) Document viewer — `/app/doc/{document_id}` and `/app/zip/{zip_path}`

- **Purpose:** show the original record with the fields that matter highlighted, so a judge can check the quote themselves.
- **Reads:** `GET /api/documents/{id}` (+ `/raw`), `GET /api/zip/{path}`.
- **Shows:** the file (PDF/image/HTML/CSV rendered) on the left; on the right the EvidenceItems from this document: field, extracted value, compared-to value, stance colour (supports green / refutes red / neutral grey), verbatim quote; quotes are highlighted in the rendered file. Linked tx_ids and the PBC request that delivered it (from the log).
- **Actions:** jump to entry / person; add or correct an EvidenceItem by hand (extractor `human`).

## (d) Request planner — `/app/planner`

- **Purpose:** spend units only with a written reason; show what each request is expected to settle.
- **Reads:** `GET /api/planner/next`, `GET /api/config`, `GET /api/log`.
- **Shows:** a **unit budget meter** (used / limit, per dataset); the next suggested request: tx_ids, lead, "next request because …", expected value, units; queue of further candidates; already-requested IDs greyed out (never re-requestable).
- **Actions:** edit the reason, **Request** (POST `/api/pbc`), skip, toggle dry-run (display only, the real switch is config). Blocked requests show why (budget / repeat).

## (e) Accusation review — `/app/accuse` and `/app/accuse/{draft_id}`

- **Purpose:** the gate. Nothing is sent without seeing the evidence; nothing on Final without "Freigeben".
- **Reads:** `GET /api/drafts`, the draft's evidence, documents and entries.
- **Shows:** name, employee_id, person_id; cited transaction_ids (each linking to its entry), cited document_ids (each linking to the Document viewer), zip paths; reasoning text (editable while `draft`), char count 50–4000; neighbours cleared; checks: all docs received ✓, ≥1 tx in supporting evidence ✓, no refuting evidence ✓.
- **Actions:** edit reasoning → `ready`; **Practice:** "Send" after one confirm. **Final:** text field that must contain exactly `Freigeben` + approver name → `approved`, then a second "Send to FINAL" confirm → `sent`. Withdraw (Final, DELETE). Reject.

## (f) Audit log — `/app/log`

- **Purpose:** a complete, replayable record of every unit spent and every accusation made.
- **Reads:** `GET /api/log`.
- **Shows:** PBC log (ts, dataset, tx_ids, reason, lead, mode, units, budget after, request_id, documents, unavailable) and accusation log (draft, approval phrase + by + at, response, correct). Totals: units used, unique IDs, accusations sent / correct / wrong / withdrawn.
- **Actions:** filter by dataset/lead; export CSV/JSON (for the README and the demo).

## (g) Admin dashboard — `/admin` and `/admin/records/{table}`

- **Purpose:** explore the free data before any lead exists; spot base rates and odd patterns by eye.
- **Reads:** `GET /api/admin/{overview,monthly,people,accounts,funnel}`, `GET /api/admin/records/{table}`.
- **Shows:** ledger overview figures; leads and units funnel; entries per month stacked by source (after-year-end months shaded); top preparers, top approvers and self-approvers; account debit/credit/net; records tables (staff, suppliers, customers, disclosures, delegations, access rights, authority matrix) with person IDs linked to the case file.
- **Actions:** isolate one source in the chart; filter accounts and records rows; open a person case file; download the source CSV.

## (h) Figures — `/admin/figures` and `/admin/figures/{figure_id}`

- **Purpose:** turn the dataset into pictures worth showing a judge, drawn by F13 Espresso from requests the server writes from chDB.
- **Reads:** `GET /api/admin/espresso`, `GET /api/admin/figures/presets`, `GET /api/admin/figures`, `GET /api/admin/figures/{figure_id}`.
- **Shows:** key status and expiry; ledger figures (entries by source and per month, top preparers, self-approvals, Finance org chart, payment-rights Venn, approval limits, delegations Gantt, disclosures timeline, leads by status, lead lifecycle flowchart, fraud-pattern mind map), each with the exact words sent; a "draw anything" studio (labels, 55 label languages, optional photo); a gallery of every figure. Detail page: the drawing, a drawing↔photo blend when a photo came back, timing and size.
- **Actions:** draw, redraw, draw all missing; download SVG or photo; edit a free request's words and draw again.
