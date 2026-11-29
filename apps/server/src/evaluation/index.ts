/**
 * Admin → Evaluation: the current code scored against the challenge server's results for our team
 * (`GET /api/{dataset}/team`, no units). The server names the culprits we have found and counts the ones we missed.
 * Two views: where the code puts each culprit from free data alone (the same on every machine), and where this
 * machine's Analyst page leaves them (its received documents and auditor decisions included).
 */
import { z } from "zod";
import {
  countedFlags,
  criterionOf,
  detectedCases,
  type EvidenceItem,
  type EvalAccusation,
  type EvalFreeData,
  type EvalCulprit,
  type EvalDetectedRow,
  type EvalLive,
  type EvalScheme,
  type EvalStatus,
  type Evaluation,
  flagsByPerson,
  hasStandaloneFlag,
  type Lead,
  type WbCaseCard,
  type WbTest,
} from "@audit-clue/contracts";
import { Cloud } from "../cloud.ts";
import { recordRun } from "./runs.ts";
import type { Config } from "../config.ts";
import { attributeLeads } from "../detectors/attribution.ts";
import { isProvenByEvidence } from "../evidence/proof.ts";
import type { PbcClient } from "../pbc/client.ts";
import { type CachedBundle, nextRequest, settledTargetsFromStore } from "../planner/index.ts";
import { detectorTitle } from "../workbench/detectors.ts";
import { type Workbench, WbError } from "../workbench/engine.ts";
import type { TestRun } from "../workbench/tests.ts";

/** What `/api/{dataset}/team` returns, as far as we read it; every part may be absent before results are released. */
export const TeamResults = z.object({
  team: z.string().nullish(),
  released: z.boolean().nullish(),
  metered: z
    .object({
      metered_units: z.number().nullish(),
      transaction_units: z.number().nullish(),
      question_documents: z.number().nullish(),
    })
    .nullish(),
  results: z
    .object({
      found: z.array(z.object({ name: z.string(), title: z.string().nullish(), what: z.string().nullish() })).nullish(),
      missed_count: z.number().nullish(),
    })
    .nullish(),
  accusations: z
    .array(
      z.object({
        name: z.string().nullish(),
        employee_id: z.string().nullish(),
        correct: z.boolean().nullish(),
        entries_cited: z.number().nullish(),
        entries_matched: z.number().nullish(),
        inserted_at: z.string().nullish(),
      }),
    )
    .nullish(),
});
export type TeamResults = z.infer<typeof TeamResults>;

export type Explanation = { test: string; reason: string };

export type EvalInput = {
  dataset: string;
  fetchedAt: string;
  team: TeamResults;
  /** Staff records: person_id → name. */
  people: ReadonlyMap<string, { name: string; title: string }>;
  cards: readonly WbCaseCard[];
  tests: readonly WbTest[];
  /** Hits on each person that a record explained away. */
  explained: ReadonlyMap<string, Explanation[]>;
  /** Schemes found on a supplier, payee or employee record that no document has tied to a person yet. */
  schemes: readonly EvalScheme[];
  /** Optional local artifacts used to compute live current-code proof & planner-replay totals (0 API calls). */
  leads?: readonly Lead[];
  evidence?: readonly EvidenceItem[];
  cachedResponses?: readonly CachedBundle[];
  cloud: Evaluation["cloud"];
};

function ghostRecordIds(evidence: readonly EvidenceItem[]) {
  return new Set(
    evidence
      .filter((e) => e.stance === "supports" && /\.record_created$/.test(e.field) && e.extracted_value)
      .flatMap((e) => {
        const target = e.extracted_value?.match(/\b(p-\d{5})\b/)?.[1];
        return target && target !== e.person_id ? [target] : [];
      }),
  );
}

/** Compare current documentary proof to the reference people; a ghost record is never its creator. */
export function currentProofTotals(
  cards: readonly WbCaseCard[],
  evidence: readonly EvidenceItem[],
  culpritIds: ReadonlySet<string>,
  ghostTargets = ghostRecordIds(evidence),
) {
  const caseIds = new Set(cards.map((c) => c.person_id));
  const provenPeople = [...caseIds].filter((pid) => !ghostTargets.has(pid) && isProvenByEvidence(pid, evidence));
  const right = provenPeople.filter((pid) => culpritIds.has(pid)).length;
  return { proven_right: right, proven_wrong: provenPeople.length - right, proven_total: provenPeople.length };
}

