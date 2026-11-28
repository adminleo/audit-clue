/**
 * First generic detectors on free data. Each signal is weighed against peers with the same job title, so routine
 * work (high base rate) scores low; delegations from the records zip excuse what they cover.
 * Workstream A replaces or extends these; the output is plain Lead objects (CONTRACTS.md).
 */
import { Lead } from "@audit-clue/contracts";
import type { Dataset } from "@audit-clue/contracts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import type { Db } from "../db.ts";
import { computePairPMI, type WorkflowPair } from "../graph/analytics.ts";
import { runPeerAnomalyDetection } from "./anomaly.ts";
import { coversEntry, readControls, type Delegation, type EntryControl } from "./controls.ts";
import { reconciliationLeads } from "./reconciliation.ts";
import { type DetectorV1Switches, findingsToLeads, loadFreeRecordsFromDb, runDetectorsV1OnFree } from "./v1.ts";

const NEAR_BAND = 0.9; // "just below" = within 10 % under a limit

type Person = { person_id: string; employee_no: string; name: string; title: string };
type Ctx = {
  ds: Dataset;
  db: Db;
  people: Map<string, Person>;
  delegations: Map<string, Delegation[]>;
  controls: Awaited<ReturnType<typeof readControls>>;
  delegationSources: string[];
};

const PERSON_ID = /\((p-\d+)\)/;
export const personIdFromLabel = (label: string) => label.match(PERSON_ID)?.[1] ?? null;
const round = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** Share of people with the same title (in `population`) that show the signal; tiny titles fall back to everyone. */
export function peerRate(flagged: Set<string>, population: string[], people: Map<string, Person>, personId: string) {
  const title = people.get(personId)?.title;
  let peers = population.filter((p) => people.get(p)?.title === title);
  if (peers.length < 3) peers = population;
  return peers.filter((p) => flagged.has(p)).length / Math.max(peers.length, 1);
}

function covered(ctx: Ctx, personId: string, entry: EntryControl) {
  return (ctx.delegations.get(personId) ?? []).some((d) => coversEntry(d, entry));
}

async function context(ds: Dataset, db: Db, recordsDir: string): Promise<Ctx> {
  const people = new Map(
    (await db.rows<Person>("SELECT person_id, employee_no, name, title FROM persons")).map((p) => [p.person_id, p]),
  );
  const delegations = new Map<string, Delegation[]>();
  if (await db.hasTable("delegations")) {
    for (const d of await db.rows<Delegation & { to: string }>("SELECT * FROM delegations")) {
      const to = personIdFromLabel(d.to);
      if (to) delegations.set(to, [...(delegations.get(to) ?? []), d]);
    }
  }
  const delegationSources = ["delegations/all.csv", "policy/POL-DOA.html"].filter((p) =>
    existsSync(join(recordsDir, p)),
  );
  return { ds, db, people, delegations, controls: await readControls(recordsDir), delegationSources };
}

const binomialZ = (k: number, n: number, p: number) =>
  n > 0 && p > 0 && p < 1 ? (k - n * p) / Math.sqrt(n * p * (1 - p)) : 0;

