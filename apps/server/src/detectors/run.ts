import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { type Dataset, EvidenceItem, Lead } from "@audit-clue/contracts";
import type { FreeRecords, LedgerLine } from "../benchmark/types.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { inside } from "../safe-path.ts";
import { computePairPMI, type WorkflowPair } from "../graph/analytics.ts";
import { chdbLog, loggedModel } from "../llm/log.ts";
import { llmModel, loadLlmConfig } from "../llm/model.ts";
import {
  createFixturePolicyModel,
  extractPolicyRules,
  type PolicySqlRow,
  runPolicyToSqlPipeline,
} from "../llm/policy_sql.ts";
import { runPeerAnomalyDetection } from "./anomaly.ts";
import { attributeLeads, type ReceivedDoc } from "./attribution.ts";
import { readControls } from "./controls.ts";
import { schemeFirstLeads } from "./scheme-first.ts";
import { runDetectors } from "./v0.ts";
import { type DetectorV1Switches, findingsToLeads, freeRecordsFromDb, runDetectorsV1OnFree } from "./v1.ts";

/** Which detector families run; every deterministic family defaults to on, policySql is opt-in (or AUDIT_CLUE_POLICY_SQL=1). */
export type DetectSwitches = {
  v0?: boolean;
  v1?: boolean | DetectorV1Switches;
  anomaly?: boolean;
  graphPmi?: boolean;
  policySql?: boolean | "live" | "fixture";
};

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Peer-conditioned anomaly rows (BH-FDR flagged) as leads: a weak, pattern-free signal that only adds weight. */
export function anomalyLeads(ds: Dataset, free: FreeRecords, limit = 8): Lead[] {
  const report = runPeerAnomalyDetection(free, { seed: 42, entityTypes: ["person"] });
  return report.flaggedRows
    .filter((r) => r.sampleTxIds.length && r.ensembleBhQ <= 0.15)
    .slice(0, limit)
    .map((r) => {
      const drivers = r.topDrivers
        .slice(0, 3)
        .map((d) => `${d.feature} z=${d.robustZ.toFixed(1)}`)
        .join(", ");
      const summary = `Unusual among ${r.peerGroupSize} ${r.peerGroup} peers (p=${r.ensembleP}, q=${r.ensembleBhQ}): ${drivers}`;
      // No pattern, only a distance from peers: enough to add weight to a lead, not to lead on its own.
      const weight = round3((1 - r.ensembleP) * 0.5);
      return Lead.parse({
        lead_id: `anom-${r.entityId}`,
        dataset: ds,
        person_id: r.entityId,
        pattern_id: "PX",
        hypothesis: summary,
        signals: [
          {
            detector_id: "peer_anomaly",
            pattern_id: "PX",
            summary,
            tx_ids: r.sampleTxIds.slice(0, 3),
            weight,
            base_rate: round3(Math.min(1, report.flaggedRows.length / Math.max(report.rows.length, 1))),
          },
        ],
        suspicion_score: weight,
        candidate_tx: r.sampleTxIds.slice(0, 2).map((tx_id) => ({ tx_id, reason: summary, expected_value: weight })),
      });
    });
}

/**
 * Graph PMI (#42): preparer-approver pairs who meet far more often on risky entries than on routine ones. It says
 * nothing about which scheme or who benefits, so it only corroborates: it raises a person who already has a pattern
 * signal of their own (capped weight in the noisy-OR) and never makes a lead on its own.
 */
export function pmiHits(ledger: LedgerLine[], risky: Set<string>) {
  const pairs: WorkflowPair[] = [];
  const seen = new Set<string>();
  for (const l of ledger) {
    if (seen.has(l.entryNumber)) continue;
    seen.add(l.entryNumber);
    if (l.preparerId && l.approverId && l.preparerId !== l.approverId)
      pairs.push({
        leftId: l.preparerId,
        rightId: l.approverId,
        highRisk: risky.has(l.entryNumber),
        txId: l.entryNumber,
      });
  }
  return computePairPMI(pairs, "preparer_approver", { minHighRiskCount: 2 }).filter((p) => p.pmi > 1.5);
}

/** Cap of the PMI weight in the noisy-OR (tuned on the default and hardened synthetic sets). */
export const PMI_MAX_WEIGHT = 0.3;
export const pmiWeight = (pmi: number) => round3(Math.min(PMI_MAX_WEIGHT, 0.1 + pmi * 0.04));