/**
 * Replays the current deterministic planner and proof gate strictly over locally held leads, evidence, and
 * cached PBC responses (0 network calls, 0 live units), so Admin → Evaluation reflects live code changes
 * alongside the frozen challenge-server totals.
 */
export function computeLiveEvaluation(
  leads: readonly Lead[],
  evidence: readonly EvidenceItem[],
  cachedResponses: readonly CachedBundle[],
  culpritIds: ReadonlySet<string>,
  cards: readonly WbCaseCard[],
): EvalLive {
  const ghostTargets = ghostRecordIds(evidence);
  const proof = currentProofTotals(cards, evidence, culpritIds, ghostTargets);

  // Live local replay of the current deterministic planner from free-data leads (document_attribution stripped).
  const bundleByTx = new Map<string, CachedBundle>();
  for (const res of cachedResponses) {
    for (const tx of res._requested_ids ?? []) bundleByTx.set(tx, res);
  }
  const evByDoc = new Map<string, EvidenceItem[]>();
  for (const e of evidence) {
    if (e.source === "pbc" && e.document_id) {
      const list = evByDoc.get(e.document_id) ?? [];
      list.push(e);
      evByDoc.set(e.document_id, list);
    }
  }

  let simLeads: Lead[] = leads.map((l) =>
    l.subject && l.signals.some((s) => s.detector_id === "document_attribution")
      ? {
          ...l,
          person_id: "",
          status: "open",
          signals: l.signals.filter((s) => s.detector_id !== "document_attribution"),
        }
      : { ...l },
  );

  const requested = new Set<string>();
  const revealedBundles: CachedBundle[] = [];
  const revealedEv: EvidenceItem[] = [];
  const revealedDocs: { document_id: string; tx_ids: string[]; text: string }[] = [];
  const seenDocs = new Set<string>();
  const foundCulprits = new Set<string>();
  let plannerUnits = 0;
  let bestFound = 0;
  let unitsToFind = 0;

  // Cap iterations to cached entry count so replay always terminates cleanly.
  const maxSteps = bundleByTx.size;
  for (let step = 0; step < maxSteps; step++) {
    const settledTargets = settledTargetsFromStore(simLeads, revealedEv, revealedBundles);
    const next = nextRequest(simLeads, (tx) => requested.has(tx) || !bundleByTx.has(tx), { settledTargets });
    if (!next) break;
    const tx = next.tx_ids[0]!;
    requested.add(tx);
    plannerUnits += 1;

    const bundle = bundleByTx.get(tx);
    if (bundle) {
      revealedBundles.push(bundle);
      for (const d of bundle.documents ?? []) {
        if (seenDocs.has(d.document_id)) continue;
        seenDocs.add(d.document_id);
        revealedDocs.push({ document_id: d.document_id, tx_ids: [tx], text: "" });
        const items = evByDoc.get(d.document_id) ?? [];
        revealedEv.push(...items);
        for (const item of items) {
          if (item.stance === "supports" && item.person_id && culpritIds.has(item.person_id)) {
            foundCulprits.add(item.person_id);
          }
        }
      }
      simLeads = attributeLeads(simLeads, revealedEv, revealedDocs);
      for (const l of simLeads) {
        if (
          l.person_id &&
          culpritIds.has(l.person_id) &&
          l.signals.some((s) => s.detector_id === "document_attribution")
        ) {
          foundCulprits.add(l.person_id);
        }
      }
    }

    if (foundCulprits.size > bestFound) {
      bestFound = foundCulprits.size;
      unitsToFind = plannerUnits;
    }
    if (culpritIds.size > 0 && foundCulprits.size >= culpritIds.size) break;
  }

  const replayWrong = currentProofTotals(cards, revealedEv, culpritIds, ghostTargets).proven_wrong;

  return {
    ...proof,
    planner_units: plannerUnits,
    planner_units_to_find: unitsToFind,
    planner_found: bestFound,
    planner_wrong: replayWrong,
    cached_entries: bundleByTx.size,
  };
}

