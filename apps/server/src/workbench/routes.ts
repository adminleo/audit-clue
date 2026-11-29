/** /api/wb/*: the auditor workbench (PAGES.md). Registered in api/app.ts behind the session guard. */
import { join } from "node:path";
import { z } from "zod";
import { WbDecisionBody, WbSendBody, WbUndoBody } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import type { PbcClient } from "../pbc/client.ts";
import type { Store } from "../store.ts";
import { currentProofTotals, evaluationFor } from "../evaluation/index.ts";
import { rehearsalRuns } from "../eval/rehearsal.ts";
import { syntheticRuns } from "../benchmark/routes.ts";
import { Workbench, WbError } from "./engine.ts";
import { readPracticeResults } from "./practice-results.ts";
import { LlmError } from "../llm/model.ts";
import type { OpinionRunner } from "../llm/second_opinion.ts";
import type { NarrativeRunner } from "../llm/narrative.ts";
import { documentsByPerson, Suspicion, type SuspicionRunner, suspectFacts } from "../llm/suspicion.ts";

type WbCtx = { cfg: Config; db: Db; pbc: PbcClient; store: Store };
type Req = Request & { params: Record<string, string> };
type Actor = { user_id: string; name: string };
type SessionActor = Actor & { role?: string };

export { WbError };

const ProposedFlagBody = z.object({ title: z.string(), description: z.string() });

export function workbenchFor(context: (req: Request) => Promise<WbCtx>) {
  const benches = new Map<string, Workbench>();
  return async (req: Request) => {
    const ctx = await context(req);
    let wb = benches.get(ctx.cfg.dataset);
    if (!wb) benches.set(ctx.cfg.dataset, (wb = new Workbench(ctx.cfg, ctx.db, ctx.pbc, ctx.store)));
    return wb;
  };
}

