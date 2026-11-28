# PAGES

The auditor workbench lives under `/app` in six steps; the admin dashboard under `/admin`. Every conclusion links back to the ledger rows or the document passage behind it in one click.
Demo path (target < 60 s): **Cases → a case file → its evidence in the drawer → Request → Report**.

## Shell (every `/app` screen)

- **Top bar:** engagement ("Anron Manufacturing · FY2025"), "Checked for you: 107,930 ledger lines · 88 record files", the accent-outlined pill "Requests used: N" (links to Requests), "Ask anything…" (people, cases, entries, files, rules as you type; Gemini answers on Enter when `GEMINI_API_KEY` is set, each sentence with its source), user menu (Admin dashboard, Log out).
- **Stepper:** Intake · How it should work · Tests · Cases · Requests · Report. Finished steps get a green tick and can be reopened; the current one is bold with an accent underline; later ones are greyed.
- **Evidence drawer:** every source chip and every clickable number opens it: the exact ledger rows or the document passage, highlighted, a small chart only where the shape is the story (pay over time, claims bunching under a limit), and a collapsed "How this was computed" (the rule + the query). Slides in from the right (≈200 ms), a third of the width; Esc closes it.
- **Reads:** `GET /api/wb/progress`, `GET /api/wb/search?q=`, `GET /api/wb/source?id=`.

## Visual and interaction rules

- Calm and document-like; accent only for actions waiting on the auditor. Green = checked, amber = open question, red = only a case the auditor concluded is fraud (the AI never produces red).
- Dashed = AI draft, solid = the auditor's decision; hovering a solid item shows who decided and when (cards, chips and statuses alike).
- Sans for text, monospace for IDs, account codes and amounts; numbers right-aligned with equal-width digits; always the total ("11 of 5,566").
- Same words everywhere: case states Lead · Investigating · Supported · Concluded · Cleared; evidence strength Indication · Supported · Proven.
- Every auditor action is logged with its reason (`state/{dataset}/decisions.jsonl`) and can be undone from the toast; only sending a request can't (it spends units).
- Confirmation dialogs only for sending a request and concluding fraud. Empty states say what comes next. Never a bare spinner. Keyboard on Cases: ↑/↓ move, Enter opens, Esc closes the drawer.

## (1) Intake — `/app/intake`, `/app/intake/{file_id}`

- **Shows:** every file we were given (the ledger + the records zip) with "Read ✓" or "Check my reading" and why. A file opens a split view: the original on the left, the extracted fields on the right; hovering a field highlights where it came from.
- **Actions:** Confirm my reading. **Reads:** `GET /api/wb/intake`, `GET /api/wb/intake/file?id=`.

## (2) How it should work — `/app/rules`, `/app/rules/people`, `/app/rules/people/{person_id}`

- **People:** searchable list; a person's page merges staff directory, authority matrix, access rights, delegations and disclosures.
- **Rulebook:** one card per rule: the plain-language test, the policy quote linking to the PDF, whether the ledger can test it; Accept / Edit / Reject ("edited by auditor"). Below: "Where one person can act alone" (job titles whose rights cover a whole money flow).
- **Reads:** `GET /api/wb/rules`, `GET /api/wb/people?q=`, `GET /api/wb/people/{person_id}`.

## (3) Tests — `/app/tests`

- **Shows:** one row per exception group: rule, "504 of 4,416 lines", amount, people involved, a thin bar splitting explained (by the data itself: delegations, service revenue, tax payees…) from unexplained. Expanding shows the ledger lines.
- **Actions:** Pursue / Dismiss (with reason) / Note, with checkboxes for bulk. Pursuing moves its cases to Investigating; dismissing (or rejecting the rule) takes its hits out of the cases. **Reads:** `GET /api/wb/tests`, `GET /api/wb/source?id=test-lines:{test_id}`.

## (4) Cases — `/app/cases/{case_id}` (the main screen)

- **Columns:** case list (≈25 %), case file (≈40 %), evidence drawer docked and open (≈35 %).
- **Case list:** groups Investigating, Leads, Concluded · Cleared ("Only the auditor moves cases here"), sorted by money at stake; card = name, reason line ("Account exec · Jan pay 24×"), strength dots. Dashed while the AI placed it, solid once the auditor acted, accent when selected.
- **Case file:** header (name, role · department · manager, strength chip "●●○ Supported" dashed until confirmed); three boxes _Could they?_ · _Did they?_ · _Did they gain?_ (finding + number + source chip, or "Nothing found"); innocent explanations checked (Unlikely muted, Open amber, Explains it green → suggested for clearing); Done for you (counted checks); Your call: one main action with its consequence ("Request commission calc" / "settles 5 cases · 1 request"), plus Mark supported and Dismiss….
- **Reads:** `GET /api/wb/cases`, `GET /api/wb/cases/{case_id}`.

## (5) Requests — `/app/requests`, `/app/requests/sent/{key}`

- **Shows:** ranked suggestions (purpose, the cases each settles, what each possible answer would mean); sent requests. Returned documents open side by side with their checks and ledger lines; checks tick in one by one, contradictions flagged; hovering a check marks its quote on the page.
- **Actions:** Request (confirmation dialog with the count after this request), Skip (with reason). **Reads:** `GET /api/wb/requests`, `POST /api/wb/requests/{id}/send`, `GET /api/wb/requests/returned/{key}`.

## (6) Report — `/app/report`

- **Shows:** table of cases: person, conclusion, severity, amount, evidence strength, requests used; rows link back to the case file. Below it, **Accusations to release** (`GET /api/drafts`): each draft opens at `/app/report/accusations/{draft_id}` with its entries and documents (drawer chips), reasoning, cleared neighbours and the release gate ("Freigeben" + phone step-up bound to that draft).
- **Actions:** export the workpaper (HTML) and the decision log (CSV). **Reads:** `GET /api/wb/report`, `/api/wb/report/workpaper.html`, `/api/wb/report/decisions.csv`.

## PDFs

Every PDF original (intake files, policy PDFs in the drawer, returned documents) is shown by the MuPDF viewer (`apps/web/src/pdf/`, WASM in a Web Worker): the real pages, rendered lazily at screen resolution, with the read values marked on the page by text search. The text as read stays one click away.

## Your account — `/app/account`

Your passkeys for every role; admins also manage users and approve signups here (same page as `/admin/users`). `/app/users` redirects here.

## Evidence graph — `/app/graph`

The stored evidence graph (shared accounts, clusters, paths); edge sources open the evidence drawer.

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
