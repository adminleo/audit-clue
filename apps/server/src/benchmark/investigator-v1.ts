/**
 * `answer-key-v1` investigator: free-data detectors corrected by the Practice answer key, a family round-robin
 * request planner, and the evidence proof check (evidence/proof.ts) as the accusation gate.
 *
 * Everything is generic: thresholds come from the company's own policies and peer base rates, never from Practice
 * numbers. The leads only decide which entries to request; who is accused comes from the documents alone, and only
 * when the proof check says "proven" (or "strong" for the comparison variant).
 */
import type { EvidenceItem, Lead } from "@audit-clue/contracts";
import { buildEvidence, type Directory, type EntryOwner } from "../evidence/build.ts";
import { readBundle } from "../evidence/index.ts";
import { checkProof, delegationCovers, type DelegationWindow, type ProofVerdict } from "../evidence/proof.ts";
import type { DocFacts } from "../evidence/types.ts";
import { runPeerAnomalyDetection } from "../detectors/anomaly.ts";
import { buildLongestMatcher } from "../detectors/memo.ts";
import { pmiHits, pmiWeight } from "../detectors/run.ts";
import { runDetectorsV1OnFree } from "../detectors/v1.ts";

function pushMap<K, V>(map: Map<K, V[]>, key: K, val: V): void {
  const list = map.get(key);
  if (list) list.push(val);
  else map.set(key, [val]);
}
import { type CandidateLead, type Investigator, parsePolicyExpenseLimit, runBaselineV0Detectors } from "./runner.ts";
import type { BenchmarkOracle, FreeRecords, InvestigatorResult, ProposedAccusation, RequestTrace } from "./types.ts";

type Entry = {
  id: string;
  day: string;
  source: string;
  memo: string;
  docNo: string;
  debit: number;
  credit: number;
  drAccts: string[];
  crAccts: string[];
  prepId: string | null;
  apprId: string | null;
  /** Staff employee number named anywhere in the memo (format-free: matched against the directory). */
  empNo: string | null;
  /** Longest supplier name contained in the memo. */
  supplier: string | null;
};

/**
 * Ledger entries with the parts detectors need, read without relying on memo wording: document numbers from their
 * column, employee numbers and supplier names by lookup against the free directories, payments by account.
 */
function entries(free: FreeRecords, matchSuppliers = true): Entry[] {
  const empNos = new Set(free.staff.map((p) => p.employeeNo));
  const matchSupplier = matchSuppliers ? buildLongestMatcher(free.suppliers.map((s) => s.name)) : null;
  const byId = new Map<string, Entry>();
  for (const l of free.ledger) {
    let e = byId.get(l.entryNumber);
    if (!e) {
      const tokens = l.memo.match(/\d{4,}/g) ?? [];
      e = {
        id: l.entryNumber,
        day: l.postingDate,
        source: l.source,
        memo: l.memo,
        docNo: l.documentNumber,
        debit: 0,
        credit: 0,
        drAccts: [],
        crAccts: [],
        prepId: l.preparerId,
        apprId: l.approverId,
        empNo: tokens.find((t) => empNos.has(t)) ?? null,
        supplier: matchSupplier ? matchSupplier(l.memo) : null,
      };
      byId.set(l.entryNumber, e);
    }
    e.debit += l.debit;
    e.credit += l.credit;
    if (l.debit) e.drAccts.push(l.account);
    if (l.credit) e.crAccts.push(l.account);
  }
  return [...byId.values()];
}

const is = {
  expense: (e: Entry) => /expense/i.test(e.source),
  payroll: (e: Entry) => /payroll/i.test(e.source),
  payable: (e: Entry) => /payable/i.test(e.source),
  disbursement: (e: Entry) => /disburse/i.test(e.source),
  sales: (e: Entry) => /^sales/i.test(e.source),
  inventory: (e: Entry) => /inventory/i.test(e.source),
  correction: (e: Entry) => /\b(void|reversal|correction|credit note)\b/i.test(e.memo),
};

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};
/** How many standard deviations `k` of `n` lies above a base rate `p` (binomial normal approximation). */
const zScore = (k: number, n: number, p: number) =>
  n && p > 0 && p < 1 ? (k - n * p) / Math.sqrt(n * p * (1 - p)) : 0;
const PERSON_IN_LABEL = /\((p-\d+)\)/;
const DAY = 86_400_000;

/** Windows (dates + scope/limit) in which each person approves on someone's behalf (delegations register). */
function delegationWindows(free: FreeRecords): Map<string, DelegationWindow[]> {
  const out = new Map<string, DelegationWindow[]>();
  for (const d of free.delegations) {
    const p = d.to.match(PERSON_IN_LABEL)?.[1];
    if (p) pushMap(out, p, { validFrom: d.validFrom, validTo: d.validTo, scope: d.scope });
  }
  return out;
}
const outsideWindows = (
  windows: Map<string, DelegationWindow[]>,
  p: string,
  day: string,
  source?: string,
  amount?: number,
) => !(windows.get(p) ?? []).some((w) => delegationCovers(w, day, source, amount));

/** Approval limit per person from the authority matrix (by title); unlimited / unknown = none. */
function approvalLimits(free: FreeRecords): Map<string, number> {
  const byTitle = new Map(
    free.authority.map((a) => [a.title, Number(String(a.approvalLimit).replaceAll(",", ""))] as const),
  );
  const out = new Map<string, number>();
  for (const p of free.staff) {
    const l = byTitle.get(p.title);
    if (l && Number.isFinite(l) && l > 0) out.set(p.personId, l);
  }
  return out;
}

