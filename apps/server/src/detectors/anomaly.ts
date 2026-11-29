/**
 * Component 2 — Peer-Conditioned Conformal Anomaly Detection.
 *
 * Pipeline:
 *   1. Extract ~30 behavioral features per `person`, `supplier`, and `customer` in one aggregation pass.
 *      - Date-only ledgers support weekend posting analysis (`weekend_share`).
 *      - Off-hours posting analysis (`off_hours_share`) is enabled ONLY when ledger dates carry timestamps.
 *   2. Fit TWO unsupervised models per peer group (title for people, category for suppliers, cohort for customers):
 *      - Deterministic seeded Isolation Forest
 *      - Robust Mahalanobis distance (coordinate-wise median/MAD standardization + shrinkage covariance)
 *      - Rank/z-combined Ensemble of both
 *   3. Calibrate Isolation Forest, Robust Mahalanobis, and their Ensemble on held-out peers (cross-conformal
 *      split calibration), reporting exact conformal p-values, Benjamini-Hochberg FDR adjusted q-values,
 *      and explicit `calibrationSize` per entity.
 */
import { SeededRng } from "../benchmark/rng.ts";
import { parsePolicyExpenseLimit } from "../benchmark/runner.ts";
import type { FreeRecords } from "../benchmark/types.ts";

export type EntityType = "person" | "supplier" | "customer";

export const ANOMALY_FEATURE_NAMES = [
  "log_entry_count",
  "log_total_volume",
  "mean_amount",
  "median_amount",
  "std_amount",
  "iqr_amount",
  "cv_amount",
  "max_to_median_ratio",
  "benford_chi2",
  "fractional_cent_share",
  "round_hundred_share",
  "threshold_cliff_ratio",
  "weekend_share",
  "off_hours_share",
  "period_end_surge_ratio",
  "unique_counterparties",
  "counterparty_hhi",
  "self_approval_share",
  "over_limit_share",
  "parent_line_split_share",
  "median_pay_lag",
  "min_pay_lag",
  "fast_pay_share",
  "dup_amount_pair_share",
  "early_billing_share",
  "credit_note_share",
  "salary_std",
  "expense_claim_count",
  "expense_near_limit_share",
  "distinct_accounts",
  "distinct_sources",
] as const;

export type FeatureName = (typeof ANOMALY_FEATURE_NAMES)[number];

export type EntityFeatureRow = {
  entityId: string;
  entityType: EntityType;
  label: string;
  peerGroup: string;
  sampleTxIds: string[];
  features: Record<FeatureName, number>;
};

export type AnomalyScoreRow = {
  entityId: string;
  entityType: EntityType;
  label: string;
  peerGroup: string;
  peerGroupSize: number;
  calibrationSize: number;
  iforestScore: number;
  iforestP: number;
  iforestBhQ: number;
  mahalanobisScore: number;
  mahalanobisP: number;
  mahalanobisBhQ: number;
  ensembleScore: number;
  ensembleP: number;
  ensembleBhQ: number;
  flagged: boolean;
  topDrivers: Array<{ feature: FeatureName; robustZ: number; value: number }>;
  sampleTxIds: string[];
};

export type AnomalyRunReport = {
  hasTimestamps: boolean;
  weekendAnalysisEnabled: boolean;
  offHoursAnalysisEnabled: boolean;
  activeFeatureCount: number;
  fdrAlpha: number;
  rows: AnomalyScoreRow[];
  flaggedRows: AnomalyScoreRow[];
};

export type AnomalyOptions = {
  seed?: number;
  numTrees?: number;
  fdrAlpha?: number;
  minPeerGroupSize?: number;
  entityTypes?: EntityType[];
};

/** Single-pass ClickHouse aggregation SQL extracting behavioral person features in chDB. */
export const CLICKHOUSE_PERSON_FEATURES_SQL = `SELECT
  preparer_id AS entity_id,
  uniqExact(tx_id) AS entry_count,
  sum(toFloat64(ifNull(debit, 0))) AS total_volume,
  avg(toFloat64(ifNull(debit, 0))) AS mean_amount,
  quantile(0.5)(toFloat64(ifNull(debit, 0))) AS median_amount,
  stddevPop(toFloat64(ifNull(debit, 0))) AS std_amount,
  quantile(0.75)(toFloat64(ifNull(debit, 0))) - quantile(0.25)(toFloat64(ifNull(debit, 0))) AS iqr_amount,
  avg(toDayOfWeek(posting_date) IN (6, 7)) AS weekend_share,
  avg(toDayOfMonth(posting_date) >= 26) AS period_end_share,
  avg(approver_id = preparer_id) AS self_approval_share,
  avg(line_id != parent_line_id) AS parent_line_split_share,
  uniqExact(account) AS distinct_accounts,
  uniqExact(source) AS distinct_sources
FROM ledger
WHERE preparer_id IS NOT NULL
GROUP BY entity_id`;

