/**
 * Pluggable benchmark investigator interface + reference baseline (`baseline-v0`).
 *
 * `baseline-v0` mirrors `detectors/v0.ts` (expense claims near POL-EXP limit, self-approvals outside
 * written delegations, approvals above authority limit) plus greedy candidate selection and the real
 * `apps/server/src/evidence/` parser (`readBundle` + `buildEvidence`). It intentionally serves as the
 * unoptimized baseline against which upgraded detectors, document invariants, and bandit/VoI planners
 * are measured.
 */
import type { EvidenceItem, GraphEdge, PatternId } from "@audit-clue/contracts";
import { buildEvidence, type Directory } from "../evidence/build.ts";
import { readBundle } from "../evidence/index.ts";
import { delegationCovers, type DelegationWindow } from "../evidence/proof.ts";
import type { DocFacts } from "../evidence/types.ts";
import type { BenchmarkOracle, FreeRecords, InvestigatorResult, ProposedAccusation, RequestTrace } from "./types.ts";

export type Investigator = {
  name: string;
  run(free: FreeRecords, oracle: BenchmarkOracle, budget: number): Promise<InvestigatorResult>;
};

export type CandidateLead = {
  leadId: string;
  personId: string;
  patternId: PatternId;
  score: number;
  reason: string;
  candidateTxIds: string[];
  /** Optional financial exposure (ledger debit sum across the lead's entries) for seriousness-first ordering. */
  exposure?: number;
};

const PERSON_ID_RE = /\((p-\d+)\)/;