/** Expense claims just under the second-approval limit, counting only non-whole amounts (whole ones are allowances). */
function expenseNearLimit(free: FreeRecords, all: Entry[], personByEmp: Map<string, string>): CandidateLead[] {
  const limit = parsePolicyExpenseLimit(free.policies);
  const claims = all.filter((e) => is.expense(e) && e.empNo).map((e) => ({ e, emp: e.empNo!, amt: e.debit }));
  const near = (amt: number) => amt >= 0.9 * limit && amt < limit && Math.round(amt * 100) % 100 !== 0;
  const base = claims.filter((c) => near(c.amt)).length / Math.max(claims.length, 1);
  const byEmp = new Map<string, typeof claims>();
  for (const c of claims) pushMap(byEmp, c.emp, c);
  return [...byEmp].flatMap(([emp, cs]) => {
    const hits = cs.filter((c) => near(c.amt)).sort((a, b) => b.amt - a.amt);
    const z = zScore(hits.length, cs.length, base);
    const personId = personByEmp.get(emp);
    if (!personId || z < 3 || hits.length < 4) return [];
    return [
      {
        leadId: `v1-exp-${personId}`,
        personId,
        patternId: "P3" as const,
        score: Math.min(1, z / 10),
        reason: `${hits.length} of ${cs.length} claims just under ${limit} (non-whole amounts), z=${z.toFixed(1)}`,
        candidateTxIds: hits.slice(0, 3).map((h) => h.e.id),
      },
    ];
  });
}

/**
 * Manual cash payments (not AP, payroll or claims) whose memo names no supplier in the master, prepared outside the
 * preparer's delegation windows.
 */
function offBookPayments(all: Entry[], windows: Map<string, DelegationWindow[]>): CandidateLead[] {
  const manual = all.filter(
    (e) =>
      e.prepId &&
      !e.supplier &&
      e.crAccts.some((a) => /\bcash\b/i.test(a)) &&
      !is.payable(e) &&
      !is.disbursement(e) &&
      !is.payroll(e) &&
      !is.expense(e) &&
      !is.sales(e),
  );
  const byPrep = new Map<string, Entry[]>();
  for (const e of manual) pushMap(byPrep, e.prepId!, e);
  return [...byPrep].flatMap(([p, ws]) => {
    const hits = ws
      .filter((e) => outsideWindows(windows, p, e.day, e.source, Math.max(e.debit, e.credit)))
      .sort((a, b) => Number(b.apprId === p) - Number(a.apprId === p) || b.credit - a.credit);
    if (!hits.length) return [];
    const self = hits.filter((e) => e.apprId === p).length;
    return [
      {
        leadId: `v1-wire-${p}`,
        personId: p,
        patternId: "P13" as const,
        score: Math.min(1, 0.3 + 0.1 * hits.length + 0.1 * self),
        reason: `${hits.length} manual payments to payees not in the supplier master outside delegation windows (${self} self-approved)`,
        candidateTxIds: hits.slice(0, 3).map((h) => h.id),
      },
    ];
  });
}

/** Supplier invoices booked twice under a varied number (suffix / prefix) and not reversed: request the duplicate. */
function duplicateInvoices(all: Entry[]): CandidateLead[] {
  const ap = all.filter((e) => is.payable(e) && !is.correction(e) && e.supplier && e.docNo);
  const reversed = new Set(all.filter(is.correction).flatMap((e) => e.memo.match(/[A-Z0-9][\w/-]*\d[\w/-]*/g) ?? []));
  const bySupAmt = new Map<string, Entry[]>();
  for (const e of ap) {
    const k = `${e.supplier}|${e.credit.toFixed(2)}`;
    pushMap(bySupAmt, k, e);
  }
  const bySup = new Map<string, Entry[]>();
  for (const group of bySupAmt.values())
    for (const a of group)
      for (const b of group)
        if (a !== b && b.docNo !== a.docNo && b.docNo.includes(a.docNo) && !reversed.has(b.docNo))
          pushMap(bySup, b.supplier!, b);
  // The keyer is usually the trap; the lead only decides which entry to request (the actor is in its bundle).
  return [...bySup].map(([sup, es]) => ({
    leadId: `v1-dup-${sup}`,
    personId: es[0]!.prepId ?? "unknown",
    patternId: "P2" as const,
    score: Math.min(1, 0.4 + 0.1 * es.length),
    reason: `${es.length} invoices of ${sup} booked again under a varied number`,
    candidateTxIds: es.slice(0, 2).map((e) => e.id),
  }));
}

/** Payroll far above title peers, or a mid-year hire with no other footprint: request their first payroll entry. */
function payrollOutliers(free: FreeRecords, all: Entry[], personByEmp: Map<string, string>): CandidateLead[] {
  const pay = all.filter((e) => is.payroll(e) && e.empNo);
  const firstPeriod = pay.map((p) => p.day).sort()[0] ?? "";
  const byEmp = new Map<string, Entry[]>();
  for (const e of pay) pushMap(byEmp, e.empNo!, e);
  const title = new Map(free.staff.map((s) => [s.personId, s.title]));
  const avg = new Map([...byEmp].map(([emp, ps]) => [emp, ps.reduce((s, p) => s + p.debit, 0) / ps.length]));
  const peersMedian = new Map<string, number>();
  for (const t of new Set(title.values()))
    peersMedian.set(
      t,
      median([...avg].filter(([emp]) => title.get(personByEmp.get(emp) ?? "") === t).map(([, v]) => v)),
    );
  const active = new Set(all.flatMap((e) => [e.prepId, e.apprId]).filter(Boolean));
  const claimants = new Set(all.filter(is.expense).map((e) => e.empNo));
  return [...byEmp].flatMap(([emp, ps]) => {
    const personId = personByEmp.get(emp);
    if (!personId) return [];
    const ratio = avg.get(emp)! / Math.max(peersMedian.get(title.get(personId) ?? "") ?? 0, 1);
    const sorted = [...ps].sort((a, b) => a.day.localeCompare(b.day));
    const lateHire = sorted[0]!.day.slice(0, 7) > firstPeriod.slice(0, 7);
    const noFootprint = !active.has(personId) && !claimants.has(emp);
    if (!(ratio >= 1.5 || (lateHire && noFootprint && ratio >= 1.2))) return [];
    return [
      {
        leadId: `v1-pay-${personId}`,
        personId,
        patternId: "P5" as const,
        score: Math.min(1, 0.3 + (ratio - 1) / 3 + (lateHire && noFootprint ? 0.2 : 0)),
        reason: `pay ${ratio.toFixed(2)}x title median${lateHire ? ", mid-year hire" : ""}${noFootprint ? ", no other footprint" : ""}`,
        candidateTxIds: [sorted[0]!.id],
      },
    ];
  });
}

