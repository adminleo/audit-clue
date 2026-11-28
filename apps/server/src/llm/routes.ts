/** /api/llm/* routes. Registered in api/app.ts behind the session guard; 503 when GEMINI_API_KEY is missing. */
import { z } from "zod";
import type { EvidenceItem, Lead, PlannerNext } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import type { PbcClient } from "../pbc/client.ts";
import { nextRequest, settledTargetsFromStore } from "../planner/index.ts";
import type { Store } from "../store.ts";
import { explainNextStep } from "./guide.ts";
import { chdbLog, type LlmLog, loggedModel } from "./log.ts";
import { geminiModel, type LlmConfig, LlmError, loadLlmConfig, type Model } from "./model.ts";

export type LlmCtx = {
  cfg: Config;
  db: Db;
  store: Store;
  pbc: Pick<PbcClient, "requestedIds" | "cached"> & Partial<Pick<PbcClient, "cachedResponses">>;
};

export type LlmRouteOptions = {
  llm?: LlmConfig;
  /** Injected in tests; defaults to Gemini over fetch. */
  model?: Model;
  log?: (ctx: LlmCtx) => LlmLog;
};

/** What next-step reads: the leads, the evidence and the planner's next request. */
export type NextStepDeps = {
  leads: () => Lead[];
  evidence: () => EvidenceItem[];
  plannerNext: (leadId?: string) => PlannerNext | null;
};

export function nextStepDeps(ctx: Pick<LlmCtx, "store" | "pbc">): NextStepDeps {
  const requested = ctx.pbc.requestedIds();
  const done = (t: string) => requested.has(t) || ctx.pbc.cached(t) !== null;
  const cachedResponses = ctx.pbc.cachedResponses?.() ?? [];
  return {
    leads: () => ctx.store.leads(),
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
  };
}

const NextStepBody = z.object({ lead_id: z.string().optional() }).default({});

const fail = (status: number, error: string) => Response.json({ error }, { status });

export function llmRoutes(resolve: (req: Request) => Promise<LlmCtx>, opts: LlmRouteOptions = {}) {
  const llm = opts.llm ?? loadLlmConfig();
  const enabled = Boolean(opts.model ?? llm.apiKey);
  const base = enabled ? (opts.model ?? geminiModel(llm)) : null;
  const logFor = opts.log ?? ((ctx: LlmCtx) => chdbLog(ctx.db));

  /** Runs `fn` with a logged model; maps model failures to a clear 502. */
  async function withModel(req: Request, leadId: string | null, fn: (model: Model, ctx: LlmCtx) => Promise<unknown>) {
    if (!base) return fail(503, "Gemini is not configured (GEMINI_API_KEY is empty)");
    const ctx = await resolve(req);
    const model = loggedModel(
      base,
      logFor(ctx),
      { dataset: ctx.cfg.dataset, purpose: "reasoning", lead_id: leadId },
      llm.apiKey,
    );
    try {
      return Response.json(await fn(model, ctx));
    } catch (err) {
      if (err instanceof LlmError) return fail(502, `Gemini call failed: ${err.message}`);
      throw err;
    }
  }

  return {
    "/api/llm/status": () => Response.json({ enabled, model: enabled ? llm.modelReason : null }),

    "/api/llm/next-step": {
      POST: async (req: Request) => {
        const { lead_id } = NextStepBody.parse(await req.json().catch(() => ({})));
        return withModel(req, lead_id ?? null, async (model, ctx) => {
          const deps = nextStepDeps(ctx);
          const next = deps.plannerNext(lead_id);
          // Nothing to explain: no model call, no tokens.
          if (!next) return { next: null };
          const lead = deps.leads().find((l) => l.lead_id === next.lead_id) ?? null;
          return { next: await explainNextStep(model, llm.modelReason, next, lead, deps.evidence()) };
        });
      },
    },
  };
}