/** "Jordan A. Example" → "jordan a example"; accents and punctuation dropped. */
const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();
/** The same without middle initials, for "Jordan Example" vs "Jordan A. Example". */
const loose = (s: string) =>
  norm(s)
    .split(" ")
    .filter((w) => w.length > 1)
    .join(" ");

/** Explained hits per person (actor or keyed), one entry per test and reason. */
export function explainedByPerson(runs: readonly TestRun[]): Map<string, Explanation[]> {
  const m = new Map<string, Explanation[]>();
  for (const run of runs)
    for (const hit of run.hits) {
      if (!hit.explained) continue;
      for (const p of new Set([...hit.actors, ...hit.keyed])) {
        const list = m.get(p) ?? [];
        if (!list.some((e) => e.test === run.title && e.reason === hit.explained))
          list.push({ test: run.title, reason: hit.explained });
        m.set(p, list);
      }
    }
  return m;
}

const int = (v: number | null | undefined) => Math.round(v ?? 0);

/** Scheme-first leads that no received document has tied to a person yet, with the tag of what found them. */
export function openSchemes(leads: readonly Lead[]): EvalScheme[] {
  return leads.flatMap((l) => {
    if (l.person_id || !l.subject || l.status === "cleared") return [];
    const detector = l.signals[0]?.detector_id ?? "";
    const { tag } = criterionOf({ test_id: detector, title: detectorTitle(detector) });
    return [{ label: l.subject.label, kind: l.subject.kind, tag, suspicion_score: l.suspicion_score }];
  });
}

/**
 * Where the current code puts each culprit from free data alone: every red flag counts as open, whatever the auditor
 * dismissed, and no document names anyone. People are placed by independent warning signs, then by all their open
 * criteria; a tie takes the last of its shared places, so a culprit level with innocents is never ranked ahead of them.
 */
export function freeDataRanking(
  tests: readonly WbTest[],
  leads: readonly Lead[],
  culprits: readonly Pick<EvalCulprit, "name" | "person_id" | "what">[],
): EvalFreeData {
  const flags = flagsByPerson(tests.map((t) => ({ ...t, status: "open" as const })));
  const people = [...flags].map(([id, f]) => ({
    id,
    signs: countedFlags(f),
    standalone: hasStandaloneFlag(f),
    all: f.length,
    tags: f.map((x) => x.tag),
  }));
  const flagged = people.filter((p) => p.signs > 0);
  const isListed = (p: (typeof people)[number]) => p.signs >= 2 || p.standalone;
  const placeOf = (p: (typeof people)[number]) =>
    p.signs > 0
      ? flagged.filter(
          (o) =>
            o.signs > p.signs ||
            (o.signs === p.signs && Number(o.standalone) > Number(p.standalone)) ||
            (o.signs === p.signs && o.standalone === p.standalone && o.all >= p.all),
        ).length
      : null;
  const byId = new Map(people.map((p) => [p.id, p]));
  const ids = new Set(culprits.flatMap((c) => (c.person_id ? [c.person_id] : [])));
  // Scheme leads come from free data; a document may have named someone on them since, which is ignored here.
  const schemes = [...new Set(leads.flatMap((l) => (l.subject ? [l.subject.label] : [])))];
  const rows = culprits.map((c) => {
    const p = c.person_id ? byId.get(c.person_id) : undefined;
    const what = c.what?.toLowerCase() ?? "";
    return {
      name: c.name,
      person_id: c.person_id,
      rank: p ? placeOf(p) : null,
      signs: p?.signs ?? 0,
      listed: p ? isListed(p) : false,
      flags: p?.tags ?? [],
      scheme: (what && schemes.find((s) => what.includes(s.toLowerCase()))) || null,
    };
  });
  const listed = flagged.filter(isListed);
  return {
    flagged: flagged.length,
    flagged_culprits: flagged.filter((p) => ids.has(p.id)).length,
    listed: listed.length,
    listed_culprits: listed.filter((p) => ids.has(p.id)).length,
    top_hits: rows.filter((r) => r.rank !== null && r.rank <= rows.length).length,
    culprits: rows,
  };
}

