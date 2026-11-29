/** Shared types for the synthetic and Practice-replay evaluation benchmarks. */
import type { EvidenceItem, GraphEdge, PatternId } from "@audit-clue/contracts";
import type { DocRef } from "../evidence/types.ts";

/** Parameters varied across seeded synthetic companies to prevent threshold or calendar overfitting. */
export type CompanyProfile = {
  seed: number;
  companyName: string;
  companyCode: string;
  /** Fiscal year-end date (YYYY-MM-DD), e.g. 2025-12-31, 2025-06-30, 2026-03-31. */
  fiscalYearEnd: string;
  /** POL-EXP second-approval threshold (varied across companies, e.g. 350, 500, 750). */
  expenseSecondApproval: number;
  /** POL-PROC three-way-match / auto-post limit for goods invoices (e.g. 15000, 25000, 40000). */
  goodsThreeWayLimit: number;
  /** Department manager approval limit in authority_matrix (e.g. 8000, 10000, 15000). */
  managerApprovalLimit: number;
  /** Default supplier payment terms in days (e.g. 15, 30, 45). */
  paymentTermsDays: number;
  /**
   * Hardened variant (optional): plants schemes Practice did not have (split purchases under the approver's own
   * limit, window dressing without personal gain) plus a framework call-off look-alike.
   */
  hardened?: boolean;
  /** "alt" rewrites every ledger memo into a different wording, so format-bound detectors fail visibly. */
  memoStyle?: "practice" | "alt";
  /**
   * Processor trap: more people in the roles that could commit the off-ledger schemes (HR business partners) and a
   * staff directory sorted by name, so a detector that blames "the first HR person" or the clerk who keyed the
   * entries points at an innocent. The culprit only shows in the documents.
   */
  processorTrap?: boolean;
};

export type LedgerLine = {
  entryNumber: string;
  line: number;
  lineId: string;
  parentLineId: string;
  postingDate: string; // YYYY-MM-DD
  source: string;
  documentNumber: string;
  memo: string;
  account: string;
  debit: number;
  credit: number;
  preparer: string;
  approver: string | null;
  preparerId: string | null;
  approverId: string | null;
};

export type StaffRow = {
  personId: string;
  employeeNo: string;
  name: string;
  title: string;
  department: string;
  site: string;
  managerId: string | null;
};

export type SupplierRow = {
  supplierId: string;
  name: string;
  category: "goods" | "services";
  city: string;
};

export type CustomerRow = {
  customerId: string;
  name: string;
  city: string;
};

export type AuthorityRow = {
  role: string;
  title: string;
  approvalLimit: string;
  scope: string;
};

export type AccessRightRow = {
  role: string;
  title: string;
  right: string;
};

export type DelegationRow = {
  from: string;
  to: string;
  validFrom: string;
  validTo: string;
  scope: string;
};

export type DisclosureRow = {
  filedOn: string;
  employee: string;
  supplier: string;
  supplierId: string;
  nature: string;
};

export type ItemMasterRow = {
  item: string;
  description: string;
  unit: string;
  standardCost: number;
};

/** Everything visible to an investigator at t = 0 (strictly free data — zero hidden documents or labels). */
export type FreeRecords = {
  companyName: string;
  fiscalYearEnd: string;
  ledger: LedgerLine[];
  staff: StaffRow[];
  suppliers: SupplierRow[];
  customers: CustomerRow[];
  authority: AuthorityRow[];
  accessRights: AccessRightRow[];
  delegations: DelegationRow[];
  disclosures: DisclosureRow[];
  itemMaster: ItemMasterRow[];
  /** Policy HTML documents (`policy/POL-*.html`), parameterized per company. */
  policies: Record<string, string>;
};

export type HiddenDocument = {
  documentId: string;
  filename: string;
  contentType: "text/html" | "text/csv";
  content: string;
};

export type PlantedScheme = {
  schemeId: string;
  label: string;
  patternId: PatternId;
  kind: "solo" | "collusion";
  culpritIds: string[];
  guiltyTxIds: string[];
  description: string;
};

