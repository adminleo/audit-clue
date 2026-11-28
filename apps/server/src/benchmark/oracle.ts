/**
 * Information-hiding Oracles (Synthetic & Practice-cache) and sealed Evaluators.
 *
 * - `HiddenOracle` holds synthetic supporting documents in a private `#vault` field and writes a document
 *   to the run's revealed directory ONLY when `request(txId, reason)` is called (1 simulated unit per entry).
 * - `PracticeCacheOracle` replays an existing Practice PBC cache without making network calls, reporting exact
 *   cache hits vs. uncached proposals so cache coverage is measured honestly.
 * - `evaluateSynthetic` and `evaluatePracticeReplay` keep ground-truth labels strictly on the evaluator side.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { DocRef } from "../evidence/types.ts";
import { assertSafeId, confinedPath, UnsafePathError } from "../safe-path.ts";
import type {
  AnswerKey,
  BenchmarkOracle,
  CompanyProfile,
  HiddenDocument,
  InvestigatorResult,
  OracleRequestRecord,
  OracleRequestResult,
  PracticeReplayReport,
  SyntheticEvalReport,
  VerifiedLabels,
} from "./types.ts";

const safeFile = (name: string) => basename(name).replace(/[^A-Za-z0-9._-]/g, "_");

/** Synthetic oracle: supporting docs remain inaccessible in `#vault` until `request(txId)` is called. */
export class HiddenOracle implements BenchmarkOracle {
  readonly #vault: Map<string, HiddenDocument[]>;
  readonly #revealDir: string;
  readonly #revealed = new Map<string, DocRef[]>();
  readonly #log: OracleRequestRecord[] = [];
  #units = 0;

  constructor(vault: Map<string, HiddenDocument[]>) {
    this.#vault = new Map(vault);
    this.#revealDir = mkdtempSync(join(tmpdir(), "audit-clue-bench-"));
  }

  get documentRoot(): string {
    return this.#revealDir;
  }

