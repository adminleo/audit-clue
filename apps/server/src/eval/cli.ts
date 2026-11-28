/**
 * `bun run eval [--check] [--update-baseline] [--synthetic-only]`: one scorecard for the judging criteria.
 *
 * - Synthetic benchmark (always, also in CI): the shipped detect pipeline as investigator on the default, the
 *   hardened and the holdout companies. Found, wrong accusations, look-alikes accused, units, innocents a lead
 *   names on a scheme's entries before any document, and how well lead order follows the damage (severity).
 * - Golden replay (local only): our real Practice accusations through the proof check.
 * - Practice ranking (local only, needs the gitignored answer key): where the known culprits land among the
 *   leads. Prints counts only, never names or IDs.
 *
 * `--check` exits 1 when the synthetic numbers fall behind `eval/baseline.json`; `--update-baseline` rewrites it.
 * Writes `state/eval/scorecard.json`. Never calls the Audit Clue API and spends no units.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_PROFILES, generateSyntheticCompany, HARDENED_PROFILES } from "../benchmark/generator.ts";
import { Lead } from "@audit-clue/contracts";
import {
  detectPipelineProven,
  makeInvestigator,
  pipelineFamilies,
  planRequests,
} from "../benchmark/investigator-v1.ts";
import { evaluateSynthetic, LocalPbcOracle } from "../benchmark/oracle.ts";
import { loadFreeRecordsFromDir } from "../benchmark/practice.ts";
import type { AnswerKey, CompanyProfile, FreeRecords } from "../benchmark/types.ts";
import { loadConfig, ROOT } from "../config.ts";
import { openDb } from "../db.ts";
import { ingest } from "../ingest/index.ts";
import { attributeLeads } from "../detectors/attribution.ts";
import { receivedDocs, runAllDetectors, storedEvidence } from "../detectors/run.ts";
import { replayGolden } from "../evidence/golden.ts";
import { readReceived } from "../evidence/index.ts";
import { PbcClient } from "../pbc/client.ts";
import { confinedPath, inside } from "../safe-path.ts";

/**
 * Holdout companies: fixed seeds that no detector, rule or threshold was ever tuned on. Only measure on them;
 * if a change is made because a holdout number moved, the holdout is spent and needs new seeds.
 */
export const HOLDOUT_PROFILES: readonly CompanyProfile[] = [
  {
    seed: 7101,
    companyName: "Kestrel Pumps BV",
    companyCode: "KP71",
    fiscalYearEnd: "2025-12-31",
    expenseSecondApproval: 550,
    goodsThreeWayLimit: 22000,
    managerApprovalLimit: 11000,
    paymentTermsDays: 30,
    hardened: true,
    memoStyle: "alt",
    processorTrap: true,
  },
  {
    seed: 7202,
    companyName: "Larchmont Valve Co",
    companyCode: "LV72",
    fiscalYearEnd: "2025-09-30",
    expenseSecondApproval: 400,
    goodsThreeWayLimit: 35000,
    managerApprovalLimit: 8000,
    paymentTermsDays: 45,
    memoStyle: "practice",
    processorTrap: true,
  },
  {
    seed: 7303,
    companyName: "Orbis Gearworks Oy",
    companyCode: "OG73",
    fiscalYearEnd: "2026-03-31",
    expenseSecondApproval: 700,
    goodsThreeWayLimit: 18000,
    managerApprovalLimit: 13000,
    paymentTermsDays: 15,
    hardened: true,
    memoStyle: "alt",
  },
];

const BUDGET = 25;

type SetScore = {
  companies: number;
  culprits: number;
  found: number;
  wrong: number;
  lookalikes: number;
  units: number;
  units_per_found: number | null;
  innocents_named_before_documents: number;
  /** Culprits who never prepare or approve a ledger entry: only a document can name them. */
  off_ledger_found: number;
  off_ledger_culprits: number;
  /** Spearman of (planned rank, damage) over culprits, sign flipped: 1 = biggest damage is planned first. */
  severity_agreement: number | null;
};

