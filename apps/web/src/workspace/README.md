# workspace/ — the one screen

The workbench is one screen: **People · Case · Guide**. Proof opens as panels over the case. Read this before changing anything here; it is also the brief for the next iterations.

```
┌ PRACTICE · nothing is sent ── 8 of 60 requests ── [Next best request →] ── ⌘K ── avatar ┐
│ PEOPLE (300 px)     │ CASE                                      │ GUIDE (400 px, chat)     │
│ status filters      │ name · status · requests used  [Primary]  │ follows the open person, │
│ one row per person  │ 1 Flagged ─ 2 Prove it ─ 3 Clear ─ 4 Send │ proposes the next step,  │
│ most promising first│ Now · one sentence: what and why          │ answers with sources     │
│                     │ ┌ panel: entry / doc / zip / graph / ┐    │ [Why …?] [What next?]    │
│                     │ │ log / release (URL, Esc closes)    │    │ [ Ask about … ] [Send]   │
└─────────────────────┴───────────────────────────────────────────┴──────────────────────────┘
```

## Files

| File            | What                                                                                                                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.ts`      | Derived view: one `Person` per person from leads, drafts and the PBC log; `steps()` (the 4-step rail), `guide()` ("Now" sentence), plain labels (`STATUS_LABEL`, `ROLE_LABEL`, `rarity`, `strength`), `requestedIds` / `practicedIds`. No UI. |
| `Workspace.tsx` | Route element for `/app`, `/app/person/:id` (and alias `/app/guide/:id`): people list, `CaseView`, panel host, guide dock, keys.                                                                                                              |
| `Guide.tsx`     | `GuideDock`: chat. Rule-based messages (greeting, per-person "Now on …", "Why …?") + Gemini via `/api/llm/next-step` and `/api/llm/ask`.                                                                                                      |
| `panels.tsx`    | URL-backed panels (`?entry=`, `?doc=`, `?zip=`, `?graph=1`, `?log=1`, `?release=`), `usePanel()`.                                                                                                                                             |
| `TopBar.tsx`    | Dataset, requests meter (→ log), Next best request, ⌘K palette, avatar menu (Data, Users, Log out).                                                                                                                                           |
| `ui.tsx`        | Status dot, mini track, step rail, section, chip, Gemini tag, stance mark, button classes.                                                                                                                                                    |

Old pages stay reachable as fallbacks: `/app/leads`, `/app/case/:id`, `/app/graph`, `/app/entry/:tx`, `/app/doc/:id`.

## Rules (do not break)

1. **The human decides.** Nothing spends a request or sends an accusation without a click on a button that names the cost or the dataset. No keyboard shortcut does either without a visible undo window.
2. **Every claim is a link.** Numbers and sentences carry a chip that opens the record in a panel.
3. **The Guide proposes, the planner and the rules decide.** Gemini only words things; unsourced sentences are dropped by the server; Gemini lines carry the `Gemini` tag.
4. **Plain words.** "requests" (never "units" in the UI), New · Suspicious · Proven · Ready to send · Sent · Cleared, "only 13 % of colleagues with the same job do this".
5. **Calm.** Hairlines, one accent, red only for refutes and FINAL. Empty sections are not rendered.
6. **Practice ≠ Final.** Dry-run tries count as "practised" so the next entry is offered; logs are per dataset, so practice never hides a Final entry.

## Done in this branch

| What                                                                                                                                                                                                          | Where                                          | Try it                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------- |
| **"Tell me the story"**: the Guide narrates the case hop by hop (free-data signal → strongest links, documents first → proof so far and who is cleared) and opens each hop's proof in a panel                 | `Guide.tsx` (`story()`)                        | chip "Tell me the story", or type it                            |
| **Autopilot keys**: `Enter`/`Space` = the case's primary action; a request waits 3 s with "Undo (Esc)"; `→`/`n` next person, `←`/`k` previous                                                                 | `Workspace.tsx` (`arm`/`disarm`, key handlers) | clicking the button still acts at once                          |
| **Evidence arrives live**: graph links that appear after a request get a green "new" mark that fades; the step rail animates                                                                                  | `Workspace.tsx` (`useFresh`), `ui.tsx`         | only visible with live requests (practice returns no documents) |
| **Evidence pack**: "Evidence pack ↓" downloads one self-contained HTML per person (signals, links with documents/quotes/records/entries, who is cleared, request trail, ledger entries); no machine-made text | `pack.ts`                                      | case header                                                     |

## Next

| #   | What                                                                                                               | Where                                                                        | Notes                                 |
| --- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------- |
| 1   | Story: light up each hop in the graph panel as well (today the proof panel opens)                                  | `components/EvidenceGraph.tsx` (`highlight` prop exists), `Guide.tsx`        |                                       |
| 2   | Guide notices things by itself: shared approvers/accounts between open cases, one request that tests several leads | `/api/graph/shared`, `/api/graph/clusters`                                   | magic, needs the graph endpoints only |
| 3   | Send flow end to end once the server has drafts                                                                    | `panels.tsx` release panel                                                   | waits on the server (below)           |
| 4   | Espresso glyphs for graph nodes and a case poster per proven person                                                | `components/EvidenceGraph.tsx`, `apps/server/src/espresso/presets.ts` (lead) | optional                              |

**Server work this UI waits for** (not in `apps/web`): `POST /api/drafts` (draft from a proven lead), `/api/drafts/:id/approve|verify|send` (the send gate), and `GEMINI_MODEL_REASON=gemini-3.8-flash` in the server `.env` (the default `gemini-2.5-flash` returns 404 for new keys, so every Guide answer fails with 502).

## Run it locally next to another checkout

```bash
# API on :8799 (dry run), web on :5177 with a local-only vite config (proxy /api → :8799; never commit it)
cd apps/server && AUDIT_CLUE_DRY_RUN=1 bun --env-file=../../.env -e "import {createServer} from './src/api/app.ts'; createServer(8799)"
cd apps/web && bunx vp dev --config vite.local.config.ts
```
