# PAGES

> **Current state (lean case page):** one tab, **Analyst**. **Chat and Report are removed** (`/app/chat`, `/app/report` redirect to Analyst). The Analyst page ends with **Accusations** (each with its proof verdict, linking to the case). A **case page** explains itself from the conclusion back to the records: the replay of how the audit was done, then the **accusation** (verdict, the first two sentences of the reasoning, the proof check read on open with each check listing the documents it rests on, the documents by file name, the ledger entries), then the second opinion. A person found from documents alone (no ledger red flag) gets the same page with the accusation only. Freigeben stays on its own page, `/app/accusations/{draft_id}` (old `/app/report/accusations/…` links redirect). The **evidence panel** shows the source as its original only: a document as itself (PDF pages, HTML page, CSV sheet), a ledger entry as the documents received for it plus its lines, a set of lines as the sheet they come from (key lines first, "Show all N rows"); no "Details", no "Ask in Chat". Each step of the case replay has an **info button (i)**: it opens what the step means in plain words (fixed text, always there) and, with Gemini on, "For this case": Gemini's account of that step for this person, sentences kept only where a ledger entry or document backs them (≈ 30 s; cached per step). The "Full case file and your decision" section and the "Ask Gemini for a second opinion" box are gone. Sections below that describe Chat, Report or the case file are kept for history.

The auditor workbench lives under `/app`, reached from one floating pill nav with two tabs: **Analyst · Chat**. The profile menu holds only **Account**, **Admin portal** (admins) and **Log out**; the workflow screens (Red flags, Intake, How it should work, Requests, Report, graph) are reached from links inside the screens and ⌘K Jump. Every conclusion links back to the ledger rows or the document passage behind it in one click.
Demo path (target < 60 s): **Cases → a case (breadcrumbs) → its evidence beside it → Tell me the story → Report**, or **Chat → Start with the strongest case → Tell me the story**.

## Sitemap

| URL                                                                       | Screen                                                     | Reached from                                                    |
| ------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------- |
| `/`                                                                       | Landing (public, no login)                                 | the site address; the logo on login, signup and legal           |
| `/app/cases`                                                              | Cases overview (home)                                      | header tab, logo                                                |
| `/app/cases/{case_id}`                                                    | One case: breadcrumbs, previous/next, case file + evidence | overview row, Red flags names, Chat "Open the case"             |
| `/app/tests`                                                              | Red flags                                                  | header tab, "found by" links on cases, overview, chat           |
| `/app/chat`, `/app/chat?case={case_id}`                                   | Full-screen guide through the cases                        | header tab, "Walk me through them", "Discuss in Chat" on a case |
| `/app/intake`, `/app/rules`, `/app/requests`, `/app/report`, `/app/graph` | Workflow screens                                           | user menu, links inside screens                                 |
| `/app/account`, `/admin`                                                  | Account and passkeys, Evaluation (admins)                  | user menu                                                       |

## Landing — `/`

- **Look:** its own world (`apps/web/DESIGN.md`): Roboto Serif headings, warm paper and coal, the app's ink blue only where the tool points at something.
- **Top to bottom:** hero with a cycling stack of test results (Open the workbench · Request access) · Built on · the annotated case file (the public field-guide example: seven numbered markers read in turn, side notes, the verdict and the cleared clerk) · Every record, one graph · Red flags waffle (share explained per test, the entries worth requesting) · units calculator (test + budget → units to settle every open case vs requesting every unexplained entry; assumptions disclosed) · the ledger year as a calendar heatmap · three steps · three rules · closing and footer.
- **Data:** counts only, computed by the app on the Practice free data (`apps/web/src/landing/figures.ts`), plus the public field guide. No Practice names, no API reads.

## Shell (every `/app` screen)