/** Spearman's rho with average ranks for ties. */
function spearman(xs: number[], ys: number[]): number | null {
  if (xs.length < 3) return null;
  const rank = (v: number[]) => {
    const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
    const r = new Array<number>(v.length);
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
      for (let k = i; k <= j; k++) r[order[k]![1]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    return r;
  };
  const a = rank(xs);
  const b = rank(ys);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : null;
}

/** Per planted scheme, over every company of every set: criteria C1 (surfaced) and C3/C4 (named and proven). */
const perScheme = new Map<string, { planted: number; surfaced: number; named: number }>();

/** Before any document: innocents a lead pins on a planted scheme's entries, and the planned rank of each culprit. */
function planShape(free: FreeRecords, key: AnswerKey) {
  const culprits = new Set(key.schemes.flatMap((s) => s.culpritIds));
  const guilty = new Set(key.schemes.flatMap((s) => s.guiltyTxIds));
  const { families } = pipelineFamilies(free);
  const innocents = new Set<string>();
  for (const l of families.flat())
    if (l.personId && !culprits.has(l.personId) && l.candidateTxIds.some((t) => guilty.has(t)))
      innocents.add(l.personId);
  const plan = planRequests(families);
  const firstPlanned = new Map<string, number>();
  plan.forEach((p, i) => {
    if (!firstPlanned.has(p.lead.personId)) firstPlanned.set(p.lead.personId, i);
  });
  const amountOf = new Map<string, number>();
  for (const line of free.ledger)
    if (guilty.has(line.entryNumber))
      amountOf.set(line.entryNumber, (amountOf.get(line.entryNumber) ?? 0) + line.debit);
  const pairs: [number, number][] = [];
  for (const id of culprits) {
    const at = firstPlanned.get(id);
    if (at === undefined) continue;
    const damage = key.schemes
      .filter((s) => s.culpritIds.includes(id))
      .flatMap((s) => s.guiltyTxIds)
      .reduce((sum, t) => sum + (amountOf.get(t) ?? 0), 0);
    pairs.push([at, damage]);
  }
  return { innocents: innocents.size, pairs };
}

async function scoreSet(profiles: readonly CompanyProfile[]): Promise<SetScore> {
  const s = {
    companies: 0,
    culprits: 0,
    found: 0,
    wrong: 0,
    lookalikes: 0,
    units: 0,
    innocents: 0,
    offLedger: 0,
    offLedgerFound: 0,
  };
  const pairs: [number, number][] = [];
  for (const profile of profiles) {
    const world = generateSyntheticCompany(profile);
    try {
      const shape = planShape(world.freeRecords, world.answerKey);
      s.innocents += shape.innocents;
      pairs.push(...shape.pairs);
      const res = await detectPipelineProven.run(world.freeRecords, world.oracle, BUDGET);
      const r = evaluateSynthetic(profile, world.answerKey, res, world.oracle);
      s.companies++;
      s.culprits += r.totalCulprits;
      s.found += r.culpritsFound;
      s.wrong += r.falseAccusations;
      s.lookalikes += r.decoyAccusations;
      s.units += r.unitsUsed;
      const candidates = new Set(
        pipelineFamilies(world.freeRecords)
          .families.flat()
          .flatMap((l) => l.candidateTxIds),
      );
      for (const scheme of world.answerKey.schemes) {
        const k = scheme.schemeId.replace(/^(solo|collusion|hard)_/, "");
        const row = perScheme.get(k) ?? { planted: 0, surfaced: 0, named: 0 };
        row.planted++;
        if (scheme.guiltyTxIds.some((t) => candidates.has(t))) row.surfaced++;
        if (scheme.culpritIds.every((c) => !r.missedCulpritIds.includes(c))) row.named++;
        perScheme.set(k, row);
      }
      const actors = new Set(world.freeRecords.ledger.flatMap((l) => [l.preparerId, l.approverId]));
      const offLedger = [...new Set(world.answerKey.schemes.flatMap((x) => x.culpritIds))].filter(
        (c) => !actors.has(c),
      );
      s.offLedger += offLedger.length;
      s.offLedgerFound += offLedger.filter((c) => !r.missedCulpritIds.includes(c)).length;
    } finally {
      world.oracle.cleanup();
    }
  }
  const rho = spearman(
    pairs.map((p) => p[0]),
    pairs.map((p) => p[1]),
  );
  return {
    companies: s.companies,
    culprits: s.culprits,
    found: s.found,
    wrong: s.wrong,
    lookalikes: s.lookalikes,
    units: s.units,
    units_per_found: s.found ? round(s.units / s.found) : null,
    innocents_named_before_documents: s.innocents,
    off_ledger_found: s.offLedgerFound,
    off_ledger_culprits: s.offLedger,
    severity_agreement: rho === null ? null : round(-rho),
  };
}

const round = (x: number) => Math.round(x * 100) / 100;

/** Practice, local only: counts of known culprits among the leads. The answer key never leaves state/. */
async function practiceRanking() {
  const cfg = loadConfig("practice");
  // Fixed file name inside the dataset's state folder only (path guard, #24).
  const labels = join(cfg.stateDir, "labels");
  const keyPath = inside(labels, "answer-key.json");
  if (!existsSync(keyPath) || !existsSync(join(cfg.dataDir, "raw"))) return null;
  const key = JSON.parse(readFileSync(confinedPath([labels], keyPath), "utf8")) as {
    culprits: { person_id: string }[];
  };
  const known = new Set(key.culprits.flatMap((c) => c.person_id.split("|")));
  const db = await openDb(cfg);
  // A fresh checkout has the raw files but no loaded ledger yet: load them (local files only, never a download).
  await ingest(cfg, db);
  try {
    // Read the received documents in the local cache first (no request), as "Scan again" does.
    await readReceived(cfg, db, new PbcClient(cfg), { download: false });
    // The same as `bun run detect`: free-data leads, named where received documents say who acted.
    const leads = attributeLeads(
      await runAllDetectors(cfg.dataset, db, join(cfg.dataDir, "records")),
      storedEvidence(cfg),
      receivedDocs(cfg),
    );
    const people = [...new Set(leads.filter((l) => l.person_id).map((l) => l.person_id))];
    const within = (k: number) => people.slice(0, k).filter((p) => known.has(p)).length;
    return {
      known_culprit_ids: known.size,
      person_leads: people.length,
      in_top_10: within(10),
      in_top_20: within(20),
      in_any_lead: within(people.length),
      scheme_first_leads_in_top_20: leads.slice(0, 20).filter((l) => l.subject).length,
    };
  } finally {
    db.close();
  }
}

/**
 * Practice replay, local only: the planner and proof check on the Practice free data, answered from documents the
 * team already received (`bun run replay:build`, then `bun run e2e -- --dataset local-practice-replay` for its
 * leads). Named and wrong count against the answer key; units are the fewest that name as many.
 */
async function practiceReplay() {
  const practice = loadConfig("practice");
  const replay = loadConfig("local-practice-replay");
  const labels = join(practice.stateDir, "labels");
  const keyPath = inside(labels, "answer-key.json");
  const leadsPath = inside(replay.stateDir, "leads.json");
  const pbc = join(replay.dataDir, "pbc");
  if (![keyPath, leadsPath, pbc, join(practice.dataDir, "raw")].every((p) => existsSync(p))) return null;
  const key = JSON.parse(readFileSync(confinedPath([labels], keyPath), "utf8")) as {
    culprits: { person_id: string }[];
  };
  const known = new Set(key.culprits.flatMap((c) => c.person_id.split("|")));
  // Plan from what free data knows: names an earlier document read put on scheme-first leads are taken off again.
  const leads = Lead.array()
    .parse(JSON.parse(readFileSync(confinedPath([replay.stateDir], leadsPath), "utf8")))
    .map((l) =>
      l.subject && l.signals.some((s) => s.detector_id === "document_attribution")
        ? { ...l, person_id: "", signals: l.signals.filter((s) => s.detector_id !== "document_attribution") }
        : l,
    );
  const free = loadFreeRecordsFromDir(join(practice.dataDir, "raw"));
  const run = async (budget: number) => {
    const oracle = new LocalPbcOracle(pbc);
    const res = await makeInvestigator("proven", { leads }).run(free, oracle, budget);
    const accused = new Set(res.accusations.map((a) => a.personId));
    return {
      named: [...accused].filter((p) => known.has(p)).length,
      wrong: [...accused].filter((p) => !known.has(p)).length,
      units: oracle.unitsUsed(),
    };
  };
  const full = await run(BUDGET * 2);
  let fewest = full;
  for (let b = 1; b < full.units; b++) {
    const r = await run(b);
    if (r.named >= full.named) {
      fewest = r;
      break;
    }
  }
  return { known: known.size, named: full.named, wrong: full.wrong, units_to_name: fewest.units, budget: BUDGET * 2 };
}

async function goldenReplay() {
  const cfg = loadConfig("practice");
  if (!existsSync(join(cfg.dataDir, "raw"))) return null;
  const db = await openDb(cfg);
  // A fresh checkout has the raw files but no loaded ledger yet: load them (local files only, never a download).
  await ingest(cfg, db);
  try {
    const rows = await replayGolden(cfg, db);
    if (!rows.length) return null;
    return {
      accusations: rows.length,
      wrong_but_proven: rows.filter((r) => r.correct === false && r.verdict.verdict === "proven").length,
      correct_but_insufficient: rows.filter((r) => r.correct === true && r.verdict.verdict === "insufficient").length,
    };
  } finally {
    db.close();
  }
}

const { values } = parseArgs({
  options: {
    check: { type: "boolean" },
    "update-baseline": { type: "boolean" },
    "synthetic-only": { type: "boolean" },
  },
});
const synthetic = {
  default: await scoreSet(DEFAULT_PROFILES),
  hardened: await scoreSet(HARDENED_PROFILES),
  holdout: await scoreSet(HOLDOUT_PROFILES),
};
const local = values["synthetic-only"]
  ? null
  : { golden: await goldenReplay(), practice: await practiceRanking(), replay: await practiceReplay() };
const scorecard = {
  at: new Date().toISOString(),
  budget_per_company: BUDGET,
  synthetic,
  per_scheme: Object.fromEntries(perScheme),
  ...local,
};

const outDir = join(ROOT, "state", "eval");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "scorecard.json"), JSON.stringify(scorecard, null, 2) + "\n");