const BENFORD_EXPECTED = [0, 0.30103, 0.17609, 0.12494, 0.09691, 0.07918, 0.06695, 0.05799, 0.05115, 0.04576];
const TIMESTAMP_RE = /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/;
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

function median(vals: number[]): number {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function benfordChi2(amounts: number[]): number {
  const counts = new Array<number>(10).fill(0);
  let n = 0;
  for (const a of amounts) {
    let x = Math.abs(a);
    if (x < 1) continue;
    while (x >= 10) x *= 0.1;
    const d = Math.floor(x);
    if (d >= 1 && d <= 9) {
      counts[d]! += 1;
      n += 1;
    }
  }
  if (n < 5) return 0;
  let chi2 = 0;
  for (let d = 1; d <= 9; d++) {
    const exp = n * BENFORD_EXPECTED[d]!;
    chi2 += (counts[d]! - exp) ** 2 / Math.max(exp, 1e-6);
  }
  return chi2 / n;
}

const isoMsCache = new Map<string, number>();
const isoWeekendCache = new Map<string, boolean>();

function isoDayMs(dateStr: string): number {
  const iso = dateStr.slice(0, 10);
  const hit = isoMsCache.get(iso);
  if (hit !== undefined) return hit;
  if (isoMsCache.size > 4096) isoMsCache.clear();
  const ms = Date.parse(`${iso}T00:00:00Z`);
  isoMsCache.set(iso, ms);
  return ms;
}

function isWeekend(dateStr: string): boolean {
  const iso = dateStr.slice(0, 10);
  const hit = isoWeekendCache.get(iso);
  if (hit !== undefined) return hit;
  if (isoWeekendCache.size > 4096) isoWeekendCache.clear();
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  const w = day === 0 || day === 6;
  isoWeekendCache.set(iso, w);
  return w;
}

function isOffHours(dateStr: string): boolean {
  const m = dateStr.match(/[ T](\d{2}):(\d{2})/);
  if (!m) return false;
  const hour = Number(m[1]);
  return hour < 7 || hour >= 20;
}

function daysDiff(a: string, b: string): number {
  if (!a || !b) return NaN;
  const ta = isoDayMs(a);
  const tb = isoDayMs(b);
  return Number.isFinite(ta) && Number.isFinite(tb) ? Math.round((tb - ta) / 86_400_000) : NaN;
}

/** Extracts ~30 behavioral features for every person, supplier, and customer in a single pass. */
export function extractEntityFeatures(free: FreeRecords): {
  hasTimestamps: boolean;
  rows: EntityFeatureRow[];
} {
  const hasTimestamps = free.ledger.some((l) => TIMESTAMP_RE.test(l.postingDate));
  const expLimit = parsePolicyExpenseLimit(free.policies, 500);
  const empToPerson = new Map(free.staff.map((p) => [p.employeeNo, p.personId]));
  const personById = new Map(free.staff.map((p) => [p.personId, p]));
  const supByName = new Map(free.suppliers.map((s) => [s.name, s]));
  const custByName = new Map(free.customers.map((c) => [c.name, c]));
  const authLimits = new Map(
    free.authority.map((a) => [
      a.title,
      /unlimited/i.test(a.approvalLimit) ? Infinity : Number(a.approvalLimit.replaceAll(",", "")),
    ]),
  );

  type Acc = {
    entityId: string;
    entityType: EntityType;
    label: string;
    peerGroup: string;
    amounts: number[];
    sampleTxIds: string[];
    weekendCount: number;
    offHoursCount: number;
    periodEndCount: number;
    selfApprCount: number;
    overLimitCount: number;
    parentSplitCount: number;
    counterparties: Map<string, number>;
    accounts: Set<string>;
    sources: Set<string>;
    payLags: number[];
    dupPairTxs: Set<string>;
    earlyBillCount: number;
    cnCount: number;
    salaries: number[];
    expClaims: number[];
    nearLimitCount: number;
    cliffNearCount: number;
    cliffAboveCount: number;
  };

  const makeAcc = (entityId: string, entityType: EntityType, label: string, peerGroup: string): Acc => ({
    entityId,
    entityType,
    label,
    peerGroup,
    amounts: [],
    sampleTxIds: [],
    weekendCount: 0,
    offHoursCount: 0,
    periodEndCount: 0,
    selfApprCount: 0,
    overLimitCount: 0,
    parentSplitCount: 0,
    counterparties: new Map(),
    accounts: new Set(),
    sources: new Set(),
    payLags: [],
    dupPairTxs: new Set(),
    earlyBillCount: 0,
    cnCount: 0,
    salaries: [],
    expClaims: [],
    nearLimitCount: 0,
    cliffNearCount: 0,
    cliffAboveCount: 0,
  });

  const accs = new Map<string, Acc>();
  const getOrCreate = (key: string, entityId: string, entityType: EntityType, label: string, peerGroup: string) => {
    let cur = accs.get(key);
    if (!cur) {
      cur = makeAcc(entityId, entityType, label, peerGroup);
      accs.set(key, cur);
    }
    return cur;
  };

  // Seed all known entities so quiet peers stay in the peer calibration pool.
  for (const p of free.staff) getOrCreate(`person:${p.personId}`, p.personId, "person", p.name, p.title || "staff");
  for (const s of free.suppliers)
    getOrCreate(`supplier:${s.supplierId}`, s.supplierId, "supplier", s.name, s.category || "goods");
  for (const c of free.customers) getOrCreate(`customer:${c.customerId}`, c.customerId, "customer", c.name, "customer");

  // Pre-index Cash Disbursement dates & COGS shipment dates for lag/early-billing features.
  const cdDates = new Map<string, string>();
  const shipDates = new Map<string, string>();
  for (const l of free.ledger) {
    if (l.source === "Cash Disbursements" && l.debit > 0) {
      const m = l.memo.match(/^AP pymt\s*-\s*(.+?)\s+inv\s+(\S+)/i);
      if (m) cdDates.set(`${m[1]!.trim()}|${m[2]!.trim()}`, l.postingDate);
    } else if (l.source === "Inventory" && /COGS/i.test(l.account) && l.debit > 0) {
      const inv = l.memo.match(/for\s+(INV-\S+)/i)?.[1];
      if (inv) shipDates.set(inv, l.postingDate);
    }
  }

  // Group into entries once.
  type Entry = {
    txId: string;
    date: string;
    source: string;
    docNo: string;
    memo: string;
    prepId: string | null;
    apprId: string | null;
    amt: number;
    hasParentSplit: boolean;
    accounts: string[];
  };
  const entries = new Map<string, Entry>();
  for (const l of free.ledger) {
    let cur = entries.get(l.entryNumber);
    if (!cur) {
      cur = {
        txId: l.entryNumber,
        date: l.postingDate,
        source: l.source,
        docNo: l.documentNumber,
        memo: l.memo,
        prepId: l.preparerId,
        apprId: l.approverId,
        amt: 0,
        hasParentSplit: false,
        accounts: [],
      };
      entries.set(l.entryNumber, cur);
    }
    if (l.debit > 0) cur.amt += l.debit;
    if (l.lineId && l.parentLineId && l.lineId !== l.parentLineId) cur.hasParentSplit = true;
    cur.accounts.push(l.account);
  }

  // Detect duplicate (supplier, amount) pairs for supplier & actor features.
  const apBySupAmt = new Map<string, Array<{ txId: string; date: string; inv: string }>>();
  const dupTxIds = new Set<string>();
  for (const e of entries.values()) {
    if (e.source !== "Accounts Payable") continue;
    const m = e.memo.match(/^(.+?)\s+inv\s+(\S+)/i);
    if (!m) continue;
    const key = `${m[1]!.trim()}|${e.amt.toFixed(2)}`;
    const item = { txId: e.txId, date: e.date, inv: m[2]!.trim() };
    const list = apBySupAmt.get(key);
    if (list) list.push(item);
    else apBySupAmt.set(key, [item]);
  }
  for (const grp of apBySupAmt.values()) {
    if (grp.length < 2) continue;
    grp.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < grp.length - 1; i++) {
      const gap = daysDiff(grp[i]!.date, grp[i + 1]!.date);
      if (grp[i]!.inv !== grp[i + 1]!.inv && gap >= 2 && gap <= 35) {
        dupTxIds.add(grp[i + 1]!.txId);
      }
    }
  }

  const recordTouch = (acc: Acc, e: Entry, counterparty: string | null, limitRef: number) => {
    if (acc.sampleTxIds.length < 5 && !acc.sampleTxIds.includes(e.txId)) acc.sampleTxIds.push(e.txId);
    acc.amounts.push(e.amt);
    if (isWeekend(e.date)) acc.weekendCount += 1;
    if (hasTimestamps && isOffHours(e.date)) acc.offHoursCount += 1;
    const dayOfMonth = Number(e.date.slice(8, 10));
    if (dayOfMonth >= 26) acc.periodEndCount += 1;
    if (e.hasParentSplit) acc.parentSplitCount += 1;
    if (dupTxIds.has(e.txId)) acc.dupPairTxs.add(e.txId);
    if (counterparty) acc.counterparties.set(counterparty, (acc.counterparties.get(counterparty) ?? 0) + 1);
    for (const a of e.accounts) acc.accounts.add(a);
    acc.sources.add(e.source);
    if (e.amt >= limitRef * 0.9 && e.amt < limitRef) acc.cliffNearCount += 1;
    if (e.amt >= limitRef && e.amt <= limitRef * 1.15) acc.cliffAboveCount += 1;
  };

  for (const e of entries.values()) {
    const supMatch = e.source === "Accounts Payable" ? e.memo.match(/^(.+?)\s+inv\s+(\S+)/i) : null;
    const supName = supMatch?.[1]?.trim() ?? null;
    const sup = supName ? supByName.get(supName) : undefined;
    const custMatch = e.source === "Sales" ? e.memo.match(/^(.+?)\s+(?:inv|credit note)\s+/i) : null;
    const custName = custMatch?.[1]?.trim() ?? null;
    const cust = custName ? custByName.get(custName) : undefined;
    const empNo = e.memo.match(/(?:employee|SR)\s+(\d+)/i)?.[1] ?? null;
    const memoPid = empNo ? (empToPerson.get(empNo) ?? null) : null;

    const payLag = supMatch ? daysDiff(e.date, cdDates.get(`${supName}|${supMatch[2]!.trim()}`) ?? "") : NaN;
    const shipDate = e.source === "Sales" ? shipDates.get(e.docNo) : undefined;
    const isEarlyBill = Boolean(shipDate && shipDate > e.date);
    const isCn = e.source === "Sales" && (/^CN-/i.test(e.docNo) || /credit note/i.test(e.memo));

    const touchedPeople = new Set<string>();
    if (e.prepId && personById.has(e.prepId)) touchedPeople.add(e.prepId);
    if (e.apprId && personById.has(e.apprId)) touchedPeople.add(e.apprId);
    if (memoPid && personById.has(memoPid)) touchedPeople.add(memoPid);

    for (const pid of touchedPeople) {
      const p = personById.get(pid)!;
      const acc = getOrCreate(`person:${pid}`, pid, "person", p.name, p.title || "staff");
      const roleLimit = authLimits.get(p.title) ?? expLimit;
      const refLimit = Number.isFinite(roleLimit) && roleLimit > 0 ? roleLimit : expLimit;
      recordTouch(acc, e, supName ?? custName, refLimit);
      if (e.prepId === pid && e.apprId === pid) acc.selfApprCount += 1;
      if (e.apprId === pid && Number.isFinite(roleLimit) && e.amt > roleLimit) acc.overLimitCount += 1;
      if (Number.isFinite(payLag)) acc.payLags.push(payLag);
      if (isEarlyBill) acc.earlyBillCount += 1;
      if (isCn) acc.cnCount += 1;
      if (e.source === "Payroll" && memoPid === pid) acc.salaries.push(e.amt);
      if (e.source === "Expense Claims" && (memoPid === pid || e.prepId === pid)) {
        acc.expClaims.push(e.amt);
        if (e.amt >= expLimit * 0.9 && e.amt < expLimit) acc.nearLimitCount += 1;
      }
    }

    if (sup) {
      const acc = getOrCreate(`supplier:${sup.supplierId}`, sup.supplierId, "supplier", sup.name, sup.category);
      recordTouch(acc, e, e.prepId ?? e.apprId, 25_000);
      if (Number.isFinite(payLag)) acc.payLags.push(payLag);
    }
    if (cust) {
      const acc = getOrCreate(`customer:${cust.customerId}`, cust.customerId, "customer", cust.name, "customer");
      recordTouch(acc, e, e.prepId ?? memoPid, 25_000);
      if (isEarlyBill) acc.earlyBillCount += 1;
      if (isCn) acc.cnCount += 1;
    }
  }

  const sortedQuantile = (sorted: number[], p: number): number => {
    if (!sorted.length) return 0;
    const idx = p * (sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
  };
  const rows: EntityFeatureRow[] = [];
  for (const acc of accs.values()) {
    const n = acc.amounts.length;
    const denom = Math.max(n, 1);
    let total = 0;
    let fracCnt = 0;
    let round100 = 0;
    for (const a of acc.amounts) {
      total += a;
      if (Math.abs(a - Math.round(a)) > 0.001) fracCnt += 1;
      if (a >= 100 && Math.abs(a % 100) < 0.01) round100 += 1;
    }
    const mean = total / denom;
    let sqSum = 0;
    for (const a of acc.amounts) sqSum += (a - mean) ** 2;
    const std = Math.sqrt(sqSum / denom);
    acc.amounts.sort((a, b) => a - b);
    const med = sortedQuantile(acc.amounts, 0.5);
    const iqr = sortedQuantile(acc.amounts, 0.75) - sortedQuantile(acc.amounts, 0.25);
    const maxAmt = acc.amounts.length ? acc.amounts[acc.amounts.length - 1]! : 0;

    let cpTot = 0;
    for (const c of acc.counterparties.values()) cpTot += c;
    let hhi = 0;
    if (cpTot > 0) for (const c of acc.counterparties.values()) hhi += (c / cpTot) ** 2;

    const salMean = acc.salaries.length ? acc.salaries.reduce((s, v) => s + v, 0) / acc.salaries.length : 0;
    const salStd = acc.salaries.length
      ? Math.sqrt(acc.salaries.reduce((s, v) => s + (v - salMean) ** 2, 0) / acc.salaries.length)
      : 0;
    acc.payLags.sort((a, b) => a - b);
    const medLag = sortedQuantile(acc.payLags, 0.5);
    const minLag = acc.payLags.length ? acc.payLags[0]! : 0;
    let fastPayCnt = 0;
    for (const d of acc.payLags) if (d <= 5) fastPayCnt += 1;
    const fastPay = acc.payLags.length ? fastPayCnt / acc.payLags.length : 0;

    rows.push({
      entityId: acc.entityId,
      entityType: acc.entityType,
      label: acc.label,
      peerGroup: acc.peerGroup,
      sampleTxIds: acc.sampleTxIds,
      features: {
        log_entry_count: Math.log1p(n),
        log_total_volume: Math.log1p(total),
        mean_amount: mean,
        median_amount: med,
        std_amount: std,
        iqr_amount: iqr,
        cv_amount: mean > 0 ? std / mean : 0,
        max_to_median_ratio: med > 0 ? maxAmt / med : 0,
        benford_chi2: benfordChi2(acc.amounts),
        fractional_cent_share: fracCnt / denom,
        round_hundred_share: round100 / denom,
        threshold_cliff_ratio: acc.cliffNearCount / Math.max(acc.cliffNearCount + acc.cliffAboveCount, 1),
        weekend_share: acc.weekendCount / denom,
        off_hours_share: hasTimestamps ? acc.offHoursCount / denom : 0,
        period_end_surge_ratio: acc.periodEndCount / denom,
        unique_counterparties: acc.counterparties.size,
        counterparty_hhi: hhi,
        self_approval_share: acc.selfApprCount / denom,
        over_limit_share: acc.overLimitCount / denom,
        parent_line_split_share: acc.parentSplitCount / denom,
        median_pay_lag: medLag,
        min_pay_lag: minLag,
        fast_pay_share: fastPay,
        dup_amount_pair_share: acc.dupPairTxs.size / denom,
        early_billing_share: acc.earlyBillCount / denom,
        credit_note_share: acc.cnCount / denom,
        salary_std: salStd,
        expense_claim_count: acc.expClaims.length,
        expense_near_limit_share: acc.expClaims.length ? acc.nearLimitCount / acc.expClaims.length : 0,
        distinct_accounts: acc.accounts.size,
        distinct_sources: acc.sources.size,
      },
    });
  }

  return { hasTimestamps, rows };
}

// ---- Isolation Forest (pure deterministic TypeScript) ----

type IsoNode =
  | { leaf: true; size: number }
  | { leaf: false; dim: number; split: number; left: IsoNode; right: IsoNode };

function harmonicC(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n;
}

function buildIsoTree(X: number[][], depth: number, maxDepth: number, rng: SeededRng): IsoNode {
  if (depth >= maxDepth || X.length <= 1) return { leaf: true, size: X.length };
  const dims = X[0]!.length;
  // Try up to 6 random dimensions to find one with non-zero variance.
  for (let attempt = 0; attempt < 6; attempt++) {
    const dim = rng.int(0, dims - 1);
    let minV = Infinity;
    let maxV = -Infinity;
    for (const row of X) {
      const v = row[dim]!;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    if (maxV - minV <= 1e-12) continue;
    const split = minV + rng.next() * (maxV - minV);
    const left: number[][] = [];
    const right: number[][] = [];
    for (const row of X) (row[dim]! < split ? left : right).push(row);
    if (!left.length || !right.length) continue;
    return {
      leaf: false,
      dim,
      split,
      left: buildIsoTree(left, depth + 1, maxDepth, rng),
      right: buildIsoTree(right, depth + 1, maxDepth, rng),
    };
  }
  return { leaf: true, size: X.length };
}

function pathLength(node: IsoNode, x: number[], depth: number): number {
  if (node.leaf) return depth + harmonicC(node.size);
  return x[node.dim]! < node.split ? pathLength(node.left, x, depth + 1) : pathLength(node.right, x, depth + 1);
}

function fitAndScoreIForest(fitX: number[][], evalX: number[][], numTrees: number, rng: SeededRng): number[] {
  if (fitX.length < 2) return evalX.map(() => 0.5);
  const subSize = Math.min(fitX.length, 32);
  const maxDepth = Math.max(2, Math.ceil(Math.log2(subSize)));
  const cNorm = Math.max(harmonicC(subSize), 1e-6);
  const trees: IsoNode[] = [];
  for (let t = 0; t < numTrees; t++) {
    const sample: number[][] = [];
    for (let i = 0; i < subSize; i++) sample.push(fitX[rng.int(0, fitX.length - 1)]!);
    trees.push(buildIsoTree(sample, 0, maxDepth, rng));
  }
  return evalX.map((x) => {
    const avgPath = trees.reduce((s, tree) => s + pathLength(tree, x, 0), 0) / trees.length;
    return 2 ** (-avgPath / cNorm);
  });
}

// ---- Robust Mahalanobis Distance (Median/MAD + Ledoit-Wolf-style Shrinkage Covariance) ----

function invertMatrix(A: number[][]): number[][] {
  const n = A.length;
  const aug = A.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i++) {
    let pivotRow = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(aug[r]![i]!) > Math.abs(aug[pivotRow]![i]!)) pivotRow = r;
    }
    const tmp = aug[i]!;
    aug[i] = aug[pivotRow]!;
    aug[pivotRow] = tmp;
    const piv = aug[i]![i]!;
    if (Math.abs(piv) < 1e-12) continue;
    for (let c = 0; c < 2 * n; c++) aug[i]![c]! /= piv;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const factor = aug[r]![i]!;
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = 0; c < 2 * n; c++) aug[r]![c]! -= factor * aug[i]![c]!;
    }
  }
  return aug.map((row) => row.slice(n));
}