- **Nav:** one floating pill, centred at the top, like fentlig.se's: the logo (to Analyst; its title is the engagement, "Anron Manufacturing · FY2025"), tabs **Analyst · Chat**, the dataset badge (PRACTICE grey and hidden on phones, **FINAL red** always; hover says when it is a dry run), and last the profile button (your picture, or initials). Its menu: your name and email, **Account**, **Admin portal** (admins only), **Log out**; Esc closes it. ⌘K opens Jump anywhere. No stepper, no header search: questions go to Chat.
- **Evidence drawer:** every source chip and every clickable number opens it, **one thing first**: the original itself on paper (PDF page via MuPDF, the company's HTML document made inert and scaled to fit, a CSV as a ruled sheet), the quotes the evidence relies on swept with a highlighter; for a ledger entry, **the paper behind this entry**: every document already received for it as tabs, a document (not a data sheet) open first. Without an original: the chart where the shape is the story and the key rows (highlighted ones, "Show all N rows"). Everything else (full table, text as read, "How this was computed") sits folded under **Details**. Entry numbers in a table open that entry. Opening from a chip is drawn like a pen: a loop around the chip, a line to the panel, then a loop around the exact content the claim rests on, never the title: the marked quote, else the highlighted row (circled at its entry number), else the place in the original that names the entry or the person (marked with the highlighter). The three marks then stay tied to what they mark: they move when the case page or the panel scrolls (the connector follows both ends) and hide while their end is scrolled out of view, until the source is closed or another opens; the line keeps its highlight (none of it drawn with reduced motion). Only received or records-zip files are read; nothing requests a document. Slides in from the right (≈200 ms), a third of the width; Esc closes it.
- **Leaving a page closes its evidence**, so it never floats over the next screen. On Cases and Chat the evidence is docked as a column beside the content, never over it.
- **Reads:** `GET /api/wb/progress`, `GET /api/config`, `GET /api/wb/source?id=`.

## Visual and interaction rules

- Calm and document-like; accent only for actions waiting on the auditor. Green = checked, amber = open question, red = only a case the auditor concluded is fraud (the AI never produces red).
- Dashed = AI draft, solid = the auditor's decision; hovering a solid item shows who decided and when (cards, chips and statuses alike).
- Sans for text, monospace for IDs, account codes and amounts; numbers right-aligned with equal-width digits; always the total ("11 of 5,566").
- Same words everywhere: case states Lead · Investigating · Supported · Concluded · Cleared; evidence strength Indication · Supported · Proven.
- Every auditor action is logged with its reason (`state/{dataset}/decisions.jsonl`) and can be undone from the toast; only sending a request can't (it spends units).
- Confirmation dialogs only for sending a request and concluding fraud. Empty states say what comes next. Never a bare spinner.
- Keyboard: overview J/K (or ↑/↓) and Enter; case page ← → previous/next, Backspace back to the overview; Esc closes the evidence; ⌘K Jump.
- **Motion** (`apps/web/src/motion.tsx`, Motion library; after Emil Kowalski's "You don't need animations"): only to explain where something came from or went, what moved, or that an action registered. Never for what the keyboard does (J/K highlight, ← → case change, ⌘K Jump open instantly) or for hover; screen changes are instant. Fast: ~200 ms in, ~150 ms out; things that move to a new place (tab indicator, re-sorted rows, rows that close a gap) use a spring without bounce; content that opens below something grows its height so what is below slides instead of jumping. Overlays leave the way they came (drawer to the right, sheet down, toast down, menu back into the avatar). Buttons dip to 97 % on press. The source flight lands in ~440 ms; the case replay plays once per case per session. Reduced motion (system setting) removes movement and keeps fades; smooth scrolls become instant.
- Plain words: "Red flags" (not tests), "Lines that trip it", "Money not explained", "Investigate these people" / "Not a problem…", "N of 60 requests" (not units).

## (1) Intake — `/app/intake`, `/app/intake/{file_id}`

- **Shows:** every file we were given (the ledger + the records zip) with "Read ✓" or "Check my reading" and why. A file opens a split view: the original on the left, the extracted fields on the right; hovering a field highlights where it came from.
- **Actions:** Confirm my reading. **Reads:** `GET /api/wb/intake`, `GET /api/wb/intake/file?id=`.

## (2) How it should work — `/app/rules`, `/app/rules/people`, `/app/rules/people/{person_id}`

- **People:** searchable list; a person's page merges staff directory, authority matrix, access rights, delegations and disclosures.
- **Rulebook:** one card per rule: the plain-language test, the policy quote linking to the PDF, whether the ledger can test it; Accept / Edit / Reject ("edited by auditor"). Below: "Where one person can act alone" (job titles whose rights cover a whole money flow).
- **Reads:** `GET /api/wb/rules`, `GET /api/wb/people?q=`, `GET /api/wb/people/{person_id}`.

## (3) Red flags — `/app/tests` (header tab)

- **Every detector is a red flag.** The workbench's own tests plus every detector in `apps/server/src/detectors` (whatever it writes to `state/{dataset}/leads.json`): each detector id becomes one red flag (tagged "detector"), its leads' entries the hits, the lead's person a case. Detectors the workbench already runs as its own test (`expense_near_limit`, `self_approval`, `approval_over_limit`, and `manual_wires` under the journal-payee test) are not shown twice. Plain names: `TITLES` in `apps/server/src/workbench/detectors.ts`; each red flag also measures one per-person criterion with a short tag (`packages/contracts/src/criteria.ts`, eval/CRITERIA.md).
- **Scan again** (`POST /api/wb/scan`): reruns every detector over the free data (0 units), rewrites leads.json, recomputes red flags and cases; decisions stay.
- **Add a red flag**: name + who it should catch, in plain words (`GET/POST /api/wb/flags/proposed`, `state/{dataset}/proposed_flags.json`). Listed as "Asked for, not running yet · waiting for a detector" until a detector exists; then it appears after the next scan.
- **Investigate these people** records the decision and opens Chat on that red flag; **Explain in Chat** opens it without deciding.

- **What it is:** the engine room behind the cases. Each red flag is a rule run over the whole ledger for free; "explained" means an innocent reason was found in the data itself (delegations, service revenue, tax payees, credit notes…).
- **Shows:** one row per red flag: title, "Lines that trip it" ("504 of 4,416 journal lines"), a thin bar explained vs not explained, "Money not explained", "People who acted" (names open their case when they have one, else their person page). Expanding shows the ledger lines. Summary: "7 of 8 red flags found something · 0 of 7 reviewed by you".
- **Actions:** Investigate these people / Not a problem… (with reason) / Note, with checkboxes for bulk. Investigating moves their cases to Investigating; "not a problem" (or rejecting the rule) takes its hits out of the cases. **Reads:** `GET /api/wb/tests`, `GET /api/wb/source?id=test-lines:{test_id}`.

## (4) Analyst — `/app/cases` and `/app/cases/{case_id}` (home)

- **Front page** (`/app/cases`, title "Analyst"): **Investigation findings** shows one row per person. The investigation ranks leads by independent criteria, documentary proof and auditor decisions. Practice checker results join those rows by person ID. A confirmed person outside the ranking also appears, with a directory link if they have no case. Each confirmed row shows the person's role, checker status, team explanation tags and a **Team submission** disclosure for reasoning and ledger citations. Evidence strength remains visible alongside the independent warning signs.
- **Warning signs and navigation**: counted criteria come first, with the main finding leading. Approval controls are blue, payees and payments violet, pay and claims cyan, revenue and assets fuchsia, and document proof solid ink. Context criteria are grey and dashed. Hovering a tag shows its category or supporting tests. The disclosure below the list shows the remaining flagged cases. **J / K** or the arrows select a person, and **Enter** opens their record. **Scan again** reruns the investigation on the Analyst page.
- **Case page** (`/app/cases/{case_id}`) opens with **How the audit was done**: an animated replay (books scanned → warning signs that pointed at the person → could / did / gain → each innocent explanation ruled out or open → what was checked → where it stands, with "Make the call"), Replay / Skip to the end. Every step's evidence chip opens the evidence beside it; under the evidence, **Ask about … in Chat →** opens the Chat tab on this person with a question about the open evidence filled in (`?case=…&ask=…`); there is no second chat on the case page. "Full case file and your decision" below holds the case file, Your call, Tell me the story and the evidence pack.
- **Case page** (`/app/cases/{case_id}`): breadcrumbs "← Cases / Name · 2 of 22", Previous / Next, "Discuss in Chat"; the case file on the left, its evidence docked on the right (opens on the case's main evidence).
- **Case file:** header (name, role · department · manager, state, money at stake, **Found by** the red flags that put the person here, each a link; Tell me the story; Evidence pack ↓; strength chip "●●○ Supported" dashed until confirmed); three boxes _Could they?_ · _Did they?_ · _Did they gain?_ (finding + number + source chip, or "Nothing found"); innocent explanations checked (Unlikely muted, Open amber, Explains it green → suggested for clearing); Done for you (counted checks); Your call: one main action with its consequence ("Request commission calc" / "settles 5 cases · 1 request"), plus Mark supported and Dismiss….
- **Knowing involvement, or doing their job?** (under the replay, `wb/opinion.tsx`): first the **job baseline**, computed in code: per red flag, how many people with the same job title trip it ("2 of 9 accounts payable clerks · a minority of the job title"; a title with fewer than 3 people says nothing), each with its source. Then **Ask for a second opinion**: Gemini, briefed as a sceptical senior auditor, writes the strongest case for knowing involvement and for doing their job from the case's evidence packet, leans one way (or stays undecided) and may pick the one request from the plan that would settle it (sent through the same confirm dialog). Every point carries source chips; code removes points whose sources are not in the packet, an empty side cannot win, and without a document read the confidence stops at medium. Advisory: it never changes the case; it is marked when the evidence changed since. Hidden on the read-only preview.
- **Reads:** `GET /api/wb/cases`, `GET /api/wb/cases/{case_id}`, `GET`/`POST /api/wb/cases/{case_id}/second-opinion`.

- **Tell me the story:** the case file read out step by step in place (Could they? · Did they? · Did they gain? · each explanation · where it stands); each step opens its source beside it.
- **Evidence pack ↓:** one self-contained HTML page per case for an auditor: each claim with the rows or passage behind it, explanations, what was done, the next call, and whether the AI or the auditor placed the case. No chat text in it.

## Chat — `/app/chat` (header tab) — removed, see the current state at the top

- **What it is:** a full-screen guide through the cases. It explains and navigates; it never decides a case or sends a request (decisions stay on the case page).
- **Shows:** a summary (cases by state, requests used, where they come from), then one case at a time in plain words: Could / Did / Gain with source chips, explanations checked, the next call; buttons **Tell me the story**, **Open the case**, **Next case →**. Story steps appear in the conversation and open each source in a column beside it. Free questions go to Gemini (`POST /api/llm/ask` with the current case's person) and come back with source chips; unsourced sentences are dropped. `?case={case_id}` starts the walk on that case (`&ask=…` fills in a question, from the evidence panel); `?flag={test_id}` explains that red flag (rule, lines without innocent reason, its people) and walks only its people ("Person 1 of 3 for this red flag"). With no parameter the guide lists the five most pressing people with the red flags that caught them. Typing "next" moves on; a running story stops when you move on.
- **Reads:** `GET /api/wb/cases`, `GET /api/wb/cases/{case_id}`, `GET /api/wb/progress`, `POST /api/llm/ask`.

## (5) Requests — `/app/requests`, `/app/requests/sent/{key}`

- **Shows:** ranked suggestions, each with its expected value "1 request · settles 2 cases" (highlighted, "several people at once", when it can settle two or more; the same badge is in both request dialogs) (purpose, the cases each settles, what each possible answer would mean); sent requests. A scheme found on a supplier or employee record with nobody named yet gets **Find who acted** ("1 request · names who acted"): the entry whose documents name who acted; once they are read, that person becomes a case. Returned documents open side by side with their checks and ledger lines; checks tick in one by one, contradictions flagged; hovering a check marks its quote on the page.
- **Actions:** Request (confirmation dialog with the count after this request), Skip (with reason). **Reads:** `GET /api/wb/requests`, `POST /api/wb/requests/{id}/send`, `GET /api/wb/requests/returned/{key}`.

## (6) Report — `/app/report` — removed, see the current state at the top

- **Shows:** table of cases: person, conclusion, severity, amount, evidence strength, requests used; rows link back to the case file. Below it, **Accusations to release** (`GET /api/drafts`): each draft opens at `/app/report/accusations/{draft_id}` with its entries and documents (drawer chips), reasoning, cleared neighbours, the proof check (#26) and the release gate ("Freigeben" + phone step-up bound to that draft). **Freigeben is enabled only when the draft's last proof check says "proven"**; "strong" or "insufficient" shows it locked with the reason, and the server refuses the step-up with 409 too (a wrong accusation costs points). An override reason can still unlock copying the payload, never Freigeben. The case replay's last step shows each draft's proof check with "Check the accusation →" / "Review the accusation and Freigeben →", plus the person's expense reviews (#20); an expense review ends with "Next: the accusation and Freigeben →".
- **Actions:** export the workpaper (HTML) and the decision log (CSV). **Reads:** `GET /api/wb/report`, `/api/wb/report/workpaper.html`, `/api/wb/report/decisions.csv`.

## PDFs

Every PDF original (intake files, policy PDFs in the drawer, returned documents) is shown by the MuPDF viewer (`apps/web/src/pdf/`, WASM in a Web Worker): the real pages, rendered lazily at screen resolution, with the read values marked on the page by text search. The text as read stays one click away.

## Your account — `/app/account`

Your own account only (every role); a settings layout, each section's title and purpose on the left:

- **Profile:** picture (PNG, JPEG or WebP; cropped to a 256 px square in the browser, then `PUT /api/me/avatar`), full name and organisation (`PATCH /api/me`); email and role read-only (an admin sets them).
- **Sign-in:** passkeys (add on this device, remove); password change with the current password (`POST /api/me/password`, signs out every other session), or a note when a passkey has replaced the password.
- **Two-step verification:** the phone's last digits and the Verify chain (`GET /api/me/security`); **Change phone number** sends the chain to the new number (`POST /api/me/phone`) and the number changes only once that phone confirms it (same code entry, tap and mock as login).
- **Sessions:** where you are signed in (browser and OS from the user agent, IP, time; `GET /api/me/sessions`), sign out one or everywhere else.
- **Recent activity:** your last 20 sign-in and security events in plain words (`GET /api/me/events`).

Admins manage other people in the Admin portal's **Users** tab. `/app/users` redirects here.

## Evidence graph — `/app/graph`

The stored evidence graph (shared accounts, clusters, paths); edge sources open the evidence drawer.

## (g) Admin portal — `/admin` (Evaluation) and `/admin/users` (Users), admins only

- **Purpose:** how well the app finds the culprits, judged by the challenge server, not by us. Admins only: it names the culprits, which would bias anyone working the cases.
- **Shell:** a header with the logo (back to the workbench), pill tabs **Evaluation · Users**, the dataset badge, Workbench, the user and Log out. No sidebar. Other `/admin/*` paths redirect to `/admin`.
- **Users tab:** pending signups (approve with a role, or reject), everyone else (enable or disable), create a user, and the whole sign-in log (`GET /api/admin/users`, `GET /api/admin/events`).
- **Reads:** `GET /api/admin/evaluation` returns the investigation evaluation and summaries of synthetic companies scored by this server. **Refresh** requests `?fresh=1`. **Re-scan & update** requests `?fresh=1&rescan=1`, scans the investigation, and regenerates and scores all six published synthetic companies. Each company links to its Analyst report with the completion time. The server reads `GET /api/{dataset}/team` with the team token (no units).
- **Records:** every opening is one run in the team's ClickHouse Cloud service, table `audit_clue.eval_runs`: time, dataset, git commit and branch (and whether tracked files had edits), machine, who opened it, every score and the culprit status counts. No names leave the machine.
- **Shows:** four figures (culprits on the Analyst page of all culprits, with recall; Analyst page that is right, with precision and hits in the first N rows; accusations right and wrong; units metered per culprit found); the Analyst page as a strip of squares in screen order, culprits filled, a line after the first N rows, culprits missing from the page dashed amber; the culprits table (what the server says they did, where the app leaves them: rank, a single warning sign, cleared, scheme found but nobody named yet, only keyed, dismissed, explained away by a named record, or no test at all; their open criteria by tag; our accusation and entries matched); schemes waiting for a document (supplier, payee or employee record, with the tag that found it); wrong accusations; innocent people on the Analyst page with their criteria; the shared ClickHouse Cloud connection and whether this run was recorded.
- **Same rule as the workbench:** "detected" is `detectedCases()` from the contracts, the function the Analyst page itself uses.