/** P3: many expense claims just under the second-approval limit (share >= 25% or non-whole binomial z >= 3). */
async function expenseNearLimit(ctx: Ctx): Promise<Lead[]> {
  const rule = ctx.controls.expense;
  if (!rule) return [];
  const hi = rule.amount;
  const lo = hi * NEAR_BAND;
  const rows = await ctx.db.rows<{
    emp: string;
    n: string;
    near: string;
    non_whole_near: string;
    repeats: string;
    sample_tx: string[];
  }>(
    `WITH c AS (
       SELECT extract(memo, '([0-9]{4,})') AS emp, document_number AS doc, sum(toFloat64(debit)) AS amt, any(tx_id) AS tx
       FROM ledger WHERE source = 'Expense Claims' AND debit > 0 GROUP BY emp, doc)
     SELECT emp, count() AS n, countIf(amt >= {lo:Float64} AND amt < {hi:Float64}) AS near,
       countIf(amt >= {lo:Float64} AND amt < {hi:Float64} AND toInt64(round(amt * 100)) % 100 != 0) AS non_whole_near,
       count() - uniqExact(round(amt, 2)) AS repeats,
       arraySlice(groupArrayIf(tx, amt >= {lo:Float64} AND amt < {hi:Float64}), 1, 3) AS sample_tx
     FROM c WHERE emp != '' GROUP BY emp HAVING n >= 10`,
    { lo, hi },
  );
  const byEmp = new Map([...ctx.people.values()].map((p) => [p.employee_no, p.person_id]));
  const stats = new Map(rows.flatMap((r) => (byEmp.has(r.emp) ? [[byEmp.get(r.emp)!, r] as const] : [])));
  const totalClaims = [...stats.values()].reduce((s, r) => s + Number(r.n), 0);
  const totalNonWholeNear = [...stats.values()].reduce((s, r) => s + Number(r.non_whole_near), 0);
  const nonWholeBase = totalNonWholeNear / Math.max(totalClaims, 1);
  const flagged = new Set(
    [...stats]
      .filter(([, r]) => {
        const n = Number(r.n);
        const near = Number(r.near);
        const nw = Number(r.non_whole_near);
        return near / n >= 0.25 || (nw >= 4 && binomialZ(nw, n, nonWholeBase) >= 3);
      })
      .map(([p]) => p),
  );
  return [...flagged].map((p) => {
    const r = stats.get(p)!;
    const n = Number(r.n);
    const nw = Number(r.non_whole_near);
    const z = binomialZ(nw, n, nonWholeBase);
    const weight = clamp(Math.max((Number(r.near) / n) * 1.2, z / 10));
    const base = peerRate(flagged, [...stats.keys()], ctx.people, p);
    return Lead.parse({
      lead_id: `v0-exp-${p}`,
      dataset: ctx.ds,
      person_id: p,
      pattern_id: "P3",
      hypothesis: `Expense claims cluster just below the ${hi} second-approval limit.`,
      signals: [
        {
          detector_id: "expense_near_limit",
          pattern_id: "P3",
          summary: `${r.near} of ${r.n} claims between ${lo} and ${hi} (${nw} non-whole, z=${z.toFixed(1)}); ${r.repeats} repeated amounts`,
          tx_ids: r.sample_tx,
          zip_paths: [rule.path],
          weight: round(weight),
          base_rate: round(base),
        },
      ],
      suspicion_score: round(weight * (1 - base)),
      candidate_tx: r.sample_tx.map((t) => ({
        tx_id: t,
        reason: "Does the receipt match the claimed total, or does a documented allowance cover the difference?",
        expected_value: 0.6,
      })),
    });
  });
}

/** Control: entries prepared and approved by the same person, outside any delegation. */
async function selfApproval(ctx: Ctx): Promise<Lead[]> {
  const rows = await ctx.db.rows<{ p: string; n: string; selfs: [string, string, string, string, number][] }>(
    `WITH entries AS (SELECT preparer_id AS p, tx_id, toString(min(posting_date)) AS day,
       any(source) AS src, any(memo) AS note, sum(toFloat64(debit)) AS amt, max(approver_id = preparer_id) AS self
       FROM ledger WHERE preparer_id IS NOT NULL GROUP BY p, tx_id)
     SELECT p, count() AS n, groupArrayIf((tx_id, day, src, note, amt), self) AS selfs
     FROM entries GROUP BY p HAVING n >= 10`,
  );
  const stats = new Map<string, { n: number; open: string[]; covered: number }>();
  for (const r of rows) {
    if (!ctx.people.has(r.p)) continue;
    const open = r.selfs
      .filter(([, day, source, memo, amt]) => !covered(ctx, r.p, { day, source, memo, amt }))
      .map(([t]) => t)
      .sort();
    stats.set(r.p, { n: Number(r.n), open, covered: r.selfs.length - open.length });
  }
  const flagged = new Set([...stats].filter(([, s]) => s.open.length > 0).map(([p]) => p));
  return [...flagged].map((p) => {
    const s = stats.get(p)!;
    const weight = clamp(0.3 + s.open.length / s.n);
    const base = peerRate(flagged, [...stats.keys()], ctx.people, p);
    return Lead.parse({
      lead_id: `v0-self-${p}`,
      dataset: ctx.ds,
      person_id: p,
      pattern_id: "P13",
      hypothesis: "Self-approved entries need verification against the recorded delegation's dates and scope.",
      signals: [
        {
          detector_id: "self_approval",
          pattern_id: "P13",
          summary: `${s.open.length} of ${s.n} entries self-approved without a matching recorded delegation (${s.covered} matched)`,
          tx_ids: s.open.slice(0, 3),
          zip_paths: ctx.delegationSources,
          weight: round(weight),
          base_rate: round(base),
        },
      ],
      suspicion_score: round(weight * (1 - base)),
      candidate_tx: s.open.slice(0, 3).map((t) => ({
        tx_id: t,
        reason: "Who authorized this entry? Compare its approval history with the dated delegation and its scope.",
        expected_value: 0.4,
      })),
    });
  });
}

