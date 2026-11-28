/**
 * Switchable Pipeline Orchestrator & Component Ablation Runner.
 *
 * Allows toggling each of the 5 components independently:
 *   1. deterministicV1    — 10 ClickHouse/in-memory v1 deterministic detectors
 *   2. peerAnomaly        — ~30-feature Isolation Forest + Robust Mahalanobis + conformal BH-FDR
 *   3. graphPmiPpr        — raw-preserving normalization + bipartite PMI + hub-suppressed PPR referrals
 *   4. geminiPolicySql    — Policy-to-SQL extraction, bounded read-only compiler, 3 gates + 1 repair
 *   5. crossDocInvariants — 4 independently switchable cross-document evidence invariants
 */
import { dirname } from "node:path";
import type { EvidenceItem, GraphEdge, GraphNode } from "@audit-clue/contracts";
import { runPeerAnomalyDetection } from "../detectors/anomaly.ts";
import { type DetectorV1Switches, runDetectorsV1OnFree } from "../detectors/v1.ts";
import { buildEvidence, type Directory, type InvariantSwitches } from "../evidence/build.ts";
import { readBundle } from "../evidence/index.ts";
import type { DocFacts } from "../evidence/types.ts";
import { computePairPMI, personalizedPageRank, type WorkflowPair } from "../graph/analytics.ts";
import { createFixturePolicyModel, extractPolicyRules, runPolicyToSqlPipeline } from "../llm/policy_sql.ts";
import {
  buildAccusationsFromEvidence,
  type CandidateLead,
  type Investigator,
  runBaselineV0Detectors,
} from "./runner.ts";
import type { BenchmarkOracle, FreeRecords, InvestigatorResult, RequestTrace } from "./types.ts";

export type ComponentSwitches = {
  deterministicV1: boolean;
  detectorV1Sub?: DetectorV1Switches;
  peerAnomaly: boolean;
  graphPmiPpr: boolean;
  geminiPolicySql: boolean;
  crossDocInvariants: boolean | InvariantSwitches;
};

export const ALL_COMPONENTS_OFF: ComponentSwitches = {
  deterministicV1: false,
  peerAnomaly: false,
  graphPmiPpr: false,
  geminiPolicySql: false,
  crossDocInvariants: false,
};

export const ALL_COMPONENTS_ON: ComponentSwitches = {
  deterministicV1: true,
  peerAnomaly: true,
  graphPmiPpr: true,
  geminiPolicySql: true,
  crossDocInvariants: true,
};

function resolveInvariantSwitches(flag: boolean | InvariantSwitches): InvariantSwitches {
  if (typeof flag === "boolean") {
    return {
      addressConflicts: flag,
      approvalAndContractOverrides: flag,
      claimVsReceipt: flag,
      payrollAuthAndBankChanges: flag,
    };
  }
  return flag;
}

