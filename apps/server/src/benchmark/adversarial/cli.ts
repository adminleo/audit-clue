/**
 * `bun run eval:adversarial [--challenges|--meta-holdout|--all] [--filter=substr] [--blind] [--check]`
 *
 * Runs the 22 synthetic adversarial benchmark scenarios (11 Challenge + 11 Blind Sealed Meta-Holdout,
 * 136 planted culprits across P1-P13 + 70+ P0 counter-decoys, varied FYEs/CoAs/currencies/OCR/ERP exports,
 * unavailable[] document traps, and 500-staff / 51k-60k-line Final-day rehearsals).
 * Never calls the Audit Clue API and spends zero real units.
 */
import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { detectPipelineProven, pipelineFamilies, planRequests } from "../investigator-v1.ts";
import { evaluateSynthetic } from "../oracle.ts";
import type { AnswerKey, BenchmarkOracle, CompanyProfile, FreeRecords } from "../types.ts";

export type ArenaScenario = {
  id: string;
  description: string;
  profile: CompanyProfile;
  freeRecords: FreeRecords;
  answerKey: AnswerKey;
  oracle: BenchmarkOracle & { cleanup?: () => void };
  budget: number;
};

export type ScenarioResult = {
  id: string;
  suite: "challenges" | "meta-holdout";
  staff: number;
  ledgerLines: number;
  culprits: number;
  found: number;
  fp: number;
  decoys: number;
  units: number;
  unitsPerFound: number | null;
  preROC: number;
  postROC: number;
  postPR: number;
  severityAgreement: number | null;
  ms: number;
  schemeStats?: Array<{ schemeId: string; patternId: string; surfaced: boolean; culprits: number; found: number }>;
  decoyTriggered?: string[];
  missedCount?: number;
};

export function rocAuc(labels: number[], scores: number[]): number {
  let pos = 0;
  let neg = 0;
  let wins = 0;
  for (const y of labels) {
    if (y === 1) pos++;
    else neg++;
  }
  if (!pos || !neg) return Number.NaN;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== 1) continue;
    for (let j = 0; j < labels.length; j++) {
      if (labels[j] !== 0) continue;
      if (scores[i]! > scores[j]!) wins += 1;
      else if (scores[i]! === scores[j]!) wins += 0.5;
    }
  }
  return wins / (pos * neg);
}

export function prAuc(labels: number[], scores: number[]): number {
  const idx = labels.map((_, i) => i).sort((a, b) => scores[b]! - scores[a]!);
  const totalPos = labels.reduce((s, x) => s + x, 0);
  if (!totalPos) return Number.NaN;
  let tp = 0;
  let fp = 0;
  let ap = 0;
  let prevRecall = 0;
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && scores[idx[j + 1]!] === scores[idx[i]!]) j++;
    for (let k = i; k <= j; k++) {
      if (labels[idx[k]!] === 1) tp++;
      else fp++;
    }
    const recall = tp / totalPos;
    const prec = tp / (tp + fp);
    ap += (recall - prevRecall) * prec;
    prevRecall = recall;
    i = j + 1;
  }
  return ap;
}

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

function computeSeverityAgreement(
  free: FreeRecords,
  key: AnswerKey,
  families: ReturnType<typeof pipelineFamilies>["families"],
): number | null {
  const culprits = new Set(key.schemes.flatMap((s) => s.culpritIds));
  const guilty = new Set(key.schemes.flatMap((s) => s.guiltyTxIds));
  const plan = planRequests(families);
  const firstPlanned = new Map<string, number>();
  plan.forEach((p, idx) => {
    if (p.lead.personId && !firstPlanned.has(p.lead.personId)) firstPlanned.set(p.lead.personId, idx);
    for (const s of key.schemes) {
      if (s.guiltyTxIds.includes(p.txId)) {
        for (const c of s.culpritIds) if (!firstPlanned.has(c)) firstPlanned.set(c, idx);
      }
    }
  });
  const amountOf = new Map<string, number>();
  for (const line of free.ledger)
    if (guilty.has(line.entryNumber))
      amountOf.set(line.entryNumber, (amountOf.get(line.entryNumber) ?? 0) + line.debit);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const id of culprits) {
    const at = firstPlanned.get(id);
    if (at === undefined) continue;
    const damage = key.schemes
      .filter((s) => s.culpritIds.includes(id))
      .flatMap((s) => s.guiltyTxIds)
      .reduce((sum, t) => sum + (amountOf.get(t) ?? 0), 0);
    xs.push(at);
    ys.push(damage);
  }
  const rho = spearman(xs, ys);
  return rho === null ? null : Number((-rho).toFixed(4));
}

