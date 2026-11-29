/**
 * `bun run eval:rehearsal`: the Final run played through on the adversarial scenarios (#107): up to 500 staff,
 * 20-culprit companies, look-alike decoys, documents that come back unavailable, and a sealed meta-holdout half.
 * Budget per scenario follows the Final plan: one request per culprit for the first round, the same again as
 * reserve. Compares the pipeline's default order (one detector family after another) with the Final order (top 2 leads per scheme first) and reports
 * found / wrong / requests overall and per scheme (P-codes, as on Final). Writes `state/eval/rehearsal.json`, which
 * the Evaluation dashboard shows. Never calls the Audit Clue API and spends no units.
 */
import { execSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Rehearsal, Rehearsal as RehearsalSchema, type RehearsalRow } from "@audit-clue/contracts";
import type { ArenaScenario } from "../benchmark/adversarial/cli.ts";
import { makeInvestigator, pipelineFamilies, planFinalRound } from "../benchmark/investigator-v1.ts";
import { evaluateSynthetic } from "../benchmark/oracle.ts";
import { ROOT } from "../config.ts";
import { inside } from "../safe-path.ts";

const SCENARIO_ROOT = join(import.meta.dir, "..", "benchmark", "adversarial");
export const SUITES = ["challenges", "meta-holdout"] as const;

/** Scenario files of one suite, in name order. */
export function scenarioFiles(suite: (typeof SUITES)[number]): string[] {
  const dir = inside(SCENARIO_ROOT, suite);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .sort()
    .map((f) => inside(dir, f));
}

async function build(file: string): Promise<ArenaScenario> {
  const mod = (await import(file)) as {
    buildScenario?: () => Promise<ArenaScenario> | ArenaScenario;
    default?: () => Promise<ArenaScenario> | ArenaScenario;
  };
  const factory = mod.buildScenario ?? mod.default;
  if (typeof factory !== "function") throw new Error(`scenario ${file} must export buildScenario()`);
  return factory();
}

export type { Rehearsal, RehearsalRow } from "@audit-clue/contracts";

/** state/eval/rehearsal.json, where the CLI and the dashboard's re-scan write the latest run. */
const rehearsalPath = () => inside(inside(ROOT, "state"), join("eval", "rehearsal.json"));

/** The latest rehearsal for the Evaluation dashboard, or null before the first run (or if the file is unreadable). */
export function latestRehearsal(): Rehearsal | null {
  try {
    return RehearsalSchema.parse(JSON.parse(readFileSync(rehearsalPath(), "utf8")));
  } catch {
    return null;
  }
}

/** Runs the rehearsal and stores it for the dashboard. */
export async function rehearseAndStore(): Promise<Rehearsal> {
  const report = await rehearse();
  mkdirSync(dirname(rehearsalPath()), { recursive: true });
  writeFileSync(rehearsalPath(), JSON.stringify(report, null, 2) + "\n");
  return report;
}

let running: Promise<Rehearsal> | undefined;
/** What the Evaluation route uses: the latest stored run, or a rerun (one at a time) on Re-scan & update. */
export const rehearsalRuns = {
  latest: (): Rehearsal | null => latestRehearsal(),
  rerun(): Promise<Rehearsal> {
    running ??= rehearseAndStore().finally(() => {
      running = undefined;
    });
    return running;
  },
};

const round = (x: number) => Math.round(x * 100) / 100;
const ORDERS = ["default", "final-round"] as const;
const BUDGETS = ["first round", "with reserve"] as const;

