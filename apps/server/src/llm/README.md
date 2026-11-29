# llm/ — Gemini layer (WS-L)

Gemini sits in the core path but never decides: the planner picks the next request, Gemini explains it; "ask the case" answers only from our own API data and code drops every sentence without a verified source.

```bash
bun test apps/server/src/llm        # mocked model, no network, no units
# with GEMINI_API_KEY in .env, after `bun run dev` and login:
curl -b cookies.txt -X POST localhost:8787/api/llm/next-step -d '{}'
curl -b cookies.txt -X POST localhost:8787/api/llm/ask -d '{"question":"Who approved GJ-2025-0000001?","person_id":"p-00001"}'
```

| Route                      | Body                                                          | Response                                                                                               |
| -------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /api/llm/status`      | –                                                             | `{enabled, model}` (UI hides the features when `enabled` is false)                                     |
| `POST /api/llm/next-step`  | `{lead_id?}`                                                  | `{next: null}` or `{next: {title, why, cost_units, primary_action: {kind, tx_ids, lead_id, reason}}}`  |
| `POST /api/llm/ask`        | `{question, person_id?}`                                      | `{sentences: [{text, sources: [{tx_id} \| {document_id, quote} \| {zip_path}]}], dropped, tools_used}` |
| `GET/POST /api/llm/refine` | `{max_iterations?, target_culprits?, focus?, persist_leads?}` | Latest or freshly run iterative refinement report (`state/{dataset}/refinement.json`)                  |

## Iterative Refinement Engine (`refine.ts`, `refine-cli.ts`)

- **Iterative Refinement Loop (`refine.ts` / `bun run refine` / `/api/llm/refine`):** Takes the current analysis results (leads, Docling-converted received PBC document text, extracted evidence, deterministic proof verdicts, budget/unavailable status) plus read-only access to the live data (bounded ClickHouse SQL via `query_ledger`, free `records/` zip files, and cached PBC docs via `read_received_doc`) and runs 1–5 bounded Gemini refinement passes targeting all 20 Final culprits with maximum efficiency, zero false accusations, and seriousness-first ordering.
- Every SQL discovery passes read-only + attribution + ≤10% peer-prevalence gates; every `ready_for_human_review` case is hard-gated on deterministic `checkProof() === "proven"` and verified received `document_ids`.

```bash
bun run refine --dataset final --iterations 3 --target 20 --persist-leads
bun run refine --dataset final --target 20 --persist-leads --watch   # continuous refinement as new PBC docs arrive
bun run refine --dataset practice --fake   # offline dry-run, 0 API calls, 0 units
```

- No key → 503; Gemini error/timeout → 502 with the reason. All routes sit behind the session guard.
- `POST /api/llm/request-reason` accepts a suggestion ID and its reviewed entries, or manual entry IDs, reason and lead ID. It returns `{why}` with one or two sentences. The model uses the selected request facts and cannot order documents. If the wording fails validation, the server asks Gemini to rephrase it once. Reopening the same request can reuse its explanation.
- `next-step`: `tx_ids`, `cost_units`, `reason` come unchanged from `planner/nextRequest` (family round-robin + multi-lead value + settled-target stopping); Gemini only writes `title` and `why`, shown on `/app/requests` and `/app/planner` when Gemini is enabled. No candidate → no model call.
- `ask`: tool loop (≤ 6 rounds) over read-only tools, then one structured-output call. A source counts only if it appeared in a tool result of that question (tx_id seen, zip_path seen, quote verbatim in an object carrying that document_id).
- Tools (`tools.ts`): `list_leads, get_person, get_entry, get_evidence, planner_next, get_graph_path, get_shared_nodes` (wired in `routes.ts` to `graph/queries.ts`). `buildTools` refuses any name outside `READ_ONLY_TOOLS`; no dependency can reach `/pbc` or `/accuse`.
- Policy-to-SQL (`policy_sql.ts`): opt-in in `detectors/run.ts` (`policySql: "live" | "fixture"` or `AUDIT_CLUE_POLICY_SQL=1`); every SQL proposal passes read-only, attribution and ≤10% peer-prevalence gates before becoming a `policy_sql` lead.
- Every call → chDB `llm_calls` (`purpose: "reasoning"`, tokens, latency, ok/error). Never prompts, never the key (scrubbed from error text too).
- Env: `GEMINI_API_KEY`, `GEMINI_MODEL_REASON` (default `gemini-flash-latest`, an alias that follows Google's current Flash), `GEMINI_MODEL_TRAIL` (the audit trail's wording, `POST /api/llm/trail`; default `gemini-4-hydrogen`, the best-grounded model we can call on FACTS Grounding v2 and the only one that finished Clara's trail inside the timeout), `GEMINI_TIMEOUT_MS` (default 30000). Plain `fetch` on `generativelanguage.googleapis.com/v1beta`, no SDK dependency.
- Open-weights model instead (Ollama, LM Studio, llama.cpp, vLLM): `LLM_PROVIDER=openai-compatible`, `LLM_BASE_URL` (e.g. `http://127.0.0.1:11434/v1`), `LLM_MODEL`, optional `LLM_API_KEY`, `LLM_TIMEOUT_MS` (default 120000). Same requests over `/chat/completions` with tools and a JSON schema; the model needs tool calling for Ask.

