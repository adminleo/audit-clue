/**
 * `answer-key-v1` investigator: free-data detectors corrected by the Practice answer key, a family round-robin
 * request planner, and the evidence proof check (evidence/proof.ts) as the accusation gate.
 *
 * Everything is generic: thresholds come from the company's own policies and peer base rates, never from Practice
 * numbers. The leads only decide which entries to request; who is accused comes from the documents alone, and only
 * when the proof check says "proven" (or "strong" for the comparison variant).
 */
import type { EvidenceItem } from "@audit-clue/contracts";
import { buildEvidence, type Directory, type EntryOwner } from "../evidence/build.ts";
import { readBundle } from "../evidence/index.ts";
import { checkProof, type ProofVerdict } from "../evidence/proof.ts";
import type { DocFacts } from "../evidence/types.ts";
import { type CandidateLead, type Investigator, parsePolicyExpenseLimit, runBaselineV0Detectors } from "./runner.ts";
import type { BenchmarkOracle, FreeRecords, InvestigatorResult, ProposedAccusation, RequestTrace } from "./types.ts";

type Entry = {
  id: string;
  day: string;
  source: string;
  memo: string;
  debit: number;
  credit: number;
  prepId: string | null;
  apprId: string | null;
};

function entries(free: FreeRecords): Entry[] {
  const byId = new Map<string, Entry>();
  for (const l of free.ledger) {
    const e = byId.get(l.entryNumber) ?? {
      id: l.entryNumber,
      day: l.postingDate,
      source: l.source,
      memo: l.memo,
      debit: 0,
      credit: 0,
      prepId: l.preparerId,
      apprId: l.approverId,
    };
    e.debit += l.debit;
    e.credit += l.credit;
    byId.set(l.entryNumber, e);
  }
  return [...byId.values()];
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};
/** How many standard deviations `k` of `n` lies above a base rate `p` (binomial normal approximation). */
const zScore = (k: number, n: number, p: number) =>
  n && p > 0 && p < 1 ? (k - n * p) / Math.sqrt(n * p * (1 - p)) : 0;
const PERSON_IN_LABEL = /\((p-\d+)\)/;

/** Windows [from, to] in which each person approves on someone's behalf (delegations register). */
function delegationWindows(free: FreeRecords) {
  const out = new Map<string, [string, string][]>();
  for (const d of free.delegations) {
    const p = d.to.match(PERSON_IN_LABEL)?.[1];
    if (p) out.set(p, [...(out.get(p) ?? []), [d.validFrom, d.validTo]]);
  }
  return out;
}