/** Who a lead is about: the suspect, or on a scheme-first lead the supplier / employee record it runs through. */
const aboutOf = (l: Lead) => l.person_id || `${l.subject?.kind ?? "subject"}:${l.subject?.id ?? l.lead_id}`;

/**
 * One lead per person (or scheme subject) and pattern from every source, each signal keeping its detector_id.
 * Scores combine as a noisy-OR over detectors, each detector counted once at its strongest finding (31 hits of one
 * rule are one piece of evidence, not 31). Candidate entries are ranked by expected value, raised when the same
 * entry is a candidate for several leads (one request can settle two cases); a person's anomaly lead folds into
 * their pattern lead when they have one.
 */
export function mergeLeads(leads: Lead[]): Lead[] {
  const orderedLeads = [...leads].sort(
    (a, b) => b.suspicion_score - a.suspicion_score || a.lead_id.localeCompare(b.lead_id),
  );
  const aboutOfTx = new Map<string, Set<string>>();
  for (const l of orderedLeads)
    for (const c of l.candidate_tx) aboutOfTx.set(c.tx_id, (aboutOfTx.get(c.tx_id) ?? new Set()).add(aboutOf(l)));
  // A person's highest-scoring patterned lead absorbs their anomaly lead.
  const patternOf = new Map<string, string>();
  for (const l of orderedLeads)
    if (l.pattern_id !== "PX" && !patternOf.has(aboutOf(l))) patternOf.set(aboutOf(l), l.pattern_id);
  const groups = new Map<string, Lead[]>();
  for (const l of orderedLeads) {
    const key = `${aboutOf(l)}|${l.pattern_id === "PX" ? (patternOf.get(aboutOf(l)) ?? "PX") : l.pattern_id}`;
    const arr = groups.get(key);
    if (arr) arr.push(l);
    else groups.set(key, [l]);
  }
  return [...groups.values()]
    .map((group) => {
      const ranked = [...group].sort(
        (a, b) => b.suspicion_score - a.suspicion_score || a.lead_id.localeCompare(b.lead_id),
      );
      const main = ranked.find((l) => l.pattern_id !== "PX") ?? ranked[0]!;
      const best = new Map<string, Lead["candidate_tx"][number]>();
      for (const c of ranked.flatMap((l) => l.candidate_tx)) {
        const shared = (aboutOfTx.get(c.tx_id)?.size ?? 1) - 1;
        const ev = round3(Math.min(1, c.expected_value * (1 + 0.25 * shared)));
        const reason = shared
          ? `${c.reason} (also a candidate for ${shared} other lead${shared > 1 ? "s" : ""})`
          : c.reason;
        const prev = best.get(c.tx_id);
        const namesActor = c.names_actor || !!prev?.names_actor;
        if ((prev?.expected_value ?? -1) < ev || namesActor !== !!prev?.names_actor)
          best.set(c.tx_id, {
            tx_id: c.tx_id,
            reason,
            expected_value: Math.max(ev, prev?.expected_value ?? 0),
            names_actor: namesActor,
          });
      }
      const byDetector = new Map<string, number>();
      for (const l of ranked) {
        const d = l.signals[0]?.detector_id ?? l.lead_id;
        byDetector.set(d, Math.max(byDetector.get(d) ?? 0, l.suspicion_score));
      }
      const neighbours = new Map(ranked.flatMap((l) => l.neighbours).map((n) => [n.person_id, n]));
      return Lead.parse({
        ...main,
        hypothesis: [...new Set(ranked.map((l) => l.hypothesis))].join(" · "),
        signals: ranked.flatMap((l) => l.signals),
        suspicion_score: round3(1 - [...byDetector.values()].reduce((p, s) => p * (1 - s), 1)),
        // Entries whose documents name who acted come first, then by expected value, then deterministically by tx_id.
        candidate_tx: [...best.values()]
          .sort(
            (a, b) =>
              Number(b.names_actor) - Number(a.names_actor) ||
              b.expected_value - a.expected_value ||
              a.tx_id.localeCompare(b.tx_id),
          )
          .slice(0, 3),
        neighbours: [...neighbours.values()].sort((a, b) => a.person_id.localeCompare(b.person_id)),
      });
    })
    .sort((a, b) => b.suspicion_score - a.suspicion_score || a.lead_id.localeCompare(b.lead_id));
}