export function evaluate(input: EvalInput): Evaluation {
  const { team, people, cards, tests, explained } = input;

  const byName = new Map<string, string>();
  const byLoose = new Map<string, string>();
  for (const [id, p] of people) {
    byName.set(norm(p.name), id);
    byLoose.set(loose(p.name), id);
  }
  const resolve = (name: string) => byName.get(norm(name)) ?? byLoose.get(loose(name)) ?? null;

  const accusations: EvalAccusation[] = (team.accusations ?? []).map((a) => {
    const name = a.name ?? (a.employee_id ? people.get(a.employee_id)?.name : undefined) ?? a.employee_id ?? "Unknown";
    return {
      name,
      person_id: a.employee_id && people.has(a.employee_id) ? a.employee_id : resolve(name),
      correct: a.correct ?? null,
      entries_cited: int(a.entries_cited),
      entries_matched: int(a.entries_matched),
      at: a.inserted_at ?? null,
    };
  });

  const flags = flagsByPerson(tests);
  const detected = detectedCases(cards, flags);
  const cardOf = new Map(cards.map((c) => [c.person_id, c]));
  const rankOf = new Map(detected.map((c, i) => [c.person_id, i + 1]));
  const dismissed = new Set(
    tests.filter((t) => t.status === "dismissed").flatMap((t) => t.people.map((p) => p.person_id)),
  );
  // On an open red flag in any role: someone who only keyed flagged entries is still on it, never a case.
  const onFlags = new Set(
    tests.filter((t) => t.unexplained > 0 && t.status !== "dismissed").flatMap((t) => t.people.map((p) => p.person_id)),
  );

  // Before results are released, the culprits we know are the ones our accusations got right.
  const named =
    team.results?.found ??
    accusations.filter((a) => a.correct === true).map((a) => ({ name: a.name, title: null, what: null }));

  const culprits: EvalCulprit[] = named.map((f) => {
    const pid = resolve(f.name);
    const accusation =
      accusations
        .filter((a) => (pid ? a.person_id === pid : norm(a.name) === norm(f.name)))
        .sort((a, b) => Number(b.correct === true) - Number(a.correct === true))[0] ?? null;
    const card = pid ? cardOf.get(pid) : undefined;
    const rank = pid ? (rankOf.get(pid) ?? null) : null;
    const own = pid ? (flags.get(pid) ?? []).map((f) => f.tag) : [];
    // The server's account names the supplier or payee: is that scheme on the request plan yet?
    const what = f.what?.toLowerCase() ?? "";
    const scheme = what ? input.schemes.find((s) => what.includes(s.label.toLowerCase())) : undefined;
    const status: EvalStatus = !pid
      ? "unknown"
      : rank
        ? "detected"
        : card
          ? card.state === "cleared" || (card.state === "concluded" && card.conclusion !== "fraud")
            ? "cleared"
            : "single_flag"
          : scheme
            ? "scheme_found"
            : onFlags.has(pid)
              ? "keyed_only"
              : dismissed.has(pid)
                ? "dismissed"
                : explained.get(pid)?.length
                  ? "explained"
                  : "not_flagged";
    return {
      name: f.name,
      title: f.title ?? (pid ? (people.get(pid)?.title ?? null) : null),
      what: f.what ?? null,
      person_id: pid,
      status,
      rank,
      case_id: card?.case_id ?? null,
      strength: card?.strength ?? null,
      state: card?.state ?? null,
      flags: own,
      explained: pid ? (explained.get(pid) ?? []) : [],
      accusation,
    };
  });

  const culpritIds = new Set(culprits.flatMap((c) => (c.person_id ? [c.person_id] : [])));
  const rows: EvalDetectedRow[] = detected.map((c, i) => ({
    rank: i + 1,
    case_id: c.case_id,
    person_id: c.person_id,
    name: c.name,
    reason: c.reason,
    flags: (flags.get(c.person_id) ?? []).map((f) => f.tag),
    culprit: culpritIds.has(c.person_id),
  }));

  const missed = int(team.results?.missed_count);
  const total = culprits.length + missed;
  const hits = culprits.filter((c) => c.status === "detected").length;
  const units = int(team.metered?.metered_units);
  const live =
    input.leads && input.evidence && input.cachedResponses
      ? computeLiveEvaluation(input.leads, input.evidence, input.cachedResponses, culpritIds, cards)
      : null;
  return {
    dataset: input.dataset,
    team: team.team ?? null,
    released: team.released ?? Boolean(team.results),
    fetched_at: input.fetchedAt,
    score: {
      culprits: total,
      detected_culprits: hits,
      detected: rows.length,
      precision: rows.length ? hits / rows.length : null,
      recall: total ? hits / total : null,
      top_hits: rows.slice(0, total).filter((r) => r.culprit).length,
      accusations_correct: accusations.filter((a) => a.correct === true).length,
      accusations_wrong: accusations.filter((a) => a.correct === false).length,
      units,
    },
    free_data: freeDataRanking(tests, input.leads ?? [], culprits),
    live,
    culprits,
    missed,
    detected: rows,
    other_cases: cards.length - rows.length,
    schemes: [...input.schemes],
    accusations,
    units: {
      metered: units,
      transaction: int(team.metered?.transaction_units),
      question_documents: int(team.metered?.question_documents),
    },
    cloud: input.cloud,
    run: null,
  };
}

