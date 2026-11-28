/**
 * Admin → Evaluation: the Detected page scored against the challenge server's results for our team
 * (`GET /api/{dataset}/team`, no units). The server names the culprits we have found and counts the ones we missed;
 * this module says where the app leaves each of them, and how good the Detected page is as a list.
 */
import { z } from "zod";
import {
  criterionOf,
  detectedCases,
  type EvalAccusation,
  type EvalCulprit,
  type EvalDetectedRow,
  type EvalScheme,
  type EvalStatus,
  type Evaluation,
  flagsByPerson,
  type Lead,
  type WbCaseCard,
  type WbTest,
} from "@audit-clue/contracts";
import { Cloud } from "../cloud.ts";
import { recordRun } from "./runs.ts";
import type { Config } from "../config.ts";
import type { PbcClient } from "../pbc/client.ts";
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
  cloud: Evaluation["cloud"];
};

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
  opts: { fresh?: boolean; openedBy?: string } = {},
): Promise<Evaluation> {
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
    cloud,
  });
  if (!cloudClient || !cloud?.ok) return e;
  return { ...e, run: await recordRun(cloudClient, e, opts.openedBy ?? "unknown") };
}