function fitAndScoreRobustMahalanobis(
  fitX: number[][],
  evalX: number[][],
): {
  scores: number[];
  robustZ: number[][];
} {
  const dims = fitX[0]?.length ?? 0;
  if (fitX.length < 2 || dims === 0) {
    return { scores: evalX.map(() => 0), robustZ: evalX.map(() => new Array<number>(dims).fill(0)) };
  }
  const meds = new Array<number>(dims).fill(0);
  const scales = new Array<number>(dims).fill(1);
  for (let d = 0; d < dims; d++) {
    const col = fitX.map((r) => r[d]!);
    const m = median(col);
    const md = median(col.map((v) => Math.abs(v - m)));
    const mean = col.reduce((s, v) => s + v, 0) / col.length;
    const sd = Math.sqrt(col.reduce((s, v) => s + (v - mean) ** 2, 0) / col.length);
    meds[d] = m;
    scales[d] = md > 1e-9 ? 1.4826 * md : sd > 1e-9 ? sd : 1;
  }

  const standardize = (row: number[]) =>
    row.map((v, d) => {
      const z = (v - meds[d]!) / scales[d]!;
      return Math.max(-10, Math.min(10, z));
    });

  const Zfit = fitX.map(standardize);
  const Zeval = evalX.map(standardize);

  // Shrinkage covariance: (1 - lambda) * S + lambda * I
  const lambda = 0.25;
  const cov = Array.from({ length: dims }, () => new Array<number>(dims).fill(0));
  const denom = Math.max(Zfit.length - 1, 1);
  for (const z of Zfit) {
    for (let i = 0; i < dims; i++) {
      for (let j = i; j < dims; j++) {
        cov[i]![j]! += (z[i]! * z[j]!) / denom;
      }
    }
  }
  for (let i = 0; i < dims; i++) {
    for (let j = 0; j < dims; j++) {
      const s = i <= j ? cov[i]![j]! : cov[j]![i]!;
      cov[i]![j] = (1 - lambda) * s + (i === j ? lambda : 0);
    }
  }
  const invCov = invertMatrix(cov);
  const scores = Zeval.map((z) => {
    let distSq = 0;
    for (let i = 0; i < dims; i++) {
      let rowDot = 0;
      for (let j = 0; j < dims; j++) rowDot += invCov[i]![j]! * z[j]!;
      distSq += z[i]! * rowDot;
    }
    return Math.sqrt(Math.max(0, distSq));
  });
  return { scores, robustZ: Zeval };
}