export function workbenchRoutes(
  context: (req: Request) => Promise<WbCtx>,
  requireUser: (req: Request, role?: "admin") => SessionActor,
  opinion: OpinionRunner | null = null,
  narrative: NarrativeRunner | null = null,
  suspicionRun: SuspicionRunner | null = null,
  bench = workbenchFor(context),
) {
  const actor = (req: Request): Actor => {
    const u = requireUser(req);
    return { user_id: u.user_id, name: u.name };
  };
  /** Approving or rejecting PBC document requests: admins and auditors only (viewers read, never spend units). */
  const approver = (req: Request): Actor => {
    const u = requireUser(req);
    if (u.role && u.role !== "admin" && u.role !== "auditor")
      throw new WbError(403, "Only admins and auditors can approve or reject document requests");
    return { user_id: u.user_id, name: u.name };
  };
  const query = (req: Request, name: string) => new URL(req.url).searchParams.get(name) ?? "";
  const required = (req: Request, name: string) => {
    const v = query(req, name);
    if (!v) throw new WbError(400, `missing ${name}`);
    return v;
  };
  const json = (body: unknown) => Response.json(body);
  // One rating state per dataset, cached in the dataset's cache folder.
  const suspicions = new Map<string, Suspicion>();

  const practiceResults = async (req: Req, rescan: boolean) => {
    if (rescan) actor(req);
    const { cfg, db, store } = await context(req);
    if (rescan && cfg.dataset !== "practice") throw new WbError(400, "Re-evaluation requires the Practice dataset.");
    const result = await readPracticeResults(cfg, db, () => store.accusationLog());
    if (!result?.people.length) {
      if (rescan) throw new WbError(409, "A verified Practice reference is unavailable for this ledger.");
      return json(result);
    }
    try {
      const wb = await bench(req);
      if (rescan) await wb.scan();
      const reference = new Set(result.people.map((person) => person.person_id));
      const proof = currentProofTotals(await wb.cases(), wb.evidenceItems(), reference);
      return json({ ...result, proof: { ...proof, evaluated_at: new Date().toISOString() } });
    } catch (err) {
      if (rescan) throw err;
      // The verified submissions are still available if the current investigation could not be scored.
      console.warn("[wb] Practice proof unavailable", err instanceof Error ? err.name : "unknown error");
      return json(result);
    }
  };

  return {
    "/api/wb/progress": async (req: Req) => json(await (await bench(req)).progress()),
    "/api/wb/search": async (req: Req) => json(await (await bench(req)).search(query(req, "q"))),
    "/api/wb/source": async (req: Req) => json(await (await bench(req)).source(required(req, "id"))),

    "/api/wb/intake": async (req: Req) => json(await (await bench(req)).intake()),
    "/api/wb/intake/file": async (req: Req) => json(await (await bench(req)).intakeDoc(required(req, "id"))),

    "/api/wb/rules": async (req: Req) => json(await (await bench(req)).rulebook()),
    "/api/wb/people": async (req: Req) => json(await (await bench(req)).people(query(req, "q"))),
    "/api/wb/people/:person_id": async (req: Req) => json(await (await bench(req)).person(req.params.person_id ?? "")),
    // Who is around a case (processors, people who could have acted) and who requested or approved, read-only.
    "/api/wb/people/:person_id/around": async (req: Req) =>
      json(await (await bench(req)).around(req.params.person_id ?? "")),

    "/api/wb/tests": async (req: Req) => json(await (await bench(req)).tests()),
    // Red flags asked for in plain words; they wait for a detector (see apps/server/src/detectors/README.md).
    "/api/wb/flags/proposed": {
      GET: async (req: Req) => json((await bench(req)).proposedFlags()),
      POST: async (req: Req) => {
        const body = ProposedFlagBody.parse(await req.json());
        return json((await bench(req)).proposeFlag(body, actor(req)));
      },
    },

    "/api/wb/cases": async (req: Req) => json(await (await bench(req)).cases()),
    "/api/wb/practice-results": {
      GET: (req: Req) => practiceResults(req, false),
      POST: (req: Req) => practiceResults(req, true),
    },
    "/api/wb/cases/:case_id": async (req: Req) => json(await (await bench(req)).caseFile(req.params.case_id ?? "")),
    // The case in brief: GET is the saved wording or the facts as they are (fast, no model call); POST asks Gemini to
    // word the facts (cached per facts hash, daily cap). Without GEMINI_API_KEY, POST also returns the facts.
    "/api/wb/cases/:case_id/narrative": {
      GET: async (req: Req) => json(await (await bench(req)).narrative(req.params.case_id ?? "", Boolean(narrative))),
      POST: async (req: Req) => {
        const wb = await bench(req);
        const id = req.params.case_id ?? "";
        return json(narrative ? await wb.wordNarrative(id, narrative) : await wb.narrative(id, false));
      },
    },
    // Gemini's 1–100 suspicion rating of every suspect (llm/suspicion.ts): answers at once; while it streams, the
    // ratings so far ("working"), then all of them ("ready", cached per facts hash). "off" without a model.
    "/api/wb/suspicion": async (req: Req) => {
      const { cfg, db } = await context(req);
      const wb = await bench(req);
      let s = suspicions.get(cfg.dataset);
      if (!s) {
        const rater = suspicionRun && {
          model: suspicionRun.model,
          rate: (facts: Parameters<SuspicionRunner["rate"]>[0], onScore: Parameters<SuspicionRunner["rate"]>[2]) =>
            suspicionRun.rate(facts, { db, dataset: cfg.dataset }, onScore),
        };
        suspicions.set(cfg.dataset, (s = new Suspicion(join(cfg.cacheDir, "suspicion.json"), rater)));
      }
      return json(
        await s.get(async () =>
          suspectFacts({
            cards: await wb.cases(),
            tests: await wb.tests(),
            documents: documentsByPerson((await wb.analysis()).byActor, wb.evidenceItems()),
          }),
        ),
      );
    },
    // Second opinion (advisory): GET the last one, POST asks Gemini again. 503 without GEMINI_API_KEY.
    "/api/wb/cases/:case_id/second-opinion": {
      GET: async (req: Req) =>
        json({ enabled: Boolean(opinion), ...(await (await bench(req)).secondOpinion(req.params.case_id ?? "")) }),
      POST: async (req: Req) => {
        actor(req);
        if (!opinion)
          throw new WbError(503, "No AI model is configured (GEMINI_API_KEY, or LLM_PROVIDER=openai-compatible)");
        try {
          return json(await (await bench(req)).askSecondOpinion(req.params.case_id ?? "", opinion));
        } catch (err) {
          if (err instanceof LlmError) throw new WbError(502, `Gemini call failed: ${err.message}`);
          throw err;
        }
      },
    },

    "/api/wb/requests": async (req: Req) => json(await (await bench(req)).requests()),
    "/api/wb/requests/:suggestion_id/send": {
      // Sending spends units: requires an approver (admin/auditor) and the explicit confirmation collected in the trail.
      POST: async (req: Req) => {
        const who = approver(req);
        const approval = WbSendBody.parse(await req.json());
        return json(await (await bench(req)).send(req.params.suggestion_id ?? "", who, approval));
      },
    },
    "/api/wb/requests/returned/:key": async (req: Req) => json(await (await bench(req)).returned(req.params.key ?? "")),

    "/api/wb/report": async (req: Req) => json(await (await bench(req)).report()),
    "/api/wb/report/workpaper.html": async (req: Req) =>
      new Response(await (await bench(req)).workpaper(actor(req)), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Disposition": 'attachment; filename="workpaper.html"',
        },
      }),
    "/api/wb/report/decisions.csv": async (req: Req) =>
      new Response((await bench(req)).decisionLog(actor(req)), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="decision-log.csv"',
        },
      }),

    "/api/wb/decisions": {
      GET: async (req: Req) => json((await bench(req)).decisions.all()),
      POST: async (req: Req) => {
        const body = WbDecisionBody.parse(await req.json());
        const who = body.target.kind === "suggestion" ? approver(req) : actor(req);
        return json(await (await bench(req)).decide(body, who));
      },
    },
    "/api/wb/decisions/:decision_id/undo": {
      POST: async (req: Req) => {
        const { reason } = WbUndoBody.parse(await req.json().catch(() => ({})));
        const wb = await bench(req);
        const id = req.params.decision_id ?? "";
        const target = wb.decisions.all().find((d) => d.decision_id === id);
        const who = target?.target.kind === "suggestion" ? approver(req) : actor(req);
        return json(wb.undo(id, who, reason));
      },
    },

    // Admin → Evaluation: the Analyst page against the challenge server's results, recorded as a run in ClickHouse
    // Cloud. Admins only: it names culprits.
    "/api/admin/evaluation": async (req: Req) => {
      const admin = requireUser(req, "admin");
      const rescan = query(req, "rescan") === "1";
      const fresh = rescan || query(req, "fresh") === "1";
      const [evaluation, synthetic, rehearsal] = await Promise.all([
        context(req).then(async ({ cfg, pbc }) =>
          evaluationFor(cfg, pbc, await bench(req), { fresh, rescan, openedBy: admin.name }),
        ),
        rescan ? syntheticRuns.rescoreAll() : syntheticRuns.summaries(),
        // Final rehearsal on the adversarial scenarios (eval/rehearsal.ts): rerun on re-scan, else the latest file.
        rescan ? rehearsalRuns.rerun() : rehearsalRuns.latest(),
      ]);
      return json({ ...evaluation, synthetic, rehearsal });
    },
  };
}
