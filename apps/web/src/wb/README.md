# wb/ — the auditor workbench (web)

Read this before changing anything under `apps/web/src/wb`. Screen-by-screen detail and the API each screen reads: [PAGES.md](../../../../PAGES.md). Server side: `apps/server/src/workbench` (`/api/wb/*`).

## Navigation in one picture

```
Header:  [logo] Anron Manufacturing · FY2025   Detected | Chat   Jump to… ⌘K   PRACTICE · dry run   0 of 60 requests   (menu)

Detected ► /app/cases                only the people the evidence points at (2+ warning signs, proof or your call); others behind a link; Scan again (re-reads received documents, reruns every detector, 0 requests)
   └──► /app/cases/{case_id}         ← Cases / Name · 2 of 22   ‹ Previous  Next ›   Discuss in Chat
                                     case file (Found by …, Tell me the story, Evidence pack ↓) | evidence docked
   └──► /app/cases/{case_id}         How the audit was done (animated replay) · evidence beside it · "Ask about it in Chat →"
Chat ──► /app/chat[?case=…|?flag=…]  full-screen guide: who is flagged and why, one case or one red flag at a time
Menu ──► intake · rules · requests · report (accusations) · graph · account · admin · log out
```

Rule of thumb: **two levels only** (overview → case). Everything else is a link to a source (opens the evidence) or a menu item.

## Confirmed Practice results

The Analyst page reads checker-confirmed identities from private, dataset-specific state. The matched staff directory provides names and titles.
Archived submissions in `logs/practice/accusations.jsonl` supply the team's narrative and cited ledger entries when their recorded response is correct.
Keep the checker export in private storage. From the host directory containing `data` and `state`, run the following in PowerShell with the path to your checker export.

```powershell
$fromChecker = Get-Content -LiteralPath ../analysis/verified_practice_labels.json -Raw -Encoding UTF8 | ConvertFrom-Json
$snapshot = [ordered]@{
  dataset = 'practice'
  source = $fromChecker.source
  culprits = @($fromChecker.culprits | Select-Object personId, employeeNo)
  ledgerSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath data/practice/raw/ledger.csv.gz).Hash.ToLowerInvariant()
  recordsSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath data/practice/raw/records.zip).Hash.ToLowerInvariant()
}
$labels = New-Item -ItemType Directory -Force -Path state/practice/labels
[IO.File]::WriteAllText((Join-Path $labels.FullName 'verified-results.json'), ($snapshot | ConvertTo-Json -Depth 4))
```

Each person in the private snapshot can also have an optional `explanationTags` array of short descriptions from the team's accepted submission. These labels appear alongside the cited ledger sources and expand into the submitted reasoning. The Analyst dataset selector also opens the seeded company evaluations. Each synthetic report shows the proof-stage precision and recall, the planted schemes and the evidence the investigator found.

To review the unified list, run `bun run dev`, sign in and open **Analyst**.
Under **Investigation findings**, each person has one row with their warning signs, evidence strength and any checker confirmation. The lead ranking uses the investigation evidence.
On a confirmed row, **Team submission** opens the reasoning and links to the cited ledger entries. The team's explanation tags use the same category colours as the investigation.
Use **J** and **K** to select a row and **Enter** to open its case or directory record. Expand **Show the other … flagged people** to include the remaining cases.
On **Practice**, the scorecard compares current documentary proof with the verified reference for the loaded ledger. **Re-evaluate Practice** runs the local scan and updates the proof metrics and person rows.
Select a synthetic company in **Dataset** to see the same colours on its scheme tags. **Evaluate again** reruns the published seed with the current investigator and displays a new completion time.
Synthetic verdicts have separate styling for proven findings and cases that need review.
Open **Admin → Evaluation** to see the same category colours on the challenge results' warning signs. **Re-scan & update** also rescores all six synthetic companies.

## Files

| File                                                                                  | What                                                                                                                                |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Shell.tsx`                                                                           | Header (three tabs, dataset badge, requests pill, user menu), providers, floating drawer, toast.                                    |
| `CasesScreen.tsx`                                                                     | `/app/cases` overview and `/app/cases/:id` case page (breadcrumbs, previous/next, case file, docked evidence, Found by, Your call). |
| ~~`ChatScreen.tsx`~~ (removed)                                                        | `/app/chat`: the guide. Case intros, story, Gemini questions. Explains and navigates only.                                          |
| `guide.tsx`                                                                           | Shared: `storySteps()`, `StoryView` (story in the case page), `caseEvidencePack()` + `download()`, `sourceOf()`.                    |
| `drawer.tsx`                                                                          | Evidence drawer: `open(source_id)`, docked or floating, "How this was computed".                                                    |
| `data.tsx`                                                                            | `useWb` (GET, refetch on every decision), `useDecide` / `useUndo` (logged decisions with undo toast).                               |
| `ui.tsx`, `format.ts`                                                                 | Labels (`STATE_LABEL`, `STRENGTH_LABEL`), chips, buttons, dialogs, number formats.                                                  |
| `IntakeScreen`, `RulesScreen`, `RequestsScreen`, `AccusationsScreen` (Report removed) | Workflow screens behind the user menu.                                                                                              |

## Rules (keep them)

1. **The auditor decides.** The AI places cases as Lead / Investigating (dashed); Supported, Concluded and Cleared come from logged auditor decisions (solid, who and when on hover). Chat and the story never decide or send.
2. **Every claim opens its source.** Numbers and chips call `drawer.open(source_id)`; the drawer shows the rows or passage and how it was computed.
3. **Evidence never covers the work.** Cases and Chat dock it as a column; leaving a page closes it.
4. **Plain words.** Red flags, "Lines that trip it", "Money not explained", "Investigate these people", "Not a problem…", "N of 60 requests". Never "units", "tests", "exceptions" in the UI.
5. **Practice vs Final is unmistakable.** The badge is red on the Final, on every screen.
6. **Gemini words, sources prove.** Answers come from `/api/llm/ask`; only sentences with a verified source are shown, tagged "Worded by Gemini".

## Motion and phones

- **Motion** (`../motion.tsx`, the Motion library; rules in PAGES.md, "Visual and interaction rules"): screen changes are instant; the clicked Previous/Next slides the case page sideways (`.wb-page-next` / `.wb-page-prev`, direction in the navigation state; the arrow keys change cases instantly). Tab indicators slide (`TabIndicator`), content that opens below something grows its height (`Reveal`), list rows glide when the list changes (`layout`) and fold away when removed (`rowExit`), and overlays leave the way they came. A thin bar under the header runs while any `/api/wb/*` read is in flight (`useLoading()` in `data.tsx`), shown after 150 ms so quick loads never flash it. Reduced motion (system setting) removes movement and keeps fades.
- **Phones and tablets** (< 1024 px, `useWide()` in `ui.tsx`): evidence opens as a bottom sheet instead of a docked column and does not open by itself; the header shows the logo, the three tabs, "0/60" and the menu (the grey PRACTICE badge hides on phones, the red FINAL badge never does); case rows, the case file, Red flags and Chat stack into one column. Workflow screens in the menu get the padding pass only (wide tables scroll sideways).

## Run it locally next to another checkout

```bash
# API on :8799 in dry run, web on :5177 (a local vite config that proxies /api to :8799; never commit it)
cd apps/server && AUDIT_CLUE_DRY_RUN=1 bun --env-file=../../.env -e "import {createServer} from './src/api/app.ts'; createServer(8799)"
cd apps/web && bunx vp dev --config vite.local.config.ts
```