/** Reads the company's POL-EXP second-approval threshold dynamically from free policy HTML. */
export function parsePolicyExpenseLimit(policies: Record<string, string>, fallback = 500): number {
  const html = policies["policy/POL-EXP.html"] ?? "";
  const m = html.match(/Second approval[\s\S]{0,120}?(?:USD|EUR|GBP|CHF|CAD|AUD|[$€£])\s*([\d,]+(?:\.\d+)?)/i);
  if (!m) return fallback;
  const parsed = Number(m[1]!.replaceAll(",", ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function peerRate(
  flagged: Set<string>,
  population: string[],
  titleByPerson: Map<string, string>,
  personId: string,
): number {
  const title = titleByPerson.get(personId);
  let peers = population.filter((p) => titleByPerson.get(p) === title);
  if (peers.length < 3) peers = population;
  return peers.filter((p) => flagged.has(p)).length / Math.max(peers.length, 1);
}

/** Pure in-memory equivalent of `detectors/v0.ts` operating strictly on `FreeRecords`. */
export function runBaselineV0Detectors(free: FreeRecords): CandidateLead[] {
  const leads: CandidateLead[] = [];
  const titleByPerson = new Map(free.staff.map((p) => [p.personId, p.title]));
  const personByEmpNo = new Map(free.staff.map((p) => [p.employeeNo, p.personId]));

  // Delegation windows by recipient person_id (date window + scope/amount ceiling)
  const delegations = new Map<string, DelegationWindow[]>();
  for (const d of free.delegations) {
    const to = d.to.match(PERSON_ID_RE)?.[1];
    if (to) {
      const win: DelegationWindow = { validFrom: d.validFrom, validTo: d.validTo, scope: d.scope };
      const list = delegations.get(to);
      if (list) list.push(win);
      else delegations.set(to, [win]);
    }
  }
  const covered = (pid: string, day: string, source?: string, amt?: number) =>
    (delegations.get(pid) ?? []).some((d) => delegationCovers(d, day, source, amt));

  // 1. Expense claims clustered in [0.90 * limit, limit) using the company's dynamic POL-EXP threshold
  const expLimit = parsePolicyExpenseLimit(free.policies, 500);
  const lo = expLimit * 0.9;
  const claimTotals = new Map<string, { empNo: string; amt: number; tx: string }>();
  for (const line of free.ledger) {
    if (line.source !== "Expense Claims" || line.debit <= 0) continue;
    const empNo =
      (line.memo.match(/\d{4,}/g) ?? []).find((t) => personByEmpNo.has(t)) ??
      line.memo.match(/(?:employee|emp\s*#)\s*(\d+)/i)?.[1];
    if (!empNo) continue;
    const key = `${empNo}|${line.documentNumber}`;
    const cur = claimTotals.get(key) ?? { empNo, amt: 0, tx: line.entryNumber };
    cur.amt += line.debit;
    claimTotals.set(key, cur);
  }
  const expByPerson = new Map<string, { n: number; nearTxs: string[]; nonWholeNearTxs: string[] }>();
  let totalClaims = 0;
  let totalNonWholeNear = 0;
  for (const c of claimTotals.values()) {
    const pid = personByEmpNo.get(c.empNo);
    if (!pid) continue;
    const st = expByPerson.get(pid) ?? { n: 0, nearTxs: [], nonWholeNearTxs: [] };
    st.n += 1;
    totalClaims += 1;
    if (c.amt >= lo && c.amt < expLimit) {
      st.nearTxs.push(c.tx);
      if (Math.round(c.amt * 100) % 100 !== 0) {
        st.nonWholeNearTxs.push(c.tx);
        totalNonWholeNear += 1;
      }
    }
    expByPerson.set(pid, st);
  }
  const nonWholeBase = totalNonWholeNear / Math.max(totalClaims, 1);
  const binomialZ = (k: number, n: number, p: number) =>
    n > 0 && p > 0 && p < 1 ? (k - n * p) / Math.sqrt(n * p * (1 - p)) : 0;
  const expPop = [...expByPerson.entries()].filter(([, s]) => s.n >= 10).map(([p]) => p);
  const expFlagged = new Set(
    expPop.filter((p) => {
      const s = expByPerson.get(p)!;
      return (
        s.nearTxs.length / s.n >= 0.25 ||
        (s.nonWholeNearTxs.length >= 4 && binomialZ(s.nonWholeNearTxs.length, s.n, nonWholeBase) >= 3)
      );
    }),
  );
  for (const pid of expFlagged) {
    const s = expByPerson.get(pid)!;
    const z = binomialZ(s.nonWholeNearTxs.length, s.n, nonWholeBase);
    const weight = Math.min(1, Math.max((s.nearTxs.length / s.n) * 1.2, z / 10));
    const base = peerRate(expFlagged, expPop, titleByPerson, pid);
    const sampleTxs = (s.nonWholeNearTxs.length ? s.nonWholeNearTxs : s.nearTxs).slice(0, 3);
    leads.push({
      leadId: `v0-exp-${pid}`,
      personId: pid,
      patternId: "P3",
      score: Math.round(weight * (1 - base) * 1000) / 1000,
      reason: `${s.nearTxs.length}/${s.n} claims in [${lo.toFixed(0)}, ${expLimit}) (${s.nonWholeNearTxs.length} non-whole, z=${z.toFixed(1)})`,
      candidateTxIds: sampleTxs,
    });
  }

  // 2. Self-approvals outside written delegations
  const entryMeta = new Map<
    string,
    { day: string; source: string; prep: string | null; appr: string | null; amt: number }
  >();
  for (const line of free.ledger) {
    let cur = entryMeta.get(line.entryNumber);
    if (!cur) {
      cur = {
        day: line.postingDate,
        source: line.source,
        prep: line.preparerId,
        appr: line.approverId,
        amt: 0,
      };
      entryMeta.set(line.entryNumber, cur);
    }
    cur.amt += line.debit;
  }
  const selfStats = new Map<string, { n: number; open: string[] }>();
  for (const [txId, m] of entryMeta) {
    if (!m.prep || !titleByPerson.has(m.prep)) continue;
    const st = selfStats.get(m.prep) ?? { n: 0, open: [] };
    st.n += 1;
    if (m.appr === m.prep && !covered(m.prep, m.day, m.source, m.amt)) st.open.push(txId);
    selfStats.set(m.prep, st);
  }
  const selfPop = [...selfStats.keys()];
  const selfFlagged = new Set(selfPop.filter((p) => selfStats.get(p)!.open.length > 0));
  for (const pid of selfFlagged) {
    const s = selfStats.get(pid)!;
    const weight = Math.min(1, 0.3 + s.open.length / Math.max(s.n, 1));
    const base = peerRate(selfFlagged, selfPop, titleByPerson, pid);
    leads.push({
      leadId: `v0-self-${pid}`,
      personId: pid,
      patternId: "P13",
      score: Math.round(weight * (1 - base) * 1000) / 1000,
      reason: `${s.open.length} self-approved entries outside delegation`,
      candidateTxIds: s.open.slice(0, 3),
    });
  }

  // 3. Approvals above role authority limit outside delegation
  const limits = new Map(
    free.authority.map((a) => [
      a.title,
      /unlimited/i.test(a.approvalLimit) ? Infinity : Number(a.approvalLimit.replaceAll(",", "")),
    ]),
  );
  const overHits = new Map<string, Array<[number, string]>>();
  const apprTotal = new Map<string, number>();
  for (const [txId, m] of entryMeta) {
    if (!m.appr) continue;
    const title = titleByPerson.get(m.appr);
    if (!title) continue;
    apprTotal.set(m.appr, (apprTotal.get(m.appr) ?? 0) + 1);
    const limit = limits.get(title);
    if (limit !== undefined && m.amt > limit && !covered(m.appr, m.day, m.source, m.amt)) {
      const list = overHits.get(m.appr);
      if (list) list.push([m.amt, txId]);
      else overHits.set(m.appr, [[m.amt, txId]]);
    }
  }
  const overFlagged = new Set(overHits.keys());
  for (const [pid, hits] of overHits) {
    hits.sort((a, b) => b[0] - a[0]);
    const tot = apprTotal.get(pid) ?? 1;
    const weight = Math.min(1, 0.15 + 0.07 * Math.log2(1 + hits.length) + hits.length / tot);
    const base = peerRate(overFlagged, [...apprTotal.keys()], titleByPerson, pid);
    leads.push({
      leadId: `v0-limit-${pid}`,
      personId: pid,
      patternId: "P6",
      score: Math.round(weight * (1 - base) * 1000) / 1000,
      reason: `${hits.length} approvals over role authority limit`,
      candidateTxIds: hits.slice(0, 3).map(([, tx]) => tx),
    });
  }

  return leads.sort((a, b) => b.score - a.score || a.leadId.localeCompare(b.leadId));
}

/**
 * Reference baseline investigator (`baseline-v0`):
 *   - Generates leads from `runBaselineV0Detectors` (strictly free data).
 *   - Requests top candidate entries greedily within `budget` via `oracle.request`.
 *   - Runs the real `readBundle` + `buildEvidence` parser on revealed documents only.
 *   - Proposes an accusation only when supporting evidence >= 1 and refuting evidence == 0 for that person.
 */
export const baselineV0Investigator: Investigator = {
  name: "baseline-v0",
  async run(free: FreeRecords, oracle: BenchmarkOracle, budget: number): Promise<InvestigatorResult> {
    const leads = runBaselineV0Detectors(free);
    const directory: Directory = {
      persons: free.staff.map((p) => ({ person_id: p.personId, name: p.name, title: p.title })),
      suppliers: free.suppliers.map((s) => ({ supplier_id: s.supplierId, name: s.name })),
    };

    // Flatten candidate transactions ordered by lead score (greedy, matching planner/index.ts).
    const queue: Array<{ txId: string; lead: CandidateLead }> = [];
    const seenProposal = new Set<string>();
    for (const lead of leads) {
      for (const txId of lead.candidateTxIds) {
        if (!seenProposal.has(txId)) {
          seenProposal.add(txId);
          queue.push({ txId, lead });
        }
      }
    }

    const allDocs: DocFacts[] = [];
    const traces: RequestTrace[] = [];
    const proposedTxIds: string[] = [];

    for (const { txId, lead } of queue) {
      if (oracle.unitsUsed() >= budget) break;
      proposedTxIds.push(txId);
      const res = oracle.request(txId, lead.reason, lead.leadId);
      if (!res.cached || res.docs.length === 0) {
        traces.push({
          txId,
          cached: res.cached,
          unitCharged: res.unitCharged,
          documentsRevealed: 0,
          evidenceItems: 0,
          supportingItems: 0,
          refutingItems: 0,
          graphEdges: 0,
        });
        continue;
      }
      const { docs } = await readBundle(res.docs, { doclingUrl: null, roots: [oracle.documentRoot] });
      allDocs.push(...docs);
      const single = buildEvidence(docs, { dataset: "practice", directory });
      traces.push({
        txId,
        cached: true,
        unitCharged: res.unitCharged,
        documentsRevealed: res.docs.length,
        evidenceItems: single.evidence.length,
        supportingItems: single.evidence.filter((e) => e.stance === "supports").length,
        refutingItems: single.evidence.filter((e) => e.stance === "refutes").length,
        graphEdges: single.edges.length,
      });
    }

    const built = buildEvidence(allDocs, { dataset: "practice", directory });
    const accusations = buildAccusationsFromEvidence(leads, built.evidence);

    return {
      investigatorName: "baseline-v0",
      proposedTxIds,
      accusations,
      evidence: built.evidence,
      edges: built.edges,
      traces,
    };
  },
};

const DECISIVE_INVARIANT_FIELDS = new Set([
  "change_history.forged_approval",
  "change_history.self_approval",
  "payee_setup.keyed_address",
  "account_holder.holder_address",
  "claim_form.line",
  "change_history.record_created",
  "change_history.bank_change",
  "change_history.release_hold",
  "bank_change_history.payroll_bank_change",
  "personnel.hr_actions_none",
  "registry.owner",
  "registry.officer",
]);

/** Converts documentary evidence + leads into accusations only when strong proof exists and nothing refutes. */
export function buildAccusationsFromEvidence(leads: CandidateLead[], evidence: EvidenceItem[]): ProposedAccusation[] {
  // Ghost-employee records created without HR authorization are instruments, not perpetrators.
  const ghostTargetIds = new Set<string>();
  for (const item of evidence) {
    if (item.field === "change_history.record_created" && item.stance === "supports") {
      const target = item.extracted_value?.match(/\b(p-\d{5})\b/)?.[1];
      if (target && target !== item.person_id) ghostTargetIds.add(target);
    }
  }

  const byPerson = new Map<string, EvidenceItem[]>();
  for (const item of evidence) {
    if (!item.person_id || !/^p-\d{5}$/.test(item.person_id) || ghostTargetIds.has(item.person_id)) continue;
    const list = byPerson.get(item.person_id);
    if (list) list.push(item);
    else byPerson.set(item.person_id, [item]);
  }
  const leadByPerson = new Map<string, CandidateLead>();
  for (const l of leads) if (!leadByPerson.has(l.personId)) leadByPerson.set(l.personId, l);

  const out: ProposedAccusation[] = [];
  for (const [personId, items] of byPerson) {
    const strongSupports = items.filter((i) => i.stance === "supports" && i.confidence >= 1);
    const refutes = items.filter((i) => i.stance === "refutes");
    if (strongSupports.length === 0 || refutes.length > 0) continue;
    const hasDecisive = strongSupports.some((i) => DECISIVE_INVARIANT_FIELDS.has(i.field));
    if (!hasDecisive && strongSupports.length < 2) continue;
    const txIds = [...new Set(strongSupports.map((i) => i.tx_id).filter((x): x is string => Boolean(x)))];
    const fallbackTxs = leadByPerson.get(personId)?.candidateTxIds ?? [];
    const citedTxs = txIds.length ? txIds : fallbackTxs.slice(0, 1);
    if (!citedTxs.length) continue;
    const docIds = [...new Set(strongSupports.map((i) => i.document_id).filter((x): x is string => Boolean(x)))];
    out.push({
      personId,
      txIds: citedTxs,
      documentIds: docIds,
      reason: strongSupports.map((s) => `${s.field}: ${s.compared_to?.value ?? s.quote}`).join("; "),
    });
  }
  return out;
}

export type { EvidenceItem, GraphEdge };