/** Every detector on the free data: v0 controls, the 13 switchable v1 rules, peer anomaly, and bipartite PMI. */
export async function runAllDetectors(
  ds: Dataset,
  db: Db,
  recordsDir: string,
  switches: DetectSwitches = {},
): Promise<Lead[]> {
  const leads: Lead[] = switches.v0 === false ? [] : await runDetectors(ds, db, recordsDir);
  const controls = await readControls(recordsDir);
  const fyEnd = controls.closes[0]?.day;
  const policyMode =
    switches.policySql === "fixture" || switches.policySql === "live"
      ? switches.policySql
      : switches.policySql === true || Bun.env.AUDIT_CLUE_POLICY_SQL === "1"
        ? "live"
        : null;
  const needFree =
    switches.v1 !== false || switches.anomaly !== false || switches.graphPmi !== false || policyMode !== null;
  const free = needFree ? await freeRecordsFromDb(ds, db, fyEnd, recordsDir) : null;
  if (free && switches.v1 !== false) {
    const expenseLimit = controls.expense?.amount;
    const sub = typeof switches.v1 === "object" ? switches.v1 : undefined;
    leads.push(
      ...findingsToLeads(ds, runDetectorsV1OnFree(free, { switches: sub, expenseLimit, fiscalYearEnd: fyEnd })),
    );
  }
  if (free && policyMode && Object.keys(free.policies).length > 0) {
    const llmCfg = loadLlmConfig();
    if (policyMode === "fixture" || llmCfg.enabled) {
      try {
        const rules = extractPolicyRules(free.policies);
        const model =
          policyMode === "fixture"
            ? createFixturePolicyModel(rules)
            : loggedModel(
                llmModel(llmCfg),
                chdbLog(db),
                { dataset: ds, purpose: "hypothesis", lead_id: null },
                llmCfg.apiKey,
              );
        const titleByPerson = new Map(free.staff.map((p) => [p.personId, p.title]));
        const polRes = await runPolicyToSqlPipeline({
          policies: free.policies,
          model,
          modelName: llmCfg.modelReason,
          titleByPerson,
          executeSql: (sql) => db.rows<PolicySqlRow>(`${sql} SETTINGS readonly = 1, max_execution_time = 10`),
        });
        for (const acc of polRes.accepted) {
          const byPerson = new Map<string, string[]>();
          for (const row of acc.rows) {
            const list = byPerson.get(row.person_id) ?? [];
            if (!list.includes(row.tx_id)) list.push(row.tx_id);
            byPerson.set(row.person_id, list);
          }
          for (const [personId, txIds] of byPerson) {
            const score = round3(Math.max(0.1, 0.65 * (1 - acc.maxPeerPrevalence)));
            const summary = `Policy rule (${acc.spec.policy_path}): ${acc.spec.title}`;
            leads.push(
              Lead.parse({
                lead_id: `polsql-${acc.spec.proposal_id}-${personId}`,
                dataset: ds,
                person_id: personId,
                pattern_id: "PX",
                hypothesis: `${acc.spec.rationale} [quote: ${acc.spec.source_quote}]`,
                signals: [
                  {
                    detector_id: "policy_sql",
                    pattern_id: "PX",
                    summary,
                    tx_ids: txIds.slice(0, 3),
                    zip_paths: [acc.spec.policy_path],
                    weight: 0.65,
                    base_rate: round3(acc.maxPeerPrevalence),
                  },
                ],
                suspicion_score: score,
                candidate_tx: txIds.slice(0, 3).map((tx_id) => ({
                  tx_id,
                  reason: `${summary} (settle via ${acc.spec.settling_document})`,
                  expected_value: score,
                  names_actor: false,
                })),
              }),
            );
          }
        }
      } catch (err) {
        console.warn(`[detect] policy_sql skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  if (free && switches.anomaly !== false) leads.push(...anomalyLeads(ds, free));
  if (free && switches.graphPmi !== false && leads.length > 0) {
    // Corroborating only: a person with a pattern signal of their own gets the weight, nobody else.
    const primary = new Set(leads.filter((l) => l.person_id && l.pattern_id !== "PX").map((l) => l.person_id));
    const risky = new Set(leads.flatMap((l) => l.signals.flatMap((s) => s.tx_ids)));
    for (const hit of pmiHits(free.ledger, risky).filter((h) => primary.has(h.leftId))) {
      const score = pmiWeight(hit.pmi);
      const summary = `High-risk pair with ${hit.rightId}: PMI=${hit.pmi}, lift=${hit.lift}× (${hit.highRiskCount} risky vs ${hit.normalCount} normal)`;
      leads.push(
        Lead.parse({
          lead_id: `pmi-${hit.leftId}-${hit.rightId}`,
          dataset: ds,
          person_id: hit.leftId,
          pattern_id: "PX",
          hypothesis: summary,
          signals: [
            {
              detector_id: "graph_pmi",
              pattern_id: "PX",
              summary,
              tx_ids: hit.sampleTxIds.slice(0, 3),
              weight: score,
              base_rate: 0.05,
            },
          ],
          suspicion_score: score,
          candidate_tx: hit.sampleTxIds.slice(0, 2).map((tx_id) => ({
            tx_id,
            reason: `Check correspondence and approvals between ${hit.leftId} and ${hit.rightId} on this entry.`,
            expected_value: score,
            names_actor: false,
          })),
        }),
      );
    }
  }
  return mergeLeads(free ? schemeFirstLeads(leads, free) : leads);
}

/** Publish only complete lead files. Startup preserves any existing review state; the CLI can explicitly refresh. */
export async function ensureDetectorLeads(cfg: Config, db: Db, refresh = false, switches: DetectSwitches = {}) {
  // Fixed file names inside the dataset's state folder only (path guard, #24).
  const path = inside(cfg.stateDir, "leads.json");
  if (!refresh && existsSync(path)) return;
  // Free data finds the schemes; documents already received name who acted, so a rescan keeps those names.
  const leads = attributeLeads(
    await runAllDetectors(cfg.dataset, db, join(cfg.dataDir, "records"), switches),
    storedEvidence(cfg),
    receivedDocs(cfg),
  );
  mkdirSync(cfg.stateDir, { recursive: true });
  const temp = inside(cfg.stateDir, `leads.json.${randomUUID()}`);
  try {
    writeFileSync(temp, JSON.stringify(leads, null, 2) + "\n");
    if (refresh) renameSync(temp, path);
    else linkSync(temp, path);
  } catch (error) {
    if (refresh || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    rmSync(temp, { force: true });
  }
  return leads;
}

/** Evidence the reader already wrote (state/{dataset}/evidence.jsonl); unreadable lines are skipped. */
export function storedEvidence(cfg: Config): EvidenceItem[] {
  const path = inside(cfg.stateDir, "evidence.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const r = line.trim() ? EvidenceItem.safeParse(JSON.parse(line)) : null;
        return r?.success ? [r.data] : [];
      } catch {
        return [];
      }
    });
}

/** Received documents and the entries they were requested for, from the PBC cache (cache/{dataset}/pbc). */
export function receivedDocs(cfg: Config): ReceivedDoc[] {
  const dir = join(cfg.cacheDir, "pbc");
  if (!existsSync(dir)) return [];
  const txOf = new Map<string, Set<string>>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    try {
      const res = JSON.parse(readFileSync(inside(dir, f), "utf8")) as {
        documents?: { document_id: string }[];
        _requested_ids?: string[];
      };
      for (const d of res.documents ?? []) {
        let set = txOf.get(d.document_id);
        if (!set) {
          set = new Set<string>();
          txOf.set(d.document_id, set);
        }
        for (const tx of res._requested_ids ?? []) set.add(tx);
      }
    } catch {
      continue;
    }
  }
  return [...txOf].map(([document_id, txs]) => ({ document_id, tx_ids: [...txs], text: "" }));
}

/**
 * After the evidence reader: scheme-first leads in leads.json get the person their received documents name
 * (detectors/attribution.ts). Leads that already have a person, and every review status, stay as they are.
 */
export function attributeDetectorLeads(cfg: Config, evidence: EvidenceItem[], docs: ReceivedDoc[]): number {
  const path = inside(cfg.stateDir, "leads.json");
  if (!existsSync(path)) return 0;
  const leads = Lead.array().parse(JSON.parse(readFileSync(path, "utf8")));
  const next = attributeLeads(leads, evidence, docs);
  const before = new Map(leads.map((l) => [l.lead_id, l.person_id]));
  const named = next.filter((l) => l.person_id && !before.get(l.lead_id)).length;
  if (!named) return 0;
  const temp = inside(cfg.stateDir, `leads.json.${randomUUID()}`);
  writeFileSync(temp, JSON.stringify(next, null, 2) + "\n");
  renameSync(temp, path);
  return named;
}
