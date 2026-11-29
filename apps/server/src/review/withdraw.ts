/**
 * Withdrawing an accusation draft (and restoring it): an auditor's call when other leads look more suspicious or the
 * proof no longer holds. The latest call per draft is kept on this machine (state/<dataset>/withdrawals.json), lands
 * in the audit trail, and is shared with the team through ClickHouse Cloud (audit_clue_requests.withdrawals), so a
 * draft withdrawn in one app is withdrawn in every app. A withdrawn draft cannot be sent in.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { AccusationDraft } from "@audit-clue/contracts";
import { appendTrail, trailPath } from "../audit/trail.ts";
import type { Cloud } from "../cloud.ts";
import type { Config } from "../config.ts";
import { REQUEST_DB } from "../pbc/shared.ts";

export const WITHDRAWALS_TABLE = `${REQUEST_DB}.withdrawals`;

const Call = z.object({
  withdrawn: z.boolean(),
  reason: z.string(),
  by: z.string(),
  at: z.string(),
});
type Call = z.infer<typeof Call>;
const Calls = z.record(z.string(), Call);

const pathOf = (cfg: Config) => join(cfg.stateDir, "withdrawals.json");

function read(cfg: Config): Record<string, Call> {
  const p = pathOf(cfg);
  return existsSync(p) ? Calls.parse(JSON.parse(readFileSync(p, "utf8"))) : {};
}

function write(cfg: Config, calls: Record<string, Call>) {
  mkdirSync(cfg.stateDir, { recursive: true });
  writeFileSync(pathOf(cfg), JSON.stringify(calls, null, 2) + "\n");
}

/** The drafts as the team left them: a withdrawn one has status "withdrawn" and says who, when and why. */
export function withWithdrawals(cfg: Config, drafts: AccusationDraft[]): AccusationDraft[] {
  const calls = read(cfg);
  return drafts.map((d) => {
    const c = calls[d.draft_id];
    return c?.withdrawn
      ? { ...d, status: "withdrawn" as const, withdrawal: { by: c.by, at: c.at, reason: c.reason } }
      : d;
  });
}

export class SharedWithdrawals {
  private ready: Promise<void> | null = null;
  constructor(
    private readonly cloud: Cloud,
    readonly dataset: string,
  ) {}

  private schema(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        await this.cloud.exec(`CREATE DATABASE IF NOT EXISTS ${REQUEST_DB}`);
        await this.cloud.exec(`CREATE TABLE IF NOT EXISTS ${WITHDRAWALS_TABLE} (
          dataset LowCardinality(String), draft_id String, at String, version UInt64, withdrawn UInt8, reason String,
          by String
        ) ENGINE = ReplacingMergeTree(version) ORDER BY (dataset, draft_id)`);
      })();
      this.ready.catch(() => (this.ready = null));
    }
    return this.ready;
  }

  async push(draftId: string, call: Call): Promise<void> {
    await this.schema();
    await this.cloud.insert(WITHDRAWALS_TABLE, [
      // The latest call per draft wins: its time in milliseconds is the version ClickHouse keeps.
      {
        dataset: this.dataset,
        draft_id: draftId,
        ...call,
        version: Date.parse(call.at),
        withdrawn: call.withdrawn ? 1 : 0,
      },
    ]);
  }

  async pull(): Promise<Record<string, Call>> {
    await this.schema();
    const rows = await this.cloud.query(
      z.object({
        draft_id: z.string(),
        at: z.string(),
        withdrawn: z.coerce.number(),
        reason: z.string(),
        by: z.string(),
      }),
      `SELECT draft_id, at, withdrawn, reason, by FROM ${WITHDRAWALS_TABLE} FINAL WHERE dataset = {dataset:String}`,
      { dataset: this.dataset },
    );
    return Object.fromEntries(rows.map((r) => [r.draft_id, { ...r, withdrawn: r.withdrawn === 1 }]));
  }
}

/** Records the call here and in the audit trail, then shares it (a failed upload is reported, never lost here). */
export async function setWithdrawal(
  cfg: Config,
  shared: SharedWithdrawals | null,
  draftId: string,
  call: Omit<Call, "at">,
): Promise<Call> {
  const full: Call = { ...call, at: new Date().toISOString() };
  write(cfg, { ...read(cfg), [draftId]: full });
  mkdirSync(cfg.logDir, { recursive: true });
  appendTrail(trailPath(cfg.logDir), full.withdrawn ? "draft_withdrawn" : "draft_restored", {
    draft_id: draftId,
    by: full.by,
    reason: full.reason,
  });
  await shared
    ?.push(draftId, full)
    .catch((err: Error) => console.warn(`[drafts] withdrawal not shared: ${err.message}`));
  return full;
}

/** Takes the team's calls that are newer than this machine's, and shares this machine's that the team lacks. */
export async function syncWithdrawals(cfg: Config, shared: SharedWithdrawals): Promise<number> {
  const there = await shared.pull();
  const here = read(cfg);
  let taken = 0;
  for (const [id, c] of Object.entries(there))
    if (!here[id] || here[id].at < c.at) {
      here[id] = c;
      taken += 1;
    }
  if (taken) write(cfg, here);
  for (const [id, c] of Object.entries(here)) if (!there[id] || there[id].at < c.at) await shared.push(id, c);
  return taken;
}