/** Suppliers paid much faster than everyone else: request one of their invoices (registry, onboarding, address). */
function fastPaidSuppliers(all: Entry[]): CandidateLead[] {
  const invoices = all.filter((e) => is.payable(e) && e.supplier && e.docNo);
  const bySupInv = new Map(invoices.map((e) => [`${e.supplier}|${e.docNo}`, e]));
  const lags: { sup: string; inv: Entry; days: number }[] = [];
  for (const e of all.filter((x) => is.disbursement(x) && x.supplier)) {
    const inv = (e.memo.match(/[A-Za-z0-9][\w/-]*\d[\w/-]*/g) ?? [])
      .map((t) => bySupInv.get(`${e.supplier}|${t}`))
      .find(Boolean);
    if (inv) lags.push({ sup: e.supplier!, inv, days: (Date.parse(e.day) - Date.parse(inv.day)) / DAY });
  }
  const overall = median(lags.map((l) => l.days));
  const bySup = new Map<string, typeof lags>();
  for (const l of lags) pushMap(bySup, l.sup, l);
  return [...bySup].flatMap(([sup, ls]) => {
    const m = median(ls.map((l) => l.days));
    if (ls.length < 2 || m > overall / 4) return [];
    return [
      {
        leadId: `v1-fast-${sup}`,
        personId: ls[0]!.inv.apprId ?? ls[0]!.inv.prepId ?? "unknown",
        patternId: "P1" as const,
        score: Math.min(1, 0.3 + (overall - m) / Math.max(overall, 1) / 2),
        reason: `${sup} paid in a median ${m.toFixed(0)} days (company ${overall.toFixed(0)})`,
        candidateTxIds: ls
          .sort((a, b) => a.days - b.days)
          .slice(0, 2)
          .map((l) => l.inv.id),
      },
    ];
  });
}

/** Sales invoiced before the fiscal year-end whose goods only shipped after it (revenue ahead of delivery). */
function revenueBeforeShipment(free: FreeRecords, all: Entry[], personByEmp: Map<string, string>): CandidateLead[] {
  const fye = free.fiscalYearEnd;
  const salesInvoices = new Set(all.filter((e) => is.sales(e) && e.docNo).map((e) => e.docNo));
  const shippedOn = new Map<string, string>();
  for (const e of all.filter(is.inventory))
    for (const inv of (e.memo.match(/[A-Za-z0-9][\w/-]*\d[\w/-]*/g) ?? []).filter((t) => salesInvoices.has(t)))
      if (!shippedOn.has(inv) || e.day < shippedOn.get(inv)!) shippedOn.set(inv, e.day);
  const early = all.filter((e) => {
    const shipped = is.sales(e) && e.debit > 0 ? shippedOn.get(e.docNo) : undefined;
    return !!shipped && e.day <= fye && shipped > fye;
  });
  // Lead on whoever keyed them and on the sales rep named in the memo; the documents decide who acted.
  const byPerson = new Map<string, Entry[]>();
  for (const e of early) for (const p of [e.prepId, personByEmp.get(e.empNo ?? "")]) if (p) pushMap(byPerson, p, e);
  return [...byPerson].map(([personId, es]) => ({
    leadId: `v1-cut-${personId}`,
    personId,
    patternId: "P8" as const,
    score: Math.min(1, 0.4 + 0.1 * es.length),
    reason: `${es.length} sales invoiced by ${fye} but shipped after it`,
    candidateTxIds: es
      .sort((a, b) => b.debit - a.debit)
      .slice(0, 2)
      .map((e) => e.id),
  }));
}

/**
 * Split purchases: three or more invoices of one supplier within a week, each just under the approver's own limit
 * (monthly framework call-offs do not cluster within a week).
 */
function splitUnderLimit(free: FreeRecords, all: Entry[]): CandidateLead[] {
  const limits = approvalLimits(free);
  const near = all.filter((e) => {
    const l = e.apprId ? limits.get(e.apprId) : undefined;
    return is.payable(e) && e.supplier && !!l && e.credit >= 0.9 * l && e.credit < l;
  });
  const byKey = new Map<string, Entry[]>();
  for (const e of near) pushMap(byKey, `${e.apprId}|${e.supplier}`, e);
  return [...byKey].flatMap(([key, es]) => {
    // Neighbours within a week per invoice; the densest week is requested first.
    const near7 = (e: Entry) =>
      es.filter((o) => o !== e && Math.abs(Date.parse(o.day) - Date.parse(e.day)) <= 7 * DAY).length;
    const clustered = es.filter((e) => near7(e) >= 2).sort((a, b) => near7(b) - near7(a) || a.day.localeCompare(b.day));
    if (clustered.length < 3) return [];
    const [approver, sup] = key.split("|");
    return [
      {
        leadId: `v1-split-${approver}-${sup}`,
        personId: approver!,
        patternId: "P6" as const,
        score: Math.min(1, 0.4 + 0.05 * clustered.length),
        reason: `${clustered.length} invoices of ${sup} within a week, each just under the approver's own limit`,
        candidateTxIds: clustered.slice(0, 2).map((e) => e.id),
      },
    ];
  });
}

