/**
 * The shared evaluation history: every evaluation (each time someone opens Admin → Evaluation) becomes one row in the
 * team's ClickHouse Cloud service, stamped with the time, the git commit it ran on and whose machine ran it, so the
 * team can see whether the app gets better as commits land. Rows hold counts and scores only, never names.
 */
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import type { Evaluation } from "@audit-clue/contracts";
import type { Cloud } from "../cloud.ts";
import { ROOT } from "../config.ts";

export const RUNS_TABLE = "audit_clue.eval_runs";

const SCHEMA = [
  "CREATE DATABASE IF NOT EXISTS audit_clue",
  `CREATE TABLE IF NOT EXISTS ${RUNS_TABLE} (
    run_id String,
    at DateTime64(3, 'UTC'),
    dataset LowCardinality(String),
    team String,
    commit String,
    branch String,
    dirty Bool,
    machine String,
    opened_by String,
    culprits UInt16,
    detected_culprits UInt16,
    detected UInt16,
    precision Nullable(Float64),
    recall Nullable(Float64),
    top_hits UInt16,
    accusations_correct UInt16,
    accusations_wrong UInt16,
    units UInt32,
    statuses Map(String, UInt16)
  ) ENGINE = MergeTree ORDER BY (dataset, at)`,
];

const ready = new WeakMap<Cloud, Promise<void>>();
function ensureTable(cloud: Cloud): Promise<void> {
  let p = ready.get(cloud);
  if (!p) {
    p = (async () => {
      for (const sql of SCHEMA) await cloud.exec(sql);
    })();
    // A failed setup is retried on the next run, not cached.
    p.catch(() => ready.delete(cloud));
    ready.set(cloud, p);
  }
  return p;
}

/**
 * The code the evaluation ran on: commit, branch and whether tracked files had uncommitted edits. The server image has
 * no git: there the commit and release tag come from the build (AUDIT_CLUE_COMMIT, AUDIT_CLUE_RELEASE).
 */
export function gitState(cwd = ROOT): { commit: string; branch: string; dirty: boolean } {
  const git = (...args: string[]) => {
    try {
      const r = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "ignore" });
      return r.success ? r.stdout.toString().trim() : null;
    } catch {
      return null;
    }
  };
  return {
    commit: git("rev-parse", "HEAD") ?? Bun.env.AUDIT_CLUE_COMMIT ?? "unknown",
    branch: git("rev-parse", "--abbrev-ref", "HEAD") ?? Bun.env.AUDIT_CLUE_RELEASE ?? "unknown",
    dirty: Boolean(git("status", "--porcelain", "--untracked-files=no")),
  };
}

/** "2026-11-28T20:30:00.123Z" → "2026-11-28 20:30:00.123", the form DateTime64 reads by default. */
const chTime = (iso: string) => iso.replace("T", " ").replace("Z", "");

export type RunRecord = NonNullable<Evaluation["run"]>;

/** Same evaluation (dataset, code, scores) within this window is one run: a page that loads twice records once. */
const SAME_RUN_MS = 15_000;
const last = new Map<string, { at: number; key: string; run: RunRecord }>();

/** Writes one row; returns the run as recorded, or why it could not be. */
export async function recordRun(
  cloud: Cloud,
  e: Omit<Evaluation, "run">,
  openedBy: string,
  git = gitState(),
): Promise<RunRecord> {
  const statuses: Record<string, number> = {};
  for (const c of e.culprits) statuses[c.status] = (statuses[c.status] ?? 0) + 1;
  const key = JSON.stringify([git.commit, git.dirty, e.score, statuses]);
  const prev = last.get(e.dataset);
  if (prev && prev.key === key && Date.now() - prev.at < SAME_RUN_MS) return prev.run;

  const at = new Date().toISOString();
  const run: RunRecord = { run_id: randomUUID(), at, commit: git.commit, recorded: false, error: null };
  try {
    await ensureTable(cloud);
    await cloud.insert(RUNS_TABLE, [
      {
        run_id: run.run_id,
        at: chTime(at),
        dataset: e.dataset,
        team: e.team ?? "",
        commit: git.commit,
        branch: git.branch,
        dirty: git.dirty,
        machine: hostname(),
        opened_by: openedBy,
        ...e.score,
        statuses,
      },
    ]);
    run.recorded = true;
    last.set(e.dataset, { at: Date.now(), key, run });
  } catch (err) {
    run.error = err instanceof Error ? err.message : String(err);
  }
  return run;
}
