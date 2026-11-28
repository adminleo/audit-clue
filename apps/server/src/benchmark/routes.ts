/** Read-only, offline evaluations of the benchmark's six published synthetic companies. */
import type { SyntheticDataset, SyntheticEvaluation } from "@audit-clue/contracts";
import type { RouteValue } from "../api/app.ts";
import { DEFAULT_PROFILES, generateSyntheticCompany, HARDENED_PROFILES, type GeneratedWorld } from "./generator.ts";
import { detectPipelineProven } from "./investigator-v1.ts";
import { evaluateSynthetic } from "./oracle.ts";
import type { CompanyProfile, InvestigatorResult } from "./types.ts";

const budget = 25;
const profiles = [...DEFAULT_PROFILES, ...HARDENED_PROFILES];

function describe(profile: CompanyProfile): SyntheticDataset {
  return {
    id: profile.companyCode.toLowerCase(),
    company_name: profile.companyName,
    seed: profile.seed,
    fiscal_year_end: profile.fiscalYearEnd,
    hardened: profile.hardened === true,
  };
}

const unique = (items: string[]) => [...new Set(items)];

/** The investigator has finished by the time the evaluator opens the planted labels. */
export function scoreCompany(world: GeneratedWorld, result: InvestigatorResult): SyntheticEvaluation {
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

// Only the fixed catalog can enter this cache. Concurrent requests share one deterministic run.
const runs = new Map<CompanyProfile, Promise<SyntheticEvaluation>>();

export const syntheticBenchmarkRoutes = {
  "/api/benchmarks/synthetic": { GET: () => Response.json(profiles.map(describe)) },
  "/api/benchmarks/synthetic/:id": {
    GET: async (req) => {
      const profile = profiles.find((p) => p.companyCode.toLowerCase() === req.params.id);
      if (!profile) return Response.json({ error: "Unknown synthetic company." }, { status: 404 });
      let run = runs.get(profile);
      if (!run) {
        run = evaluate(profile).catch((error) => {
          runs.delete(profile);
          throw error;
        });
        runs.set(profile, run);
      }
      return Response.json(await run);
    },
  },
} satisfies Record<string, RouteValue>;
