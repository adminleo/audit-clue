/**
 * Offline evaluations of the benchmark's six published synthetic companies, plus the never-tuned holdouts. Holdouts
 * are scored for Admin → Evaluation only: they are never listed or opened as a company, so nobody tunes on them.
 */
import type { SyntheticDataset, SyntheticEvaluation, SyntheticEvaluationSummary } from "@audit-clue/contracts";
import type { RouteValue } from "../api/app.ts";
import {
  DEFAULT_PROFILES,
  generateSyntheticCompany,
  HARDENED_PROFILES,
  HOLDOUT_PROFILES,
  type GeneratedWorld,
} from "./generator.ts";
import { detectPipelineProven } from "./investigator-v1.ts";
import { evaluateSynthetic } from "./oracle.ts";
import type { CompanyProfile, InvestigatorResult } from "./types.ts";

const budget = 25;
const profiles = [...DEFAULT_PROFILES, ...HARDENED_PROFILES];
const scored = [...profiles, ...HOLDOUT_PROFILES];

function describe(profile: CompanyProfile): SyntheticDataset {
  return {
    id: profile.companyCode.toLowerCase(),
    company_name: profile.companyName,
    seed: profile.seed,
    fiscal_year_end: profile.fiscalYearEnd,
    hardened: profile.hardened === true,
    holdout: HOLDOUT_PROFILES.includes(profile),
  };
}

const unique = (items: string[]) => [...new Set(items)];

type CompletedEvaluation = SyntheticEvaluation & { evaluated_at: string };

/** The investigator has finished by the time the evaluator opens the planted labels. */
export function scoreCompany(world: GeneratedWorld, result: InvestigatorResult): CompletedEvaluation {
  const { profile, freeRecords, oracle, answerKey } = world;
  const score = evaluateSynthetic(profile, answerKey, result, oracle);
  const people = freeRecords.staff.map(({ personId, name, title }) => {
    const schemes = answerKey.schemes.filter((scheme) => scheme.culpritIds.includes(personId));
    const leads = (result.personLeads ?? []).filter((lead) => lead.personId === personId);
    const proposals = result.accusations.filter((proposal) => proposal.personId === personId);
    const comparisons = result.evidence.flatMap((e) => {
      if (e.person_id !== personId || e.stance === "neutral" || !e.compared_to || !e.document_id) return [];
      const context = e.stance === "refutes" ? "Counterevidence" : "Document finding";
      return [`${context}: ${e.compared_to.value} (${e.document_id})`];
    });
    return {
      person_id: personId,
      name,
      title,
      planted: schemes.length > 0,
      detected: leads.length > 0 || proposals.length > 0,
      proven: schemes.length > 0 && !score.missedCulpritIds.includes(personId),
      false_positive: score.wrongAccusedIds.includes(personId),
      tags: unique(schemes.map((s) => s.label)),
      schemes: schemes.map((s) => s.description),
      findings: unique([...comparisons, ...leads.map((lead) => lead.reason)]),
      cited_entries: unique(proposals.flatMap((p) => p.txIds)),
      document_ids: unique(proposals.flatMap((p) => p.documentIds)),
    };
  });
  const proposed = score.culpritsFound + score.falseAccusations;
  return {
    dataset: describe(profile),
    evaluated_at: new Date().toISOString(),
    investigator: result.investigatorName,
    budget,
    ledger_lines: freeRecords.ledger.length,
    staff_count: freeRecords.staff.length,
    metrics: {
      planted: score.totalCulprits,
      detected: people.filter((p) => p.detected).length,
      detected_planted: people.filter((p) => p.detected && p.planted).length,
      proven: score.culpritsFound,
      missed: score.missedCulpritIds.length,
      false_positives: score.falseAccusations,
      precision: proposed ? score.culpritPrecision : null,
      recall: score.totalCulprits ? score.culpritRecall : null,
      simulated_units: score.unitsUsed,
    },
    people,
  };
}

async function evaluate(profile: CompanyProfile) {
  const world = generateSyntheticCompany(profile);
  try {
    const result = await detectPipelineProven.run(world.freeRecords, world.oracle, budget);
    return scoreCompany(world, result);
  } finally {
    world.oracle.cleanup();
  }
}

export function createSyntheticRuns(evaluateProfile = evaluate) {
  const completed = new Map<CompanyProfile, CompletedEvaluation>();
  const running = new Map<CompanyProfile, Promise<CompletedEvaluation>>();
  let queue: Promise<void> = Promise.resolve();
  let batch: Promise<SyntheticEvaluationSummary[]> | undefined;

  function report(profile: CompanyProfile, fresh = false): Promise<CompletedEvaluation> {
    const active = running.get(profile);
    if (active) return active;
    const cached = completed.get(profile);
    if (cached && !fresh) return Promise.resolve(cached);

    // Run one company at a time; an Analyst and an Admin can join the same queued job.
    const next = queue
      .then(() => evaluateProfile(profile))
      .then((result) => {
        completed.set(profile, result);
        return result;
      })
      .finally(() => running.delete(profile));
    running.set(profile, next);
    // A failed job preserves the last successful report and lets the next job start.
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function summaries(): SyntheticEvaluationSummary[] {
    return scored.flatMap((profile) => {
      const result = completed.get(profile);
      return result ? [{ dataset: result.dataset, evaluated_at: result.evaluated_at, metrics: result.metrics }] : [];
    });
  }

  function rescoreAll() {
    if (!batch) {
      batch = Promise.allSettled(scored.map((profile) => report(profile, true)))
        .then((results) => {
          for (const result of results) {
            if (result.status === "rejected") throw result.reason;
          }
          return summaries();
        })
        .finally(() => {
          batch = undefined;
        });
    }
    return batch;
  }
  return { report, summaries, rescoreAll };
}

export const syntheticRuns = createSyntheticRuns();

function companyReport(id: string | undefined, fresh: boolean) {
  const profile = profiles.find((p) => p.companyCode.toLowerCase() === id);
  if (!profile) return Response.json({ error: "Unknown synthetic company." }, { status: 404 });
  return syntheticRuns.report(profile, fresh).then((result) => Response.json(result));
}

export const syntheticBenchmarkRoutes = {
  "/api/benchmarks/synthetic": { GET: () => Response.json(profiles.map(describe)) },
  "/api/benchmarks/synthetic/:id": {
    GET: (req) => companyReport(req.params.id, false),
    POST: (req) => companyReport(req.params.id, true),
  },
} satisfies Record<string, RouteValue>;