/**
 * Window dressing: manual journals near year-end moving amounts out of expenses into assets, approved by their own
 * preparer outside every delegation window. No money leaves: the misstatement itself is the gain.
 */
function windowDressing(free: FreeRecords, all: Entry[], windows: Map<string, DelegationWindow[]>): CandidateLead[] {
  const fye = Date.parse(free.fiscalYearEnd);
  const hits = all.filter(
    (e) =>
      e.prepId &&
      e.apprId === e.prepId &&
      Math.abs(fye - Date.parse(e.day)) <= 30 * DAY &&
      e.drAccts.some((a) => /asset/i.test(a)) &&
      !e.crAccts.some((a) => /cash|payable/i.test(a)) &&
      outsideWindows(windows, e.prepId, e.day, e.source, Math.max(e.debit, e.credit)),
  );
  const byPrep = new Map<string, Entry[]>();
  for (const e of hits) pushMap(byPrep, e.prepId!, e);
  return [...byPrep].map(([p, es]) => ({
    leadId: `v1-dress-${p}`,
    personId: p,
    patternId: "P13" as const,
    score: Math.min(1, 0.4 + 0.1 * es.length),
    reason: `${es.length} self-approved year-end journals moving expenses into assets outside delegation windows`,
    candidateTxIds: es.slice(0, 2).map((e) => e.id),
  }));
}

/** Every detector family on the free data, by name (window dressing also returned alone: it has its own route). */
export function detectorFamilies(
  free: FreeRecords,
  all = entries(free),
  windows = delegationWindows(free),
): { byName: Record<string, CandidateLead[]>; families: CandidateLead[][]; dressing: CandidateLead[] } {
  const personByEmp = new Map(free.staff.map((p) => [p.employeeNo, p.personId]));
  const byName: Record<string, CandidateLead[]> = {
    expense: expenseNearLimit(free, all, personByEmp),
    payments: offBookPayments(all, windows),
    duplicates: duplicateInvoices(all),
    payroll: payrollOutliers(free, all, personByEmp),
    fastPay: fastPaidSuppliers(all),
    cutoff: revenueBeforeShipment(free, all, personByEmp),
    split: splitUnderLimit(free, all),
    dressing: windowDressing(free, all, windows),
    v0: runBaselineV0Detectors(free),
  };
  return { byName, families: Object.values(byName), dressing: byName.dressing! };
}

/**
 * Candidate leads from the shipped `bun run detect` pipeline (v0 controls, the 13 switchable v1 rules, the peer
 * anomaly model), one family per detector. An entry that is a candidate for several people comes first in its lead
 * and lifts the lead's score: one request can settle two cases.
 */
/** How graph PMI enters the plan: not at all, as its own leads (#42 as shipped), or corroborating only (default). */
export type PmiMode = "off" | "standalone" | "corroborate";