  request(txId: string, reason: string, leadId: string | null = null): OracleRequestResult {
    const existing = this.#revealed.get(txId);
    if (existing) {
      this.#log.push({ txId, reason, cached: true, unitCharged: false, documentCount: existing.length });
      return { txId, cached: true, unitCharged: false, docs: existing };
    }
    const hidden = this.#vault.get(txId);
    if (!hidden || hidden.length === 0) {
      this.#log.push({ txId, reason, cached: false, unitCharged: false, documentCount: 0 });
      return { txId, cached: false, unitCharged: false, docs: [] };
    }
    this.#units += 1;
    const txDir = join(this.#revealDir, safeFile(txId));
    mkdirSync(txDir, { recursive: true });
    const docs: DocRef[] = hidden.map((d) => {
      const localPath = join(txDir, `${safeFile(d.documentId)}__${safeFile(d.filename)}`);
      writeFileSync(localPath, d.content, "utf8");
      return {
        source: "pbc",
        document_id: d.documentId,
        zip_path: null,
        filename: d.filename,
        content_type: d.contentType,
        local_path: localPath,
        tx_ids: [txId],
        lead_id: leadId,
      };
    });
    this.#revealed.set(txId, docs);
    this.#log.push({ txId, reason, cached: true, unitCharged: true, documentCount: docs.length });
    return { txId, cached: true, unitCharged: true, docs };
  }

  unitsUsed(): number {
    return this.#units;
  }

  requestedTxIds(): string[] {
    return [...this.#revealed.keys()];
  }

  history(): OracleRequestRecord[] {
    return [...this.#log];
  }

  /** Number of entries that have hidden supporting bundles (for test assertions only). */
  hiddenEntryCount(): number {
    return this.#vault.size;
  }

  cleanup(): void {
    rmSync(this.#revealDir, { recursive: true, force: true });
  }
}

type CachedPbcDoc = {
  document_id: string;
  filename: string;
  content_type?: string;
};

type CachedPbcPayload = {
  documents?: CachedPbcDoc[];
};

/**
 * Practice cache replay oracle. Supports BOTH:
 *   - `analysis/pbc_cache/` layout (`tx/<txId>.json` + `docs/<docId>__<filename>`)
 *   - `PbcClient` layout (`pbc/<txId>.json` + `docs/<docId>/<filename>` or `docs/<docId>__<filename>`)
 * Never performs network requests and never spends live units.
 */
export class PracticeCacheOracle implements BenchmarkOracle {
  readonly documentRoot: string;
  readonly #txIndex: Map<string, DocRef[]>;
  readonly #requested = new Set<string>();
  readonly #log: OracleRequestRecord[] = [];
  #units = 0;

  constructor(cacheDir: string) {
    const root = resolve(cacheDir);
    const txDir = confinedPath([root], join(root, existsSync(join(root, "tx")) ? "tx" : "pbc"));
    const docsDir = confinedPath([root], join(root, "docs"));
    this.documentRoot = docsDir;
    this.#txIndex = new Map();

    if (!existsSync(txDir)) return;
    for (const file of readdirSync(txDir)) {
      if (!file.endsWith(".json")) continue;
      const txId = file.replace(/\.json$/, "");
      let payload: CachedPbcPayload;
      try {
        payload = JSON.parse(readFileSync(confinedPath([txDir], join(txDir, file)), "utf8")) as CachedPbcPayload;
      } catch {
        continue;
      }
      const docs: DocRef[] = [];
      for (const d of Array.isArray(payload?.documents) ? payload.documents : []) {
        if (typeof d?.document_id !== "string" || typeof d.filename !== "string") continue;
        let found: string | undefined;
        try {
          const id = assertSafeId(d.document_id, "document id");
          const safe = safeFile(d.filename);
          const names = /[\\/]/.test(d.filename) ? [safe] : [safe, d.filename];
          const candidates = [
            ...names.map((name) => join(docsDir, `${id}__${name}`)),
            ...names.map((name) => join(docsDir, id, name)),
          ];
          found = candidates.map((path) => confinedPath([docsDir], path)).find((path) => existsSync(path));
        } catch (error) {
          if (!(error instanceof UnsafePathError)) throw error;
          continue;
        }
        if (!found) continue;
        docs.push({
          source: "pbc",
          document_id: d.document_id,
          zip_path: null,
          filename: d.filename,
          content_type: d.content_type ?? "",
          local_path: found,
          tx_ids: [txId],
          lead_id: null,
        });
      }
      this.#txIndex.set(txId, docs);
    }
  }

  hasCached(txId: string): boolean {
    return this.#txIndex.has(txId);
  }

  cachedTxCount(): number {
    return this.#txIndex.size;
  }

  request(txId: string, reason: string, leadId: string | null = null): OracleRequestResult {
    const docs = this.#txIndex.get(txId);
    if (!docs) {
      this.#log.push({ txId, reason, cached: false, unitCharged: false, documentCount: 0 });
      return { txId, cached: false, unitCharged: false, docs: [] };
    }
    const already = this.#requested.has(txId);
    if (!already) {
      this.#requested.add(txId);
      this.#units += 1;
    }
    const bound = docs.map((d) => ({ ...d, lead_id: leadId }));
    this.#log.push({ txId, reason, cached: true, unitCharged: !already, documentCount: bound.length });
    return { txId, cached: true, unitCharged: !already, docs: bound };
  }

  unitsUsed(): number {
    return this.#units;
  }

  requestedTxIds(): string[] {
    return [...this.#requested];
  }

  history(): OracleRequestRecord[] {
    return [...this.#log];
  }
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Evaluates a benchmark run against the sealed synthetic AnswerKey. */
export function evaluateSynthetic(
  profile: CompanyProfile,
  answerKey: AnswerKey,
  result: InvestigatorResult,
  oracle: BenchmarkOracle,
): SyntheticEvalReport {
  const guiltyTxByPerson = new Map<string, Set<string>>();
  const soloCulprits = new Set<string>();
  const collusionCulprits = new Set<string>();

  for (const s of answerKey.schemes) {
    for (const pid of s.culpritIds) {
      if (s.kind === "solo") soloCulprits.add(pid);
      else collusionCulprits.add(pid);
      const set = guiltyTxByPerson.get(pid) ?? new Set<string>();
      for (const tx of s.guiltyTxIds) set.add(tx);
      guiltyTxByPerson.set(pid, set);
    }
  }
  const allCulprits = new Set([...soloCulprits, ...collusionCulprits]);

  const decoyKindByPerson = new Map<string, string>();
  const decoyTxSet = new Set<string>();
  for (const d of answerKey.decoys) {
    for (const pid of d.personIds) decoyKindByPerson.set(pid, d.kind);
    for (const tx of d.txIds) decoyTxSet.add(tx);
  }

  const foundCulprits = new Set<string>();
  const wrongAccused = new Set<string>();
  const decoyByKind: Record<string, number> = {};
  let decoyAccusations = 0;
  let totalCitedEntries = 0;
  let totalMatchedEntries = 0;

  for (const acc of result.accusations) {
    const expectedTxs = guiltyTxByPerson.get(acc.personId);
    const uniqueCited = [...new Set(acc.txIds)];
    totalCitedEntries += uniqueCited.length;
    if (expectedTxs) {
      const matched = uniqueCited.filter((t) => expectedTxs.has(t)).length;
      totalMatchedEntries += matched;
      if (matched >= 1) foundCulprits.add(acc.personId);
      else wrongAccused.add(acc.personId);
    } else {
      wrongAccused.add(acc.personId);
      const dk = decoyKindByPerson.get(acc.personId);
      if (dk) {
        decoyAccusations += 1;
        decoyByKind[dk] = (decoyByKind[dk] ?? 0) + 1;
      }
    }
  }

  const soloFound = [...foundCulprits].filter((p) => soloCulprits.has(p)).length;
  const collusionFound = [...foundCulprits].filter((p) => collusionCulprits.has(p)).length;
  const totalAccused = foundCulprits.size + wrongAccused.size;
  const recall = allCulprits.size ? foundCulprits.size / allCulprits.size : 0;
  const precision = totalAccused ? foundCulprits.size / totalAccused : 1;
  const f1 = recall + precision > 0 ? (2 * recall * precision) / (recall + precision) : 0;

  const unitsUsed = oracle.unitsUsed();
  const decoyUnitsSpent = oracle.requestedTxIds().filter((tx) => decoyTxSet.has(tx)).length;
  const chargedTraces = result.traces.filter((t) => t.unitCharged);
  const denom = Math.max(chargedTraces.length, 1);
  const sumEvidence = chargedTraces.reduce((s, t) => s + t.evidenceItems, 0);
  const sumSupport = chargedTraces.reduce((s, t) => s + t.supportingItems, 0);
  const sumRefute = chargedTraces.reduce((s, t) => s + t.refutingItems, 0);

  return {
    companyName: profile.companyName,
    seed: profile.seed,
    fiscalYearEnd: profile.fiscalYearEnd,
    expenseSecondApproval: profile.expenseSecondApproval,
    goodsThreeWayLimit: profile.goodsThreeWayLimit,
    investigatorName: result.investigatorName,
    unitsUsed,
    totalCulprits: allCulprits.size,
    soloCulpritsTotal: soloCulprits.size,
    collusionCulpritsTotal: collusionCulprits.size,
    culpritsFound: foundCulprits.size,
    soloCulpritsFound: soloFound,
    collusionCulpritsFound: collusionFound,
    falseAccusations: wrongAccused.size,
    culpritRecall: r3(recall),
    soloRecall: r3(soloCulprits.size ? soloFound / soloCulprits.size : 0),
    collusionRecall: r3(collusionCulprits.size ? collusionFound / collusionCulprits.size : 0),
    culpritPrecision: r3(precision),
    culpritF1: r3(f1),
    entryPrecision: r3(totalCitedEntries ? totalMatchedEntries / totalCitedEntries : 1),
    decoyAccusations,
    decoyAccusationsByKind: decoyByKind,
    decoyUnitsSpent,
    unitsPerProvenCulprit: foundCulprits.size ? r3(unitsUsed / foundCulprits.size) : null,
    evidencePerRequest: r3(chargedTraces.length ? sumEvidence / denom : 0),
    supportingPerRequest: r3(chargedTraces.length ? sumSupport / denom : 0),
    refutingPerRequest: r3(chargedTraces.length ? sumRefute / denom : 0),
    missedCulpritIds: [...allCulprits].filter((p) => !foundCulprits.has(p)).sort(),
    wrongAccusedIds: [...wrongAccused].sort(),
  };
}

/**
 * Evaluates a Practice cache replay run.
 * - Always reports exact cache coverage (`cachedHits / proposedEntries`) and evidence yield per request.
 * - Reports culprit precision & recall ONLY when `verifiedLabels` is supplied (otherwise strictly `null`).
 */
export function evaluatePracticeReplay(
  result: InvestigatorResult,
  oracle: PracticeCacheOracle,
  verifiedLabels: VerifiedLabels | null = null,
): PracticeReplayReport {
  const uniqueProposed = [...new Set(result.proposedTxIds)];
  const cachedHits = uniqueProposed.filter((tx) => oracle.hasCached(tx)).length;
  const uncachedProposals = uniqueProposed.length - cachedHits;
  const cacheCoverage = uniqueProposed.length ? cachedHits / uniqueProposed.length : 0;

  const chargedTraces = result.traces.filter((t) => t.unitCharged);
  const denom = Math.max(chargedTraces.length, 1);
  const documentsRevealed = chargedTraces.reduce((s, t) => s + t.documentsRevealed, 0);
  const sumEvidence = chargedTraces.reduce((s, t) => s + t.evidenceItems, 0);
  const sumSupport = chargedTraces.reduce((s, t) => s + t.supportingItems, 0);
  const sumRefute = chargedTraces.reduce((s, t) => s + t.refutingItems, 0);
  const sumEdges = chargedTraces.reduce((s, t) => s + t.graphEdges, 0);

  let culpritPrecision: number | null = null;
  let culpritRecall: number | null = null;
  let culpritF1: number | null = null;
  let entryPrecision: number | null = null;
  let verifiedFound: number | null = null;
  let verifiedTotal: number | null = null;
  let wrongAccusations: number | null = null;

  if (verifiedLabels && verifiedLabels.culprits.length > 0) {
    const byPerson = new Map<string, Set<string>>();
    for (const c of verifiedLabels.culprits) {
      byPerson.set(c.personId, new Set(c.guiltyTxIds));
    }
    const found = new Set<string>();
    const wrong = new Set<string>();
    let cited = 0;
    let matched = 0;
    for (const acc of result.accusations) {
      const expected = byPerson.get(acc.personId);
      const uniq = [...new Set(acc.txIds)];
      cited += uniq.length;
      if (expected) {
        const hit = uniq.filter((t) => expected.has(t)).length;
        matched += hit;
        if (hit >= 1) found.add(acc.personId);
        else wrong.add(acc.personId);
      } else {
        wrong.add(acc.personId);
      }
    }
    verifiedTotal = byPerson.size;
    verifiedFound = found.size;
    wrongAccusations = wrong.size;
    const totAcc = found.size + wrong.size;
    const prec = totAcc ? found.size / totAcc : 1;
    const rec = found.size / byPerson.size;
    culpritPrecision = r3(prec);
    culpritRecall = r3(rec);
    culpritF1 = r3(prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0);
    entryPrecision = r3(cited ? matched / cited : 1);
  }

  return {
    investigatorName: result.investigatorName,
    proposedEntries: uniqueProposed.length,
    cachedHits,
    uncachedProposals,
    cacheCoverage: r3(cacheCoverage),
    unitsSimulated: oracle.unitsUsed(),
    documentsRevealed,
    evidencePerRequest: r3(chargedTraces.length ? sumEvidence / denom : 0),
    supportingPerRequest: r3(chargedTraces.length ? sumSupport / denom : 0),
    refutingPerRequest: r3(chargedTraces.length ? sumRefute / denom : 0),
    graphEdgesPerRequest: r3(chargedTraces.length ? sumEdges / denom : 0),
    verifiedLabelsProvided: Boolean(verifiedLabels && verifiedLabels.culprits.length > 0),
    culpritPrecision,
    culpritRecall,
    culpritF1,
    entryPrecision,
    verifiedFound,
    verifiedTotal,
    wrongAccusations,
  };
}

/**
 * A local dataset's received documents (`data/local-<name>/pbc/<tx_id>/`) as an oracle: answers from files only,
 * counts one unit per new entry like the API would. An entry without a folder comes back empty (still a unit).
 */
export class LocalPbcOracle implements BenchmarkOracle {
  readonly documentRoot: string;
  readonly #requested = new Set<string>();
  readonly #log: OracleRequestRecord[] = [];

  constructor(pbcDir: string) {
    this.documentRoot = resolve(pbcDir);
  }

  request(txId: string, reason: string, leadId: string | null = null): OracleRequestResult {
    const dir = confinedPath([this.documentRoot], join(this.documentRoot, assertSafeId(txId, "entry")));
    const files = existsSync(dir) ? readdirSync(dir).sort() : [];
    const unitCharged = !this.#requested.has(txId);
    this.#requested.add(txId);
    this.#log.push({ txId, reason, cached: files.length > 0, unitCharged, documentCount: files.length });
    const docs: DocRef[] = files.map((f, i) => ({
      source: "pbc",
      document_id: `doc-${txId.replace(/\W/g, "").toLowerCase()}-${i}`,
      zip_path: null,
      filename: f,
      content_type: "",
      local_path: confinedPath([dir], join(dir, f)),
      tx_ids: [txId],
      lead_id: leadId,
    }));
    return { txId, cached: files.length > 0, unitCharged, docs };
  }

  unitsUsed(): number {
    return this.#requested.size;
  }

  requestedTxIds(): string[] {
    return [...this.#requested];
  }

  history(): OracleRequestRecord[] {
    return [...this.#log];
  }
}