const cell = (v: number | null) => (v === null ? "–" : String(v));
console.log(
  "| Set | Companies | Found | Wrong | Look-alikes | Units | Units / found | Innocents named early | Off-ledger found | Severity |",
);
console.log("|---|---|---|---|---|---|---|---|---|---|");
for (const [name, s] of Object.entries(synthetic))
  console.log(
    `| ${name} | ${s.companies} | ${s.found}/${s.culprits} | ${s.wrong} | ${s.lookalikes} | ${s.units} | ${cell(s.units_per_found)} | ${s.innocents_named_before_documents} | ${s.off_ledger_found}/${s.off_ledger_culprits} | ${cell(s.severity_agreement)} |`,
  );
console.log("\nPer scheme, all synthetic companies (criteria in eval/CRITERIA.md):");
console.log("| Scheme | Planted | C1 surfaced before documents | C3+C4 named and proven |");
console.log("|---|---|---|---|");
for (const [k, r] of [...perScheme].sort((a, b) => a[0].localeCompare(b[0])))
  console.log(`| ${k} | ${r.planted} | ${r.surfaced} | ${r.named} |`);
if (local) {
  const g = local.golden;
  console.log(
    g
      ? `\nGolden replay: ${g.accusations} accusations, wrong but proven ${g.wrong_but_proven}, correct but insufficient ${g.correct_but_insufficient}`
      : "\nGolden replay: no local golden set",
  );
  const p = local.practice;
  console.log(
    p
      ? `Practice (free data + documents received): ${p.in_top_10} of ${p.known_culprit_ids} known culprit IDs in the top 10, ${p.in_top_20} in the top 20, ${p.in_any_lead} in any of ${p.person_leads} person leads; ${p.scheme_first_leads_in_top_20} scheme-first leads in the top 20`
      : "Practice: no local answer key",
  );
  const r = local.replay;
  console.log(
    r
      ? `Practice replay (received documents only): ${r.named} of ${r.known} named, ${r.wrong} wrong, ${r.units_to_name} requests to name them (${r.units_to_name && r.named ? (r.units_to_name / r.named).toFixed(1) : "–"} per person)`
      : "Practice replay: no local-practice-replay dataset (bun run replay:build, then bun run e2e -- --dataset local-practice-replay)",
  );
}