/** Split-conformal p-value: (1 + #{cal >= s}) / (1 + |cal|). */
export function conformalPValue(score: number, calibrationScores: number[]): number {
  const ge = calibrationScores.filter((c) => c >= score - 1e-12).length;
  return (1 + ge) / (1 + calibrationScores.length);
}

/** Benjamini-Hochberg FDR adjustment returning q-values aligned to input order. */
export function benjaminiHochberg(pValues: number[]): number[] {
  const m = pValues.length;
  if (!m) return [];
  const indexed = pValues.map((p, idx) => ({ p, idx })).sort((a, b) => a.p - b.p);
  const q = new Array<number>(m).fill(1);
  let minSoFar = 1;
  for (let rank = m; rank >= 1; rank--) {
    const item = indexed[rank - 1]!;
    const rawQ = (item.p * m) / rank;
    minSoFar = Math.min(minSoFar, rawQ);
    q[item.idx] = Math.min(1, minSoFar);
  }
  return q;
}

/**
 * Runs peer-conditioned Isolation Forest + Robust Mahalanobis + Ensemble with held-out cross-conformal
 * calibration and Benjamini-Hochberg FDR control.
 */
export function runPeerAnomalyDetection(free: FreeRecords, opts: AnomalyOptions = {}): AnomalyRunReport {
  const seed = opts.seed ?? 42;
  const numTrees = opts.numTrees ?? 80;
  const fdrAlpha = opts.fdrAlpha ?? 0.15;
  const minPeerSize = opts.minPeerGroupSize ?? 4;
  const allowedTypes = new Set<EntityType>(opts.entityTypes ?? ["person", "supplier", "customer"]);

  const { hasTimestamps, rows: extracted } = extractEntityFeatures(free);
  const activeFeatures: FeatureName[] = ANOMALY_FEATURE_NAMES.filter((f) => hasTimestamps || f !== "off_hours_share");
  const filtered = extracted.filter((r) => allowedTypes.has(r.entityType));

  // Group by (entityType, peerGroup); small peer groups fall back to entityType cohort so calibration stays valid.
  const rawGroups = new Map<string, EntityFeatureRow[]>();
  for (const r of filtered) {
    const k = `${r.entityType}|${r.peerGroup}`;
    const list = rawGroups.get(k);
    if (list) list.push(r);
    else rawGroups.set(k, [r]);
  }
  const finalGroups = new Map<string, EntityFeatureRow[]>();
  for (const [k, grp] of rawGroups) {
    const targetKey = grp.length >= minPeerSize ? k : `${grp[0]!.entityType}|__cohort__`;
    const list = finalGroups.get(targetKey);
    if (list) list.push(...grp);
    else finalGroups.set(targetKey, [...grp]);
  }

  const scored: Array<Omit<AnomalyScoreRow, "iforestBhQ" | "mahalanobisBhQ" | "ensembleBhQ" | "flagged">> = [];
  const rng = new SeededRng(seed);

  for (const [groupKey, grp] of finalGroups) {
    const groupLabel = groupKey.split("|")[1]!;
    const X = grp.map((r) => activeFeatures.map((f) => r.features[f]));
    const n = grp.length;

    // 2-fold cross-conformal calibration: every peer is calibrated strictly on held-out peers!
    const indices = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = rng.int(0, i);
      const t = indices[i]!;
      indices[i] = indices[j]!;
      indices[j] = t;
    }
    const splitAt = Math.max(2, Math.floor(n / 2));
    const foldA = indices.slice(0, splitAt);
    const foldB = indices.slice(splitAt);

    const ifScores = new Array<number>(n).fill(0.5);
    const mahScores = new Array<number>(n).fill(0);
    const zVectors: number[][] = Array.from({ length: n }, () => new Array<number>(activeFeatures.length).fill(0));
    const calSizes = new Array<number>(n).fill(0);
    const ifP = new Array<number>(n).fill(1);
    const mahP = new Array<number>(n).fill(1);
    const ensScores = new Array<number>(n).fill(0);
    const ensP = new Array<number>(n).fill(1);

    if (foldB.length >= 2) {
      const Xa = foldA.map((i) => X[i]!);
      const Xb = foldB.map((i) => X[i]!);

      // Fit on foldA → score & calibrate on foldB; and symmetrically fit on foldB → score & calibrate on foldA.
      const ifB = fitAndScoreIForest(Xa, Xb, numTrees, rng);
      const mahB = fitAndScoreRobustMahalanobis(Xa, Xb);
      const ifA = fitAndScoreIForest(Xb, Xa, numTrees, rng);
      const mahA = fitAndScoreRobustMahalanobis(Xb, Xa);

      const combine = (ifs: number[], mahs: number[]) => {
        const mMed = median(mahs);
        const mMad = median(mahs.map((v) => Math.abs(v - mMed))) || 1;
        const iMed = median(ifs);
        const iMad = median(ifs.map((v) => Math.abs(v - iMed))) || 0.05;
        return ifs.map((v, k) => 0.5 * ((v - iMed) / (1.4826 * iMad)) + 0.5 * ((mahs[k]! - mMed) / (1.4826 * mMad)));
      };
      const ensB = combine(ifB, mahB.scores);
      const ensA = combine(ifA, mahA.scores);

      // Each point in foldB is calibrated against held-out foldA scores (and vice versa).
      foldB.forEach((idx, pos) => {
        ifScores[idx] = ifB[pos]!;
        mahScores[idx] = mahB.scores[pos]!;
        ensScores[idx] = ensB[pos]!;
        zVectors[idx] = mahB.robustZ[pos]!;
        calSizes[idx] = foldA.length;
        ifP[idx] = conformalPValue(ifB[pos]!, ifA);
        mahP[idx] = conformalPValue(mahB.scores[pos]!, mahA.scores);
        ensP[idx] = conformalPValue(ensB[pos]!, ensA);
      });
      foldA.forEach((idx, pos) => {
        ifScores[idx] = ifA[pos]!;
        mahScores[idx] = mahA.scores[pos]!;
        ensScores[idx] = ensA[pos]!;
        zVectors[idx] = mahA.robustZ[pos]!;
        calSizes[idx] = foldB.length;
        ifP[idx] = conformalPValue(ifA[pos]!, ifB);
        mahP[idx] = conformalPValue(mahA.scores[pos]!, mahB.scores);
        ensP[idx] = conformalPValue(ensA[pos]!, ensB);
      });
    }

    for (let i = 0; i < n; i++) {
      const entity = grp[i]!;
      const drivers = activeFeatures
        .map((feature, d) => ({
          feature,
          robustZ: round4(zVectors[i]![d]!),
          value: round4(entity.features[feature]),
        }))
        .sort((a, b) => Math.abs(b.robustZ) - Math.abs(a.robustZ))
        .slice(0, 3);

      scored.push({
        entityId: entity.entityId,
        entityType: entity.entityType,
        label: entity.label,
        peerGroup: groupLabel,
        peerGroupSize: n,
        calibrationSize: calSizes[i]!,
        iforestScore: round4(ifScores[i]!),
        iforestP: round4(ifP[i]!),
        mahalanobisScore: round4(mahScores[i]!),
        mahalanobisP: round4(mahP[i]!),
        ensembleScore: round4(ensScores[i]!),
        ensembleP: round4(ensP[i]!),
        topDrivers: drivers,
        sampleTxIds: entity.sampleTxIds,
      });
    }
  }

  // Apply BH FDR adjustment per entityType.
  const finalRows: AnomalyScoreRow[] = [];
  for (const etype of ["person", "supplier", "customer"] as const) {
    const subset = scored.filter((r) => r.entityType === etype);
    const ifQ = benjaminiHochberg(subset.map((r) => r.iforestP));
    const mahQ = benjaminiHochberg(subset.map((r) => r.mahalanobisP));
    const ensQ = benjaminiHochberg(subset.map((r) => r.ensembleP));
    subset.forEach((r, i) => {
      const row: AnomalyScoreRow = {
        ...r,
        iforestBhQ: round4(ifQ[i]!),
        mahalanobisBhQ: round4(mahQ[i]!),
        ensembleBhQ: round4(ensQ[i]!),
        flagged: ensQ[i]! <= fdrAlpha || (r.ensembleP <= 0.1 && r.ensembleScore >= 2.0),
      };
      finalRows.push(row);
    });
  }

  finalRows.sort((a, b) => a.ensembleP - b.ensembleP || b.ensembleScore - a.ensembleScore);
  return {
    hasTimestamps,
    weekendAnalysisEnabled: true,
    offHoursAnalysisEnabled: hasTimestamps,
    activeFeatureCount: activeFeatures.length,
    fdrAlpha,
    rows: finalRows,
    flaggedRows: finalRows.filter((r) => r.flagged),
  };
}