/** Expense claims just under the second-approval limit, counting only non-whole amounts (whole ones are allowances). */
function expenseNearLimit(free: FreeRecords, all: Entry[], personByEmp: Map<string, string>): CandidateLead[] {
  const limit = parsePolicyExpenseLimit(free.policies);
  const claims = all
    .filter((e) => e.source === "Expense Claims")
    .map((e) => ({ e, emp: e.memo.match(/employee (\d+)/)?.[1] ?? "", amt: e.debit }));
  const near = (amt: number) => amt >= 0.9 * limit && amt < limit && Math.round(amt * 100) % 100 !== 0;
  const base = claims.filter((c) => near(c.amt)).length / Math.max(claims.length, 1);
  const byEmp = new Map<string, typeof claims>();
  for (const c of claims) byEmp.set(c.emp, [...(byEmp.get(c.emp) ?? []), c]);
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

/** Manual wires to payees missing from the supplier master, prepared outside the preparer's delegation windows. */
function offBookWires(free: FreeRecords, all: Entry[], windows: Map<string, [string, string][]>): CandidateLead[] {
  const known = free.suppliers.map((s) => s.name.toLowerCase());
  const wires = all.filter((e) => /^Wire payment - /i.test(e.memo) && e.prepId);
  const offBook = (e: Entry) => {
    const payee = e.memo.replace(/^Wire payment - /i, "").toLowerCase();
    return !known.some((n) => payee.startsWith(n));
  };
  const outside = (e: Entry) => !(windows.get(e.prepId!) ?? []).some(([f, t]) => f <= e.day && e.day <= t);
  const byPrep = new Map<string, Entry[]>();
  for (const e of wires) byPrep.set(e.prepId!, [...(byPrep.get(e.prepId!) ?? []), e]);
  return [...byPrep].flatMap(([p, ws]) => {
    const hits = ws
      .filter((e) => offBook(e) && outside(e))
      .sort((a, b) => Number(b.apprId === p) - Number(a.apprId === p) || b.credit - a.credit);
    if (!hits.length) return [];
    const self = hits.filter((e) => e.apprId === p).length;
    return [
      {
        leadId: `v1-wire-${p}`,
        personId: p,
        patternId: "P13" as const,
        score: Math.min(1, 0.3 + 0.1 * hits.length + 0.1 * self),
        reason: `${hits.length} wires to payees not in the supplier master outside delegation windows (${self} self-approved)`,
        candidateTxIds: hits.slice(0, 3).map((h) => h.id),
      },
    ];
  });
}

/** Supplier invoices booked twice under a varied number (suffix / prefix) and not voided: request the duplicate. */
function duplicateInvoices(all: Entry[]): CandidateLead[] {
  const ap = all
    .filter((e) => e.source === "Accounts Payable" && !/^(void|correction)/i.test(e.memo))
    .map((e) => ({ e, sup: e.memo.match(/^(.*) inv (\S+)$/)?.[1] ?? "", inv: e.memo.match(/ inv (\S+)$/)?.[1] ?? "" }))
    .filter((x) => x.sup && x.inv);
  const voided = new Set(all.filter((e) => /^void/i.test(e.memo)).map((e) => e.memo.match(/ inv (\S+)$/)?.[1] ?? ""));
  const bySupAmt = new Map<string, typeof ap>();
  for (const x of ap) {
    const k = `${x.sup}|${x.e.credit.toFixed(2)}`;
    bySupAmt.set(k, [...(bySupAmt.get(k) ?? []), x]);
  }
  const dups: { sup: string; e: Entry }[] = [];
  for (const group of bySupAmt.values())
    for (const a of group)
      for (const b of group)
        if (a !== b && b.inv !== a.inv && b.inv.includes(a.inv) && !voided.has(b.inv))
          dups.push({ sup: b.sup, e: b.e });
  const bySup = new Map<string, Entry[]>();
  for (const d of dups) bySup.set(d.sup, [...(bySup.get(d.sup) ?? []), d.e]);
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

/** Payroll far above title peers, or a mid-year hire with no other footprint: request their first payslip entry. */
function payrollOutliers(free: FreeRecords, all: Entry[], personByEmp: Map<string, string>): CandidateLead[] {
  const pay = all
    .filter((e) => e.source === "Payroll")
    .map((e) => ({ e, emp: e.memo.match(/employee (\d+)/)?.[1] ?? "" }));
  const firstPeriod = pay.map((p) => p.e.day).sort()[0] ?? "";
  const byEmp = new Map<string, typeof pay>();
  for (const p of pay) byEmp.set(p.emp, [...(byEmp.get(p.emp) ?? []), p]);
  const title = new Map(free.staff.map((s) => [s.personId, s.title]));
  const avg = new Map([...byEmp].map(([emp, ps]) => [emp, ps.reduce((s, p) => s + p.e.debit, 0) / ps.length]));
  const peersMedian = new Map<string, number>();
  for (const t of new Set(title.values()))
    peersMedian.set(
      t,
      median([...avg].filter(([emp]) => title.get(personByEmp.get(emp) ?? "") === t).map(([, v]) => v)),
    );
  const active = new Set(all.flatMap((e) => [e.prepId, e.apprId]).filter(Boolean));
  const claimants = new Set(
    all.filter((e) => e.source === "Expense Claims").map((e) => e.memo.match(/employee (\d+)/)?.[1]),
  );
  return [...byEmp].flatMap(([emp, ps]) => {
    const personId = personByEmp.get(emp);
    if (!personId) return [];
    const ratio = avg.get(emp)! / Math.max(peersMedian.get(title.get(personId) ?? "") ?? 0, 1);
    const sorted = ps.map((p) => p.e).sort((a, b) => a.day.localeCompare(b.day));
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
  const invoice = new Map<string, Entry>();
  for (const e of all.filter((x) => x.source === "Accounts Payable")) {
    const m = e.memo.match(/^(.*) inv (\S+)$/);
    if (m) invoice.set(`${m[1]}|${m[2]}`, e);
  }
  const lags: { sup: string; inv: Entry; days: number }[] = [];
  for (const e of all.filter((x) => x.source === "Cash Disbursements")) {
    const m = e.memo.match(/^AP pymt - (.*) inv (\S+)$/);
    const inv = m && invoice.get(`${m[1]}|${m[2]}`);
    if (inv) lags.push({ sup: m[1]!, inv, days: (Date.parse(e.day) - Date.parse(inv.day)) / 86_400_000 });
  }
  const overall = median(lags.map((l) => l.days));
  const bySup = new Map<string, typeof lags>();
  for (const l of lags) bySup.set(l.sup, [...(bySup.get(l.sup) ?? []), l]);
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
  const shippedOn = new Map<string, string>();
  for (const e of all.filter((x) => x.source === "Inventory")) {
    const inv = e.memo.match(/for (INV-\S+)/)?.[1];
    if (inv && (!shippedOn.has(inv) || e.day < shippedOn.get(inv)!)) shippedOn.set(inv, e.day);
  }
  const early = all.filter((e) => {
    const inv = e.source === "Sales" && e.debit > 0 ? e.memo.match(/inv (INV-\S+)/)?.[1] : undefined;
    const shipped = inv && shippedOn.get(inv);
    return !!shipped && e.day <= fye && shipped > fye;
  });
  // Lead on whoever keyed them and on the sales rep named in the memo; the documents decide who acted.
  const byPerson = new Map<string, Entry[]>();
  for (const e of early)
    for (const p of [e.prepId, personByEmp.get(e.memo.match(/SR (\d+)/)?.[1] ?? "")])
      if (p) byPerson.set(p, [...(byPerson.get(p) ?? []), e]);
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

/** Leads of one family after another (best first in each), so one noisy detector cannot spend the whole budget. */
export function planRequests(families: CandidateLead[][]): { txId: string; lead: CandidateLead }[] {
  const queues = families.map((f) => [...f].sort((a, b) => b.score - a.score));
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

export function makeInvestigator(gate: "proven" | "strong"): Investigator {
  return {
    name: `answer-key-v1 (${gate})`,
    async run(free: FreeRecords, oracle: BenchmarkOracle, budget: number): Promise<InvestigatorResult> {
      const all = entries(free);
      const personByEmp = new Map(free.staff.map((p) => [p.employeeNo, p.personId]));
      const windows = delegationWindows(free);
      const families = [
        expenseNearLimit(free, all, personByEmp),
        offBookWires(free, all, windows),
        duplicateInvoices(all),
        payrollOutliers(free, all, personByEmp),
        fastPaidSuppliers(all),
        revenueBeforeShipment(free, all, personByEmp),
        runBaselineV0Detectors(free),
      ];
      const directory: Directory = {
        persons: free.staff.map((p) => ({ person_id: p.personId, name: p.name, title: p.title })),
        suppliers: free.suppliers.map((s) => ({ supplier_id: s.supplierId, name: s.name })),
      };
      const entryOwners = new Map<string, EntryOwner>();
      for (const e of all) {
        const emp = /^(Payroll|Expense Claims)$/.test(e.source) ? e.memo.match(/employee (\d+)/)?.[1] : undefined;
        const person = emp && personByEmp.get(emp);
        if (emp && person)
          entryOwners.set(e.id, { tx_id: e.id, person_id: person, employee_no: emp, source: e.source });
      }

      const docs: DocFacts[] = [];
      /** Every request a document came back in (registries, personnel files recur across bundles). */
      const txOfDoc = new Map<string, Set<string>>();
      const traces: RequestTrace[] = [];
      const proposedTxIds: string[] = [];
      for (const { txId, lead } of planRequests(families)) {
        if (oracle.unitsUsed() >= budget) break;
        proposedTxIds.push(txId);
        const res = oracle.request(txId, lead.reason, lead.leadId);
        const { docs: read } = res.docs.length ? await readBundle(res.docs, { doclingUrl: null }) : { docs: [] };
        for (const d of read)
          if (d.ref.document_id)
            txOfDoc.set(d.ref.document_id, (txOfDoc.get(d.ref.document_id) ?? new Set()).add(txId));
        docs.push(...read);
        const single = buildEvidence(read, { dataset: "practice", directory, entryOwners });
        traces.push({
          txId,
          cached: res.cached,
          unitCharged: res.unitCharged,
          documentsRevealed: res.docs.length,
          evidenceItems: single.evidence.length,
          supportingItems: single.evidence.filter((e) => e.stance === "supports").length,
          refutingItems: single.evidence.filter((e) => e.stance === "refutes").length,
          graphEdges: single.edges.length,
        });
      }

      const built = buildEvidence(docs, { dataset: "practice", directory, entryOwners });
      const verdicts = proveEveryone(built.evidence, built, docs, txOfDoc, all, windows);
      const proven = verdicts.filter((v) => v.verdict.verdict === "proven");
      // Acting together: concealment shown in the same request bundle as a proven case. A person record created
      // without an HR action by someone accused is the instrument (a ghost), never a partner.
      const instruments = new Set(
        built.evidence
          .filter((e) => e.stance === "supports" && /\.record_created$/.test(e.field) && e.extracted_value)
          .map((e) => e.extracted_value!),
      );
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
      const chosen =
        gate === "proven" ? [...proven, ...partners] : verdicts.filter((v) => v.verdict.verdict !== "insufficient");
      const accusations: ProposedAccusation[] = chosen.map((v) => ({
        personId: v.personId,
        txIds: v.txIds,
        documentIds: v.documentIds,
        reason: [
          ...(partners.includes(v) ? ["acting together with a proven case in the same bundle"] : []),
          ...v.verdict.checks.filter((c) => c.ok).map((c) => `${c.id}: ${c.detail}`),
        ].join("; "),
      }));
      return {
        investigatorName: this.name,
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
  all: Entry[],
  windows: Map<string, [string, string][]>,
): { personId: string; txIds: string[]; documentIds: string[]; verdict: ProofVerdict }[] {
  const entryDate = new Map(all.map((e) => [e.id, e.day]));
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
    const verdict = checkProof(
      { person_id: personId, transaction_ids: txIds, document_ids: documentIds, reasoning: "" },
      built,
      {
        received: new Set(docs.flatMap((d) => (d.ref.document_id ? [d.ref.document_id] : []))),
        docText: new Map(docs.map((d) => [d.ref.document_id ?? "", d.text])),
        entryDate,
        delegations: windows,
      },
    );
    return { personId, txIds, documentIds, verdict };
  });
}

export const answerKeyV1Proven = makeInvestigator("proven");
export const answerKeyV1Strong = makeInvestigator("strong");