export function pipelineFamilies(
  free: FreeRecords,
  pmi: PmiMode = "corroborate",
): { families: CandidateLead[][]; dressing: CandidateLead[] } {
  const txAmount = new Map<string, number>();
  for (const l of free.ledger) {
    if (l.debit > 0) txAmount.set(l.entryNumber, (txAmount.get(l.entryNumber) ?? 0) + l.debit);
  }
  const exposureOf = (txIds: readonly string[]) => {
    let total = 0;
    const seen = new Set<string>();
    for (const tx of txIds) {
      if (seen.has(tx)) continue;
      seen.add(tx);
      total += txAmount.get(tx) ?? 0;
    }
    return total;
  };
  const byDetector = new Map<string, CandidateLead[]>();
  const add = (k: string, l: CandidateLead) =>
    pushMap(byDetector, k, l.exposure === undefined ? { ...l, exposure: exposureOf(l.candidateTxIds) } : l);
  for (const l of runBaselineV0Detectors(free)) add("v0", l);
  for (const r of runDetectorsV1OnFree(free))
    for (const f of r.findings) {
      const allTxs = [f.txId, ...(f.additionalTxIds ?? [])];
      add(f.detectorId, {
        leadId: `v1-${f.detectorId}-${f.personId}-${f.txId}`,
        personId: f.personId,
        patternId: f.patternId,
        score: f.weight * (1 - f.baseRate),
        reason: `${f.reason} [settle: ${f.settlingDocument}]`,
        candidateTxIds: allTxs.slice(0, 4),
        exposure: exposureOf(allTxs),
      });
    }
  // Only promote peer-conditioned anomalies that genuinely pass Benjamini-Hochberg FDR control (never q ~ 1.0 noise).
  for (const row of runPeerAnomalyDetection(free, { seed: 42, entityTypes: ["person"] })
    .flaggedRows.filter((r) => r.ensembleBhQ <= 0.15)
    .slice(0, 8))
    if (row.sampleTxIds.length)
      add("peer_anomaly", {
        leadId: `anom-${row.entityId}`,
        personId: row.entityId,
        patternId: "PX",
        score: (1 - row.ensembleP) * 0.5,
        reason: `Peer anomaly (p=${row.ensembleP}, q=${row.ensembleBhQ})`,
        candidateTxIds: row.sampleTxIds.slice(0, 2),
      });
  const peopleOfTx = new Map<string, Set<string>>();
  for (const l of [...byDetector.values()].flat())
    for (const tx of l.candidateTxIds) peopleOfTx.set(tx, (peopleOfTx.get(tx) ?? new Set()).add(l.personId));
  const shared = (tx: string) => (peopleOfTx.get(tx)?.size ?? 1) - 1;
  // Graph PMI over the same risky entries the leads point at (detectors/run.ts does the same on leads.json).
  const pmiOf = new Map<string, number>();
  if (pmi !== "off") {
    const risky = new Set([...byDetector.values()].flat().flatMap((l) => l.candidateTxIds));
    const primary = new Set(
      [...byDetector.values()]
        .flat()
        .filter((l) => l.personId && l.patternId !== "PX")
        .map((l) => l.personId),
    );
    const hits = pmiHits(free.ledger, risky);
    for (const h of pmi === "standalone" ? hits.slice(0, 3) : hits.filter((x) => primary.has(x.leftId))) {
      const w = pmi === "standalone" ? Math.min(1, 0.5 + h.pmi * 0.08) : pmiWeight(h.pmi);
      pmiOf.set(h.leftId, Math.max(pmiOf.get(h.leftId) ?? 0, w));
      if (pmi === "standalone")
        add("graph_pmi", {
          leadId: `pmi-${h.leftId}-${h.rightId}`,
          personId: h.leftId,
          patternId: "PX",
          score: w,
          reason: `High-risk pair with ${h.rightId} (PMI ${h.pmi})`,
          candidateTxIds: h.sampleTxIds.slice(0, 2),
        });
    }
  }
  const families = [...byDetector.values()].map((ls) =>
    ls.map((l) => {
      const txs = [...l.candidateTxIds].sort((a, b) => shared(b) - shared(a));
      const base = Math.min(1, l.score * (1 + 0.25 * shared(txs[0]!)));
      const w = pmiOf.get(l.personId) ?? 0;
      return { ...l, candidateTxIds: txs, score: 1 - (1 - base) * (1 - w) };
    }),
  );
  // Results misstated or off-book asset/cost manipulation where no company cash moves to a personal account
  // (year-end reclassification, capitalized opex, revenue cut-off, round-tripped sales, stock write-offs, price drift).
  return {
    families,
    dressing: [
      ...(byDetector.get("year_end_reclass") ?? []),
      ...(byDetector.get("year_end_reserve_release") ?? []),
      ...(byDetector.get("deferred_revenue_release") ?? []),
      ...(byDetector.get("capitalized_opex") ?? []),
      ...(byDetector.get("revenue_cutoff_cn") ?? []),
      ...(byDetector.get("roundtrip_sales_funding") ?? []),
      ...(byDetector.get("stock_count_outliers") ?? []),
      ...(byDetector.get("price_drift") ?? []),
    ],
  };
}

/**
 * Candidate leads from a written leads.json (what `bun run detect` ships, including the database-only detectors),
 * one family per detector. Scheme-first leads keep an empty person.
 */
export function familiesFromLeads(leads: Lead[]): { families: CandidateLead[][]; dressing: CandidateLead[] } {
  const byDetector = new Map<string, CandidateLead[]>();
  for (const l of leads) {
    const d = l.signals[0]?.detector_id ?? l.lead_id;
    pushMap(byDetector, d, {
      leadId: l.lead_id,
      personId: l.person_id,
      patternId: l.pattern_id,
      score: l.suspicion_score,
      reason: l.hypothesis,
      candidateTxIds: l.candidate_tx.map((c) => c.tx_id),
    });
  }
  return {
    families: [...byDetector.values()],
    dressing: [
      "year_end_reclass",
      "year_end_reserve_release",
      "deferred_revenue_release",
      "capitalized_opex",
      "revenue_cutoff_cn",
      "year_end_credit",
      "roundtrip_sales_funding",
      "stock_count_outliers",
      "price_drift",
    ].flatMap((d) => byDetector.get(d) ?? []),
  };
}

/**
 * Leads in score order (the merged leads.json order): every lead's first entry, then their second ones. Merged
 * scores already count each detector once, so no family can crowd the plan the way raw hit counts would.
 */
export function planByScore(families: CandidateLead[][]): { txId: string; lead: CandidateLead }[] {
  const leads = families.flat().sort((a, b) => b.score - a.score);
  const out: { txId: string; lead: CandidateLead }[] = [];
  const seen = new Set<string>();
  for (let round = 0; round < 3; round++)
    for (const lead of leads) {
      const txId = lead.candidateTxIds[round];
      if (txId && !seen.has(txId)) {
        seen.add(txId);
        out.push({ txId, lead });
      }
    }
  return out;
}

/** High-confidence patterned leads come before low-confidence/fallback leads; within a tier, larger exposure goes first. */
function compareLeadPriority(a: CandidateLead, b: CandidateLead): number {
  const tier = (l: CandidateLead) => (l.patternId !== "PX" && !l.leadId.startsWith("v0-") && l.score >= 0.5 ? 1 : 0);
  const td = tier(b) - tier(a);
  if (td !== 0) return td;
  const ea = a.exposure ?? 0;
  const eb = b.exposure ?? 0;
  if (ea > 0 || eb > 0) {
    if (eb !== ea) return eb - ea;
  }
  return b.score - a.score;
}

/** Leads of one family after another (highest-exposure families & leads first), so one noisy detector cannot crowd the plan. */
export function planRequests(families: CandidateLead[][]): { txId: string; lead: CandidateLead }[] {
  const queues = families
    .filter((f) => f.length > 0)
    .map((f) => [...f].sort(compareLeadPriority))
    .sort((a, b) => compareLeadPriority(a[0]!, b[0]!));
  const out: { txId: string; lead: CandidateLead }[] = [];
  const seen = new Set<string>();
  for (let round = 0; queues.some((q) => q.length); round++)
    for (const q of queues) {
      const lead = q.shift();
      if (!lead) continue;
      // First round: one entry per lead; later rounds the lead's next candidates.
      for (const txId of lead.candidateTxIds.slice(0, round === 0 ? 1 : 2))
        if (!seen.has(txId)) {
          seen.add(txId);
          out.push({ txId, lead });
        }
    }
  return out;
}

