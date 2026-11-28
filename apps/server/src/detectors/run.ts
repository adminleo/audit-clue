import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { type Dataset, type EvidenceItem, Lead } from "@audit-clue/contracts";
import type { FreeRecords } from "../benchmark/types.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { inside } from "../safe-path.ts";
import { runPeerAnomalyDetection } from "./anomaly.ts";
import { attributeLeads, type ReceivedDoc } from "./attribution.ts";
import { readControls } from "./controls.ts";
import { schemeFirstLeads } from "./scheme-first.ts";
import { runDetectors } from "./v0.ts";
import { type DetectorV1Switches, findingsToLeads, freeRecordsFromDb, runDetectorsV1OnFree } from "./v1.ts";

/** Which detector families run; every family and every v1 rule defaults to on. */
export type DetectSwitches = { v0?: boolean; v1?: boolean | DetectorV1Switches; anomaly?: boolean };

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Peer-conditioned anomaly rows (BH-FDR flagged) as leads: a weak, pattern-free signal that only adds weight. */
export function anomalyLeads(ds: Dataset, free: FreeRecords, limit = 8): Lead[] {
  const report = runPeerAnomalyDetection(free, { seed: 42, entityTypes: ["person"] });
  return report.flaggedRows
    .filter((r) => r.sampleTxIds.length)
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
  const aboutOfTx = new Map<string, Set<string>>();
  for (const l of leads)
    for (const c of l.candidate_tx) aboutOfTx.set(c.tx_id, (aboutOfTx.get(c.tx_id) ?? new Set()).add(aboutOf(l)));
  // A person's first patterned lead absorbs their anomaly lead.
  const patternOf = new Map<string, string>();
  for (const l of leads)
    if (l.pattern_id !== "PX" && !patternOf.has(aboutOf(l))) patternOf.set(aboutOf(l), l.pattern_id);
  const groups = new Map<string, Lead[]>();
  for (const l of leads) {
    const key = `${aboutOf(l)}|${l.pattern_id === "PX" ? (patternOf.get(aboutOf(l)) ?? "PX") : l.pattern_id}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  return [...groups.values()]
    .map((group) => {
      const ranked = [...group].sort((a, b) => b.suspicion_score - a.suspicion_score);
      const main = ranked.find((l) => l.pattern_id !== "PX") ?? ranked[0]!;
      const best = new Map<string, Lead["candidate_tx"][number]>();
      for (const c of group.flatMap((l) => l.candidate_tx)) {
        const shared = (aboutOfTx.get(c.tx_id)?.size ?? 1) - 1;
        const ev = round3(Math.min(1, c.expected_value * (1 + 0.25 * shared)));
        const reason = shared
          ? `${c.reason} (also a candidate for ${shared} other lead${shared > 1 ? "s" : ""})`
          : c.reason;
        if ((best.get(c.tx_id)?.expected_value ?? -1) < ev)
          best.set(c.tx_id, { tx_id: c.tx_id, reason, expected_value: ev });
      }
      const byDetector = new Map<string, number>();
      for (const l of group) {
        const d = l.signals[0]?.detector_id ?? l.lead_id;
        byDetector.set(d, Math.max(byDetector.get(d) ?? 0, l.suspicion_score));
      }
      const neighbours = new Map(group.flatMap((l) => l.neighbours).map((n) => [n.person_id, n]));
      return Lead.parse({
        ...main,
        hypothesis: [...new Set(ranked.map((l) => l.hypothesis))].join(" · "),
        signals: group.flatMap((l) => l.signals),
        suspicion_score: round3(1 - [...byDetector.values()].reduce((p, s) => p * (1 - s), 1)),
        candidate_tx: [...best.values()].sort((a, b) => b.expected_value - a.expected_value).slice(0, 3),
        neighbours: [...neighbours.values()],
      });
    })
    .sort((a, b) => b.suspicion_score - a.suspicion_score);
}

/** Every detector on the free data: v0 controls, the 13 switchable v1 rules and the peer anomaly model. */
export async function runAllDetectors(
  ds: Dataset,
  db: Db,
  recordsDir: string,
  switches: DetectSwitches = {},
): Promise<Lead[]> {
  const leads: Lead[] = switches.v0 === false ? [] : await runDetectors(ds, db, recordsDir);
  const free = switches.v1 === false && switches.anomaly === false ? null : await freeRecordsFromDb(ds, db);
  if (free && switches.v1 !== false) {
    const expenseLimit = (await readControls(recordsDir)).expense?.amount;
    const sub = typeof switches.v1 === "object" ? switches.v1 : undefined;
    leads.push(...findingsToLeads(ds, runDetectorsV1OnFree(free, { switches: sub, expenseLimit })));
  }
  if (free && switches.anomaly !== false) leads.push(...anomalyLeads(ds, free));
  return mergeLeads(free ? schemeFirstLeads(leads, free) : leads);
}

/** Publish only complete lead files. Startup preserves any existing review state; the CLI can explicitly refresh. */
export async function ensureDetectorLeads(cfg: Config, db: Db, refresh = false, switches: DetectSwitches = {}) {
  // Fixed file names inside the dataset's state folder only (path guard, #24).
  const path = inside(cfg.stateDir, "leads.json");
  if (!refresh && existsSync(path)) return;
  const leads = await runAllDetectors(cfg.dataset, db, join(cfg.dataDir, "records"), switches);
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

/**
 * After the evidence reader: scheme-first leads in leads.json get the person their received documents name
 * (detectors/attribution.ts). Leads that already have a person, and every review status, stay as they are.
 */
export function attributeDetectorLeads(cfg: Config, evidence: EvidenceItem[], docs: ReceivedDoc[]): number {
  const path = inside(cfg.stateDir, "leads.json");
  if (!existsSync(path)) return 0;
  const leads = Lead.array().parse(JSON.parse(readFileSync(path, "utf8")));
  const next = attributeLeads(leads, evidence, docs);
  const named = next.filter((l, i) => l.person_id && !leads[i]!.person_id).length;
  if (!named) return 0;
  const temp = inside(cfg.stateDir, `leads.json.${randomUUID()}`);
  writeFileSync(temp, JSON.stringify(next, null, 2) + "\n");
  renameSync(temp, path);
  return named;
}
