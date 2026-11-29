/** /api/llm/* routes. Registered in api/app.ts behind the session guard; 503 when GEMINI_API_KEY is missing. */
import { z } from "zod";
import type { WbSuggestion } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { entries, personCase } from "../graph/index.ts";
import { path as graphPathQuery, sharedNodes as sharedNodesQuery } from "../graph/queries.ts";
import { toServed } from "../graph/routes.ts";
import type { StoredEdge, StoredNode } from "../graph/store.ts";
import type { PbcClient } from "../pbc/client.ts";
import { nextRequest, settledTargetsFromStore } from "../planner/index.ts";
import type { Store } from "../store.ts";
import { ask, AskBody, explainNextStep } from "./guide.ts";
import { chdbLog, type LlmLog, loggedModel } from "./log.ts";
import { llmModel, type LlmConfig, LlmError, loadLlmConfig, type Model } from "./model.ts";
import {
  buildLiveRefineDeps,
  latestRefinementReport,
  RefineRequestBody,
  runRefinementCycle,
  saveRefinementReport,
} from "./refine.ts";
import { RequestReasonBody, requestReasonCache } from "./request-reason.ts";
import { TrailBody, wordTrail } from "./trail.ts";
import { buildTools, type ToolDeps } from "./tools.ts";

export type LlmCtx = {
  cfg: Config;
  db: Db;
  store: Store;
  pbc: Pick<PbcClient, "requestedIds" | "cached"> &
    Partial<Pick<PbcClient, "cachedResponses" | "localPath" | "docDir">>;
  /** Received document IDs per transaction (from the PBC cache). */
  docIds: (txId: string) => string[];
  suggestions: () => Promise<WbSuggestion[]>;
};

export type LlmRouteOptions = {
  llm?: LlmConfig;
  /** Injected in tests; defaults to Gemini over fetch. */
  model?: Model;
  log?: (ctx: LlmCtx) => LlmLog;
};

export function toolDeps(ctx: LlmCtx): ToolDeps {
  const requested = ctx.pbc.requestedIds();
  const done = (t: string) => requested.has(t) || ctx.pbc.cached(t) !== null;
  const cachedResponses = ctx.pbc.cachedResponses?.() ?? [];
  return {
    leads: () => ctx.store.leads(),
    person: async (personId) => {
      const found = await personCase(ctx.db, personId, ctx.docIds);
      return found && { ...found, leads: ctx.store.leads().filter((l) => l.person_id === personId) };
    },
    entry: async (txId) => (await entries(ctx.db, [txId], ctx.docIds))[0] ?? null,
    evidence: () => ctx.store.evidence(),
    plannerNext: (leadId) => {
      const allLeads = ctx.store.leads();
      const settledTargets = settledTargetsFromStore(allLeads, ctx.store.evidence(), cachedResponses);
      return nextRequest(
        allLeads.filter((l) => !leadId || l.lead_id === leadId),
        done,
        { settledTargets },
      );
    },
    graphPath: async (from, to) => {
      if (!(await ctx.db.hasTable("graph_nodes"))) return null;
      const found = await graphPathQuery(ctx.db, from, to);
      return found ? toServed(found) : null;
    },
    sharedNodes: async (personIds) => {
      if (!(await ctx.db.hasTable("graph_nodes"))) return { nodes: [], edges: [] };
      const wanted = new Set(personIds);
      const hits = (await sharedNodesQuery(ctx.db)).filter(
        (s) => s.parties.filter((p) => wanted.has(p.id)).length >= 2,
      );
      const nodeMap = new Map<string, StoredNode>();
      const edges: StoredEdge[] = [];
      for (const h of hits) {
        nodeMap.set(h.node.id, h.node);
        for (const p of h.parties) nodeMap.set(p.id, p);
        edges.push(...h.edges);
      }
      return toServed({ nodes: [...nodeMap.values()], edges });
    },
  };
}

const NextStepBody = z.object({ lead_id: z.string().optional() }).default({});

const fail = (status: number, error: string) => Response.json({ error }, { status });