/** Round-robin pass 1 via `planRequests`, followed by remaining candidate entries for leads not yet settled. */
function planRequestsWithFollowUp(families: CandidateLead[][]): { txId: string; lead: CandidateLead }[] {
  const out = planRequests(families);
  const seen = new Set(out.map((p) => p.txId));
  const leads = families.flat().sort(compareLeadPriority);
  const maxCands = leads.reduce((m, l) => Math.max(m, l.candidateTxIds.length), 0);
  for (let idx = 1; idx < maxCands; idx++)
    for (const lead of leads) {
      const txId = lead.candidateTxIds[idx];
      if (txId && !seen.has(txId)) {
        seen.add(txId);
        out.push({ txId, lead });
      }
    }
  return out;
}

/**
 * The order planned for the Final run: a first round with the `perScheme` best leads of every pattern (each
 * person or subject once, its first candidate entry), then the pipeline's follow-up order for the reserve. Picking
 * per scheme keeps one noisy pattern from filling the first round.
 */
export function planFinalRound(
  families: CandidateLead[][],
  perScheme = 2,
): { plan: { txId: string; lead: CandidateLead }[]; firstRound: number } {
  const who = (l: CandidateLead) => l.personId || l.leadId;
  const byPattern = new Map<string, CandidateLead[]>();
  for (const l of families.flat()) byPattern.set(l.patternId, [...(byPattern.get(l.patternId) ?? []), l]);
  const plan: { txId: string; lead: CandidateLead }[] = [];
  const seen = new Set<string>();
  const picked = new Set<string>();
  for (const leads of byPattern.values()) {
    let taken = 0;
    for (const lead of [...leads].sort((a, b) => b.score - a.score)) {
      if (taken >= perScheme) break;
      const txId = lead.candidateTxIds[0];
      if (!txId || seen.has(txId) || picked.has(who(lead))) continue;
      seen.add(txId);
      picked.add(who(lead));
      plan.push({ txId, lead });
      taken++;
    }
  }
  const firstRound = plan.length;
  for (const p of planRequestsWithFollowUp(families))
    if (!seen.has(p.txId)) {
      seen.add(p.txId);
      plan.push(p);
    }
  return { plan, firstRound };
}

/**
 * `source: "families"` plans from this file's detector families; `"pipeline"` from the shipped detect pipeline,
 * and then also stops requesting a person's entries once the proof check calls them proven.
 */
