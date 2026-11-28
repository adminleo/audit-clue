# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- Primary visitors of the landing page: the judges of the Cortea track at Big Berlin Hack 2026, deciding how well the team solved the Audit Clue challenge (confirmed 2026-11-28).
- Secondary visitors: auditors judging whether they would trust the tool with an engagement.
- Users of the app: the team's auditors, working a case from a ledger line to a named person in the workbench.

## Product Purpose

Audit Clue finds who manipulated a company's books in the Audit Clue challenge (Cortea). The score is correct accusations, each citing ledger entries and documents, and the fewest metered document requests. Success means naming the right people, never an innocent look-alike, and spending as few units as possible.

## Positioning

Deterministic tests run over every ledger line and the company's own records (delegations, approval limits, declared interests), so routine exceptions are explained away with the record that allows them. Paid document requests are chosen by how many open cases each answer settles. Every finding cites the entry, the document and the verbatim quote. Only a person accuses: release needs "Freigeben" plus a code on the approver's phone.

## Operating Context

- Datasets: Practice (Anron Manufacturing, FY2025, fictional; 107,930 ledger lines, 87 record files) and Final (about one million lines, released during the event).
- The ledger and the records zip are free; documents behind an entry cost one unit per entry per request.
- Documents are PDF, image, HTML and CSV files.
- The app is the auditor workbench: cases, tests, requests, report.

## Capabilities and Constraints

- Never calls `/accuse` from code; never calls `/pbc` except through the PBC client (cache, budget, dry run, a reason per request).
- The dataset name comes from configuration; no secrets in code or the browser.
- Deterministic first: Gemini reads and drafts, a rule decides.
- The public repository holds no Practice answers, culprit names or downloaded documents.

## Brand Commitments

- Name: Audit Clue. Mark: a ledger traced to a point (`apps/web/src/components/Brand.tsx`).
- App accent: ink blue `#2547d0`, also on the landing page (confirmed 2026-11-28).
- In the app each colour means one thing: green = checked, amber = open question, red only for fraud the auditor concluded.
- Landing page: serif headings in the manner of fentlig.se, with each of its visualizations rebuilt for the audit world (the user's direction, 2026-11-28).

## Evidence on Hand

- Practice free-data aggregates computed by the app's tests (counts only, no names): see `apps/web/src/landing/figures.ts`.
- The public field-guide example from the challenge's `/docs` (Exemplar Manufacturing, Zara K. Pemwood, Dorway Bearings LLC): `apps/server/src/evidence/fixtures/field-guide/`.
- Absent, never to be invented: customers, testimonials, prices, accuracy claims on the Final.

## Product Principles

- Prove, don't claim: every statement links to the entry and the page behind it.
- Routine is not a case: the person who keyed a line is usually doing their job.
- Every unit has a reason: requests are chosen by what they settle.
- Only a person accuses.