export function llmRoutes(resolve: (req: Request) => Promise<LlmCtx>, opts: LlmRouteOptions = {}) {
  const llm = opts.llm ?? loadLlmConfig();
  const enabled = Boolean(opts.model) || llm.enabled;
  const base = enabled ? (opts.model ?? llmModel(llm)) : null;
  const logFor = opts.log ?? ((ctx: LlmCtx) => chdbLog(ctx.db));
  const explainRequest = requestReasonCache();

  /** Runs `fn` with a logged model; maps model failures to a clear 502. */
  async function withModel(req: Request, leadId: string | null, fn: (model: Model, ctx: LlmCtx) => Promise<unknown>) {
    if (!base) return fail(503, "No AI model is configured (GEMINI_API_KEY, or LLM_PROVIDER=openai-compatible)");
    const ctx = await resolve(req);
    const model = loggedModel(
      base,
      logFor(ctx),
      { dataset: ctx.cfg.dataset, purpose: "reasoning", lead_id: leadId },
      llm.apiKey,
    );
    try {
      const value = await fn(model, ctx);
      return value instanceof Response ? value : Response.json(value);
    } catch (err) {
      if (err instanceof LlmError) return fail(502, `Gemini call failed: ${err.message}`);
      throw err;
    }
  }

  return {
    "/api/llm/status": () => Response.json({ enabled, model: enabled ? llm.modelReason : null }),

    "/api/llm/request-reason": {
      POST: async (req: Request) => {
        const body = RequestReasonBody.parse(await req.json());
        return withModel(req, "lead_id" in body ? body.lead_id : null, async (model, ctx) => {
          if ("suggestion_id" in body) {
            const suggestion = (await ctx.suggestions()).find((s) => s.suggestion_id === body.suggestion_id);
            if (!suggestion) return fail(404, "This request is no longer in the plan.");
            if (suggestion.status !== "suggested") return fail(409, "This request has already been handled.");
            if (body.tx_ids) {
              const selected = new Set(body.tx_ids);
              if (selected.size !== suggestion.tx_ids.length || !suggestion.tx_ids.every((tx) => selected.has(tx))) {
                return fail(409, "The entries in this request changed. Open the updated request for review.");
              }
            }
            return explainRequest(model, llm.modelReason, ctx.cfg.dataset, {
              tx_ids: suggestion.tx_ids,
              reason: suggestion.purpose,
              expected_records: suggestion.label,
              possible_outcomes: suggestion.outcomes,
              affected_cases: suggestion.settles.map((c) => c.name),
            });
          }
          const ids = [...new Set(body.tx_ids)];
          const rows = await entries(ctx.db, ids, ctx.docIds);
          if (rows.length !== ids.length) return fail(404, "One or more entries are missing from this ledger.");
          const lead =
            body.lead_id &&
            ctx.store
              .leads()
              .find((l) => l.lead_id === body.lead_id && l.candidate_tx.some((tx) => ids.includes(tx.tx_id)));
          return explainRequest(model, llm.modelReason, ctx.cfg.dataset, {
            tx_ids: ids,
            reason: body.reason,
            ledger: rows.map(({ tx_id, source, document_number, memo }) => ({ tx_id, source, document_number, memo })),
            ...(lead ? { lead_hypothesis: lead.hypothesis } : {}),
          });
        });
      },
    },

    "/api/llm/next-step": {
      POST: async (req: Request) => {
        const { lead_id } = NextStepBody.parse(await req.json().catch(() => ({})));
        return withModel(req, lead_id ?? null, async (model, ctx) => {
          const deps = toolDeps(ctx);
          const next = deps.plannerNext(lead_id);
          // Nothing to explain: no model call, no tokens.
          if (!next) return { next: null };
          const lead = deps.leads().find((l) => l.lead_id === next.lead_id) ?? null;
          return { next: await explainNextStep(model, llm.modelReason, next, lead, deps.evidence()) };
        });
      },
    },

    "/api/llm/ask": {
      POST: async (req: Request) => {
        const body = AskBody.parse(await req.json());
        return withModel(req, null, (model, ctx) =>
          ask(model, llm.modelReason, buildTools(toolDeps(ctx)), body.question, body.person_id),
        );
      },
    },

    // The case's audit trail, worded by Gemini; the lanes and evidence stay as code decided them (trail.ts).
    "/api/llm/trail": {
      POST: async (req: Request) => {
        const body = TrailBody.parse(await req.json());
        return withModel(req, null, (model) => wordTrail(model, llm.modelTrail, body));
      },
    },

    // Iterative investigation refinement: GET reads the latest saved cycle, POST runs a new bounded refinement loop.
    "/api/llm/refine": {
      GET: async (req: Request) => {
        const ctx = await resolve(req);
        return Response.json({
          enabled,
          model: enabled ? llm.modelReason : null,
          latest: latestRefinementReport(ctx.cfg),
        });
      },
      POST: async (req: Request) => {
        const body = RefineRequestBody.parse(await req.json().catch(() => ({})));
        return withModel(req, null, async (model, ctx) => {
          const pbcFull: Pick<PbcClient, "requestedIds" | "cached" | "cachedResponses" | "localPath" | "docDir"> = {
            requestedIds: () => ctx.pbc.requestedIds(),
            cached: (tx) => ctx.pbc.cached(tx),
            cachedResponses: () => ctx.pbc.cachedResponses?.() ?? [],
            localPath: (doc) => ctx.pbc.localPath?.(doc) ?? "",
            docDir: ctx.pbc.docDir ?? ctx.cfg.cacheDir,
          };
          const deps = buildLiveRefineDeps(ctx.cfg, ctx.db, ctx.store, pbcFull, toolDeps(ctx));
          const report = await runRefinementCycle(model, llm.modelReason, deps, body);
          saveRefinementReport(ctx.cfg, report);
          return report;
        });
      },
    },
  };
}
