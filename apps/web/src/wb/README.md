# wb/ — the auditor workbench (web)

Read this before changing anything under `apps/web/src/wb`. Screen-by-screen detail and the API each screen reads: [PAGES.md](../../../../PAGES.md). Server side: `apps/server/src/workbench` (`/api/wb/*`).

## Navigation in one picture

```
Header:  [logo] Anron Manufacturing · FY2025   Cases | Red flags | Chat        PRACTICE · dry run   0 of 60 requests   (menu)

Cases ──► /app/cases                 overview: every case, grouped, ↑ ↓ Enter
   └──► /app/cases/{case_id}         ← Cases / Name · 2 of 22   ‹ Previous  Next ›   Discuss in Chat
                                     case file (Found by …, Tell me the story, Evidence pack ↓) | evidence docked
Red flags ──► /app/tests             each rule over the whole ledger; names open their case
Chat ──► /app/chat[?case=…]          full-screen guide: one case at a time, story, Gemini questions; evidence beside it
Menu ──► intake · rules · requests · report (accusations) · graph · account · admin · log out
```

Rule of thumb: **two levels only** (overview → case). Everything else is a link to a source (opens the evidence) or a menu item.

## Files

| File                                                                                 | What                                                                                                                                |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Shell.tsx`                                                                          | Header (three tabs, dataset badge, requests pill, user menu), providers, floating drawer, toast.                                    |
| `CasesScreen.tsx`                                                                    | `/app/cases` overview and `/app/cases/:id` case page (breadcrumbs, previous/next, case file, docked evidence, Found by, Your call). |
| `ChatScreen.tsx`                                                                     | `/app/chat`: the guide. Case intros, story, Gemini questions. Explains and navigates only.                                          |
| `guide.tsx`                                                                          | Shared: `storySteps()`, `StoryView` (story in the case page), `caseEvidencePack()` + `download()`, `sourceOf()`.                    |
| `TestsScreen.tsx`                                                                    | `/app/tests`: Red flags.                                                                                                            |
| `drawer.tsx`                                                                         | Evidence drawer: `open(source_id)`, docked or floating, "How this was computed".                                                    |
| `data.tsx`                                                                           | `useWb` (GET, refetch on every decision), `useDecide` / `useUndo` (logged decisions with undo toast).                               |
| `ui.tsx`, `format.ts`                                                                | Labels (`STATE_LABEL`, `STRENGTH_LABEL`), chips, buttons, dialogs, number formats.                                                  |
| `IntakeScreen`, `RulesScreen`, `RequestsScreen`, `ReportScreen`, `AccusationsScreen` | Workflow screens behind the user menu.                                                                                              |

## Rules (keep them)

1. **The auditor decides.** The AI places cases as Lead / Investigating (dashed); Supported, Concluded and Cleared come from logged auditor decisions (solid, who and when on hover). Chat and the story never decide or send.
2. **Every claim opens its source.** Numbers and chips call `drawer.open(source_id)`; the drawer shows the rows or passage and how it was computed.
3. **Evidence never covers the work.** Cases and Chat dock it as a column; leaving a page closes it.
4. **Plain words.** Red flags, "Lines that trip it", "Money not explained", "Investigate these people", "Not a problem…", "N of 60 requests". Never "units", "tests", "exceptions" in the UI.
5. **Practice vs Final is unmistakable.** The badge is red on the Final, on every screen.
6. **Gemini words, sources prove.** Answers come from `/api/llm/ask`; only sentences with a verified source are shown, tagged "Worded by Gemini".

## Run it locally next to another checkout

```bash
# API on :8799 in dry run, web on :5177 (a local vite config that proxies /api to :8799; never commit it)
cd apps/server && AUDIT_CLUE_DRY_RUN=1 bun --env-file=../../.env -e "import {createServer} from './src/api/app.ts'; createServer(8799)"
cd apps/web && bunx vp dev --config vite.local.config.ts
```
