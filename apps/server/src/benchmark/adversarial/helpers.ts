/**
 * Shared helper utilities for Judge adversarial arena scenarios.
 * Wraps a base synthetic company from `generateSyntheticCompany` with additional schemes,
 * ledger entries, master rows, decoys, and sealed hidden documents (via `CompositeOracle`).
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type {
  AnswerKey,
  BenchmarkOracle,
  CompanyProfile,
  DisclosureRow,
  FreeRecords,
  HiddenDocument,
  LedgerLine,
  OracleRequestRecord,
  OracleRequestResult,
  PlantedDecoy,
  PlantedScheme,
  StaffRow,
} from "../types.ts";
export type { CompanyProfile, DisclosureRow, HiddenDocument, StaffRow };
import { HiddenOracle } from "../oracle.ts";
import { generateSyntheticCompany } from "../generator.ts";

/** Combines a base oracle with extra sealed vault entries under ONE unified `documentRoot`. */
export class CompositeOracle implements BenchmarkOracle {
  private readonly base: BenchmarkOracle & { cleanup?: () => void };
  private readonly extra: HiddenOracle;
  private readonly unavailable: Set<string>;
  private readonly unavailableRequested = new Set<string>();
  private readonly extraLog: OracleRequestRecord[] = [];
  private readonly unifiedRoot: string;

  constructor(
    base: BenchmarkOracle & { cleanup?: () => void },
    extraVault: Map<string, HiddenDocument[]>,
    unavailableTxIds: string[] = [],
  ) {
    this.base = base;
    this.extra = new HiddenOracle(extraVault);
    this.unavailable = new Set(unavailableTxIds);
    this.unifiedRoot = mkdtempSync(join(tmpdir(), "audit-clue-arena-"));
  }

  get documentRoot(): string {
    return this.unifiedRoot;
  }

  private stage(res: OracleRequestResult): OracleRequestResult {
    if (!res.docs.length) return res;
    const txDir = join(this.unifiedRoot, res.txId.replace(/[^A-Za-z0-9._-]/g, "_"));
    mkdirSync(txDir, { recursive: true });
    return {
      ...res,
      docs: res.docs.map((d) => {
        const dest = join(txDir, basename(d.local_path));
        copyFileSync(d.local_path, dest);
        return { ...d, local_path: dest };
      }),
    };
  }

  request(txId: string, reason: string, leadId: string | null = null): OracleRequestResult {
    if (this.unavailable.has(txId)) {
      const cached = this.unavailableRequested.has(txId);
      this.unavailableRequested.add(txId);
      this.extraLog.push({ txId, reason, cached, unitCharged: false, documentCount: 0 });
      return { txId, cached, unitCharged: false, docs: [] };
    }
    const extraRes = this.extra.request(txId, reason, leadId);
    if (extraRes.docs.length > 0) return this.stage(extraRes);
    return this.stage(this.base.request(txId, reason, leadId));
  }

  unitsUsed(): number {
    return this.base.unitsUsed() + this.extra.unitsUsed();
  }

  requestedTxIds(): string[] {
    return [...new Set([...this.base.requestedTxIds(), ...this.extra.requestedTxIds()])];
  }

  history(): OracleRequestRecord[] {
    return [...this.base.history(), ...this.extra.history(), ...this.extraLog];
  }

  cleanup(): void {
    this.base.cleanup?.();
    this.extra.cleanup();
    rmSync(this.unifiedRoot, { recursive: true, force: true });
  }
}

export type AugmentedWorld = {
  profile: CompanyProfile;
  freeRecords: FreeRecords;
  answerKey: AnswerKey;
  baseOracle: BenchmarkOracle;
  extraVault: Map<string, HiddenDocument[]>;
  nextEntryNumber: () => string;
  postBalanced: (opts: {
    date: string;
    source: string;
    docNo: string;
    memo: string;
    drAccount: string;
    crAccount: string;
    amount: number;
    preparer?: { personId: string; name: string } | null;
    approver?: { personId: string; name: string } | null;
    parentLineId?: string;
  }) => string;
  attachDocs: (txId: string, docs: HiddenDocument[]) => void;
  addScheme: (scheme: PlantedScheme) => void;
  addDecoy: (decoy: PlantedDecoy) => void;
  finalize: (
    id: string,
    description: string,
    budget: number,
    unavailableTxIds?: string[],
  ) => {
    id: string;
    description: string;
    profile: CompanyProfile;
    freeRecords: FreeRecords;
    answerKey: AnswerKey;
    oracle: CompositeOracle;
    budget: number;
  };
};