## Second opinion (`second_opinion.ts`, served at `/api/wb/cases/:case_id/second-opinion`)

The question an auditor has to answer about every case: knowing involvement, or an employee doing their job?

1. `workbench/packet.ts` builds the case's **evidence packet** in code: person and records, could/did/gain, the innocent explanations checked, every red flag the person is on (acted or only keyed) with up to 15 entries, the **job baseline** (how many people with the same job title trip each flag; fewer than 3 with the title says nothing), the person's everyday work by ledger source (`activity:<person>`), the documents read, and the open requests that would settle it. Each item carries the `source_id` the evidence drawer opens.
2. One structured-output call: Gemini, briefed as a sceptical senior auditor, writes the strongest case for each side (≤ 4 points, each with `source_ids`), what tips it, verdict (`knowing` · `doing_their_job` · `undecided`), confidence, what would change it, and at most one request from the plan.
3. `checkOpinion` (pure, tested) keeps a point only with a source from the packet, turns a verdict with no surviving point into `undecided`, caps confidence at medium while no document has been read, and drops a request that is not on the plan.

The opinion is stored with the packet's hash (`state/{dataset}/second_opinions.json`) and marked stale when the packet changes. It never changes a case; a request it suggests goes through the same confirm dialog and PBC client.

## Suspicion rating (`suspicion.ts`, served at `GET /api/wb/suspicion`)

Gemini rates every suspect on the Analyst page 1–100 and the page sorts by it (a departure from AGENTS.md rule 6 the team accepted; it orders the list only and changes no case). `suspectFacts` builds each person's facts in code from what the deterministic audit found (warning signs with their red flags, strength, state, the auditor's decision, money at stake, documents received); no raw ledger lines or documents go out. One structured call per person on `GEMINI_MODEL_REASON` (Flash), six at a time, likeliest suspects first, on a fixed banded scale so separately rated people stay comparable; a failed call is tried once more. The route answers at once: `working` with the ratings so far and `total` (the page polls every second and shows each person as their rating lands), `ready` once all are in (cached in `cache/{dataset}/suspicion.json` per facts hash, model and prompt), `failed` with what was rated, or `off` without a model. Tests: `bun test apps/server/src/llm/suspicion.test.ts`.

## UI components (mounting is the UI workstream's call)

- `apps/web/src/components/NextStepCard.tsx` — `<NextStepCard leadId?: string onRequested?: (r: PbcLogEntry) => void />`. One primary button; the auditor's click sends the planner's request via `POST /api/pbc` (PbcClient: cache, budget, dry-run). Renders nothing when Gemini is off. Fits the lead board or the top of the case file.
- `apps/web/src/components/AskPanel.tsx` — `<AskPanel personId?: string />`. Question box; each sentence with its sources as links (`/app/entry/:tx`, `/app/doc/:id`, `/app/zip/*`). Renders nothing when Gemini is off. Fits the case file (`PersonCaseFile`, pass `person.person_id`).
- Also exported: `useLlmEnabled()` and the `LlmStatus` schema from `NextStepCard.tsx`.

Open: the `/api/llm/*` response shapes live locally in `guide.ts` and the two components; moving them into `packages/contracts` is a lead decision. Streaming for `ask` is not done (sentences are filtered after the full answer).
