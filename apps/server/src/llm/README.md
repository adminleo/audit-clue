# llm/ — Gemini layer (WS-L)

Gemini sits in the core path but never decides: the planner picks the next request, Gemini explains it.

```bash
bun test apps/server/src/llm        # mocked model, no network, no units
# with GEMINI_API_KEY in .env, after `bun run dev` and login:
curl -b cookies.txt -X POST localhost:8787/api/llm/next-step -d '{}'
```

| Route                     | Body         | Response                                                                                              |
| ------------------------- | ------------ | ----------------------------------------------------------------------------------------------------- |
| `GET /api/llm/status`     | –            | `{enabled, model}` (UI hides the features when `enabled` is false)                                    |
| `POST /api/llm/next-step` | `{lead_id?}` | `{next: null}` or `{next: {title, why, cost_units, primary_action: {kind, tx_ids, lead_id, reason}}}` |

- No key → 503; Gemini error/timeout → 502 with the reason. All routes sit behind the session guard.
- `next-step`: `tx_ids`, `cost_units`, `reason` come unchanged from `planner/nextRequest` (family round-robin + multi-lead value + settled-target stopping); Gemini only writes `title` and `why`, shown on `/app/requests` and `/app/planner` when Gemini is enabled. No candidate → no model call.
- Policy-to-SQL (`policy_sql.ts`): opt-in in `detectors/run.ts` (`policySql: "live" | "fixture"` or `AUDIT_CLUE_POLICY_SQL=1`); every SQL proposal passes read-only, attribution and ≤10% peer-prevalence gates before becoming a `policy_sql` lead.
- Every call → chDB `llm_calls` (`purpose: "reasoning"`, tokens, latency, ok/error). Never prompts, never the key (scrubbed from error text too).
- Env: `GEMINI_API_KEY`, `GEMINI_MODEL_REASON` (default `gemini-flash-latest`, an alias that follows Google's current Flash), `GEMINI_TIMEOUT_MS` (default 30000). Plain `fetch` on `generativelanguage.googleapis.com/v1beta`, no SDK dependency.

## Second opinion (`second_opinion.ts`, served at `/api/wb/cases/:case_id/second-opinion`)

The question an auditor has to answer about every case: knowing involvement, or an employee doing their job?

1. `workbench/packet.ts` builds the case's **evidence packet** in code: person and records, could/did/gain, the innocent explanations checked, every red flag the person is on (acted or only keyed) with up to 15 entries, the **job baseline** (how many people with the same job title trip each flag; fewer than 3 with the title says nothing), the person's everyday work by ledger source (`activity:<person>`), the documents read, and the open requests that would settle it. Each item carries the `source_id` the evidence drawer opens.
2. One structured-output call: Gemini, briefed as a sceptical senior auditor, writes the strongest case for each side (≤ 4 points, each with `source_ids`), what tips it, verdict (`knowing` · `doing_their_job` · `undecided`), confidence, what would change it, and at most one request from the plan.
3. `checkOpinion` (pure, tested) keeps a point only with a source from the packet, turns a verdict with no surviving point into `undecided`, caps confidence at medium while no document has been read, and drops a request that is not on the plan.

The opinion is stored with the packet's hash (`state/{dataset}/second_opinions.json`) and marked stale when the packet changes. It never changes a case; a request it suggests goes through the same confirm dialog and PBC client.

## UI components (mounting is the UI workstream's call)

- `apps/web/src/components/llm.ts` — `useLlmEnabled()`, `useLlmNextStep(enabled, reloadKey?, leadId?)` and the `LlmStatus` / `LlmNextStep` schemas. The Requests page (`wb/RequestsScreen.tsx`) shows the step; the hook returns `null` when Gemini is off.

Open: the `/api/llm/*` response shapes live locally in `guide.ts` and `components/llm.ts`; moving them into `packages/contracts` is a lead decision.