const TEAM_TTL_MS = 30_000;
const teamCache = new Map<string, { at: number; value: TeamResults }>();
const clouds = new Map<string, Cloud>();

/** The server's results, read at most every 30 s per dataset unless `fresh`. */
async function teamResults(cfg: Config, pbc: PbcClient, fresh: boolean): Promise<{ at: number; value: TeamResults }> {
  const hit = teamCache.get(cfg.dataset);
  if (hit && !fresh && Date.now() - hit.at < TEAM_TTL_MS) return hit;
  const raw = await pbc.team().catch((err: Error) => {
    throw new WbError(502, `Challenge results unavailable: ${err.message}`);
  });
  const entry = { at: Date.now(), value: TeamResults.parse(raw) };
  teamCache.set(cfg.dataset, entry);
  return entry;
}

function cloudOf(cfg: Config): Cloud | null {
  if (!cfg.clickhouse) return null;
  // The password is part of the key: a changed .env gets a fresh client, not the old credentials.
  const key = `${cfg.clickhouse.url}|${cfg.clickhouse.user}|${cfg.clickhouse.password}`;
  let cloud = clouds.get(key);
  if (!cloud) clouds.set(key, (cloud = new Cloud(cfg.clickhouse)));
  return cloud;
}

/**
 * One evaluation of the current Analyst page against the server's results, recorded as a run in the shared history
 * when ClickHouse Cloud is configured and reachable.
 */
export async function evaluationFor(
  cfg: Config,
  pbc: PbcClient,
  wb: Workbench,
  opts: { fresh?: boolean; rescan?: boolean; openedBy?: string } = {},
): Promise<Evaluation> {
  if (opts.rescan) await wb.scan();
  const cloudClient = cloudOf(cfg);
  const [team, a, cards, tests, cloud] = await Promise.all([
    teamResults(cfg, pbc, opts.fresh ?? false),
    wb.analysis(),
    wb.cases(),
    wb.tests(),
    cloudClient?.status() ?? null,
  ]);
  const e = evaluate({
    dataset: cfg.dataset,
    fetchedAt: new Date(team.at).toISOString(),
    team: team.value,
    people: a.facts.people,
    cards,
    tests,
    explained: explainedByPerson(a.runs),
    schemes: openSchemes(a.leads),
    leads: a.leads,
    evidence: wb.evidenceItems(),
    cachedResponses: pbc.cachedResponses(),
    cloud,
  });
  if (!cloudClient || !cloud?.ok) return e;
  return { ...e, run: await recordRun(cloudClient, e, opts.openedBy ?? "unknown") };
}