// The gate covers the synthetic sets only: CI has no Practice data and the repo is public.
const baselineDir = join(ROOT, "eval");
const baselinePath = inside(baselineDir, "baseline.json");
const gated = (["default", "hardened", "holdout"] as const).map((k) => [k, synthetic[k]] as const);
if (values["update-baseline"]) {
  mkdirSync(join(ROOT, "eval"), { recursive: true });
  writeFileSync(baselinePath, JSON.stringify(Object.fromEntries(gated), null, 2) + "\n");
  console.log(`\nbaseline written: ${baselinePath}`);
}
if (values.check) {
  const base = JSON.parse(readFileSync(confinedPath([baselineDir], baselinePath), "utf8")) as Record<string, SetScore>;
  const problems: string[] = [];
  for (const [name, now] of gated) {
    const was = base[name];
    if (now.wrong > 0) problems.push(`${name}: ${now.wrong} innocent people accused`);
    if (now.lookalikes > 0) problems.push(`${name}: ${now.lookalikes} look-alikes accused`);
    if (!was) continue;
    if (now.found < was.found) problems.push(`${name}: found ${now.found}, baseline ${was.found}`);
    if (
      now.units_per_found !== null &&
      was.units_per_found !== null &&
      now.units_per_found > was.units_per_found * 1.05
    )
      problems.push(
        `${name}: ${now.units_per_found} units per culprit, baseline ${was.units_per_found} (+5 % allowed)`,
      );
  }
  if (problems.length) {
    console.log(`\neval gate failed:\n${problems.map((p) => `  ✗ ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log("\neval gate passed");
}
