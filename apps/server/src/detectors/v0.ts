/**
 * First generic detectors on free data. Each signal is weighed against peers with the same job title, so routine
 * work (high base rate) scores low; delegations from the records zip excuse what they cover.
 * Workstream A replaces or extends these; the output is plain Lead objects (CONTRACTS.md).
 */
import { Lead } from "@audit-clue/contracts";
import type { Dataset } from "@audit-clue/contracts";
import type { Db } from "../db.ts";

const EXPENSE_SECOND_APPROVAL = 500; // POL-EXP: second approval from USD 500
const NEAR_BAND = 0.9; // "just below" = within 10 % under a limit

type Person = { person_id: string; employee_no: string; name: string; title: string };
type Ctx = { ds: Dataset; db: Db; people: Map<string, Person>; delegations: Map<string, [string, string][]> };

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

function covered(ctx: Ctx, personId: string, day: string) {
  return (ctx.delegations.get(personId) ?? []).some(([from, to]) => from <= day && day <= to);
}

async function context(ds: Dataset, db: Db): Promise<Ctx> {
  const people = new Map(
    (await db.rows<Person>("SELECT person_id, employee_no, name, title FROM persons")).map((p) => [p.person_id, p]),
  );
  const delegations = new Map<string, [string, string][]>();
  if (await db.hasTable("delegations")) {
    for (const d of await db.rows<{ to: string; valid_from: string; valid_to: string }>(
      "SELECT `to`, valid_from, valid_to FROM delegations",
    )) {
      const to = personIdFromLabel(d.to);
      if (to) delegations.set(to, [...(delegations.get(to) ?? []), [d.valid_from, d.valid_to]]);
    }
  }
  return { ds, db, people, delegations };
}

/** P3: many expense claims just under the second-approval limit. */
async function expenseNearLimit(ctx: Ctx): Promise<Lead[]> {
  const lo = EXPENSE_SECOND_APPROVAL * NEAR_BAND;
  const rows = await ctx.db.rows<{ emp: string; n: string; near: string; repeats: string; sample_tx: string[] }>(
    `WITH c AS (
       SELECT extract(memo, 'employee ([0-9]+)') AS emp, document_number AS doc, sum(toFloat64(debit)) AS amt, any(tx_id) AS tx
       FROM ledger WHERE source = 'Expense Claims' AND debit > 0 GROUP BY emp, doc)
     SELECT emp, count() AS n, countIf(amt >= {lo:Float64} AND amt < {hi:Float64}) AS near,
       count() - uniqExact(round(amt, 2)) AS repeats,
       arraySlice(groupArrayIf(tx, amt >= {lo:Float64} AND amt < {hi:Float64}), 1, 3) AS sample_tx
     FROM c WHERE emp != '' GROUP BY emp HAVING n >= 10`,
    { lo, hi: EXPENSE_SECOND_APPROVAL },
  );
  const byEmp = new Map([...ctx.people.values()].map((p) => [p.employee_no, p.person_id]));
  const stats = new Map(rows.flatMap((r) => (byEmp.has(r.emp) ? [[byEmp.get(r.emp)!, r] as const] : [])));
  const flagged = new Set([...stats].filter(([, r]) => Number(r.near) / Number(r.n) >= 0.25).map(([p]) => p));
  return [...flagged].map((p) => {
    const r = stats.get(p)!;
    const weight = clamp((Number(r.near) / Number(r.n)) * 1.2);
    const base = peerRate(flagged, [...stats.keys()], ctx.people, p);
    return Lead.parse({
      lead_id: `v0-exp-${p}`,
      dataset: ctx.ds,
      person_id: p,
      pattern_id: "P3",
      hypothesis: `Expense claims kept just under the ${EXPENSE_SECOND_APPROVAL} second-approval limit.`,
      signals: [
        {
          detector_id: "expense_near_limit",
          pattern_id: "P3",
          summary: `${r.near} of ${r.n} claims between ${lo} and ${EXPENSE_SECOND_APPROVAL}; ${r.repeats} repeated amounts`,
          tx_ids: r.sample_tx,
          zip_paths: ["policy/POL-EXP.html"],
          weight: round(weight),
          base_rate: round(base),
        },
      ],
      suspicion_score: round(weight * (1 - base)),
      candidate_tx: r.sample_tx.map((t) => ({
        tx_id: t,
        reason: "claim just under the limit: receipt vs. claimed amount",
        expected_value: 0.6,
      })),
    });
  });
}

/** Control: entries prepared and approved by the same person, outside any delegation. */
async function selfApproval(ctx: Ctx): Promise<Lead[]> {
  const rows = await ctx.db.rows<{ p: string; n: string; selfs: [string, string][] }>(
    `SELECT preparer_id AS p, uniqExact(tx_id) AS n,
       groupUniqArrayIf((tx_id, toString(posting_date)), approver_id = preparer_id) AS selfs
     FROM ledger WHERE preparer_id IS NOT NULL GROUP BY p HAVING n >= 10`,
  );
  const stats = new Map<string, { n: number; open: string[]; covered: number }>();
  for (const r of rows) {
    if (!ctx.people.has(r.p)) continue;
    const open = r.selfs
      .filter(([, day]) => !covered(ctx, r.p, day))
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
      hypothesis: "Approves their own entries without a delegation that covers them.",
      signals: [
        {
          detector_id: "self_approval",
          pattern_id: "P13",
          summary: `${s.open.length} of ${s.n} entries self-approved outside any delegation (${s.covered} covered by one)`,
          tx_ids: s.open.slice(0, 3),
          zip_paths: ["delegations/all.csv", "policy/POL-DOA.html"],
          weight: round(weight),
          base_rate: round(base),
        },
      ],
      suspicion_score: round(weight * (1 - base)),
      candidate_tx: s.open
        .slice(0, 3)
        .map((t) => ({ tx_id: t, reason: "self-approved entry: support and delegation", expected_value: 0.4 })),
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
  const rows = await ctx.db.rows<{ a: string; tx: string; day: string; amt: number }>(
    `SELECT approver_id AS a, tx_id AS tx, toString(min(posting_date)) AS day, sum(toFloat64(debit)) AS amt
     FROM ledger WHERE approver_id IS NOT NULL GROUP BY a, tx`,
  );
  const over = new Map<string, [number, string][]>();
  const total = new Map<string, number>();
  for (const r of rows) {
    const person = ctx.people.get(r.a);
    if (!person) continue;
    total.set(r.a, (total.get(r.a) ?? 0) + 1);
    const limit = limits.get(person.title);
    if (limit !== undefined && r.amt > limit && !covered(ctx, r.a, r.day))
      over.set(r.a, [...(over.get(r.a) ?? []), [r.amt, r.tx]]);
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
          zip_paths: ["authority_matrix/all.csv", "delegations/all.csv"],
          weight: round(weight),
          base_rate: round(base),
        },
      ],
      suspicion_score: round(weight * (1 - base)),
      candidate_tx: hits.slice(0, 3).map(([a, t]) => ({
        tx_id: t,
        reason: `approved ${Math.round(a).toLocaleString("en-US")} above the role limit`,
        expected_value: 0.5,
      })),
    });
  });
}

export const DETECTORS = [expenseNearLimit, selfApproval, approvalOverLimit];

export async function runDetectors(ds: Dataset, db: Db): Promise<Lead[]> {
  const ctx = await context(ds, db);
  const leads = (await Promise.all(DETECTORS.map((d) => d(ctx)))).flat();
  return leads.sort((a, b) => b.suspicion_score - a.suspicion_score);
}