export function makeInvestigator(
  gate: "proven" | "strong",
  source: "families" | "pipeline" | { leads: Lead[] } = "families",
  pmi: PmiMode = "corroborate",
  order: "default" | "final-round" = "default",
): Investigator {
  // Planned from the shipped pipeline (in memory, or its leads.json): stops on proven people and subjects.
  const planned = source !== "families";
  return {
    name:
      source === "families"
        ? `answer-key-v1 (${gate})`
        : source === "pipeline"
          ? `detect-pipeline (${gate}${order === "final-round" ? ", final round" : ""})`
          : `detect leads (${gate})`,
    async run(free: FreeRecords, oracle: BenchmarkOracle, budget: number): Promise<InvestigatorResult> {
      const all = entries(free, source === "families");
      const entryDate = new Map(all.map((e) => [e.id, e.day]));
      const entryMeta = new Map(all.map((e) => [e.id, { source: e.source, amount: Math.max(e.debit, e.credit) }]));
      const personByEmp = new Map(free.staff.map((p) => [p.employeeNo, p.personId]));
      const windows = delegationWindows(free);
      const { families, dressing } =
        source === "families"
          ? detectorFamilies(free, all, windows)
          : source === "pipeline"
            ? pipelineFamilies(free, pmi)
            : familiesFromLeads(source.leads);
      const directory: Directory = {
        persons: free.staff.map((p) => ({ person_id: p.personId, name: p.name, title: p.title })),
        suppliers: free.suppliers.map((s) => ({ supplier_id: s.supplierId, name: s.name })),
      };
      const entryOwners = new Map<string, EntryOwner>();
      for (const e of all) {
        const emp = is.payroll(e) || is.expense(e) ? (e.empNo ?? undefined) : undefined;
        const person = emp && personByEmp.get(emp);
        if (emp && person)
          entryOwners.set(e.id, { tx_id: e.id, person_id: person, employee_no: emp, source: e.source });
      }

      const docs: DocFacts[] = [];
      /** Every request a document came back in (registries, personnel files recur across bundles). */
      const txOfDoc = new Map<string, Set<string>>();
      const traces: RequestTrace[] = [];
      const proposedTxIds: string[] = [];
      const plan =
        order === "final-round"
          ? planFinalRound(families).plan
          : typeof source === "object"
            ? planByScore(families)
            : source === "pipeline"
              ? planRequestsWithFollowUp(families)
              : planRequests(families);
      /**
       * People/subjects the documents prove: their remaining candidates are skipped unless an unsettled lead also
       * wants the entry. Documents that came back with nothing supporting a lead (refuted or a clean look-alike)
       * settle ONLY that specific lead (`lead.leadId`); separate leads for the same person/pattern still get asked.
       */
      const proved = new Set<string>();
      const emptyLeads = new Set<string>();
      const docsSeenForLead = new Map<string, number>();
      const who = (l: CandidateLead) => l.personId || l.leadId;
      const dressingWho = new Set(dressing.map(who));
      const askedFor = new Map<string, string[]>();
      const wanters = new Map<string, Set<string>>();
      const leadsByTx = new Map<string, CandidateLead[]>();
      for (const l of families.flat()) {
        for (const tx of l.candidateTxIds) {
          wanters.set(tx, (wanters.get(tx) ?? new Set()).add(who(l)));
          const arr = leadsByTx.get(tx);
          if (arr) arr.push(l);
          else leadsByTx.set(tx, [l]);
        }
      }
      for (const { txId, lead } of plan) {
        if (oracle.unitsUsed() >= budget) break;
        // Stop on a settled lead unless one not yet settled is also a candidate on this entry.
        if (planned && proved.has(who(lead)) && ![...(wanters.get(txId) ?? [])].some((p) => !proved.has(p))) continue;
        const leadKey = lead.leadId;
        if (planned && emptyLeads.has(leadKey)) continue;
        if (!lead.personId) pushMap(askedFor, lead.leadId, txId);
        proposedTxIds.push(txId);
        const res = oracle.request(txId, lead.reason, lead.leadId);
        const { docs: read } = res.docs.length
          ? await readBundle(res.docs, { doclingUrl: null, roots: [oracle.documentRoot] })
          : { docs: [] };
        for (const d of read)
          if (d.ref.document_id)
            txOfDoc.set(d.ref.document_id, (txOfDoc.get(d.ref.document_id) ?? new Set()).add(txId));
        docs.push(...read);
        const single = buildEvidence(read, { dataset: "practice", directory, entryOwners });
        const singleSupports = single.evidence.filter((e) => e.stance === "supports").length;
        traces.push({
          txId,
          cached: res.cached,
          unitCharged: res.unitCharged,
          documentsRevealed: res.docs.length,
          evidenceItems: single.evidence.length,
          supportingItems: singleSupports,
          refutingItems: single.evidence.filter((e) => e.stance === "refutes").length,
          graphEdges: single.edges.length,
        });
        // Only documents that came back and say nothing settle leads citing this txId; empty unavailable[] is no answer.
        // Two-leg schemes (P12 round-tripping, duplicate/split expense claims, external parent_line_splits) need both legs before cross-document facts link.
        if (read.length) {
          for (const citing of leadsByTx.get(txId) ?? [lead]) {
            const k = citing.leadId;
            const seen = (docsSeenForLead.get(k) ?? 0) + 1;
            docsSeenForLead.set(k, seen);
            const isPairLead =
              citing.patternId === "P12" ||
              citing.leadId.includes("duplicate_expense_claim") ||
              citing.leadId.includes("split_expense_claim") ||
              citing.leadId.includes("parent_line_splits");
            if (planned && singleSupports === 0 && seen >= (isPairLead ? 2 : 1)) {
              emptyLeads.add(k);
            }
          }
        }
        if (planned && read.length) {
          const sofar = buildEvidence(docs, { dataset: "practice", directory, entryOwners });
          const cited = new Set<string>();
          for (const v of proveEveryone(sofar.evidence, sofar, docs, txOfDoc, entryDate, entryMeta, windows)) {
            const hasConcealment = v.verdict.checks.find((c) => c.id === "concealment")?.ok === true;
            const settledMisstatement =
              v.verdict.verdict === "strong" && hasConcealment && dressingWho.has(v.personId) && v.txIds.includes(txId);
            if (v.verdict.verdict === "proven" || settledMisstatement) {
              proved.add(v.personId);
              for (const t of v.txIds) cited.add(t);
            }
          }
          for (const [k, txs] of askedFor) if (txs.some((t) => cited.has(t))) proved.add(k);
        }
      }

      const built = buildEvidence(docs, { dataset: "practice", directory, entryOwners });
      const verdicts = proveEveryone(built.evidence, built, docs, txOfDoc, entryDate, entryMeta, windows);
      // Acting together: concealment shown in the same request bundle as a proven case. A person record created
      // without an HR action by someone accused (a ghost) or a terminated employee whose payroll account was
      // redirected by someone else is an instrument/victim, never a culprit or partner.
      const instruments = new Set(
        built.evidence
          .filter((e) => e.stance === "supports" && /\.record_created$/.test(e.field) && e.extracted_value)
          .map((e) => e.extracted_value!),
      );
      const bankRedirects = built.evidence.filter(
        (e) => e.stance === "supports" && e.field === "change_history.bank_change" && e.extracted_value && e.person_id,
      );
      for (const e of built.evidence) {
        if (e.stance !== "supports" || e.field !== "bank_change_history.payroll_bank_change" || !e.person_id) continue;
        if (bankRedirects.some((r) => r.extracted_value === e.extracted_value && r.person_id !== e.person_id)) {
          instruments.add(e.person_id);
        }
      }
      const proven = verdicts.filter((v) => v.verdict.verdict === "proven" && !instruments.has(v.personId));
      // The request bundles in which a proven case's own findings appeared.
      const docOf = new Map(built.evidence.map((e) => [e.evidence_id, e.document_id]));
      const bundlesOf = (v: (typeof verdicts)[number], check: string) =>
        new Set(
          (v.verdict.checks.find((c) => c.id === check)?.evidence_ids ?? []).flatMap((id) => [
            ...(txOfDoc.get(docOf.get(id) ?? "") ?? []),
          ]),
        );
      const provenBundles = new Set(
        proven.flatMap((v) => [...bundlesOf(v, "benefit"), ...bundlesOf(v, "concealment")]),
      );
      const partners = verdicts.filter(
        (v) =>
          v.verdict.verdict === "strong" &&
          !instruments.has(v.personId) &&
          [...bundlesOf(v, "concealment")].some((t) => provenBundles.has(t)),
      );
      // Window dressing: no money moves, so there is no benefit to show. The documents must show the bypass
      // (approval by override or self outside every window) on the very entries the ledger shows as misstatements.
      const requested = new Set(proposedTxIds);
      // The person may be the ledger actor or whoever the documents show bypassing the control on those entries
      // (the clerk who released a billing hold for the rep's early sale).
      const misstated = dressing.flatMap((lead) => {
        const txIds = lead.candidateTxIds.filter((t) => requested.has(t));
        const documentIds = [...txOfDoc].filter(([, txs]) => txIds.some((t) => txs.has(t))).map(([d]) => d);
        if (!txIds.length) return [];
        const inDocs = built.evidence
          .filter((e) => e.stance === "supports" && e.person_id && e.document_id && documentIds.includes(e.document_id))
          .map((e) => e.person_id!);
        const people = [...new Set([lead.personId, ...inDocs])].filter(
          (p) =>
            p &&
            !instruments.has(p) &&
            !proven.some((v) => v.personId === p) &&
            !partners.some((v) => v.personId === p),
        );
        return people.flatMap((personId) => {
          const verdict = checkProof(
            { person_id: personId, transaction_ids: txIds, document_ids: documentIds, reasoning: "" },
            built,
            {
              received: new Set(documentIds),
              docText: new Map(docs.map((d) => [d.ref.document_id ?? "", d.text])),
              entryDate,
              entryMeta,
              delegations: windows,
            },
          );
          const ok = (id: string) => verdict.checks.find((c) => c.id === id)?.ok;
          return ok("citations") && ok("names_person") && ok("concealment")
            ? [{ personId, txIds, documentIds, verdict, misstatement: lead.reason }]
            : [];
        });
      });
      const rawChosen =
        gate === "proven"
          ? [...proven, ...partners, ...misstated]
          : [...verdicts.filter((v) => v.verdict.verdict !== "insufficient"), ...misstated];
      const seenAccused = new Set<string>();
      const chosen = rawChosen.filter((v) => {
        if (seenAccused.has(v.personId)) return false;
        seenAccused.add(v.personId);
        return true;
      });
      const accusations: ProposedAccusation[] = chosen.map((v) => ({
        personId: v.personId,
        txIds: v.txIds,
        documentIds: v.documentIds,
        reason: [
          ...(partners.includes(v) ? ["acting together with a proven case in the same bundle"] : []),
          ...("misstatement" in v ? [`results misstated (ledger): ${String(v.misstatement)}`] : []),
          ...v.verdict.checks.filter((c) => c.ok).map((c) => `${c.id}: ${c.detail}`),
        ].join("; "),
      }));
      return {
        investigatorName: this.name,
        personLeads: families
          .flat()
          .filter((lead) => lead.personId)
          .map(({ personId, reason }) => ({ personId, reason })),
        proposedTxIds,
        accusations,
        evidence: built.evidence,
        edges: built.edges,
        traces,
      };
    },
  };
}