export async function runScenarioFile(
  file: string,
  suite: "challenges" | "meta-holdout",
  opts: { blind?: boolean } = {},
): Promise<{ row: ScenarioResult; labels: number[]; preScores: number[]; postScores: number[] }> {
  const mod = (await import(file)) as {
    buildScenario?: () => Promise<ArenaScenario> | ArenaScenario;
    default?: () => Promise<ArenaScenario> | ArenaScenario;
  };
  const factory = mod.buildScenario ?? mod.default;
  if (typeof factory !== "function") throw new Error(`Scenario ${file} must export buildScenario()`);
  const sc = await factory();
  const t0 = performance.now();
  try {
    const { families } = pipelineFamilies(sc.freeRecords);
    const preMax = new Map<string, number>();
    const candTxs = new Set<string>();
    for (const l of families.flat()) {
      for (const tx of l.candidateTxIds) candTxs.add(tx);
      if (l.personId) preMax.set(l.personId, Math.max(preMax.get(l.personId) ?? 0, l.score));
    }

    const res = await detectPipelineProven.run(sc.freeRecords, sc.oracle, sc.budget);
    const ms = Math.round(performance.now() - t0);
    const report = evaluateSynthetic(sc.profile, sc.answerKey, res, sc.oracle);

    const culprits = new Set(sc.answerKey.schemes.flatMap((s) => s.culpritIds));
    const accused = new Set(res.accusations.map((a) => a.personId));
    const labels: number[] = [];
    const preScores: number[] = [];
    const postScores: number[] = [];
    for (const p of sc.freeRecords.staff) {
      const y = culprits.has(p.personId) ? 1 : 0;
      const sPre = preMax.get(p.personId) ?? 0;
      const sPost = accused.has(p.personId) ? 2 + sPre : sPre;
      labels.push(y);
      preScores.push(sPre);
      postScores.push(sPost);
    }

    const schemeStats = sc.answerKey.schemes.map((s) => ({
      schemeId: s.schemeId,
      patternId: s.patternId,
      surfaced: s.guiltyTxIds.some((t) => candTxs.has(t)),
      culprits: s.culpritIds.length,
      found: s.culpritIds.filter((c) => accused.has(c)).length,
    }));

    const decoyTriggered = sc.answerKey.decoys
      .filter((d) => d.personIds.some((p) => accused.has(p)))
      .map((d) => d.kind);

    const row: ScenarioResult = {
      id: sc.id ?? basename(file, ".ts"),
      suite,
      staff: sc.freeRecords.staff.length,
      ledgerLines: sc.freeRecords.ledger.length,
      culprits: report.totalCulprits,
      found: report.culpritsFound,
      fp: report.falseAccusations,
      decoys: report.decoyAccusations,
      units: report.unitsUsed,
      unitsPerFound: report.culpritsFound ? Number((report.unitsUsed / report.culpritsFound).toFixed(2)) : null,
      preROC: Number(rocAuc(labels, preScores).toFixed(4)),
      postROC: Number(rocAuc(labels, postScores).toFixed(4)),
      postPR: Number(prAuc(labels, postScores).toFixed(4)),
      severityAgreement: computeSeverityAgreement(sc.freeRecords, sc.answerKey, families),
      ms,
      ...(opts.blind ? {} : { schemeStats, decoyTriggered, missedCount: report.missedCulpritIds.length }),
    };
    return { row, labels, preScores, postScores };
  } finally {
    sc.oracle.cleanup?.();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      challenges: { type: "boolean" },
      "meta-holdout": { type: "boolean" },
      all: { type: "boolean" },
      blind: { type: "boolean" },
      check: { type: "boolean" },
      filter: { type: "string" },
    },
    allowPositionals: true,
  });

  const baseDir = import.meta.dir;
  const suites: Array<"challenges" | "meta-holdout"> =
    values.challenges && !values["meta-holdout"]
      ? ["challenges"]
      : values["meta-holdout"] && !values.challenges
        ? ["meta-holdout"]
        : ["challenges", "meta-holdout"];

  const pooledLabels: number[] = [];
  const pooledPreScores: number[] = [];
  const pooledPostScores: number[] = [];
  const rows: ScenarioResult[] = [];

  for (const suite of suites) {
    const dir = join(baseDir, suite);
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".ts") && (!values.filter || f.includes(values.filter)))
      .sort()
      .map((f) => join(dir, f));
    for (const file of files) {
      const { row, labels, preScores, postScores } = await runScenarioFile(file, suite, {
        blind: values.blind || suite === "meta-holdout",
      });
      rows.push(row);
      pooledLabels.push(...labels);
      pooledPreScores.push(...preScores);
      pooledPostScores.push(...postScores);
    }
  }

  const totalCulprits = rows.reduce((s, r) => s + r.culprits, 0);
  const totalFound = rows.reduce((s, r) => s + r.found, 0);
  const totalFp = rows.reduce((s, r) => s + r.fp, 0);
  const totalDecoys = rows.reduce((s, r) => s + r.decoys, 0);
  const totalUnits = rows.reduce((s, r) => s + r.units, 0);
  const summary = {
    scenarios: rows.length,
    found: totalFound,
    culprits: totalCulprits,
    recall: totalCulprits ? Number((totalFound / totalCulprits).toFixed(4)) : null,
    fp: totalFp,
    decoys: totalDecoys,
    units: totalUnits,
    unitsPerFound: totalFound ? Number((totalUnits / totalFound).toFixed(2)) : null,
    pooledPreROC: Number(rocAuc(pooledLabels, pooledPreScores).toFixed(4)),
    pooledPostROC: Number(rocAuc(pooledLabels, pooledPostScores).toFixed(4)),
    pooledPostPR: Number(prAuc(pooledLabels, pooledPostScores).toFixed(4)),
  };

  console.log(JSON.stringify({ summary, scenarios: rows }, null, 2));

  if (values.check) {
    const failures: string[] = [];
    if (totalFp > 0) failures.push(`${totalFp} false accusations`);
    if (totalDecoys > 0) failures.push(`${totalDecoys} decoys accused`);
    if (totalFound < totalCulprits) failures.push(`recall ${totalFound}/${totalCulprits}`);
    if (summary.pooledPostROC < 1) failures.push(`pooledPostROC ${summary.pooledPostROC} < 1`);
    if (failures.length) {
      console.error(`adversarial eval gate failed: ${failures.join(", ")}`);
      process.exit(1);
    }
  }
}