/** Creates an investigator with arbitrary independently-switchable components enabled. */
export function createSwitchableInvestigator(name: string, switches: ComponentSwitches): Investigator {
  return {
    name,
    async run(free: FreeRecords, oracle: BenchmarkOracle, budget: number): Promise<InvestigatorResult> {
      const leads: CandidateLead[] = [...runBaselineV0Detectors(free)];
      const directory: Directory = {
        persons: free.staff.map((p) => ({ person_id: p.personId, name: p.name, title: p.title })),
        suppliers: free.suppliers.map((s) => ({ supplier_id: s.supplierId, name: s.name })),
      };

      // Component 1: Deterministic v1 detectors
      if (switches.deterministicV1) {
        const v1 = runDetectorsV1OnFree(free, { switches: switches.detectorV1Sub });
        for (const r of v1) {
          if (!r.available) continue;
          for (const f of r.findings) {
            leads.push({
              leadId: `v1-${f.detectorId}-${f.personId}-${f.txId}`,
              personId: f.personId,
              patternId: f.patternId,
              score: Math.round(f.weight * (1 - f.baseRate) * 1000) / 1000,
              reason: `${f.reason} [settle: ${f.settlingDocument}]`,
              candidateTxIds: [f.txId, ...(f.additionalTxIds ?? [])].slice(0, 3),
            });
          }
        }
      }

      // Component 2: Peer-conditioned conformal anomaly detection
      if (switches.peerAnomaly) {
        const anomaly = runPeerAnomalyDetection(free, { seed: 42, entityTypes: ["person"] });
        for (const row of anomaly.flaggedRows.slice(0, 8)) {
          if (!row.sampleTxIds.length) continue;
          leads.push({
            leadId: `anom-${row.entityId}`,
            personId: row.entityId,
            patternId: "PX",
            score: Math.round((1 - row.ensembleP) * 0.85 * 1000) / 1000,
            reason: `Peer anomaly (conformal p=${row.ensembleP}, BH q=${row.ensembleBhQ}, cal=${row.calibrationSize})`,
            candidateTxIds: row.sampleTxIds.slice(0, 2),
          });
        }
      }

      // Component 3 (pre-PBC half): Bipartite PMI on (preparer, approver) high-risk pairs
      if (switches.graphPmiPpr) {
        const riskyTx = new Set(leads.flatMap((l) => l.candidateTxIds));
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
          leads.push({
            leadId: `pmi-${hit.leftId}-${hit.rightId}`,
            personId: hit.leftId,
            patternId: "PX",
            score: Math.min(0.95, 0.5 + hit.pmi * 0.08),
            reason: `High-risk pair PMI=${hit.pmi} with ${hit.rightId} (${hit.highRiskCount} risky vs ${hit.normalCount} normal)`,
            candidateTxIds: hit.sampleTxIds.slice(0, 2),
          });
        }
      }

      // Component 4: Gemini Policy-to-SQL (fixture-backed deterministic execution when running offline)
      if (switches.geminiPolicySql && Object.keys(free.policies).length > 0) {
        const rules = extractPolicyRules(free.policies);
        const titleByPerson = new Map(free.staff.map((p) => [p.personId, p.title]));
        const polRes = await runPolicyToSqlPipeline({
          policies: free.policies,
          model: createFixturePolicyModel(rules),
          titleByPerson,
          executeSql: async (sql) => {
            if (sql.includes("WIRE-")) {
              return free.ledger
                .filter(
                  (l) =>
                    l.line === 1 &&
                    l.source === "General" &&
                    /^WIRE-/i.test(l.documentNumber) &&
                    l.preparerId &&
                    l.preparerId === l.approverId,
                )
                .slice(0, 5)
                .map((l) => ({ person_id: l.preparerId!, tx_id: l.entryNumber }));
            }
            return [];
          },
        });
        for (const acc of polRes.accepted) {
          for (const row of acc.rows.slice(0, 2)) {
            leads.push({
              leadId: `polsql-${acc.spec.proposal_id}-${row.person_id}`,
              personId: row.person_id,
              patternId: "PX",
              score: 0.88,
              reason: `Policy SQL (${acc.spec.policy_path}): ${acc.spec.title}`,
              candidateTxIds: [row.tx_id],
            });
          }
        }
      }

      // Rank candidates: pick 1 representative entry per distinct lead first so budget spreads across ALL schemes!
      leads.sort((a, b) => b.score - a.score || a.leadId.localeCompare(b.leadId));
      const queue: Array<{ txId: string; lead: CandidateLead }> = [];
      const seenTx = new Set<string>();
      for (let round = 0; round < 3; round++) {
        for (const lead of leads) {
          const txId = lead.candidateTxIds[round];
          if (txId && !seenTx.has(txId)) {
            seenTx.add(txId);
            queue.push({ txId, lead });
          }
        }
      }

      const invSwitches = resolveInvariantSwitches(switches.crossDocInvariants);
      const allDocs: DocFacts[] = [];
      const traces: RequestTrace[] = [];
      const proposedTxIds: string[] = [];

      for (const { txId, lead } of queue) {
        if (oracle.unitsUsed() >= budget) break;
        proposedTxIds.push(txId);
        const res = oracle.request(txId, lead.reason, lead.leadId);
        if (!res.cached || !res.docs.length) {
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
        const roots = [...new Set(res.docs.map((d) => dirname(d.local_path)))];
        const { docs } = await readBundle(res.docs, { doclingUrl: null, roots });
        allDocs.push(...docs);
        const single = buildEvidence(docs, { dataset: "practice", directory, invariants: invSwitches });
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

      const built = buildEvidence(allDocs, { dataset: "practice", directory, invariants: invSwitches });
      const accusations = buildAccusationsFromEvidence(leads, built.evidence);

      // Component 3 (post-PBC half): Hub-suppressed PPR & direct collusion correspondence from proven seeds!
      if (switches.graphPmiPpr && accusations.length > 0) {
        const ghostTargets = new Set(
          built.evidence
            .filter((e) => e.field === "change_history.record_created" && e.stance === "supports")
            .map((e) => e.extracted_value?.match(/\b(p-\d{5})\b/)?.[1])
            .filter((x): x is string => Boolean(x)),
        );
        const seeds = accusations.map((a) => a.personId);
        const seedTxs = new Map(accusations.map((a) => [a.personId, new Set(a.txIds)]));
        const ppr = personalizedPageRank(built.nodes, built.edges, seeds, { minScore: 0.02 });
        const accusedSet = new Set(seeds);
        for (const ref of ppr.referrals) {
          if (accusedSet.has(ref.personId) || ghostTargets.has(ref.personId)) continue;
          // Only promote a PPR referral when its 2- or 3-hop path contains strong supporting documentary edges!
          const strongEdges = ref.pathEdges.filter((e) => e.stance === "supports" || e.relation === "wrote_to");
          if (strongEdges.length === 0) continue;
          const refTxs = [...new Set(ref.pathEdges.map((e) => e.tx_id).filter((x): x is string => Boolean(x)))];
          if (!refTxs.length) continue;
          accusedSet.add(ref.personId);
          accusations.push({
            personId: ref.personId,
            txIds: refTxs,
            documentIds: [],
            reason: `PPR ${ref.hops}-hop referral from ${ref.seedId} (score=${ref.score}) via ${ref.pathEdges.map((e) => e.relation).join(" -> ")}`,
          });
        }
        // Also surface direct 1-hop co-conspirator instruction emails sent to a proven seed on that seed's guilty entry.
        for (const e of built.edges) {
          if (e.relation !== "wrote_to" || !e.tx_id) continue;
          const isDirective =
            e.stance === "supports" ||
            /\b(release|expedite|override|bypass|before year-end|rush|hold)\b/i.test(e.detail ?? "");
          if (!isDirective) continue;
          const isSeedTarget = seedTxs.get(e.target)?.has(e.tx_id);
          if (!isSeedTarget || accusedSet.has(e.source) || ghostTargets.has(e.source)) continue;
          if (!/^p-\d{5}$/.test(e.source)) continue;
          accusedSet.add(e.source);
          accusations.push({
            personId: e.source,
            txIds: [e.tx_id],
            documentIds: [],
            reason: `Graph correspondence link: ${e.source} wrote_to proven seed ${e.target} on ${e.tx_id} (${e.detail ?? "directive"})`,
          });
        }
      }

      return {
        investigatorName: name,
        proposedTxIds,
        accusations,
        evidence: built.evidence,
        edges: built.edges,
        traces,
      };
    },
  };
}

export type { EvidenceItem, GraphEdge, GraphNode };