/** Control: approver signs entries above the limit of their role, outside any delegation. */
async function approvalOverLimit(ctx: Ctx): Promise<Lead[]> {
  if (!(await ctx.db.hasTable("authority"))) return [];
  const limits = new Map(
    (await ctx.db.rows<{ title: string; approval_limit: string }>("SELECT title, approval_limit FROM authority")).map(
      (a) => [a.title, /unlimited/i.test(a.approval_limit) ? Infinity : Number(a.approval_limit.replaceAll(",", ""))],
    ),
  );
  const rows = await ctx.db.rows<EntryControl & { a: string; tx: string }>(
    `SELECT approver_id AS a, tx_id AS tx, toString(min(posting_date)) AS day, sum(toFloat64(debit)) AS amt,
       any(source) AS source, any(memo) AS memo
     FROM ledger WHERE approver_id IS NOT NULL GROUP BY a, tx`,
  );
  const over = new Map<string, [number, string][]>();
  const total = new Map<string, number>();
  for (const r of rows) {
    const person = ctx.people.get(r.a);
    if (!person) continue;
    total.set(r.a, (total.get(r.a) ?? 0) + 1);
    const limit = limits.get(person.title);
    if (limit !== undefined && r.amt > limit && !covered(ctx, r.a, r)) {
      const hits = over.get(r.a);
      if (hits) hits.push([r.amt, r.tx]);
      else over.set(r.a, [[r.amt, r.tx]]);
    }
  }
  const flagged = new Set(over.keys());
  return [...over].map(([p, hits]) => {
    hits.sort((x, y) => y[0] - x[0]);
    const weight = clamp(0.15 + 0.07 * Math.log2(1 + hits.length) + hits.length / total.get(p)!);
    const base = peerRate(flagged, [...total.keys()], ctx.people, p);
    const title = ctx.people.get(p)!.title;
    return Lead.parse({
      lead_id: `v0-limit-${p}`,
      dataset: ctx.ds,
      person_id: p,
      pattern_id: "P6",
      hypothesis: `Approved ${hits.length} entries above the ${title.toLowerCase()} limit.`,
      signals: [
        {
          detector_id: "approval_over_limit",
          pattern_id: "P6",
          summary: `${hits.length} of ${total.get(p)} approvals above ${limits.get(title)?.toLocaleString("en-US")}`,
          tx_ids: hits.slice(0, 3).map(([, t]) => t),
          zip_paths: ["authority_matrix/all.csv", ...ctx.delegationSources],
          weight: round(weight),
          base_rate: round(base),
        },
      ],
      suspicion_score: round(weight * (1 - base)),
      candidate_tx: hits.slice(0, 3).map(([a, t]) => ({
        tx_id: t,
        reason: `Who authorized the ${a.toLocaleString("en-US")} entry? Check its approval record for a valid second signature or delegation.`,
        expected_value: 0.5,
      })),
    });
  });
}

export const DETECTORS = [expenseNearLimit, selfApproval, approvalOverLimit];

/** Independent switches for every detection layer wired into `runDetectors` (omitted flags default to `true`). */
export type DetectorStackSwitches = {
  v0?: boolean;
  reconciliation?: boolean;
  v1?: boolean;
  v1Sub?: DetectorV1Switches;
  peerAnomaly?: boolean;
  graphPmi?: boolean;
};