/** Runs the proof check for every person the documents themselves single out (a supporting finding about them). */
function proveEveryone(
  evidence: EvidenceItem[],
  built: ReturnType<typeof buildEvidence>,
  docs: DocFacts[],
  txOfDoc: Map<string, Set<string>>,
  entryDate: Map<string, string>,
  entryMeta: Map<string, { source?: string; amount?: number }>,
  windows: Map<string, DelegationWindow[]>,
): { personId: string; txIds: string[]; documentIds: string[]; verdict: ProofVerdict }[] {
  const people = [...new Set(evidence.filter((e) => e.stance === "supports" && e.person_id).map((e) => e.person_id!))];
  return people.map((personId) => {
    const mine = evidence.filter((e) => e.person_id === personId && e.stance === "supports" && e.document_id);
    const documentIds = [...new Set(mine.map((e) => e.document_id!))];
    // Also cite requested entries in whose bundle the person acted themselves (wrote, changed a record). Routine
    // approvals and master data (personnel files, registries) recur in many bundles and say nothing about the entry.
    const naming = evidence
      .filter((e) => e.person_id === personId && e.document_id && /^(correspondence|change_history)\./.test(e.field))
      .map((e) => e.document_id!);
    const txIds = [
      ...new Set([
        ...mine.map((e) => e.tx_id).filter((t): t is string => !!t && entryDate.has(t)),
        ...[...documentIds, ...naming].flatMap((d) => [...(txOfDoc.get(d) ?? [])]),
      ]),
    ];
    // Cite the whole request bundle the person's own findings came in: the account holder or payee setup that
    // corroborates a finding sits next to it, without naming the person itself.
    const ownBundles = new Set(documentIds.flatMap((d) => [...(txOfDoc.get(d) ?? [])]));
    const bundleDocs = [...txOfDoc].filter(([, txs]) => [...txs].some((t) => ownBundles.has(t))).map(([d]) => d);
    const verdict = checkProof(
      {
        person_id: personId,
        transaction_ids: txIds,
        document_ids: [...new Set([...documentIds, ...bundleDocs])],
        reasoning: "",
      },
      built,
      {
        received: new Set(docs.flatMap((d) => (d.ref.document_id ? [d.ref.document_id] : []))),
        docText: new Map(docs.map((d) => [d.ref.document_id ?? "", d.text])),
        entryDate,
        entryMeta,
        delegations: windows,
      },
    );
    return { personId, txIds, documentIds: [...new Set([...documentIds, ...bundleDocs])], verdict };
  });
}

export const answerKeyV1Proven = makeInvestigator("proven");
export const answerKeyV1Strong = makeInvestigator("strong");
export const detectPipelineProven = makeInvestigator("proven", "pipeline");