export type DecoyKind =
  | "corrected_duplicate"
  | "split_delivery"
  | "shared_household"
  | "valid_delegation"
  | "clean_expense"
  | "active_advance_billing"
  | "approved_rehire"
  | "framework_calloffs"
  | (string & {});

export type PlantedDecoy = {
  decoyId: string;
  kind: DecoyKind;
  personIds: string[];
  txIds: string[];
  description: string;
};

/** Sealed answer key accessible ONLY to the evaluator, never to an investigator or oracle caller. */
export type AnswerKey = {
  companyName: string;
  seed: number;
  schemes: PlantedScheme[];
  decoys: PlantedDecoy[];
};

export type OracleRequestResult = {
  txId: string;
  /** True when the entry has supporting documents in the oracle (or Practice cache). */
  cached: boolean;
  /** True when this call consumed 1 simulated metered unit (repeats are idempotent). */
  unitCharged: boolean;
  docs: DocRef[];
};

export type OracleRequestRecord = {
  txId: string;
  reason: string;
  cached: boolean;
  unitCharged: boolean;
  documentCount: number;
};

/** Information-hiding interface exposed to investigators during a benchmark run. */
export interface BenchmarkOracle {
  readonly documentRoot: string;
  request(txId: string, reason: string, leadId?: string | null): OracleRequestResult;
  unitsUsed(): number;
  requestedTxIds(): string[];
  history(): OracleRequestRecord[];
}

export type ProposedAccusation = {
  personId: string;
  txIds: string[];
  documentIds: string[];
  reason: string;
};

export type RequestTrace = {
  txId: string;
  cached: boolean;
  unitCharged: boolean;
  documentsRevealed: number;
  evidenceItems: number;
  supportingItems: number;
  refutingItems: number;
  graphEdges: number;
};

export type InvestigatorResult = {
  investigatorName: string;
  /** Named leads from free records, before any document request. */
  personLeads?: { personId: string; reason: string }[];
  proposedTxIds: string[];
  accusations: ProposedAccusation[];
  evidence: EvidenceItem[];
  edges: GraphEdge[];
  traces: RequestTrace[];
};

export type SyntheticEvalReport = {
  companyName: string;
  seed: number;
  fiscalYearEnd: string;
  expenseSecondApproval: number;
  goodsThreeWayLimit: number;
  investigatorName: string;
  unitsUsed: number;
  totalCulprits: number;
  soloCulpritsTotal: number;
  collusionCulpritsTotal: number;
  culpritsFound: number;
  soloCulpritsFound: number;
  collusionCulpritsFound: number;
  falseAccusations: number;
  culpritRecall: number;
  soloRecall: number;
  collusionRecall: number;
  culpritPrecision: number;
  culpritF1: number;
  entryPrecision: number;
  decoyAccusations: number;
  decoyAccusationsByKind: Record<string, number>;
  decoyUnitsSpent: number;
  unitsPerProvenCulprit: number | null;
  evidencePerRequest: number;
  supportingPerRequest: number;
  refutingPerRequest: number;
  missedCulpritIds: string[];
  wrongAccusedIds: string[];
};

/** Independently verified labels for Practice evaluation (evaluator-only; optional). */
export type VerifiedLabels = {
  source: string;
  culprits: Array<{
    personId: string;
    employeeNo?: string;
    guiltyTxIds: string[];
  }>;
};

export type PracticeReplayReport = {
  investigatorName: string;
  proposedEntries: number;
  cachedHits: number;
  uncachedProposals: number;
  cacheCoverage: number;
  unitsSimulated: number;
  documentsRevealed: number;
  evidencePerRequest: number;
  supportingPerRequest: number;
  refutingPerRequest: number;
  graphEdgesPerRequest: number;
  /** Strictly null unless independently verified labels were supplied to the evaluator. */
  verifiedLabelsProvided: boolean;
  culpritPrecision: number | null;
  culpritRecall: number | null;
  culpritF1: number | null;
  entryPrecision: number | null;
  verifiedFound: number | null;
  verifiedTotal: number | null;
  wrongAccusations: number | null;
};