/**
 * Starts from a realistic synthetic company (all normal operational noise, staff, suppliers, customers, policies)
 * and lets the Judge inject clean, realistic new fraud schemes + counter-decoys without touching the repo.
 * Set `stripBaseSchemes = true` to isolate ONLY the newly injected schemes + decoys (plus full background ledger noise).
 */
export function createAugmentedWorld(profile: CompanyProfile, opts: { baseOnlyNoise?: boolean } = {}): AugmentedWorld {
  const world = generateSyntheticCompany(profile);
  const freeRecords: FreeRecords = {
    ...world.freeRecords,
    ledger: [...world.freeRecords.ledger],
    staff: [...world.freeRecords.staff],
    suppliers: [...world.freeRecords.suppliers],
    customers: [...world.freeRecords.customers],
    authority: [...world.freeRecords.authority],
    accessRights: [...world.freeRecords.accessRights],
    delegations: [...world.freeRecords.delegations],
    disclosures: [...world.freeRecords.disclosures],
    itemMaster: [...world.freeRecords.itemMaster],
    policies: { ...world.freeRecords.policies },
  };

  let seq = 900_000;
  let lineSeq = 9_000_000;
  const fyYear = profile.fiscalYearEnd.slice(0, 4);
  const nextEntryNumber = () => `GJ-${fyYear}-${String(++seq).padStart(7, "0")}`;

  const extraVault = new Map<string, HiddenDocument[]>();
  const schemes: PlantedScheme[] = opts.baseOnlyNoise ? [] : [...world.answerKey.schemes];
  const decoys: PlantedDecoy[] = [...world.answerKey.decoys];

  if (opts.baseOnlyNoise) {
    // Strip only the base planted scheme guilty tx lines so background operational noise & decoys remain realistic.
    const guilty = new Set(world.answerKey.schemes.flatMap((s) => s.guiltyTxIds));
    freeRecords.ledger = freeRecords.ledger.filter((l) => !guilty.has(l.entryNumber));
  }

  const postBalanced: AugmentedWorld["postBalanced"] = (o) => {
    const entryNumber = nextEntryNumber();
    const l1 = `L-${++lineSeq}`;
    const l2 = `L-${++lineSeq}`;
    const amt = Number(o.amount.toFixed(2));
    const baseRow = {
      entryNumber,
      postingDate: o.date,
      source: o.source,
      documentNumber: o.docNo,
      memo: o.memo,
      preparer: o.preparer?.name ?? "SYSTEM",
      approver: o.approver?.name ?? null,
      preparerId: o.preparer?.personId ?? null,
      approverId: o.approver?.personId ?? null,
    };
    const dr: LedgerLine = {
      ...baseRow,
      line: 1,
      lineId: l1,
      parentLineId: o.parentLineId ?? l1,
      account: o.drAccount,
      debit: amt,
      credit: 0,
    };
    const cr: LedgerLine = {
      ...baseRow,
      line: 2,
      lineId: l2,
      parentLineId: o.parentLineId ?? l2,
      account: o.crAccount,
      debit: 0,
      credit: amt,
    };
    freeRecords.ledger.push(dr, cr);
    return entryNumber;
  };

  const attachDocs = (txId: string, docs: HiddenDocument[]) => {
    extraVault.set(txId, [...(extraVault.get(txId) ?? []), ...docs]);
  };

  return {
    profile,
    freeRecords,
    answerKey: { companyName: profile.companyName, seed: profile.seed, schemes, decoys },
    baseOracle: world.oracle,
    extraVault,
    nextEntryNumber,
    postBalanced,
    attachDocs,
    addScheme: (s) => schemes.push(s),
    addDecoy: (d) => decoys.push(d),
    finalize: (id, description, budget, unavailableTxIds = []) => ({
      id,
      description,
      profile,
      freeRecords,
      answerKey: { companyName: profile.companyName, seed: profile.seed, schemes, decoys },
      oracle: new CompositeOracle(world.oracle, extraVault, unavailableTxIds),
      budget,
    }),
  };
}