export async function runDetectors(
  ds: Dataset,
  db: Db,
  recordsDir = join(loadConfig(ds).dataDir, "records"),
  switches: DetectorStackSwitches = {},
): Promise<Lead[]> {
  if (!(await db.hasTable("persons"))) return [];
  const ctx = await context(ds, db, recordsDir);
  const leads: Lead[] = [];

  if (switches.v0 !== false) {
    leads.push(...(await Promise.all(DETECTORS.map((d) => d(ctx)))).flat());
  }
  if (switches.reconciliation !== false) {
    const employees = new Map([...ctx.people].map(([id, person]) => [person.employee_no, id]));
    leads.push(...(await reconciliationLeads(ds, db, ctx.controls.closes, employees)));
  }

  // Components 1–3 on the same single-pass FreeRecords load (all strictly free data, 0 units).
  if (switches.v1 !== false || switches.peerAnomaly !== false || switches.graphPmi !== false) {
    const fyEnd = ctx.controls.closes[0]?.day;
    const free = await loadFreeRecordsFromDb(ds, db, { recordsDir, fiscalYearEnd: fyEnd });
    if (free) {
      if (switches.v1 !== false) {
        const v1Results = runDetectorsV1OnFree(free, { switches: switches.v1Sub, fiscalYearEnd: fyEnd });
        leads.push(...findingsToLeads(ds, v1Results));
      }
      if (switches.peerAnomaly !== false && free.staff.length >= 6) {
        const anom = runPeerAnomalyDetection(free, { seed: 42, entityTypes: ["person"] });
        for (const row of anom.flaggedRows.filter((r) => r.ensembleP <= 0.05 && r.sampleTxIds.length > 0).slice(0, 5)) {
          const score = round(clamp((1 - row.ensembleP) * 0.85));
          leads.push(
            Lead.parse({
              lead_id: `anom-person-${row.entityId}`,
              dataset: ds,
              person_id: row.entityId,
              pattern_id: "PX",
              hypothesis: `Statistical peer outlier across ledger activity (conformal p=${row.ensembleP}, BH q=${row.ensembleBhQ}).`,
              signals: [
                {
                  detector_id: "peer_anomaly",
                  pattern_id: "PX",
                  summary: `Peer anomaly: conformal p=${row.ensembleP}, BH q=${row.ensembleBhQ}, cal=${row.calibrationSize} (${row.peerGroup})`,
                  tx_ids: row.sampleTxIds.slice(0, 3),
                  zip_paths: [],
                  weight: score,
                  base_rate: round(clamp(row.ensembleP)),
                },
              ],
              suspicion_score: score,
              candidate_tx: row.sampleTxIds.slice(0, 2).map((tx_id) => ({
                tx_id,
                reason: "Verify supporting documents for this peer-group statistical outlier.",
                expected_value: score,
              })),
            }),
          );
        }
      }
      if (switches.graphPmi !== false && leads.length > 0) {
        const riskyTx = new Set(leads.flatMap((l) => l.signals.flatMap((s) => s.tx_ids)));
        const pairs: WorkflowPair[] = [];
        const seenEntry = new Set<string>();
        for (const l of free.ledger) {
          if (seenEntry.has(l.entryNumber)) continue;
          seenEntry.add(l.entryNumber);
          if (l.preparerId && l.approverId && l.preparerId !== l.approverId) {
            pairs.push({
              leftId: l.preparerId,
              rightId: l.approverId,
              highRisk: riskyTx.has(l.entryNumber),
              txId: l.entryNumber,
            });
          }
        }
        const pmiHits = computePairPMI(pairs, "preparer_approver", { minHighRiskCount: 2 }).filter((p) => p.pmi > 1.5);
        for (const hit of pmiHits.slice(0, 3)) {
          const score = round(clamp(0.5 + hit.pmi * 0.08));
          leads.push(
            Lead.parse({
              lead_id: `pmi-${hit.leftId}-${hit.rightId}`,
              dataset: ds,
              person_id: hit.leftId,
              pattern_id: "PX",
              hypothesis: `Preparer ${hit.leftId} and approver ${hit.rightId} co-occur on high-risk entries far above baseline workflow (PMI=${hit.pmi}).`,
              signals: [
                {
                  detector_id: "graph_pmi",
                  pattern_id: "PX",
                  summary: `High-risk pair with ${hit.rightId}: PMI=${hit.pmi}, lift=${hit.lift}× (${hit.highRiskCount} risky vs ${hit.normalCount} normal)`,
                  tx_ids: hit.sampleTxIds.slice(0, 3),
                  zip_paths: [],
                  weight: score,
                  base_rate: 0.05,
                },
              ],
              suspicion_score: score,
              candidate_tx: hit.sampleTxIds.slice(0, 2).map((tx_id) => ({
                tx_id,
                reason: `Check correspondence and approvals between ${hit.leftId} and ${hit.rightId} on this entry.`,
                expected_value: score,
              })),
            }),
          );
        }
      }
    }
  }

  const dedup = new Map<string, Lead>();
  for (const l of leads) if (!dedup.has(l.lead_id)) dedup.set(l.lead_id, l);
  return [...dedup.values()].sort((a, b) => b.suspicion_score - a.suspicion_score);
}