export async function rehearse(
  files: { suite: (typeof SUITES)[number]; file: string }[] = allScenarios(),
): Promise<Rehearsal> {
  const rows = new Map<string, RehearsalRow>();
  const schemes = new Map<string, Rehearsal["schemes"][number]>();
  let firstRoundLeads = 0;
  const investigators = Object.fromEntries(
    ORDERS.map((o) => [o, makeInvestigator("proven", "pipeline", "corroborate", o)]),
  ) as Record<(typeof ORDERS)[number], ReturnType<typeof makeInvestigator>>;
  for (const { file } of files) {
    const sc = await build(file);
    firstRoundLeads += planFinalRound(pipelineFamilies(sc.freeRecords).families).firstRound;
    sc.oracle.cleanup?.();
  }
  for (const { suite, file } of files)
    for (const order of ORDERS)
      for (const budget of BUDGETS) {
        // A fresh world per run: the oracle counts units and must start at zero.
        const sc = await build(file);
        try {
          const culprits = new Set(sc.answerKey.schemes.flatMap((s) => s.culpritIds));
          const units = budget === "first round" ? culprits.size : 2 * culprits.size;
          const res = await investigators[order].run(sc.freeRecords, sc.oracle, units);
          const r = evaluateSynthetic(sc.profile, sc.answerKey, res, sc.oracle);
          const key = `${suite}|${order}|${budget}`;
          const row = rows.get(key) ?? {
            suite,
            order,
            budget,
            scenarios: 0,
            culprits: 0,
            found: 0,
            wrong: 0,
            lookalikes: 0,
            units: 0,
            units_per_found: null,
          };
          row.scenarios++;
          row.culprits += r.totalCulprits;
          row.found += r.culpritsFound;
          row.wrong += r.falseAccusations;
          row.lookalikes += r.decoyAccusations;
          row.units += r.unitsUsed;
          rows.set(key, row);
          if (order !== "default") continue;
          for (const scheme of sc.answerKey.schemes) {
            const k = scheme.patternId;
            const s = schemes.get(k) ?? { scheme: k, planted: 0, found_first_round: 0, found_with_reserve: 0 };
            const named = scheme.culpritIds.filter((c) => !r.missedCulpritIds.includes(c)).length;
            if (budget === "first round") {
              s.planted += scheme.culpritIds.length;
              s.found_first_round += named;
            } else s.found_with_reserve += named;
            schemes.set(k, s);
          }
        } finally {
          sc.oracle.cleanup?.();
        }
      }
  for (const row of rows.values()) row.units_per_found = row.found ? round(row.units / row.found) : null;
  let commit = "unknown";
  try {
    commit = execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim();
  } catch {
    // Not a git checkout (desktop build): the report still stands, without the commit.
  }
  const pnum = (s: string) => Number(s.replace(/\D/g, "")) || 0;
  return {
    generated_at: new Date().toISOString(),
    commit,
    scenarios: files.length,
    rows: [...rows.values()],
    schemes: [...schemes.values()].sort((a, b) => pnum(a.scheme) - pnum(b.scheme)),
    first_round_leads: files.length ? round(firstRoundLeads / files.length) : 0,
  };
}

export function allScenarios() {
  return SUITES.flatMap((suite) => scenarioFiles(suite).map((file) => ({ suite, file })));
}

if (import.meta.main) {
  const report = await rehearseAndStore();
  console.log(`Rehearsal on ${report.scenarios} adversarial scenarios (commit ${report.commit}):`);
  console.log(
    "| Suite | Order | Budget | Found | Wrong | Look-alikes | Requests | Requests / found |\n|---|---|---|---|---|---|---|---|",
  );
  for (const r of report.rows)
    console.log(
      `| ${r.suite} | ${r.order} | ${r.budget} | ${r.found}/${r.culprits} | ${r.wrong} | ${r.lookalikes} | ${r.units} | ${r.units_per_found ?? "–"} |`,
    );
  console.log(
    "\nDefault order, per scheme:\n| Scheme | Culprits | Named, first round | Named, with reserve |\n|---|---|---|---|",
  );
  for (const s of report.schemes)
    console.log(`| ${s.scheme} | ${s.planted} | ${s.found_first_round} | ${s.found_with_reserve} |`);
  console.log(`\nFirst round asks ${report.first_round_leads} leads per scenario on average.`);
}
