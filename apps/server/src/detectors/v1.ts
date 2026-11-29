/**
 * Component 1 — Independently switchable Deterministic ClickHouse Detectors (v1).
 *
 * Implements 23 generic forensic detectors beyond v0:
 *   1. ghost_payroll               — mid-year hourly hires with zero pay variance & zero expenses
 *   2. duplicate_ap_altered        — same (supplier, amount) within 3–30 d under altered invoice numbers (excl. reversals)
 *   3. manual_wires                — manual GL/Treasury/Property wire journals to unlisted payees / self-approved outside delegation
 *   4. goods_3way_bypass_fast_pay  — goods AP < three-way limit carrying an approver + payment lag far below norm
 *   5. revenue_cutoff_cn           — sales invoiced before COGS shipment or reversed by post-close CNs across period/FY end
 *   6. price_drift                 — rising supplier prices vs. item_master / earlier baseline (unavailable if missing)
 *   7. split_po                    — multiple AP invoices to same supplier within 7–14 d each below limit whose sum > limit
 *   8. capitalized_opex            — operating/service spend booked directly to Fixed Asset / Building / Land accounts
 *   9. stock_count_outliers        — INVENTORY ADJ & asset/scrap disposal write-off spikes vs. peers (LOGO breakdown-resistant)
 *  10. parent_line_splits          — non-reversal entries where line_id != parent_line_id
 *  11. expense_near_limit          — many non-whole claims just under the expense policy's second-approval limit
 *  12. payroll_peer_outlier        — pay far above the title median, or a mid-year hire with no other footprint
 *  13. year_end_reclass            — self-approved / clustered year-end journals moving expense into assets/prepaids
 *  14. shell_service_supplier      — sparse round-dollar service AP below authority limit paid far faster than norm
 *  15. roundtrip_sales_funding     — recurring company cash outflows followed within days by matching customer receipts
 *  16. duplicate_expense_claim     — same employee submitting exact non-round expense claims within a short reuse window
 *  17. post_termination_payroll    — flat payroll continuing after final/separation pay (or regime shift) with zero activity
 *  18. year_end_reserve_release    — material period-end liability reserve/accrual releases into operating expense/COGS
 *  19. split_expense_claim         — repeated consecutive-day sub-limit expense claim pairs summing above second-approval limit
 *  20. supplier_velocity_shift     — established normal-term supplier abruptly shifting to urgent fast-paid invoices
 *  21. offcycle_payroll            — repeated extra/off-cycle payslips in non-bonus months for an individual employee
 *  22. invoice_overpayment         — AP invoices paid >= 1.5x billed amount across multiple non-reversed disbursements
 *  23. deferred_revenue_release    — material year-end manual releases from deferred/unearned revenue into revenue
 *
 * Every detector:
 *   - Can be switched ON/OFF independently via `DetectorV1Switches`.
 *   - Marks itself `available: false` with an explicit `unavailableReason` whenever required tables/fields are absent.
 *   - Returns structured findings: `{ personId, txId, reason, settlingDocument, patternId, weight, baseRate }`.
 *   - Runs both as ClickHouse SQL (`runDetectorsV1`) on `Db` and in-memory (`runDetectorsV1OnFree`) on `FreeRecords`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Dataset, Lead, type PatternId } from "@audit-clue/contracts";
import type { FreeRecords, LedgerLine } from "../benchmark/types.ts";
import type { Db } from "../db.ts";
import { delegationCovers, type DelegationWindow } from "../evidence/proof.ts";
import { inside } from "../safe-path.ts";
import { canonicalLedger } from "./memo.ts";
import { type SchemeFinding, schemeFirst } from "./scheme-first.ts";

export const DETECTOR_V1_IDS = [
  "ghost_payroll",
  "duplicate_ap_altered",
  "manual_wires",
  "goods_3way_bypass_fast_pay",
  "revenue_cutoff_cn",
  "price_drift",
  "split_po",
  "capitalized_opex",
  "stock_count_outliers",
  "parent_line_splits",
  "expense_near_limit",
  "payroll_peer_outlier",
  "year_end_reclass",
  "shell_service_supplier",
  "roundtrip_sales_funding",
  "duplicate_expense_claim",
  "post_termination_payroll",
  "year_end_reserve_release",
  "split_expense_claim",
  "supplier_velocity_shift",
  "offcycle_payroll",
  "invoice_overpayment",
  "deferred_revenue_release",
] as const;

export type DetectorV1Id = (typeof DETECTOR_V1_IDS)[number];

/** Independent on/off toggle for each deterministic detector (omitted keys default to `true`). */
export type DetectorV1Switches = Partial<Record<DetectorV1Id, boolean>>;

export type DetectorFinding = {
  detectorId: DetectorV1Id;
  patternId: PatternId;
  personId: string;
  txId: string;
  additionalTxIds?: string[];
  reason: string;
  /** Which supporting PBC document(s) would decisively settle (confirm or refute) this finding. */
  settlingDocument: string;
  zipPaths: string[];
  weight: number;
  baseRate: number;
};

export type DetectorRunResult = {
  detectorId: DetectorV1Id;
  available: boolean;
  unavailableReason: string | null;
  findings: DetectorFinding[];
  /** Read-only ClickHouse SQL template associated with this detector (for auditability/inspection). */
  sqlTemplate: string;
};

export type DetectorV1Options = {
  switches?: DetectorV1Switches;
  /** Optional policy-derived thresholds (fall back to policy HTML parsing or defaults). */
  goodsThreeWayLimit?: number;
  /** Second-approval limit for expense claims (falls back to POL-EXP parsing, then 500). */
  expenseLimit?: number;
  fiscalYearEnd?: string;
  /** Optional unpacked records folder for reading policy HTMLs when running against ClickHouse. */
  recordsDir?: string;
};

const PERSON_ID_RE = /\((p-\d+)\)/;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const pushMap = <K, V>(map: Map<K, V[]>, key: K, val: V): void => {
  const arr = map.get(key);
  if (arr) arr.push(val);
  else map.set(key, [val]);
};
const pushMapAll = <K, V>(map: Map<K, V[]>, key: K, vals: readonly V[]): void => {
  if (!vals.length) return;
  const arr = map.get(key);
  if (arr) arr.push(...vals);
  else map.set(key, [...vals]);
};

const isEnabled = (id: DetectorV1Id, switches?: DetectorV1Switches) => switches?.[id] !== false;

function median(vals: number[]): number {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function mad(vals: number[], med: number): number {
  return median(vals.map((v) => Math.abs(v - med)));
}

const isoDayMsCache = new Map<string, number>();

function isoDayMs(dateStr: string): number {
  const hit = isoDayMsCache.get(dateStr);
  if (hit !== undefined) return hit;
  if (isoDayMsCache.size > 4096) isoDayMsCache.clear();
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  isoDayMsCache.set(dateStr, ms);
  return ms;
}

function daysBetween(a: string, b: string): number {
  if (!a || !b) return NaN;
  const ta = isoDayMs(a);
  const tb = isoDayMs(b);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return NaN;
  return Math.round((tb - ta) / 86_400_000);
}

function isAlteredInvoiceRef(a: string, b: string): boolean {
  const na = a.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const nb = b.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!na || !nb) return false;
  if (na === nb) return true;
  if ((nb.startsWith(na) && nb.length - na.length <= 3) || (na.startsWith(nb) && na.length - nb.length <= 3)) {
    return true;
  }
  if (na.replace(/0+/g, "0") === nb.replace(/0+/g, "0")) return true;
  // Same numeric core (e.g. INV638074 vs IN638074 or A720787 vs A720787R), minimum 4 digits.
  const da = na.replace(/[^0-9]/g, "");
  const db = nb.replace(/[^0-9]/g, "");
  return da.length >= 4 && da === db;
}

/** Parses POL-PROC three-way match threshold dynamically from policy HTML/Markdown if present (multi-currency). */
export function parseGoodsThreeWayLimit(policies: Record<string, string>, fallback = 25_000): number {
  const html =
    policies["policy/POL-PROC.html"] ??
    Object.entries(policies).find(([k]) => /POL-PROC|policy-proc/i.test(k))?.[1] ??
    "";
  const m = html.match(/below\s+(?:(?:USD|EUR|GBP|CHF|CAD|AUD)\s*|[€£$]\s*)([\d,]+(?:\.\d+)?)/i);
  if (!m) return fallback;
  const parsed = Number(m[1]!.replaceAll(",", ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Expense second-approval limit from the expense policy HTML/Markdown ("Second approval from … <CCY> n"). */
export function parseExpenseLimit(policies: Record<string, string>, fallback = 500): number {
  const html = Object.entries(policies).find(([k]) => /POL-EXP|policy-exp/i.test(k))?.[1] ?? "";
  const m = html.match(
    /Second approval from[\s\S]{0,80}?(?:(?:USD|EUR|GBP|CHF|CAD|AUD)\s*|[€£$]\s*)([\d,]+(?:\.\d+)?)/i,
  );
  const parsed = Number(m?.[1]?.replaceAll(",", ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// General Chart-of-Accounts predicates (format-free across Practice codes & numbered/descriptive CoAs).
const isCashAcct = (a: string) =>
  /\b(?:cash|bank|checking|operating\s+bank|petty\s+cash)\b/i.test(a) &&
  !/\b(?:bank\s+(?:fee|charge|loan|debt|interest)|charges|fee|fees|interest|loan|payable|receivable)\b/i.test(a);
const isApAcct = (a: string) =>
  /\b(?:ap\s*\d+|accounts?\s+payable|trade\s+payables?|vendor\s+payables?|creditors)\b/i.test(a);
const isArAcct = (a: string) =>
  /\b(?:ar\s*\d+|accounts?\s+receivable|trade\s+receivables?|customer\s+receivables?|debtors|receivables?)\b/i.test(a);
const isRevenueAcct = (a: string) =>
  /\b(?:revenue|product\s+sales|service\s+sales|sales\s+revenue|turnover|sales\s+income|sales\s+returns?|returns?\s+and\s+allowances?)\b/i.test(
    a,
  ) && !/\b(?:deferred|unearned|tax|payable|receivable|cost\s+of)\b/i.test(a);
const isCogsAcct = (a: string) => /\b(?:cogs|cost\s+of\s+(?:goods\s+sold|sales|revenue|services))\b/i.test(a);
const isFixedAssetAcct = (a: string) =>
  /\b(?:fixed\s+assets?|buildings?|land|equipment|machinery|pp&e|property,?\s+plant|capital\s+assets?|leasehold\s+improvements?)\b/i.test(
    a,
  );
const isPrepaidDeferredAcct = (a: string) =>
  /\b(?:prepaid|pre-?payment|deferred\s+(?:\w+\s+){0,2}(?:expense|cost|charge)s?)\b/i.test(a) &&
  !/\b(?:deferred\s+revenue|unearned|tax|payable|liability)\b/i.test(a);
const isDeferredRevAcct = (a: string) =>
  /(?:defer\w*\s+(?:rev\w*|inc\w*|contract)|unearned\s+(?:rev\w*|inc\w*|contract|cust\w*|deposit\w*)|customer\s+(?:deposit\w*|prepay\w*|advance\w*)|contract\s+liabilit\w*)/i.test(
    a,
  ) && !/\b(?:cash|bank|fixed\s+asset|prepaid\s+exp|receivable)\b/i.test(a);
const isInventoryAdjAcct = (a: string) =>
  /\b(?:inventory\s+adj\w*|stock\s+count|inventory\s+(?:shrinkage|write-?off|variance|loss)|shrinkage)\b/i.test(a);
const isDisposalScrapAcct = (a: string) =>
  /(?:loss\s+on\s+(?:asset\s+|equipment\s+)?disposal|scrap(?:\s+and\s+asset\s+disposal|\s+loss|\s+write[- ]?off)?|asset\s+(?:disposal|write[- ]?off|retirement|impairment)|equipment\s+(?:disposal|scrap|write[- ]?off)|disposal\s+loss)/i.test(
    a,
  );
const isWagesAcct = (a: string) =>
  /\b(?:wages?|salar\w*|payroll\s+(?:exp|cost)|staff\s+costs?|compensation)\b/i.test(a) &&
  !/\b(?:payable|accrued|tax|withholding)\b/i.test(a);

/** Default payment terms (days) from the payments policy HTML/Markdown ("payment terms … n days"). */
export function parsePaymentTermsDays(policies: Record<string, string>, fallback = 30): number {
  const html = Object.entries(policies).find(([k]) => /POL-PAY|policy-pay/i.test(k))?.[1] ?? "";
  const m = html.match(/(?:default\s+)?payment\s+terms[\s\S]{0,60}?(\d{1,3})\s*days/i);
  const parsed = Number(m?.[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** O(1)-amortized format-free company name matcher indexed by longest alphanumeric token. */
function buildEntityMatcher(names: string[]): (memo: string) => string | null {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  const byToken = new Map<string, Array<{ name: string; lower: string }>>();
  const fallback: Array<{ name: string; lower: string }> = [];
  for (const name of sorted) {
    const lower = name.toLowerCase();
    const toks = lower.match(/[a-z0-9]{2,}/g) ?? [];
    if (!toks.length) {
      fallback.push({ name, lower });
      continue;
    }
    let bestTok = toks[0]!;
    for (const t of toks) if (t.length > bestTok.length) bestTok = t;
    const list = byToken.get(bestTok);
    if (list) list.push({ name, lower });
    else byToken.set(bestTok, [{ name, lower }]);
  }
  return (memo: string): string | null => {
    const lower = memo.toLowerCase();
    const toks = lower.match(/[a-z0-9]{2,}/g);
    let best: string | null = null;
    if (toks) {
      const seenTok = new Set<string>();
      for (const t of toks) {
        if (seenTok.has(t)) continue;
        seenTok.add(t);
        const list = byToken.get(t);
        if (!list) continue;
        for (const cand of list) {
          if (best && cand.name.length <= best.length) break;
          if (lower.includes(cand.lower)) {
            best = cand.name;
            break;
          }
        }
      }
    }
    for (const cand of fallback) {
      if (best && cand.name.length <= best.length) break;
      if (lower.includes(cand.lower)) {
        best = cand.name;
        break;
      }
    }
    return best;
  };
}

/** How many standard deviations `k` of `n` lies above a base rate `p` (binomial normal approximation). */
const zScore = (k: number, n: number, p: number) =>
  n && p > 0 && p < 1 ? (k - n * p) / Math.sqrt(n * p * (1 - p)) : 0;

/** Reference ClickHouse SQL templates for each of the 21 v1 detectors (all strictly read-only). */
export const DETECTOR_SQL_TEMPLATES: Record<DetectorV1Id, string> = {
  ghost_payroll: `WITH pay AS (
    SELECT extract(memo, 'employee ([0-9]+)') AS emp, count() AS n, min(posting_date) AS first_d,
      stddevPop(toFloat64(debit)) AS pay_std, any(tx_id) AS sample_tx
    FROM ledger WHERE source = 'Payroll' AND debit > 0 GROUP BY emp
  ), exp AS (
    SELECT DISTINCT extract(memo, 'employee ([0-9]+)') AS emp FROM ledger WHERE source = 'Expense Claims'
  )
  SELECT p.person_id, p.manager, pay.sample_tx, pay.n, pay.first_d, pay.pay_std
  FROM pay JOIN persons AS p ON p.employee_no = pay.emp LEFT JOIN exp ON exp.emp = pay.emp
  WHERE pay.n >= 3 AND pay.pay_std < 0.01 AND exp.emp = '' AND p.title ILIKE '%technician%' OR p.title ILIKE '%operator%'`,

  duplicate_ap_altered: `WITH ap AS (
    SELECT tx_id, min(posting_date) AS dt, any(document_number) AS inv, any(extract(memo, '^(.*) inv ')) AS sup,
      round(sum(toFloat64(credit)), 2) AS amt, any(preparer_id) AS prep, any(approver_id) AS appr
    FROM ledger WHERE source = 'Accounts Payable' AND credit > 0 AND position(lower(memo), 'reversal') = 0
    GROUP BY tx_id
  )
  SELECT a.sup, a.amt, a.tx_id AS tx1, b.tx_id AS tx2, a.inv AS inv1, b.inv AS inv2, b.approver_id, b.preparer_id
  FROM ap AS a JOIN ap AS b ON a.sup = b.sup AND a.amt = b.amt AND b.dt > a.dt AND dateDiff('day', a.dt, b.dt) BETWEEN 3 AND 30
  WHERE a.inv != b.inv`,

  manual_wires: `SELECT tx_id, min(posting_date) AS dt, any(preparer_id) AS prep, any(approver_id) AS appr,
    any(memo) AS memo, sum(toFloat64(debit)) AS amt
  FROM ledger WHERE source = 'General' AND startsWith(document_number, 'WIRE-') AND debit > 0
  GROUP BY tx_id ORDER BY dt`,

  goods_3way_bypass_fast_pay: `WITH ap AS (
    SELECT tx_id, min(posting_date) AS inv_d, any(extract(memo, '^(.*) inv ')) AS sup,
      any(document_number) AS inv, sum(toFloat64(credit)) AS amt, any(approver_id) AS appr, any(preparer_id) AS prep
    FROM ledger WHERE source = 'Accounts Payable' AND credit > 0 GROUP BY tx_id
  ), cd AS (
    SELECT any(extract(memo, 'AP pymt - (.*) inv ')) AS sup, any(extract(memo, ' inv (\\\\S+)$')) AS inv, min(posting_date) AS pay_d
    FROM ledger WHERE source = 'Cash Disbursements' AND debit > 0 GROUP BY tx_id
  )
  SELECT ap.tx_id, ap.sup, ap.amt, ap.appr, ap.prep, dateDiff('day', ap.inv_d, cd.pay_d) AS lag
  FROM ap JOIN suppliers AS s ON s.name = ap.sup LEFT JOIN cd ON cd.sup = ap.sup AND cd.inv = ap.inv
  WHERE s.category = 'goods' AND ap.amt < {limit:Float64} AND ap.appr IS NOT NULL AND lag <= 5`,

  revenue_cutoff_cn: `WITH s AS (
    SELECT tx_id, min(posting_date) AS inv_d, any(document_number) AS inv, any(preparer_id) AS prep,
      any(extract(memo, 'SR ([0-9]+)')) AS sr_emp, sum(toFloat64(credit)) AS amt
    FROM ledger WHERE source = 'Sales' AND credit > 0 AND account ILIKE '%SERVICE REVENUE%' GROUP BY tx_id
  ), ship AS (
    SELECT extract(memo, 'for (INV-[0-9A-Za-z-]+)') AS inv, min(posting_date) AS ship_d
    FROM ledger WHERE source = 'Inventory' AND account ILIKE '%COGS%' AND debit > 0 GROUP BY inv
  )
  SELECT s.tx_id, s.inv_d, ship.ship_d, s.prep, s.sr_emp, s.amt
  FROM s JOIN ship ON ship.inv = s.inv WHERE ship.ship_d > s.inv_d`,

  price_drift: `SELECT tx_id, posting_date, memo, debit, credit, preparer_id, approver_id
  FROM ledger WHERE source = 'Accounts Payable' AND debit > 0 ORDER BY posting_date`,

  split_po: `WITH ap AS (
    SELECT tx_id, min(posting_date) AS dt, any(extract(memo, '^(.*) inv ')) AS sup,
      sum(toFloat64(credit)) AS amt, any(preparer_id) AS prep, any(approver_id) AS appr
    FROM ledger WHERE source = 'Accounts Payable' AND credit > 0 GROUP BY tx_id
  )
  SELECT a.sup, a.tx_id, b.tx_id AS tx2, a.amt + b.amt AS combined, a.prep, a.appr
  FROM ap AS a JOIN ap AS b ON a.sup = b.sup AND b.dt >= a.dt AND b.dt <= addDays(a.dt, 7) AND a.tx_id < b.tx_id
  WHERE a.amt < {limit:Float64} AND b.amt < {limit:Float64} AND (a.amt + b.amt) > {limit:Float64}`,

  capitalized_opex: `SELECT tx_id, min(posting_date) AS dt, any(memo) AS memo, sum(toFloat64(debit)) AS amt,
    any(preparer_id) AS prep, any(approver_id) AS appr
  FROM ledger WHERE (account ILIKE '%FIXED ASSET%' OR account ILIKE '%BUILDINGS%' OR account ILIKE '%LAND%') AND debit > 0
  GROUP BY tx_id`,

  stock_count_outliers: `SELECT tx_id, min(posting_date) AS dt, any(memo) AS memo, sum(toFloat64(debit)) AS amt,
    any(preparer_id) AS prep, any(approver_id) AS appr
  FROM ledger WHERE account ILIKE '%INVENTORY ADJ%' AND debit > 0 GROUP BY tx_id`,

  parent_line_splits: `SELECT tx_id, min(posting_date) AS dt, any(source) AS source, any(memo) AS memo,
    any(preparer_id) AS prep, any(approver_id) AS appr, countIf(line_id != parent_line_id) AS split_lines
  FROM ledger GROUP BY tx_id HAVING split_lines > 0`,

  expense_near_limit: `SELECT extract(memo, 'employee ([0-9]+)') AS emp, count() AS claims,
    countIf(amt >= 0.9 * {limit:Float64} AND amt < {limit:Float64} AND round(amt * 100) % 100 != 0) AS near
  FROM (SELECT tx_id, any(memo) AS memo, sum(toFloat64(debit)) AS amt FROM ledger
        WHERE source = 'Expense Claims' GROUP BY tx_id)
  GROUP BY emp`,

  payroll_peer_outlier: `SELECT extract(memo, 'employee ([0-9]+)') AS emp, avg(amt) AS avg_pay, min(dt) AS first_pay
  FROM (SELECT tx_id, min(posting_date) AS dt, any(memo) AS memo, sum(toFloat64(debit)) AS amt FROM ledger
        WHERE source = 'Payroll' GROUP BY tx_id)
  GROUP BY emp`,

  year_end_reclass: `SELECT tx_id, min(posting_date) AS dt, any(preparer_id) AS prep, any(approver_id) AS appr,
    groupArrayIf(account, debit > 0) AS dr, groupArrayIf(account, credit > 0) AS cr
  FROM ledger GROUP BY tx_id
  HAVING prep = appr AND abs(dateDiff('day', dt, toDate({fiscal_year_end:String}))) <= 30
    AND arrayExists(a -> a ILIKE '%asset%', dr) AND NOT arrayExists(a -> a ILIKE '%cash%' OR a ILIKE '%payable%', cr)`,

  shell_service_supplier: `WITH ap AS (
    SELECT tx_id, min(posting_date) AS inv_d, any(extract(memo, '^(.*) inv ')) AS sup,
      any(document_number) AS inv, round(sum(toFloat64(credit)), 2) AS amt, any(approver_id) AS appr
    FROM ledger WHERE source = 'Accounts Payable' AND credit > 0 GROUP BY tx_id
  ), cd AS (
    SELECT any(extract(memo, 'AP pymt - (.*) inv ')) AS sup, any(extract(memo, ' inv (\\\\S+)$')) AS inv, min(posting_date) AS pay_d
    FROM ledger WHERE source = 'Cash Disbursements' AND debit > 0 GROUP BY tx_id
  )
  SELECT ap.sup, count() AS n, quantileExact(0.5)(dateDiff('day', ap.inv_d, cd.pay_d)) AS med_lag, any(ap.tx_id) AS sample_tx
  FROM ap JOIN suppliers AS s ON s.name = ap.sup JOIN cd ON cd.sup = ap.sup AND cd.inv = ap.inv
  WHERE s.category = 'services' AND round(ap.amt * 100) % 1000 = 0
  GROUP BY ap.sup HAVING n BETWEEN 2 AND 12 AND med_lag <= 12`,

  roundtrip_sales_funding: `WITH cr AS (
    SELECT tx_id, min(posting_date) AS dt, any(memo) AS memo, round(sumIf(toFloat64(debit), account ILIKE '%cash%'), 2) AS amt
    FROM ledger WHERE source = 'Cash Receipts' GROUP BY tx_id HAVING amt > 0
  ), outf AS (
    SELECT tx_id, min(posting_date) AS dt, any(memo) AS memo, round(sumIf(toFloat64(credit), account ILIKE '%cash%'), 2) AS amt
    FROM ledger WHERE source IN ('Cash Disbursements', 'General') GROUP BY tx_id HAVING amt > 0
  )
  SELECT cr.tx_id AS receipt_tx, outf.tx_id AS outflow_tx, outf.dt AS out_d, cr.dt AS rec_d, outf.amt AS out_amt, cr.amt AS rec_amt
  FROM cr JOIN outf ON abs(outf.amt - cr.amt) <= cr.amt * 0.03 AND dateDiff('day', outf.dt, cr.dt) BETWEEN 0 AND 6`,

  duplicate_expense_claim: `WITH ec AS (
    SELECT tx_id, min(posting_date) AS dt, any(document_number) AS doc_no,
      extract(memo, 'employee ([0-9]+)') AS emp, round(sum(toFloat64(debit)), 2) AS amt
    FROM ledger WHERE source = 'Expense Claims' AND debit > 0 GROUP BY tx_id
  )
  SELECT a.emp, a.amt, a.tx_id AS tx1, b.tx_id AS tx2, dateDiff('day', a.dt, b.dt) AS gap
  FROM ec AS a JOIN ec AS b ON a.emp = b.emp AND a.amt = b.amt AND a.tx_id != b.tx_id
    AND a.doc_no != b.doc_no AND dateDiff('day', a.dt, b.dt) BETWEEN 0 AND 24
  WHERE round(a.amt * 100) % 100 != 0 AND a.amt >= 20`,

  post_termination_payroll: `SELECT extract(memo, 'employee ([0-9]+)') AS emp, tx_id, min(posting_date) AS dt,
    any(memo) AS memo, round(sumIf(toFloat64(debit), account ILIKE '%wage%' OR account ILIKE '%salar%'), 2) AS amt
  FROM ledger WHERE source = 'Payroll' AND debit > 0 GROUP BY emp, tx_id ORDER BY emp, dt`,

  year_end_reserve_release: `SELECT tx_id, min(posting_date) AS dt, any(preparer_id) AS prep, any(approver_id) AS appr,
    sum(toFloat64(debit)) AS amt, groupArrayIf(account, debit > 0) AS dr, groupArrayIf(account, credit > 0) AS cr
  FROM ledger WHERE source = 'General' GROUP BY tx_id
  HAVING dateDiff('day', dt, toDate({fiscal_year_end:String})) BETWEEN 0 AND 30
    AND arrayExists(a -> a ILIKE '%accru%' OR a ILIKE '%provis%' OR a ILIKE '%reserv%' OR a ILIKE '%warrant%' OR a ILIKE '%defer%', dr)
    AND NOT arrayExists(a -> a ILIKE '%cash%' OR a ILIKE '%payable%' OR a ILIKE '%receivable%' OR a ILIKE '%revenue%', cr)`,

  split_expense_claim: `WITH ec AS (
    SELECT tx_id, min(posting_date) AS dt, any(document_number) AS doc_no,
      extract(memo, 'employee ([0-9]+)') AS emp, round(sum(toFloat64(debit)), 2) AS amt
    FROM ledger WHERE source = 'Expense Claims' AND debit > 0 GROUP BY tx_id
  )
  SELECT a.emp, a.tx_id AS tx1, b.tx_id AS tx2, a.amt AS amt1, b.amt AS amt2, dateDiff('day', a.dt, b.dt) AS gap
  FROM ec AS a JOIN ec AS b ON a.emp = b.emp AND a.tx_id != b.tx_id AND a.doc_no != b.doc_no
    AND dateDiff('day', a.dt, b.dt) BETWEEN 0 AND 2
  WHERE a.amt < {limit:Float64} AND b.amt < {limit:Float64} AND (a.amt + b.amt) > {limit:Float64}`,

  supplier_velocity_shift: `WITH ap AS (
    SELECT tx_id, min(posting_date) AS inv_d, any(extract(memo, '^(.*) inv ')) AS sup,
      any(document_number) AS inv, round(sum(toFloat64(credit)), 2) AS amt
    FROM ledger WHERE source = 'Accounts Payable' AND credit > 0 GROUP BY tx_id
  ), cd AS (
    SELECT any(extract(memo, 'AP pymt - (.*) inv ')) AS sup, any(extract(memo, ' inv (\\\\S+)$')) AS inv, min(posting_date) AS pay_d
    FROM ledger WHERE source = 'Cash Disbursements' AND debit > 0 GROUP BY tx_id
  )
  SELECT ap.sup, ap.tx_id, ap.inv_d, dateDiff('day', ap.inv_d, cd.pay_d) AS lag
  FROM ap JOIN cd ON cd.sup = ap.sup AND cd.inv = ap.inv ORDER BY ap.sup, ap.inv_d`,

  offcycle_payroll: `SELECT extract(memo, 'employee ([0-9]+)') AS emp, substring(toString(posting_date), 1, 7) AS ym,
    count() AS runs, groupArray(tx_id) AS txs
  FROM (SELECT tx_id, min(posting_date) AS posting_date, any(memo) AS memo FROM ledger
        WHERE source = 'Payroll' AND debit > 0 GROUP BY tx_id)
  GROUP BY emp, ym HAVING runs >= 2`,

  invoice_overpayment: `WITH ap AS (
    SELECT any(extract(memo, '^(.*) inv ')) AS sup, any(document_number) AS inv, round(sum(toFloat64(credit)), 2) AS billed
    FROM ledger WHERE source = 'Accounts Payable' AND credit > 0 GROUP BY tx_id
  ), cd AS (
    SELECT any(extract(memo, 'AP pymt - (.*) inv ')) AS sup, any(extract(memo, ' inv (\\\\S+)$')) AS inv,
      count() AS n_pay, round(sum(toFloat64(credit)), 2) AS paid, groupArray(tx_id) AS txs
    FROM ledger WHERE source = 'Cash Disbursements' AND credit > 0 GROUP BY sup, inv HAVING n_pay >= 2
  )
  SELECT cd.sup, cd.inv, sum(ap.billed) AS billed, any(cd.paid) AS paid, any(cd.txs) AS txs
  FROM cd JOIN ap ON ap.sup = cd.sup AND ap.inv = cd.inv GROUP BY cd.sup, cd.inv HAVING paid >= billed * 1.5`,

  deferred_revenue_release: `SELECT tx_id, min(posting_date) AS dt, any(preparer_id) AS prep, round(sum(toFloat64(debit)), 2) AS amt
  FROM ledger WHERE source = 'General' AND debit > 0
    AND match(lower(toString(account)), 'defer.*(rev|inc|contract)|unearned|customer.*(deposit|prepay|advance)')
  GROUP BY tx_id ORDER BY dt DESC`,
};

function peerRate(flagged: Set<string>, pop: string[], titles: Map<string, string>, pid: string): number {
  const t = titles.get(pid);
  let peers = pop.filter((p) => titles.get(p) === t);
  if (peers.length < 3) peers = pop;
  return peers.filter((p) => flagged.has(p)).length / Math.max(peers.length, 1);
}

/** Runs all enabled deterministic v1 detectors directly on in-memory `FreeRecords` (used by benchmark & tests). */
export function runDetectorsV1OnFree(records: FreeRecords, opts: DetectorV1Options = {}): DetectorRunResult[] {
  // Memos in the one wording the rules below read, whatever wording the company uses.
  const free: FreeRecords = { ...records, ledger: canonicalLedger(records) };
  const switches = opts.switches;
  const results: DetectorRunResult[] = [];
  const titles = new Map(free.staff.map((p) => [p.personId, p.title]));
  const empToPerson = new Map(free.staff.map((p) => [p.employeeNo, p.personId]));
  const managerByPerson = new Map(free.staff.map((p) => [p.personId, p.managerId]));
  const hrPeople = free.staff
    .filter((p) => /hr/i.test(p.title) || /hr/i.test(p.department))
    .map((p) => p.personId)
    .sort();
  const supByName = new Map(free.suppliers.map((s) => [s.name, s]));
  const matchSupName = buildEntityMatcher(free.suppliers.map((s) => s.name));
  const matchCustName = buildEntityMatcher(free.customers.map((c) => c.name));
  const disclosedSups = new Set(free.disclosures.map((d) => d.supplier));
  const disclosedSupIds = new Set(free.disclosures.map((d) => d.supplierId).filter(Boolean));
  const goodsLimit = opts.goodsThreeWayLimit ?? parseGoodsThreeWayLimit(free.policies, 25_000);
  const policyPaymentTerms = parsePaymentTermsDays(free.policies, 30);
  const fyEnd = opts.fiscalYearEnd ?? free.fiscalYearEnd;

  // Format-free entity extractors: match against free directories so reworded memos work identically.
  const extractEmpNo = (memo: string): string | null =>
    (memo.match(/\d{4,}/g) ?? []).find((t) => empToPerson.has(t)) ??
    memo.match(/(?:employee|emp\s*#|SR)\s*(\d+)/i)?.[1] ??
    null;
  const extractSupName = (memo: string): string | null =>
    matchSupName(memo) ?? memo.match(/^(.+?)\s+inv\s+/i)?.[1]?.trim() ?? null;
  const extractCustName = (memo: string): string | null => matchCustName(memo);
  const extractInvTokens = (memo: string): string[] => memo.match(/[A-Za-z0-9][\w/-]*\d[\w/-]*/g) ?? [];

  // Delegations map (date window + scope/amount ceiling)
  const delegs = new Map<string, DelegationWindow[]>();
  for (const d of free.delegations) {
    const to = d.to.match(PERSON_ID_RE)?.[1];
    if (to) pushMap(delegs, to, { validFrom: d.validFrom, validTo: d.validTo, scope: d.scope });
  }
  const isDelegated = (pid: string, day: string, source?: string, amount?: number) =>
    (delegs.get(pid) ?? []).some((d) => delegationCovers(d, day, source, amount));

  const rawMemoByTx = new Map<string, string>();
  const sortedRawLedger = [...records.ledger].sort(
    (a, b) => a.entryNumber.localeCompare(b.entryNumber) || a.line - b.line,
  );
  for (const l of sortedRawLedger) {
    if (!rawMemoByTx.has(l.entryNumber)) rawMemoByTx.set(l.entryNumber, l.memo);
  }

  // Group ledger lines by entryNumber for fast, deterministic scans (sorted by txId, then line).
  type EntryAgg = {
    txId: string;
    date: string;
    source: string;
    docNo: string;
    memo: string;
    rawMemo: string;
    preparerId: string | null;
    approverId: string | null;
    lines: LedgerLine[];
    totalDebit: number;
    totalCredit: number;
  };
  const entries = new Map<string, EntryAgg>();
  const sortedFreeLedger = [...free.ledger].sort(
    (a, b) => a.entryNumber.localeCompare(b.entryNumber) || a.line - b.line,
  );
  for (const l of sortedFreeLedger) {
    const cur = entries.get(l.entryNumber) ?? {
      txId: l.entryNumber,
      date: l.postingDate,
      source: l.source,
      docNo: l.documentNumber,
      memo: l.memo,
      rawMemo: rawMemoByTx.get(l.entryNumber) ?? l.memo,
      preparerId: l.preparerId,
      approverId: l.approverId,
      lines: [],
      totalDebit: 0,
      totalCredit: 0,
    };
    cur.lines.push(l);
    cur.totalDebit += l.debit;
    cur.totalCredit += l.credit;
    entries.set(l.entryNumber, cur);
  }
  const allEntries = [...entries.values()].sort((a, b) => a.txId.localeCompare(b.txId));

  const pushUnavailable = (id: DetectorV1Id, reason: string) => {
    results.push({
      detectorId: id,
      available: false,
      unavailableReason: reason,
      findings: [],
      sqlTemplate: DETECTOR_SQL_TEMPLATES[id],
    });
  };

  // ---- 1. ghost_payroll ----
  if (isEnabled("ghost_payroll", switches)) {
    const payEntries = allEntries.filter((e) => e.source === "Payroll");
    if (!payEntries.length || !free.staff.length) {
      pushUnavailable("ghost_payroll", "missing Payroll ledger entries or staff directory");
    } else {
      const expEmps = new Set<string>();
      for (const e of allEntries) {
        if (e.source !== "Expense Claims") continue;
        const emp = extractEmpNo(e.memo);
        if (emp) expEmps.add(emp);
      }
      const payByEmp = new Map<string, Array<{ date: string; amt: number; txId: string }>>();
      let earliestPay = "9999-99-99";
      for (const e of payEntries) {
        if (e.date < earliestPay) earliestPay = e.date;
        const emp = extractEmpNo(e.memo);
        if (!emp) continue;
        const wage = e.lines.filter((l) => isWagesAcct(l.account) && l.debit > 0).reduce((s, l) => s + l.debit, 0);
        if (wage > 0) pushMap(payByEmp, emp, { date: e.date, amt: wage, txId: e.txId });
      }
      const hourlyPop: string[] = [];
      const hits: Array<{ pid: string; emp: string; txs: string[]; firstDate: string; pay: number }> = [];
      for (const [emp, rows] of payByEmp) {
        const pid = empToPerson.get(emp);
        if (!pid) continue;
        const title = titles.get(pid) ?? "";
        const isHourly = /technician|operator|inspector|engineer|maintenance/i.test(title);
        if (!isHourly) continue;
        hourlyPop.push(pid);
        rows.sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        const mean = rows.reduce((s, r) => s + r.amt, 0) / rows.length;
        const variance = rows.reduce((s, r) => s + (r.amt - mean) ** 2, 0) / rows.length;
        const std = Math.sqrt(variance);
        const midYear = daysBetween(earliestPay, rows[0]!.date) >= 25;
        if (rows.length >= 3 && std < 0.01 && midYear && !expEmps.has(emp)) {
          hits.push({ pid, emp, txs: rows.map((r) => r.txId), firstDate: rows[0]!.date, pay: mean });
        }
      }
      const flagged = new Set(hits.map((h) => h.pid));
      const findings: DetectorFinding[] = hits.map((h) => {
        const base = peerRate(flagged, hourlyPop, titles, h.pid);
        const ownerPid = hrPeople[0] ?? managerByPerson.get(h.pid) ?? h.pid;
        return {
          detectorId: "ghost_payroll",
          patternId: "P5",
          personId: ownerPid,
          txId: h.txs[0]!,
          additionalTxIds: h.txs.slice(1, 3),
          reason: `Mid-year hourly hire ${h.pid} (${h.firstDate}) has flat USD ${h.pay.toFixed(2)} pay (std=0) across ${h.txs.length} cycles and 0 expense claims`,
          settlingDocument: "entry_change_history + personnel_file + account_holder",
          zipPaths: ["company/staff-directory.csv", "policy/POL-PAY.html"],
          weight: 0.92,
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "ghost_payroll",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.ghost_payroll,
      });
    }
  }

  // Build shared AP + Cash Disbursement index for detectors 2, 4, 6, 7
  const reversedEntries = new Set<string>();
  for (const l of free.ledger) {
    if (l.parentLineId && l.lineId && l.parentLineId !== l.lineId && /reversal|void|credit/i.test(l.memo)) {
      reversedEntries.add(l.parentLineId.replace(/-\d+$/, ""));
      reversedEntries.add(l.entryNumber);
    }
  }
  type ApRec = {
    txId: string;
    date: string;
    sup: string;
    inv: string;
    amt: number;
    prep: string | null;
    appr: string | null;
    payDate: string | null;
    payTxId: string | null;
    lag: number | null;
  };
  const cdByKey = new Map<string, { date: string; txId: string }>();
  const cdAllByKey = new Map<string, Array<{ date: string; txId: string; amt: number }>>();
  const cdBySupAmt = new Map<string, Array<{ date: string; txId: string }>>();
  const CD_REVERSAL_RE = /\b(reversal|void|credit\s*note|refund|returned)\b/i;
  for (const e of allEntries) {
    if (e.source !== "Cash Disbursements") continue;
    const sup = extractSupName(e.memo) ?? extractSupName(e.rawMemo);
    if (!sup) continue;
    const cashCr = e.lines.filter((l) => isCashAcct(l.account) && l.credit > 0).reduce((s, l) => s + l.credit, 0);
    const amt = Math.round((cashCr || e.totalCredit) * 100) / 100;
    const isGenuineOutflow =
      !reversedEntries.has(e.txId) && !CD_REVERSAL_RE.test(`${e.rawMemo} ${e.memo}`) && cashCr > 0 && amt > 0;
    if (amt > 0) {
      const ak = `${sup}|${amt.toFixed(2)}`;
      const list = cdBySupAmt.get(ak);
      if (list) list.push({ date: e.date, txId: e.txId });
      else cdBySupAmt.set(ak, [{ date: e.date, txId: e.txId }]);
    }
    const toks = new Set(extractInvTokens(`${e.docNo} ${e.rawMemo} ${e.memo}`));
    for (const tok of toks) {
      const k = `${sup}|${tok}`;
      const prev = cdByKey.get(k);
      if (!prev || e.date < prev.date) cdByKey.set(k, { date: e.date, txId: e.txId });
      if (isGenuineOutflow) {
        const allList = cdAllByKey.get(k);
        if (allList) allList.push({ date: e.date, txId: e.txId, amt });
        else cdAllByKey.set(k, [{ date: e.date, txId: e.txId, amt }]);
      }
    }
  }
  for (const list of cdBySupAmt.values())
    list.sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
  for (const list of cdAllByKey.values())
    list.sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));

  const apRecs: ApRec[] = [];
  const apBySupInv = new Map<string, ApRec>();
  const apBySupAmt = new Map<string, ApRec[]>();
  const usedCdFallback = new Set<string>();
  for (const e of allEntries) {
    if (e.source !== "Accounts Payable" || reversedEntries.has(e.txId)) continue;
    if (/\b(reversal|void|credit note|correction)\b/i.test(e.memo)) continue;
    const apCr = e.lines.filter((l) => isApAcct(l.account) && l.credit > 0).reduce((s, l) => s + l.credit, 0);
    if (apCr <= 0) continue;
    const sup = extractSupName(e.memo);
    const inv = e.docNo || e.memo.match(/\binv\s+(\S+)/i)?.[1] || "";
    if (!sup || !inv) continue;
    const amt = Math.round(apCr * 100) / 100;
    let pay = cdByKey.get(`${sup}|${inv}`) ?? null;
    if (!pay) {
      const cands = cdBySupAmt.get(`${sup}|${amt.toFixed(2)}`);
      if (cands) {
        for (const c of cands) {
          if (usedCdFallback.has(c.txId)) continue;
          const g = daysBetween(e.date, c.date);
          if (g >= 0 && g <= 90) {
            pay = c;
            usedCdFallback.add(c.txId);
            break;
          }
        }
      }
    }
    const payDate = pay?.date ?? null;
    const payTxId = pay?.txId ?? null;
    const lag = payDate ? daysBetween(e.date, payDate) : null;
    const rec: ApRec = {
      txId: e.txId,
      date: e.date,
      sup,
      inv,
      amt,
      prep: e.preparerId,
      appr: e.approverId,
      payDate,
      payTxId,
      lag,
    };
    apRecs.push(rec);
    if (!apBySupInv.has(`${sup}|${inv}`)) apBySupInv.set(`${sup}|${inv}`, rec);
    const ak = `${sup}|${amt.toFixed(2)}`;
    const list = apBySupAmt.get(ak);
    if (list) list.push(rec);
    else apBySupAmt.set(ak, [rec]);
  }

  // ---- 2. duplicate_ap_altered ----
  if (isEnabled("duplicate_ap_altered", switches)) {
    if (!apRecs.length) {
      pushUnavailable("duplicate_ap_altered", "missing Accounts Payable entries");
    } else {
      const bySupAmt = new Map<string, ApRec[]>();
      for (const r of apRecs) {
        pushMap(bySupAmt, `${r.sup}|${r.amt.toFixed(2)}`, r);
      }
      const pairsBySup = new Map<string, Array<{ first: ApRec; second: ApRec; gap: number }>>();
      for (const group of bySupAmt.values()) {
        if (group.length < 2) continue;
        group.sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        for (let i = 0; i < group.length - 1; i++) {
          const a = group[i]!;
          const b = group[i + 1]!;
          const gap = daysBetween(a.date, b.date);
          if (
            a.inv !== b.inv &&
            gap >= 1 &&
            gap <= 35 &&
            isAlteredInvoiceRef(a.inv, b.inv) &&
            (b.payDate !== null || a.payDate !== null)
          ) {
            pushMap(pairsBySup, a.sup, { first: a, second: b, gap });
          }
        }
      }
      const findings: DetectorFinding[] = [];
      const supPop = [...new Set(apRecs.map((r) => r.sup))];
      const flaggedSups = [...pairsBySup.entries()].filter(([, ps]) => ps.length >= 2);
      const base = flaggedSups.length / Math.max(supPop.length, 1);
      for (const [sup, pairs] of flaggedSups) {
        pairs.sort(
          (a, b) => a.gap - b.gap || b.second.amt - a.second.amt || a.second.txId.localeCompare(b.second.txId),
        );
        const sample = pairs[0]!.second;
        const actor = sample.appr ?? sample.prep ?? free.staff[0]?.personId ?? "p-00001";
        findings.push({
          detectorId: "duplicate_ap_altered",
          patternId: "P2",
          personId: actor,
          txId: sample.txId,
          additionalTxIds: pairs.slice(1, 3).map((p) => p.second.txId),
          reason: `${pairs.length} paid duplicate-amount AP pairs for ${sup} under altered invoice refs (e.g. ${pairs[0]!.first.inv} vs ${sample.inv})`,
          settlingDocument: "vendor_change_history + entry_change_history + account_holder",
          zipPaths: ["company/supplier-list.csv", "policy/POL-PAY.html"],
          weight: clamp(0.45 + 0.12 * pairs.length),
          baseRate: round3(base),
        });
      }
      results.push({
        detectorId: "duplicate_ap_altered",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.duplicate_ap_altered,
      });
    }
  }

  // ---- 3. manual_wires ----
  if (isEnabled("manual_wires", switches)) {
    const isWireSource = (src: string) => /^(?:general|treasury|property)$/i.test(src.trim());
    const isTaxOrGovMemo = (memo: string) =>
      /\b(revenue\s+authority|tax\b|property\s+tax|customs|irs|hmrc|county\s+treasurer|city\s+treasurer|municipality|payroll\s+tax|social\s+security)\b/i.test(
        memo,
      );
    const isTreasuryDebtAcct = (acct: string) =>
      /\b(interest|accrued\s+interest|loan|debt|credit\s+facility|notes?\s+payable|bonds?\s+payable|dividend|bank\s+(?:fee|charge)|lease\s+liab)/i.test(
        acct,
      );
    const isTreasuryDebtMemo = (memo: string) =>
      /\b(interest|loan|rcf|tl-\d+|principal|instal?ment|drawdown|repayment|facility|commitment\s+fee|arrangement\s+fee|dividend|lender|bank\b)\b/i.test(
        memo,
      );
    const wireEntries = allEntries.filter((e) => {
      if (!isWireSource(e.source) || reversedEntries.has(e.txId)) return false;
      const creditsCash = e.lines.some((l) => isCashAcct(l.account) && l.credit > 0);
      if (!creditsCash && !/^WIRE-/i.test(e.docNo)) return false;
      // Approved suppliers in master list are handled by AP/procurement detectors, not off-list wires.
      if (matchSupName(e.rawMemo) || matchSupName(e.memo)) return false;
      const memoAll = `${e.rawMemo} ${e.memo}`;
      if (isTaxOrGovMemo(memoAll) || e.lines.some((l) => /\bproperty\s+tax\b/i.test(l.account) && l.debit > 0)) {
        return false;
      }
      if (e.source === "General" && /\b(revenue|treasury)\b/i.test(e.memo) && !/^WIRE-/i.test(e.docNo)) return false;
      // Legitimate Treasury debt-service, bank-facility, and dividend payments carry both financing accounts and memos.
      if (
        /^treasury$/i.test(e.source) &&
        e.lines.some((l) => l.debit > 0 && isTreasuryDebtAcct(l.account)) &&
        isTreasuryDebtMemo(memoAll)
      ) {
        return false;
      }
      return true;
    });
    if (!wireEntries.length) {
      pushUnavailable("manual_wires", "no off-list General/Treasury/Property cash wire entries present");
    } else {
      const byPrepPayee = new Map<string, EntryAgg[]>();
      const wirePeerPop = new Set<string>(
        free.staff
          .filter((p) =>
            /finance|accounting|treasury|controller|property|facilities/i.test(`${p.department} ${p.title}`),
          )
          .map((p) => p.personId),
      );
      for (const e of allEntries) {
        if (isWireSource(e.source) && e.preparerId) wirePeerPop.add(e.preparerId);
      }
      const extractWirePayee = (memo: string) =>
        memo
          .replace(
            /^(?:Wire\s+payment|Wire\s+transfer|Manual\s+wire|Treasury\s+wire|Property\s+wire|Bank\s+transfer|Wire|Transfer|Payment|ACH|Disbursement)\s*[-:]\s*/i,
            "",
          )
          .split(
            /\s+(?:monthly\s+retainer|membership\s+dues|service\s+fees?|retainer|advisory|consulting|management|arrangement|facility|valuation|brokerage|escrow|deposit|fee|fees|settlement|rent|lease|dues|purchase\s+of|invoice|inv\b|ref\b|per\b|#\d|\d{4}-\d{2}|Q[1-4]\b)/i,
          )[0]!
          .trim();
      // First evaluate payee-level Property recurring rent/lease schedules across ALL preparers
      // (two clerks alternating monthly rent entry must not break the landlord's regular cadence).
      const propByPayee = new Map<string, EntryAgg[]>();
      const prepPayeeEntries: Array<{ e: EntryAgg; payee: string; srcLower: string }> = [];
      for (const e of wireEntries) {
        if (!e.preparerId) continue;
        wirePeerPop.add(e.preparerId);
        const payee = extractWirePayee(e.memo) || extractWirePayee(e.rawMemo);
        if (!payee || disclosedSups.has(payee)) continue;
        const srcLower = e.source.toLowerCase();
        prepPayeeEntries.push({ e, payee, srcLower });
        if (srcLower === "property") {
          pushMap(propByPayee, payee, e);
        }
      }
      const exemptPropertyPayees = new Set<string>();
      for (const [payee, rawRows] of propByPayee) {
        const rows = [...rawRows].sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        const anySelfOpen = rows.some(
          (r) =>
            r.preparerId &&
            r.approverId === r.preparerId &&
            !isDelegated(r.preparerId, r.date, r.source, r.totalDebit || r.totalCredit),
        );
        if (anySelfOpen) continue;
        const allRent = rows.every(
          (r) =>
            r.lines.some((l) => l.debit > 0 && /\b(rent|lease|occupancy)\b/i.test(l.account)) &&
            /\b(rent|lease|landlord|lessor)\b/i.test(`${r.rawMemo} ${r.memo}`),
        );
        const gaps: number[] = [];
        for (let i = 0; i < rows.length - 1; i++) {
          const g = daysBetween(rows[i]!.date, rows[i + 1]!.date);
          if (Number.isFinite(g) && g > 0) gaps.push(g);
        }
        const medGap = gaps.length ? median(gaps) : 0;
        const isRegularMonthlyRent =
          allRent && rows.length >= 4 && medGap >= 25 && medGap <= 35 && gaps.every((g) => Math.abs(g - medGap) <= 7);
        const isRegularQuarterlyRent =
          allRent && rows.length >= 3 && medGap >= 80 && medGap <= 100 && gaps.every((g) => Math.abs(g - medGap) <= 10);
        const isSingleRealEstateCapex =
          rows.length === 1 && rows[0]!.lines.some((l) => l.debit > 0 && /\b(land|buildings?)\b/i.test(l.account));
        if (isRegularMonthlyRent || isRegularQuarterlyRent || isSingleRealEstateCapex) {
          exemptPropertyPayees.add(payee);
        }
      }

      const preparersByGeneralPayee = new Map<string, Set<string>>();
      const generalWirePreparers = new Set<string>();
      for (const { e, payee, srcLower } of prepPayeeEntries) {
        if (srcLower === "property" && exemptPropertyPayees.has(payee)) continue;
        if (srcLower === "general" && e.preparerId) {
          generalWirePreparers.add(e.preparerId);
          let set = preparersByGeneralPayee.get(payee);
          if (!set) {
            set = new Set<string>();
            preparersByGeneralPayee.set(payee, set);
          }
          set.add(e.preparerId);
        }
        pushMap(byPrepPayee, `${e.preparerId}|${srcLower}|${payee}`, e);
      }
      const findings: DetectorFinding[] = [];
      const flaggedPids = new Set<string>();
      for (const [k, rawRows] of byPrepPayee) {
        const [pid, srcLower, payee] = k.split("|") as [string, string, string];
        const rows = [...rawRows].sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        const selfOpen = rows.filter(
          (r) => r.approverId === r.preparerId && !isDelegated(pid, r.date, r.source, r.totalDebit || r.totalCredit),
        );
        const isTreasOrProp = srcLower === "treasury" || srcLower === "property";
        const unusualAcc = rows.filter((r) => r.lines.some((l) => /FREIGHT|GENERAL/i.test(l.account)));
        const totalWireAmt = rows.reduce((s, r) => s + (r.totalCredit || r.totalDebit), 0);
        const perAgreementCount = rows.filter((r) => /\bper\s+agreement\b/i.test(`${r.rawMemo} ${r.memo}`)).length;
        // Exclusive single-preparer recurring off-list General wires (non-"per agreement") when >= 3 GL staff wire:
        // routine recurring payees rotate across preparers, whereas an off-list payee monopolized by 1 preparer is anomalous.
        const singlePrepExclusiveGeneral =
          srcLower === "general" &&
          generalWirePreparers.size >= 3 &&
          (preparersByGeneralPayee.get(payee)?.size ?? 0) === 1 &&
          rows.length >= 5 &&
          totalWireAmt >= 20_000 &&
          perAgreementCount / rows.length < 0.5;
        const triggersGeneral =
          selfOpen.length > 0 ||
          (rows.length >= 3 && rows.length <= 10 && unusualAcc.length >= 3) ||
          singlePrepExclusiveGeneral;
        const triggersTreasOrProp = isTreasOrProp && (selfOpen.length > 0 || rows.length >= 2);
        if (triggersGeneral || triggersTreasOrProp) {
          flaggedPids.add(pid);
          const byAmt = [...rows].sort((a, b) => b.totalCredit - a.totalCredit || a.txId.localeCompare(b.txId));
          const sample = (selfOpen[0] ?? byAmt[0])!;
          const earliest = rows[0]!;
          // Keep the highest-value wire first for live exposure, and retain the earliest wire for initial payee setup.
          const others = [
            ...(earliest.txId !== sample.txId ? [earliest] : []),
            ...byAmt.filter((r) => r.txId !== sample.txId && r.txId !== earliest.txId),
          ].slice(0, 2);
          const base = peerRate(flaggedPids, [...wirePeerPop], titles, pid);
          findings.push({
            detectorId: "manual_wires",
            patternId: "P13",
            personId: pid,
            txId: sample.txId,
            additionalTxIds: others.map((r) => r.txId),
            reason: `${rows.length} off-list ${sample.source} wire journal(s) to unlisted payee "${payee}" (${selfOpen.length} self-approved outside delegation${singlePrepExclusiveGeneral ? `, exclusive single preparer totaling USD ${totalWireAmt.toFixed(2)}` : ""})`,
            settlingDocument: "payee_setup + account_holder + entry_change_history + personnel_file",
            zipPaths: ["delegations/all.csv", "policy/POL-DOA.html", "company/supplier-list.csv"],
            weight:
              selfOpen.length > 0
                ? 0.95
                : singlePrepExclusiveGeneral
                  ? round3(clamp(0.76 + Math.min(0.16, rows.length * 0.005)))
                  : isTreasOrProp
                    ? 0.82
                    : 0.72,
            baseRate: round3(base),
          });
        }
      }
      results.push({
        detectorId: "manual_wires",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.manual_wires,
      });
    }
  }

  // ---- 4. goods_3way_bypass_fast_pay ----
  if (isEnabled("goods_3way_bypass_fast_pay", switches)) {
    const goodsAp = apRecs.filter((r) => supByName.get(r.sup)?.category === "goods");
    if (!goodsAp.length) {
      pushUnavailable("goods_3way_bypass_fast_pay", "missing goods-category supplier AP entries");
    } else {
      const lagsBySup = new Map<string, number[]>();
      for (const r of goodsAp) if (r.lag !== null) pushMap(lagsBySup, r.sup, r.lag);
      const allLags = goodsAp.map((r) => r.lag).filter((x): x is number => x !== null);
      const globalMedLag = median(allLags) || 30;
      const supMedBySup = new Map<string, number>();
      for (const [sup, ls] of lagsBySup) supMedBySup.set(sup, median(ls) || globalMedLag);

      const bySup = new Map<string, ApRec[]>();
      for (const r of goodsAp) {
        if (r.amt >= goodsLimit || !r.appr || r.lag === null) continue;
        const supMed = supMedBySup.get(r.sup) ?? globalMedLag;
        if (r.lag <= 5 || r.lag < supMed * 0.4) {
          pushMap(bySup, r.sup, r);
        }
      }
      const goodsSups = [...new Set(goodsAp.map((r) => r.sup))];
      const base = bySup.size / Math.max(goodsSups.length, 1);
      const findings: DetectorFinding[] = [];
      for (const [sup, rawRows] of bySup) {
        if (disclosedSups.has(sup) || rawRows.length < 2) continue;
        const rows = [...rawRows].sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        const sample = rows[0]!;
        const actor = sample.prep ?? sample.appr ?? free.staff[0]?.personId ?? "p-00001";
        let minLag = Infinity;
        for (const r of rows) if (r.lag! < minLag) minLag = r.lag!;
        findings.push({
          detectorId: "goods_3way_bypass_fast_pay",
          patternId: "P1",
          personId: actor,
          txId: sample.txId,
          additionalTxIds: rows.slice(1, 3).map((r) => r.txId),
          reason: `${rows.length} goods AP invoices for ${sup} below USD ${goodsLimit} carry manual approver (bypassed 3-way match) with fast payment (min lag ${minLag} d)`,
          settlingDocument: "purchase_order + goods_receipt + payee_setup + personnel_file",
          zipPaths: ["disclosures/all.csv", "policy/POL-PROC.html"],
          weight: clamp(0.65 + 0.08 * rows.length),
          baseRate: round3(base),
        });
      }
      results.push({
        detectorId: "goods_3way_bypass_fast_pay",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.goods_3way_bypass_fast_pay,
      });
    }
  }

  // ---- 5. revenue_cutoff_cn ----
  if (isEnabled("revenue_cutoff_cn", switches)) {
    const isCreditNoteEntry = (e: EntryAgg) =>
      /^CN-/i.test(e.docNo) ||
      /\b(credit\s*note|credit\s*memo|sales\s*return)\b/i.test(`${e.rawMemo} ${e.memo}`) ||
      (/^sales/i.test(e.source) &&
        e.lines.some((l) => isArAcct(l.account) && l.credit > 0) &&
        e.lines.some((l) => isRevenueAcct(l.account) && l.debit > 0));
    const salesEntries = allEntries.filter(
      (e) =>
        /^sales/i.test(e.source) &&
        !isCreditNoteEntry(e) &&
        e.lines.some((l) => isRevenueAcct(l.account) && l.credit > 0),
    );
    const salesByDoc = new Map<string, EntryAgg>();
    const salesByCust = new Map<string, EntryAgg[]>();
    const saleRevAmt = (e: EntryAgg) =>
      Math.round(
        e.lines.filter((l) => isRevenueAcct(l.account) && l.credit > 0).reduce((s, l) => s + l.credit, 0) * 100,
      ) / 100 || e.totalDebit;
    const saleArAmt = (e: EntryAgg) =>
      Math.round(e.lines.filter((l) => isArAcct(l.account) && l.debit > 0).reduce((s, l) => s + l.debit, 0) * 100) /
        100 || saleRevAmt(e);
    for (const e of salesEntries) {
      if (e.docNo) salesByDoc.set(e.docNo, e);
      const cust = extractCustName(e.memo) ?? extractCustName(e.rawMemo);
      if (cust) {
        const list = salesByCust.get(cust);
        if (list) list.push(e);
        else salesByCust.set(cust, [e]);
      }
    }

    const shipDateByInv = new Map<string, string>();
    for (const e of allEntries) {
      if (!/inventory/i.test(e.source)) continue;
      if (!e.lines.some((l) => isCogsAcct(l.account) && l.debit > 0)) continue;
      for (const inv of extractInvTokens(`${e.rawMemo} ${e.memo}`)) {
        if (!salesByDoc.has(inv)) continue;
        const prev = shipDateByInv.get(inv);
        if (!prev || e.date < prev) shipDateByInv.set(inv, e.date);
      }
    }

    const postCloseCns = allEntries.filter((e) => {
      if (!isCreditNoteEntry(e)) return false;
      const daysAfter = daysBetween(fyEnd, e.date);
      return Number.isFinite(daysAfter) && daysAfter >= 1 && daysAfter <= 15;
    });

    if (!salesEntries.length || (!shipDateByInv.size && !postCloseCns.length)) {
      pushUnavailable(
        "revenue_cutoff_cn",
        "missing Sales revenue, Inventory COGS shipment, or post-close Credit Note records",
      );
    } else {
      const salesPeerPop = [
        ...new Set([
          ...salesEntries.map((e) => e.preparerId).filter((x): x is string => Boolean(x)),
          ...free.staff
            .filter((p) => /sales|billing|finance|account executive/i.test(`${p.department} ${p.title}`))
            .map((p) => p.personId),
        ]),
      ];

      // Path A: Pre-close Sales invoiced <= fyEnd whose Inventory COGS shipment occurred > fyEnd.
      const earlyByActor = new Map<string, Array<{ txId: string; invDate: string; shipDate: string; amt: number }>>();
      for (const e of salesEntries) {
        const shipDate = shipDateByInv.get(e.docNo);
        if (!shipDate || shipDate <= e.date) continue;
        const crossesFy = e.date <= fyEnd && shipDate > fyEnd;
        if (!crossesFy) continue;
        const actor = e.preparerId ?? empToPerson.get(extractEmpNo(e.memo) ?? "") ?? null;
        if (!actor) continue;
        earlyByActor.set(actor, [
          ...(earlyByActor.get(actor) ?? []),
          { txId: e.txId, invDate: e.date, shipDate, amt: e.totalDebit },
        ]);
      }

      // Path B: Post-close Credit Notes (1..15d after fyEnd) reversing pre-close Sales (0..14d on/before fyEnd)
      // even without Inventory COGS shipments (e.g. side-letter right-of-return / channel stuffing).
      // Mid-year invoices reversed after year-end (warranty/defect returns) are strictly excluded!
      type CnCutoffPair = { sale: EntryAgg; cn: EntryAgg; cust: string; amt: number; actor: string };
      const cnPairs: CnCutoffPair[] = [];
      const usedSales = new Set<string>();
      for (const cn of postCloseCns) {
        const cnRev =
          Math.round(
            cn.lines.filter((l) => isRevenueAcct(l.account) && l.debit > 0).reduce((s, l) => s + l.debit, 0) * 100,
          ) / 100;
        const cnAr =
          Math.round(
            cn.lines.filter((l) => isArAcct(l.account) && l.credit > 0).reduce((s, l) => s + l.credit, 0) * 100,
          ) / 100;
        const cnAmt = cnRev || cnAr || cn.totalDebit;
        if (cnAmt <= 0) continue;

        let origSale: EntryAgg | null = null;
        let explicitRefFound = false;
        for (const tok of extractInvTokens(`${cn.rawMemo} ${cn.memo}`)) {
          if (tok === cn.docNo) continue;
          const hit = salesByDoc.get(tok);
          if (hit) {
            explicitRefFound = true;
            origSale = hit;
            break;
          }
        }
        const cust =
          extractCustName(cn.memo) ?? extractCustName(cn.rawMemo) ?? (origSale ? extractCustName(origSale.memo) : null);
        if (!explicitRefFound && cust) {
          const custSales = (salesByCust.get(cust) ?? []).filter((s) => s.date <= cn.date && !usedSales.has(s.txId));
          let bestScore = Infinity;
          for (const s of custSales) {
            const sRev = saleRevAmt(s);
            const sAr = saleArAmt(s);
            const relRev = cnRev > 0 ? Math.abs(sRev - cnRev) / Math.max(sRev, cnRev) : Infinity;
            const relAr = cnAr > 0 ? Math.abs(sAr - cnAr) / Math.max(sAr, cnAr) : Infinity;
            const rel = Math.min(relRev, relAr, Math.abs(sRev - cnAmt) / Math.max(sRev, cnAmt));
            if (rel > 0.03) continue;
            const age = Math.max(0, daysBetween(s.date, cn.date));
            const score = rel * 1000 + age;
            if (score < bestScore) {
              bestScore = score;
              origSale = s;
            }
          }
        }
        if (!origSale || usedSales.has(origSale.txId)) continue;
        const daysBeforeFye = daysBetween(origSale.date, fyEnd);
        // Strictly require the reversed sale to be in the pre-close cutoff window (0..14d on/before fyEnd).
        if (!Number.isFinite(daysBeforeFye) || daysBeforeFye < 0 || daysBeforeFye > 14) continue;
        usedSales.add(origSale.txId);
        const srEmp = extractEmpNo(origSale.memo) ?? extractEmpNo(origSale.rawMemo) ?? extractEmpNo(cn.memo);
        const actor =
          (srEmp ? empToPerson.get(srEmp) : null) ??
          cn.preparerId ??
          origSale.preparerId ??
          origSale.approverId ??
          null;
        if (!actor) continue;
        cnPairs.push({ sale: origSale, cn, cust: cust ?? "customer", amt: saleRevAmt(origSale), actor });
      }

      const medSaleAmt = median(salesEntries.map(saleRevAmt));
      const minMaterialCnSale = Math.max(12_000, medSaleAmt * 0.75);
      const cnByGroup = new Map<string, CnCutoffPair[]>();
      for (const p of cnPairs) {
        pushMap(cnByGroup, `${p.actor}|${p.cust}`, p);
      }
      const qualifiedCnByActor = new Map<string, CnCutoffPair[]>();
      for (const pairs of cnByGroup.values()) {
        const ordered = [...pairs].sort((a, b) => b.amt - a.amt || a.sale.txId.localeCompare(b.sale.txId));
        const total = ordered.reduce((s, p) => s + p.amt, 0);
        const top = ordered[0]!;
        const isRepeatSameCust = ordered.length >= 2 && total >= 10_000;
        const isMaterialSingle = top.amt >= minMaterialCnSale;
        if (!isRepeatSameCust && !isMaterialSingle) continue;
        pushMapAll(qualifiedCnByActor, top.actor, ordered);
      }

      // Path C: Sales staff (Account Executives / Sales Managers) directly preparing Sales invoices (SoD bypass),
      // when sales invoicing is normally performed by SYSTEM or AR/Billing staff (<15% of sales staff prepare Sales).
      const isSalesRole = (title: string) =>
        /\b(account\s+executive|sales\s+rep(?:resentative)?|sales\s+manager|regional\s+sales|sales\s+director)\b/i.test(
          title,
        ) && !/\b(receivable|billing|accountant|controller|cfo|clerk)\b/i.test(title);
      const salesRoleCount = free.staff.filter((p) => isSalesRole(p.title)).length;
      const empNoByPerson = new Map(free.staff.map((p) => [p.personId, p.employeeNo]));
      const selfPrepRaw = new Map<string, EntryAgg[]>();
      for (const e of salesEntries) {
        if (!e.preparerId) continue;
        const role = titles.get(e.preparerId) ?? "";
        if (!isSalesRole(role)) continue;
        pushMap(selfPrepRaw, e.preparerId, e);
      }
      const selfPrepByActor = new Map<string, EntryAgg[]>();
      const selfPrepRare =
        salesRoleCount > 0 &&
        (selfPrepRaw.size / salesRoleCount < 0.15 || (salesRoleCount >= 30 && selfPrepRaw.size <= 10));
      if (selfPrepRare) {
        for (const [pid, rows] of selfPrepRaw) {
          if (rows.length < 2) continue;
          const ownEmp = empNoByPerson.get(pid) ?? "";
          const selfAttributed = rows.filter(
            (e) => ownEmp !== "" && (extractEmpNo(e.memo) === ownEmp || extractEmpNo(e.rawMemo) === ownEmp),
          ).length;
          const unshipped = rows.filter((e) => !e.docNo || !shipDateByInv.has(e.docNo)).length;
          const hasPostCloseCn = qualifiedCnByActor.has(pid);
          if (selfAttributed >= 2 || unshipped >= 2 || hasPostCloseCn) {
            selfPrepByActor.set(
              pid,
              [...rows].sort((a, b) => saleRevAmt(b) - saleRevAmt(a) || a.txId.localeCompare(b.txId)),
            );
          }
        }
      }

      const flagged = new Set([...earlyByActor.keys(), ...qualifiedCnByActor.keys(), ...selfPrepByActor.keys()]);
      const findings: DetectorFinding[] = [];
      for (const [pid, rows] of selfPrepByActor) {
        const total = rows.reduce((s, e) => s + saleRevAmt(e), 0);
        const unshipped = rows.filter((e) => !e.docNo || !shipDateByInv.has(e.docNo)).length;
        const cnCount = qualifiedCnByActor.get(pid)?.length ?? 0;
        const base = peerRate(flagged, salesPeerPop, titles, pid);
        const cands = [rows[0]!.txId, ...(rows[1] ? [rows[1]!.txId] : [])];
        const cnTx = qualifiedCnByActor.get(pid)?.[0]?.cn.txId;
        if (cnTx && !cands.includes(cnTx)) cands.push(cnTx);
        else if (rows[2]) cands.push(rows[2]!.txId);
        findings.push({
          detectorId: "revenue_cutoff_cn",
          patternId: "P8",
          personId: pid,
          txId: cands[0]!,
          additionalTxIds: cands.slice(1, 3),
          reason: `Sales staff (${titles.get(pid) ?? "sales"}) directly prepared ${rows.length} Sales invoice(s) totaling USD ${total.toFixed(2)} (${unshipped} without COGS shipment${cnCount ? `, ${cnCount} reversed by post-close CN` : ""})`,
          settlingDocument: "contract_file + entry_change_history + correspondence + dispatch_record",
          zipPaths: ["policy/POL-REV.html", "company/access-rights.csv"],
          weight: round3(clamp(0.86 + 0.02 * Math.min(rows.length, 5))),
          baseRate: round3(base),
        });
      }
      for (const [pid, rawRows] of earlyByActor) {
        if (selfPrepByActor.has(pid)) continue;
        const rows = [...rawRows].sort((a, b) => a.invDate.localeCompare(b.invDate) || a.txId.localeCompare(b.txId));
        const base = peerRate(flagged, salesPeerPop, titles, pid);
        findings.push({
          detectorId: "revenue_cutoff_cn",
          patternId: "P8",
          personId: pid,
          txId: rows[0]!.txId,
          additionalTxIds: rows.slice(1, 3).map((r) => r.txId),
          reason: `${rows.length} sales invoices billed before FY-end (${fyEnd}) but shipped after FY-end (e.g. billed ${rows[0]!.invDate}, shipped ${rows[0]!.shipDate})`,
          settlingDocument: "contract_file + entry_change_history + dispatch_record",
          zipPaths: ["policy/POL-REV.html"],
          weight: clamp(0.6 + 0.1 * rows.length),
          baseRate: round3(base),
        });
      }
      for (const [pid, pairs] of qualifiedCnByActor) {
        if (selfPrepByActor.has(pid) || earlyByActor.has(pid)) continue;
        const ordered = [...pairs].sort((a, b) => b.amt - a.amt || a.sale.txId.localeCompare(b.sale.txId));
        const best = ordered[0]!;
        const cands = [best.sale.txId, best.cn.txId, ...(ordered[1] ? [ordered[1]!.sale.txId] : [])];
        const base = peerRate(flagged, salesPeerPop, titles, pid);
        findings.push({
          detectorId: "revenue_cutoff_cn",
          patternId: "P8",
          personId: pid,
          txId: cands[0]!,
          additionalTxIds: cands.slice(1),
          reason: `${ordered.length} pre-close sales invoice(s) billed within 14d of ${fyEnd} reversed by post-close credit note(s) within 15d after ${fyEnd} (e.g. ${best.sale.docNo || best.sale.txId} on ${best.sale.date} -> ${best.cn.docNo || best.cn.txId} on ${best.cn.date}, ${best.cust})`,
          settlingDocument: "entry_change_history + correspondence + credit_note + contract_file",
          zipPaths: ["policy/POL-REV.html"],
          weight: round3(clamp(0.75 + 0.08 * ordered.length)),
          baseRate: round3(base),
        });
      }
      results.push({
        detectorId: "revenue_cutoff_cn",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.revenue_cutoff_cn,
      });
    }
  }

  // ---- 6. price_drift ----
  if (isEnabled("price_drift", switches)) {
    if (!free.itemMaster.length) {
      pushUnavailable("price_drift", "missing item_master standard cost table");
    } else {
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const sortedItems = [...free.itemMaster]
        .filter((i) => i.item && i.standardCost > 0)
        .sort((a, b) => b.item.length - a.item.length);
      const itemInfoByLower = new Map<string, { item: string; std: number }>();
      for (const i of sortedItems) {
        const k = i.item.toLowerCase();
        if (!itemInfoByLower.has(k)) itemInfoByLower.set(k, { item: i.item, std: i.standardCost });
      }
      // Chunked combined alternation regex (longest item first) avoids O(N * |itemMaster|) regex loops.
      const itemChunkRegexes: RegExp[] = [];
      for (let i = 0; i < sortedItems.length; i += 200) {
        const chunk = sortedItems.slice(i, i + 200);
        itemChunkRegexes.push(
          new RegExp(`(?<![A-Za-z0-9])(${chunk.map((x) => esc(x.item)).join("|")})(?![A-Za-z0-9])`, "i"),
        );
      }
      const matchItem = (text: string): { item: string; std: number } | null => {
        for (const re of itemChunkRegexes) {
          const m = text.match(re);
          if (m) return itemInfoByLower.get(m[1]!.toLowerCase()) ?? null;
        }
        return null;
      };
      const extractUnitPrice = (memo: string, amt: number): number | null => {
        const direct =
          memo.match(/(?:@|unit\s*(?:price|cost)\s*[:=]?\s*)(?:USD|\$|EUR|€|GBP|£|CHF)?\s*([\d,]+(?:\.\d+)?)/i) ??
          memo.match(
            /(?:USD|\$|EUR|€|GBP|£|CHF)?\s*([\d,]+(?:\.\d+)?)\s*\/\s*(?:ea|each|unit|pc|pcs|kg|lb|m|box|set)\b/i,
          );
        if (direct) {
          const v = Number(direct[1]!.replaceAll(",", ""));
          if (Number.isFinite(v) && v > 0) return v;
        }
        const qtyM = memo.match(/\bqty\s*[:=]?\s*(\d+(?:\.\d+)?)\b|\b(\d+(?:\.\d+)?)\s*(?:x|units?|pcs|each|ea)\b/i);
        if (qtyM && amt > 0) {
          const qty = Number(qtyM[1] ?? qtyM[2]);
          if (Number.isFinite(qty) && qty >= 1) return amt / qty;
        }
        return null;
      };

      type PriceObs = {
        txId: string;
        date: string;
        dayNum: number;
        sup: string;
        item: string;
        std: number;
        unitPrice: number;
        appr: string | null;
        prep: string | null;
      };
      const obs: PriceObs[] = [];
      for (const e of allEntries) {
        if (e.source !== "Accounts Payable" || reversedEntries.has(e.txId)) continue;
        if (/\b(reversal|void|credit note|correction)\b/i.test(e.rawMemo)) continue;
        const text = `${e.rawMemo} ${e.memo}`;
        const hitItem = matchItem(text);
        if (!hitItem) continue;
        const unitPrice = extractUnitPrice(e.rawMemo, e.totalDebit || e.totalCredit);
        if (!unitPrice) continue;
        const sup = extractSupName(e.memo) ?? extractSupName(e.rawMemo) ?? "unknown";
        const ms = isoDayMs(e.date);
        obs.push({
          txId: e.txId,
          date: e.date,
          dayNum: Number.isFinite(ms) ? Math.round(ms / 86_400_000) : 0,
          sup,
          item: hitItem.item,
          std: hitItem.std,
          unitPrice,
          appr: e.approverId,
          prep: e.preparerId,
        });
      }

      if (!obs.length) {
        pushUnavailable("price_drift", "ledger memos do not include per-unit prices or item codes");
      } else {
        const byItem = new Map<string, PriceObs[]>();
        const bySupItem = new Map<string, PriceObs[]>();
        for (const o of obs) {
          pushMap(byItem, o.item, o);
          pushMap(bySupItem, `${o.sup}|${o.item}`, o);
        }
        for (const list of byItem.values()) list.sort((a, b) => a.dayNum - b.dayNum);
        for (const list of bySupItem.values()) list.sort((a, b) => a.dayNum - b.dayNum);

        // Exact O(log M * log k) leave-one-supplier-out window median using binary search + Float64Array sorting.
        const lbDay = (arr: PriceObs[], d: number): number => {
          let lo = 0;
          let hi = arr.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (arr[mid]!.dayNum < d) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        };
        const ubDay = (arr: PriceObs[], d: number): number => {
          let lo = 0;
          let hi = arr.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (arr[mid]!.dayNum <= d) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        };
        const lbF64 = (arr: Float64Array, x: number): number => {
          let lo = 0;
          let hi = arr.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (arr[mid]! < x) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        };
        const ubF64 = (arr: Float64Array, x: number): number => {
          let lo = 0;
          let hi = arr.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (arr[mid]! <= x) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        };
        const kthExcluding = (allSorted: Float64Array, supSorted: Float64Array, targetRank: number): number => {
          let lo = targetRank;
          let hi = Math.min(allSorted.length - 1, targetRank + supSorted.length);
          while (lo <= hi) {
            const m = (lo + hi) >>> 1;
            const v = allSorted[m]!;
            const lessPeer = lbF64(allSorted, v) - lbF64(supSorted, v);
            const lePeer = ubF64(allSorted, v) - ubF64(supSorted, v);
            if (lessPeer <= targetRank && targetRank < lePeer) return v;
            if (lePeer <= targetRank) lo = m + 1;
            else hi = m - 1;
          }
          return allSorted[Math.min(lo, allSorted.length - 1)]!;
        };
        const leaveOneOutMedian = (allSorted: Float64Array, supSorted: Float64Array): number => {
          const peerN = allSorted.length - supSorted.length;
          if (peerN <= 0) return 0;
          if (!supSorted.length) {
            const mid = peerN >> 1;
            return peerN % 2 === 1 ? allSorted[mid]! : (allSorted[mid - 1]! + allSorted[mid]!) / 2;
          }
          if (peerN % 2 === 1) return kthExcluding(allSorted, supSorted, peerN >> 1);
          const mid = peerN >> 1;
          return (kthExcluding(allSorted, supSorted, mid - 1) + kthExcluding(allSorted, supSorted, mid)) / 2;
        };
        const sortedWindowPrices = (arr: PriceObs[], loDay: number, hiDay: number): Float64Array => {
          const l = lbDay(arr, loDay);
          const r = ubDay(arr, hiDay);
          const out = new Float64Array(r - l);
          for (let i = l; i < r; i++) out[i - l] = arr[i]!.unitPrice;
          out.sort();
          return out;
        };

        const itemWinCache = new Map<string, Float64Array>();
        const getItemWin = (item: string, halfWin: number, dayNum: number): Float64Array => {
          const k = halfWin < 0 ? `${item}|all` : `${item}|${halfWin}|${dayNum}`;
          let cached = itemWinCache.get(k);
          if (!cached) {
            const arr = byItem.get(item) ?? [];
            if (halfWin < 0) {
              cached = new Float64Array(arr.length);
              for (let i = 0; i < arr.length; i++) cached[i] = arr[i]!.unitPrice;
              cached.sort();
            } else {
              cached = sortedWindowPrices(arr, dayNum - halfWin, dayNum + halfWin);
            }
            itemWinCache.set(k, cached);
          }
          return cached;
        };
        const peerMedCache = new Map<string, number>();

        type DriftHit = PriceObs & { peerBaseline: number; stdRatio: number; peerRatio: number; hasPeers: boolean };
        const hitsByGroup = new Map<string, DriftHit[]>();
        for (const o of obs) {
          const stdRatio = o.unitPrice / o.std;
          // Fast O(1) short-circuit before querying peer windows on normal-priced rows.
          if (stdRatio <= 1.2) continue;
          const itemArr = byItem.get(o.item) ?? [];
          const supArr = bySupItem.get(`${o.sup}|${o.item}`) ?? [];
          const hasPeers = itemArr.length > supArr.length;
          let peerBaseline = o.std;
          if (hasPeers) {
            const pmKey = `${o.item}|${o.sup}|${o.dayNum}`;
            const cachedMed = peerMedCache.get(pmKey);
            if (cachedMed !== undefined) {
              peerBaseline = cachedMed;
            } else {
              const all45 = getItemWin(o.item, 45, o.dayNum);
              const sup45 = sortedWindowPrices(supArr, o.dayNum - 45, o.dayNum + 45);
              if (all45.length - sup45.length >= 2) {
                peerBaseline = leaveOneOutMedian(all45, sup45);
              } else {
                const all75 = getItemWin(o.item, 75, o.dayNum);
                const sup75 = sortedWindowPrices(supArr, o.dayNum - 75, o.dayNum + 75);
                if (all75.length - sup75.length >= 2) {
                  peerBaseline = leaveOneOutMedian(all75, sup75);
                } else {
                  const allFull = getItemWin(o.item, -1, 0);
                  const supFull = new Float64Array(supArr.length);
                  for (let i = 0; i < supArr.length; i++) supFull[i] = supArr[i]!.unitPrice;
                  supFull.sort();
                  peerBaseline = leaveOneOutMedian(allFull, supFull);
                }
              }
              peerMedCache.set(pmKey, peerBaseline);
            }
          }
          const peerRatio = o.unitPrice / Math.max(peerBaseline, 0.01);
          const exceeds = hasPeers ? stdRatio > 1.2 && peerRatio > 1.2 : stdRatio > 1.25;
          if (!exceeds) continue;
          pushMap(hitsByGroup, `${o.sup}|${o.appr ?? ""}`, { ...o, peerBaseline, stdRatio, peerRatio, hasPeers });
        }

        const supPop = new Set(obs.map((o) => o.sup));
        const isApClerk = (pid: string | null) =>
          Boolean(pid && /accounts payable|ap specialist|ap clerk/i.test(titles.get(pid) ?? ""));
        const findings: DetectorFinding[] = [];
        const flaggedSups = new Set<string>();

        for (const [, group] of hitsByGroup) {
          const sorted = [...group].sort(
            (a, b) => b.peerRatio - a.peerRatio || b.stdRatio - a.stdRatio || a.txId.localeCompare(b.txId),
          );
          const peak = sorted[0]!;
          const supItemTotal = (bySupItem.get(`${peak.sup}|${peak.item}`) ?? []).length;
          // When peer suppliers exist for this item, require strong peak excess (>=25%) and non-transient drift.
          if (peak.hasPeers) {
            if (peak.stdRatio < 1.25 || peak.peerRatio < 1.25) continue;
            if (supItemTotal >= 2 && sorted.length < 2) continue;
          }
          const appr = peak.appr;
          const nonClerkPrep = !isApClerk(peak.prep) ? peak.prep : null;
          const actor = appr ?? nonClerkPrep ?? "";
          const supObj = supByName.get(peak.sup);
          if (!actor && !supObj) continue;
          flaggedSups.add(peak.sup);
          const baseFinding: SchemeFinding = {
            detectorId: "price_drift",
            patternId: "P7",
            personId: actor,
            txId: peak.txId,
            additionalTxIds: sorted.slice(1, 3).map((h) => h.txId),
            reason: peak.hasPeers
              ? `${sorted.length} AP invoice(s) for ${peak.sup} (${peak.item}) priced up to ${peak.unitPrice.toFixed(2)} — ${((peak.stdRatio - 1) * 100).toFixed(0)}% above standard cost (${peak.std.toFixed(2)}) and ${((peak.peerRatio - 1) * 100).toFixed(0)}% above peer suppliers (${peak.peerBaseline.toFixed(2)})`
              : `Unit price ${peak.unitPrice.toFixed(2)} for ${peak.item} (${peak.sup}) exceeds item_master standard cost ${peak.std.toFixed(2)} by ${((peak.stdRatio - 1) * 100).toFixed(0)}%`,
            settlingDocument: "supplier_invoice + purchase_order + supplier_contract_file + entry_change_history",
            zipPaths: ["item_master/list.csv", "policy/POL-PROC.html"],
            weight: round3(clamp(0.72 + 0.05 * sorted.length + Math.min(0.15, (peak.peerRatio - 1.25) * 0.4))),
            baseRate: round3(flaggedSups.size / Math.max(supPop.size, 1)),
            ...(!actor && supObj
              ? { subject: { kind: "supplier" as const, id: supObj.supplierId, label: supObj.name } }
              : {}),
          };
          findings.push(baseFinding);
        }
        results.push({
          detectorId: "price_drift",
          available: true,
          unavailableReason: null,
          findings,
          sqlTemplate: DETECTOR_SQL_TEMPLATES.price_drift,
        });
      }
    }
  }

  // ---- 7. split_po ----
  if (isEnabled("split_po", switches)) {
    const limitByTitle = new Map<string, number>();
    for (const a of free.authority) {
      if (/unlimited/i.test(a.approvalLimit)) continue;
      const num = Number(a.approvalLimit.replaceAll(",", ""));
      if (Number.isFinite(num) && num > 0) limitByTitle.set(a.title, num);
    }
    if (!apRecs.length || !limitByTitle.size) {
      pushUnavailable("split_po", "missing Accounts Payable entries or numeric authority limits");
    } else {
      const bySup = new Map<string, ApRec[]>();
      for (const r of apRecs) pushMap(bySup, r.sup, r);
      const findings: DetectorFinding[] = [];
      const flaggedSups = new Set<string>();
      for (const [sup, rows] of bySup) {
        rows.sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        // Path A: tight 7-day cluster of >= 3 invoices each in [0.85 * limit, limit) summing > limit.
        for (let i = 0; i < rows.length; i++) {
          const a = rows[i]!;
          if (!a.appr) continue;
          const approverTitle = titles.get(a.appr);
          const limit = approverTitle ? limitByTitle.get(approverTitle) : undefined;
          if (!limit || a.amt < limit * 0.85 || a.amt >= limit) continue;
          const cluster = [a];
          const seenInv = new Set([a.inv]);
          let sum = a.amt;
          for (let j = i + 1; j < rows.length; j++) {
            const b = rows[j]!;
            if (daysBetween(a.date, b.date) > 7) break;
            if (b.appr === a.appr && b.amt >= limit * 0.85 && b.amt < limit && !seenInv.has(b.inv)) {
              seenInv.add(b.inv);
              cluster.push(b);
              sum += b.amt;
            }
          }
          if (cluster.length >= 3 && sum > limit && !flaggedSups.has(sup)) {
            flaggedSups.add(sup);
            findings.push({
              detectorId: "split_po",
              patternId: "P6",
              personId: a.appr,
              txId: cluster[cluster.length - 1]!.txId,
              additionalTxIds: cluster.slice(0, -1).map((c) => c.txId),
              reason: `${cluster.length} AP invoices to ${sup} within 7 days approved by ${a.appr} each below role limit USD ${limit} sum to USD ${sum.toFixed(2)}`,
              settlingDocument: "purchase_order + goods_receipt + approval_record",
              zipPaths: ["authority_matrix/all.csv", "policy/POL-PROC.html"],
              weight: 0.9,
              baseRate: round3(flaggedSups.size / Math.max(bySup.size, 1)),
            });
            break;
          }
        }
        if (flaggedSups.has(sup)) continue;
        // Path B: 14-day sub-85% burst (>= 4 invoices within <= 14d, max consecutive gap <= 6d, each in [0.70*limit, limit),
        // summing >= 2.5*limit), gated by Poisson burst concentration so high-volume production suppliers & biweekly call-offs stay 0 FP.
        for (let i = 0; i < rows.length; i++) {
          const a = rows[i]!;
          if (!a.appr) continue;
          const approverTitle = titles.get(a.appr);
          const limit = approverTitle ? limitByTitle.get(approverTitle) : undefined;
          if (!limit || a.amt < limit * 0.7 || a.amt >= limit) continue;
          const cluster = [a];
          const seenInv = new Set([a.inv]);
          let sum = a.amt;
          for (let j = i + 1; j < rows.length; j++) {
            const b = rows[j]!;
            if (daysBetween(a.date, b.date) > 14) break;
            if (
              b.appr === a.appr &&
              b.amt >= limit * 0.7 &&
              b.amt < limit &&
              !seenInv.has(b.inv) &&
              daysBetween(cluster[cluster.length - 1]!.date, b.date) <= 6
            ) {
              seenInv.add(b.inv);
              cluster.push(b);
              sum += b.amt;
            }
          }
          if (cluster.length >= 4 && sum >= limit * 2.5) {
            const supApprRows = rows.filter((r) => r.appr === a.appr);
            const spanDays = Math.max(
              30,
              daysBetween(supApprRows[0]!.date, supApprRows[supApprRows.length - 1]!.date) || 30,
            );
            const expected14 = (supApprRows.length / spanDays) * 14;
            const aboveLimitCount = rows.filter((r) => r.amt >= limit).length;
            const isTrueBurst =
              (cluster.length >= expected14 * 2.5 || cluster.length / supApprRows.length >= 0.35) &&
              (aboveLimitCount <= 2 || cluster.length / supApprRows.length >= 0.5);
            if (isTrueBurst && !flaggedSups.has(sup)) {
              flaggedSups.add(sup);
              findings.push({
                detectorId: "split_po",
                patternId: "P6",
                personId: a.appr,
                txId: cluster[cluster.length - 1]!.txId,
                additionalTxIds: cluster.slice(0, 2).map((c) => c.txId),
                reason: `${cluster.length} AP invoices to ${sup} within 14 days approved by ${a.appr} each in [70%, 100%) of role limit USD ${limit} sum to USD ${sum.toFixed(2)}`,
                settlingDocument: "purchase_order + goods_receipt + approval_record + entry_change_history",
                zipPaths: ["authority_matrix/all.csv", "policy/POL-PROC.html"],
                weight: 0.88,
                baseRate: round3(flaggedSups.size / Math.max(bySup.size, 1)),
              });
              break;
            }
          }
        }
      }
      results.push({
        detectorId: "split_po",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.split_po,
      });
    }
  }

  // ---- 8. capitalized_opex ----
  if (isEnabled("capitalized_opex", switches)) {
    const capEntries = allEntries.filter(
      (e) =>
        !reversedEntries.has(e.txId) &&
        !/\b(opening|reversal|void|credit note|correction)\b/i.test(e.rawMemo) &&
        !e.lines.some((l) => /\b(retained earnings|share capital|opening)\b/i.test(l.account)) &&
        e.lines.some((l) => isFixedAssetAcct(l.account) && l.debit > 0),
    );
    if (!capEntries.length) {
      pushUnavailable("capitalized_opex", "no Fixed Asset / Buildings / Land debit entries in ledger");
    } else {
      const NON_OPEX_CREDIT =
        /\b(cash|payable|ap\s*\d+|accrued|tax|withholding|fixed asset|buildings|land|equipment|wip|work in progress|construction|clearing|depreciation|accum|equity|capital|premium|retained|loan|debt|opening|ar\s*\d+|receivable|inventory|prepaid|unearned|deferred)\b/i;
      const OPEX_MEMO =
        /\b(repair|repairs|maintenance|servicing|upkeep|cleaning|janitorial|consulting|retainer|office\s+supplies|supplies|travel|subscription|routine|utilities|landscaping|pest\s+control)\b/i;
      const CAPEX_PROJECT_MEMO =
        /\b(capital\s+project|capex|equipment\s+purchase|machinery|commissioning|new\s+(?:line|plant|building|machine|system)|construction|expansion|renovation)\b/i;

      const byActor = new Map<string, Array<{ e: EntryAgg; selfWindowDressing: boolean; genOpexReclass: boolean }>>();
      for (const e of capEntries) {
        const actor = e.preparerId ?? e.approverId;
        if (!actor) continue;
        const memoText = `${e.rawMemo} ${e.memo}`;
        const nearFy = Math.abs(daysBetween(e.date, fyEnd)) <= 30;
        const creditsOpex = e.lines.some((l) => l.credit > 0 && !NON_OPEX_CREDIT.test(l.account));
        const genOpexReclass = e.source === "General" && creditsOpex;
        const selfWindowDressing =
          genOpexReclass &&
          nearFy &&
          Boolean(e.preparerId) &&
          e.preparerId === e.approverId &&
          !isDelegated(e.preparerId!, e.date, e.source, e.totalDebit || e.totalCredit);
        const apOpex = e.source !== "General" && OPEX_MEMO.test(memoText) && !CAPEX_PROJECT_MEMO.test(memoText);
        if (genOpexReclass || apOpex) {
          // Respect valid delegation (date + scope + ceiling) for self-approved General journals only when NOT clearly routine opex.
          if (
            genOpexReclass &&
            e.preparerId &&
            e.preparerId === e.approverId &&
            isDelegated(e.preparerId, e.date, e.source, e.totalDebit || e.totalCredit) &&
            !OPEX_MEMO.test(memoText)
          ) {
            continue;
          }
          pushMap(byActor, actor, { e, selfWindowDressing, genOpexReclass });
        }
      }
      const findings: DetectorFinding[] = [];
      for (const [actor, rows] of byActor) {
        rows.sort((a, b) => b.e.totalDebit - a.e.totalDebit || a.e.txId.localeCompare(b.e.txId));
        const top = rows[0]!;
        const isP13 = rows.every((r) => r.selfWindowDressing);
        const totalAmt = rows.reduce((s, r) => s + r.e.totalDebit, 0);
        findings.push({
          detectorId: "capitalized_opex",
          patternId: isP13 ? "P13" : "P11",
          personId: actor,
          txId: top.e.txId,
          additionalTxIds: rows.slice(1, 3).map((r) => r.e.txId),
          reason: isP13
            ? `${rows.length} self-approved year-end journal(s) capitalizing expenses into fixed assets (total USD ${totalAmt.toFixed(2)})`
            : `${rows.length} operating/maintenance cost entry(ies) capitalized to fixed assets (e.g. "${top.e.rawMemo}", total USD ${totalAmt.toFixed(2)})`,
          settlingDocument: "journal_voucher + entry_change_history + approval_record",
          zipPaths: ["policy/POL-DOA.html"],
          weight: round3(clamp((isP13 ? 0.88 : 0.78) + 0.04 * Math.min(rows.length, 4))),
          baseRate: round3(byActor.size / Math.max(capEntries.length, 1)),
        });
      }
      results.push({
        detectorId: "capitalized_opex",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.capitalized_opex,
      });
    }
  }

  // ---- 9. stock_count_outliers (stock-count adjustments & asset/scrap disposal write-offs) ----
  if (isEnabled("stock_count_outliers", switches)) {
    const isEligibleAdj = (e: EntryAgg) =>
      !reversedEntries.has(e.txId) && !/\b(reversal|void|correction)\b/i.test(e.rawMemo);
    // Cover both stock-count write-offs (debit INVENTORY ADJ) and inventory write-ups / inflation (credit INVENTORY ADJ).
    const stockEntries = allEntries.filter(
      (e) => isEligibleAdj(e) && e.lines.some((l) => isInventoryAdjAcct(l.account) && (l.debit > 0 || l.credit > 0)),
    );
    const disposalEntries = allEntries.filter(
      (e) =>
        isEligibleAdj(e) &&
        !e.lines.some((l) => isInventoryAdjAcct(l.account) && (l.debit > 0 || l.credit > 0)) &&
        e.lines.some((l) => isDisposalScrapAcct(l.account) && l.debit > 0),
    );

    if (stockEntries.length < 3 && disposalEntries.length < 3) {
      pushUnavailable(
        "stock_count_outliers",
        "fewer than 3 stock-count adjustment or asset disposal entries in ledger",
      );
    } else {
      const findings: SchemeFinding[] = [];
      const stockAmtOf = (e: EntryAgg) =>
        e.lines.filter((l) => isInventoryAdjAcct(l.account)).reduce((s, l) => s + Math.max(l.debit, l.credit), 0) ||
        e.totalDebit ||
        e.totalCredit;
      const scanAdjFamily = (
        entries: EntryAgg[],
        label: string,
        patternId: PatternId,
        amtOf: (e: EntryAgg) => number,
        emitBothPairActors: boolean,
        enableSiteScan: boolean,
      ) => {
        if (entries.length < 3) return;
        const amts = entries.map(amtOf);
        const sortedAmts = [...amts].sort((a, b) => a - b);
        const fullMed = median(sortedAmts);
        const fullScale = Math.max(1.4826 * mad(sortedAmts, fullMed), fullMed * 0.25, 1);
        const lowerHalf = sortedAmts.slice(0, Math.max(2, Math.floor(sortedAmts.length / 2)));
        const lowerMed = median(lowerHalf);
        const lowerScale = Math.max(1.4826 * mad(lowerHalf, lowerMed), lowerMed * 0.35, 1);

        // Group by (preparerId, approverId) pair so repeated shrinkage/disposal clusters beat 50% median/MAD breakdown.
        const byPair = new Map<string, EntryAgg[]>();
        for (const e of entries) {
          if (!e.preparerId && !e.approverId) continue;
          pushMap(byPair, `${e.preparerId ?? ""}|${e.approverId ?? ""}`, e);
        }

        let repeatedClusters = 0;
        const flaggedClusterTx = new Set<string>();
        const emitCluster = (groupEntries: EntryAgg[], actors: string[], groupCount: number) => {
          const groupTxSet = new Set(groupEntries.map((e) => e.txId));
          const otherAmts = entries.filter((e) => !groupTxSet.has(e.txId)).map(amtOf);
          let maxGroupAmt = 0;
          for (const g of groupEntries) {
            const a = amtOf(g);
            if (a > maxGroupAmt) maxGroupAmt = a;
          }
          const useSingleOther = otherAmts.length === 1 && groupEntries.length >= 3 && maxGroupAmt >= 5_000;
          const baseMed = otherAmts.length >= 2 ? median(otherAmts) : useSingleOther ? otherAmts[0]! : lowerMed;
          const baseScale =
            otherAmts.length >= 2
              ? Math.max(1.4826 * mad(otherAmts, baseMed), baseMed * 0.35, 1)
              : useSingleOther
                ? Math.max(baseMed * 0.35, 1)
                : lowerScale;
          const big = groupEntries
            .filter((e) => amtOf(e) >= baseMed * 4 && (amtOf(e) - baseMed) / baseScale >= 3.0)
            .sort((a, b) => amtOf(b) - amtOf(a) || a.txId.localeCompare(b.txId));
          const veryBig = big.filter((e) => amtOf(e) >= baseMed * 5);
          if (big.length >= 2 && (big.length / groupEntries.length >= 0.4 || veryBig.length >= 3)) {
            repeatedClusters += 1;
            for (const b of big) flaggedClusterTx.add(b.txId);
            const txs = big.map((e) => e.txId);
            const maxAmt = amtOf(big[0]!);
            const ratio = maxAmt / Math.max(baseMed, 1);
            const reason = `${big.length} repeated large ${label} by (${actors.join(" & ")}) up to USD ${maxAmt.toFixed(2)} (${ratio.toFixed(1)}x routine peer median USD ${baseMed.toFixed(2)})`;
            for (const actor of actors) {
              findings.push({
                detectorId: "stock_count_outliers",
                patternId,
                personId: actor,
                txId: txs[0]!,
                additionalTxIds: txs.slice(1, 3),
                reason,
                settlingDocument: "stock_count_sheet + approval_record + entry_change_history + entry_correspondence",
                zipPaths: ["policy/POL-PROC.html"],
                weight: round3(clamp(0.84 + 0.04 * big.length)),
                baseRate: round3(repeatedClusters / Math.max(groupCount, 1)),
              });
            }
          }
        };

        for (const [pk, pairEntries] of byPair) {
          if (pairEntries.length < 2) continue;
          const [prep, appr] = pk.split("|") as [string, string];
          const actors = emitBothPairActors
            ? [...new Set([prep, appr].filter(Boolean))]
            : [prep || appr].filter(Boolean);
          emitCluster(pairEntries, actors, byPair.size);
        }

        // Site-level stock-count outlier scan (e.g. SC-2025-Q*-SITE-05) when entries rotate across GL preparers:
        // emits scheme-first findings on any extreme outlier site not already covered by a repeated pair cluster.
        let siteOutliers = 0;
        if (enableSiteScan) {
          const bySite = new Map<string, EntryAgg[]>();
          for (const e of entries) {
            const m = `${e.rawMemo} ${e.memo}`.match(/\b((?:SITE|PLANT|WAREHOUSE|WH|DEPOT)-\d+)\b/i);
            if (!m) continue;
            pushMap(bySite, m[1]!.toUpperCase(), e);
          }
          if (bySite.size >= 4) {
            const siteStats = [...bySite.entries()].map(([siteCode, rows]) => {
              const ordered = [...rows].sort((a, b) => amtOf(b) - amtOf(a) || a.txId.localeCompare(b.txId));
              const maxAmt = amtOf(ordered[0]!);
              const totalAmt = rows.reduce((s, e) => s + amtOf(e), 0);
              return { siteCode, ordered, maxAmt, totalAmt };
            });
            const sortedMax = siteStats.map((s) => s.maxAmt).sort((a, b) => a - b);
            const siteLower = sortedMax.slice(0, Math.max(2, Math.floor(sortedMax.length / 2)));
            const siteBaseMed = median(siteLower);
            const siteBaseScale = Math.max(1.4826 * mad(siteLower, siteBaseMed), siteBaseMed * 0.35, 1);
            const stockRightsRe = /amend\s+stock\s+count|accept\s+goods|stock\s+count/i;
            const rightsByTitle = new Map<string, string[]>();
            for (const r of free.accessRights) pushMap(rightsByTitle, r.title, r.right);
            const whoCould = [
              ...new Set(free.accessRights.filter((r) => stockRightsRe.test(r.right)).map((r) => r.title)),
            ];

            const flaggedSites = siteStats
              .filter(
                (s) =>
                  !flaggedClusterTx.has(s.ordered[0]!.txId) &&
                  s.maxAmt >= Math.max(50_000, siteBaseMed * 4) &&
                  (s.maxAmt - siteBaseMed) / siteBaseScale >= 3.0,
              )
              .sort((a, b) => b.totalAmt - a.totalAmt || a.siteCode.localeCompare(b.siteCode));

            for (const s of flaggedSites) {
              siteOutliers += 1;
              for (const r of s.ordered) flaggedClusterTx.add(r.txId);
              const topRows = s.ordered.slice(0, 3);
              const actors = new Set<string>();
              for (const r of topRows) {
                if (r.preparerId) actors.add(r.preparerId);
                if (r.approverId) actors.add(r.approverId);
              }
              const neighbours = [...actors].flatMap((pid) => {
                const title = titles.get(pid) ?? "";
                const right = (rightsByTitle.get(title) ?? []).find((x) => stockRightsRe.test(x));
                return [
                  right
                    ? {
                        person_id: pid,
                        relation: "could have acted",
                        why_not_to_blame: `${title} holds the right "${right}", but the journal does not identify who amended ${s.siteCode}'s count`,
                      }
                    : {
                        person_id: pid,
                        relation: "processor",
                        why_not_to_blame: `${title}: keyed or approved the GL adjustment; stock count sheet names who amended ${s.siteCode}`,
                      },
                ];
              });
              const ratio = s.maxAmt / Math.max(siteBaseMed, 1);
              findings.push({
                detectorId: "stock_count_outliers",
                patternId,
                personId: "",
                subject: {
                  kind: "account",
                  id: `stock:${s.siteCode.toLowerCase()}`,
                  label: `Stock count ${s.siteCode}`,
                },
                neighbours,
                txId: topRows[0]!.txId,
                additionalTxIds: topRows.slice(1).map((r) => r.txId),
                reason: `${s.siteCode} stock-count variance totals USD ${s.totalAmt.toFixed(2)} (peak USD ${s.maxAmt.toFixed(2)}, ${ratio.toFixed(1)}x lower-half site baseline USD ${siteBaseMed.toFixed(2)}). Who amended the count is not in the ledger${whoCould.length ? ` (roles that could: ${whoCould.join(", ")})` : ""}; the stock count sheet names them`,
                settlingDocument: "stock_count_sheet + approval_record + entry_change_history + entry_correspondence",
                zipPaths: ["policy/POL-PROC.html"],
                weight: round3(clamp(0.8 + Math.min(0.16, ratio / 100))),
                baseRate: round3(flaggedSites.length / Math.max(bySite.size, 1)),
              });
            }
          }
        }

        // For asset/scrap disposals, also check per-preparer clusters in case a solo actor forged multiple approvers' IDs.
        if (!emitBothPairActors && repeatedClusters === 0) {
          const byPrep = new Map<string, EntryAgg[]>();
          for (const e of entries) {
            if (!e.preparerId) continue;
            pushMap(byPrep, e.preparerId, e);
          }
          for (const [prep, prepEntries] of byPrep) {
            if (prepEntries.length < 2) continue;
            emitCluster(prepEntries, [prep], byPrep.size);
          }
        }

        // Isolated 1-off extreme write-offs only when no repeated or site cluster dominates (avoids approved 1-off decoys).
        if (repeatedClusters === 0 && siteOutliers === 0) {
          for (const e of entries) {
            if (flaggedClusterTx.has(e.txId)) continue;
            const amt = amtOf(e);
            const z = (amt - fullMed) / fullScale;
            if (z >= 2.5 && amt >= fullMed * 4 && (e.preparerId || e.approverId)) {
              findings.push({
                detectorId: "stock_count_outliers",
                patternId,
                personId: e.preparerId ?? e.approverId!,
                txId: e.txId,
                reason: `${label} USD ${amt.toFixed(2)} is ${z.toFixed(1)} robust SDs above peer median USD ${fullMed.toFixed(2)}`,
                settlingDocument: "stock_count_sheet + approval_record + entry_correspondence",
                zipPaths: ["policy/POL-PROC.html"],
                weight: round3(clamp(0.5 + 0.1 * z)),
                baseRate: round3(1 / entries.length),
              });
            }
          }
        }
      };

      scanAdjFamily(stockEntries, "stock-count write-offs", "P10", stockAmtOf, true, true);
      scanAdjFamily(
        disposalEntries,
        "asset/scrap disposal write-offs",
        "P9",
        (e) =>
          e.lines.filter((l) => isDisposalScrapAcct(l.account) && l.debit > 0).reduce((s, l) => s + l.debit, 0) ||
          e.totalDebit,
        false,
        false,
      );

      results.push({
        detectorId: "stock_count_outliers",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.stock_count_outliers,
      });
    }
  }

  // ---- 10. parent_line_splits ----
  if (isEnabled("parent_line_splits", switches)) {
    const anyDiffParent = allEntries.some((e) =>
      e.lines.some((l) => l.lineId && l.parentLineId && l.lineId !== l.parentLineId),
    );
    if (!anyDiffParent) {
      pushUnavailable("parent_line_splits", "no ledger rows with line_id != parent_line_id");
    } else {
      const entryByTx = new Map<string, EntryAgg>();
      const txByLineId = new Map<string, string>();
      for (const e of allEntries) {
        entryByTx.set(e.txId, e);
        for (const l of e.lines) {
          if (l.lineId) txByLineId.set(l.lineId, e.txId);
        }
      }
      const isStructuralReversalOf = (child: EntryAgg, parent: EntryAgg): boolean => {
        const drAccts = new Set(child.lines.filter((l) => l.debit > 0).map((l) => l.account.toLowerCase()));
        const crAccts = new Set(child.lines.filter((l) => l.credit > 0).map((l) => l.account.toLowerCase()));
        const pDrAccts = new Set(parent.lines.filter((l) => l.debit > 0).map((l) => l.account.toLowerCase()));
        const pCrAccts = new Set(parent.lines.filter((l) => l.credit > 0).map((l) => l.account.toLowerCase()));
        const drMatchesParentCr = drAccts.size > 0 && [...drAccts].some((a) => pCrAccts.has(a));
        const crMatchesParentDr = crAccts.size > 0 && [...crAccts].some((a) => pDrAccts.has(a));
        return drMatchesParentCr && crMatchesParentDr;
      };
      const REVERSAL_OFFSET_MEMO =
        /\b(reversal|void|credit\s*note|correction|return|offset|refund|true[- ]?up|rebate)\b/i;

      // Only flag lines referencing a parent_line_id in an EXTERNAL journal entry (excluding reversals/return offsets).
      type SplitRec = { e: EntryAgg; parentTxIds: string[] };
      const externalSplits: SplitRec[] = [];
      for (const e of allEntries) {
        if (reversedEntries.has(e.txId) || REVERSAL_OFFSET_MEMO.test(`${e.rawMemo} ${e.memo}`)) continue;
        const ownLineIds = new Set(e.lines.map((l) => l.lineId).filter(Boolean));
        const parentTxSet = new Set<string>();
        let hasExternalParent = false;
        let reversesParent = false;
        for (const l of e.lines) {
          if (!l.lineId || !l.parentLineId || l.lineId === l.parentLineId) continue;
          if (ownLineIds.has(l.parentLineId) || l.parentLineId.startsWith(`${e.txId}-`)) continue;
          hasExternalParent = true;
          const resolvedTx =
            txByLineId.get(l.parentLineId) ?? l.parentLineId.match(/^(GJ-\d{4}-\d{7})(?:-\d+)?$/)?.[1] ?? null;
          if (resolvedTx && resolvedTx !== e.txId) {
            const parent = entryByTx.get(resolvedTx);
            if (parent && isStructuralReversalOf(e, parent)) {
              reversesParent = true;
              break;
            }
            if (parent) parentTxSet.add(resolvedTx);
          }
        }
        if (hasExternalParent && !reversesParent) {
          externalSplits.push({ e, parentTxIds: [...parentTxSet] });
        }
      }

      const byActor = new Map<string, SplitRec[]>();
      for (const rec of externalSplits) {
        // On AP invoices, attribute to the approving manager (not the AP clerk who merely keyed the line).
        const actor =
          rec.e.source === "Accounts Payable"
            ? (rec.e.approverId ?? rec.e.preparerId)
            : (rec.e.preparerId ?? rec.e.approverId);
        if (!actor) continue;
        pushMap(byActor, actor, rec);
      }
      const findings: DetectorFinding[] = [...byActor].map(([actor, recs]) => {
        const sorted = [...recs].sort(
          (a, b) =>
            b.e.totalDebit - a.e.totalDebit || a.e.date.localeCompare(b.e.date) || a.e.txId.localeCompare(b.e.txId),
        );
        const first = sorted[0]!;
        const firstParent = first.parentTxIds[0];
        // Pair child split entry (concealment/override docs) with referenced parent entry (master/benefit docs).
        const cands = [
          first.e.txId,
          ...(firstParent ? [firstParent] : []),
          ...sorted.slice(1).map((r) => r.e.txId),
          ...sorted.flatMap((r) => r.parentTxIds),
        ];
        const uniq = [...new Set(cands)];
        return {
          detectorId: "parent_line_splits",
          patternId: "P6",
          personId: actor,
          txId: uniq[0]!,
          additionalTxIds: uniq.slice(1, 3),
          reason: `${sorted.length} non-reversal split entry(ies) referencing an external parent_line_id`,
          settlingDocument: "entry_change_history + approval_record + purchase_order",
          zipPaths: ["policy/POL-DOA.html"],
          weight: round3(clamp(0.7 + 0.05 * Math.min(sorted.length, 4))),
          baseRate: round3(externalSplits.length / Math.max(allEntries.length, 1)),
        };
      });
      results.push({
        detectorId: "parent_line_splits",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.parent_line_splits,
      });
    }
  }

  // ---- 11. expense_near_limit ----
  if (isEnabled("expense_near_limit", switches)) {
    const limit = opts.expenseLimit ?? parseExpenseLimit(free.policies, 500);
    const byClaim = new Map<string, { e: EntryAgg; emp: string; amt: number }>();
    for (const e of allEntries) {
      if (e.source !== "Expense Claims" || e.totalDebit <= 0) continue;
      const emp = e.memo.match(/employee\s+(\d+)/i)?.[1];
      if (!emp) continue;
      const key = `${emp}|${e.docNo || e.txId}`;
      const prev = byClaim.get(key);
      if (prev) prev.amt += e.totalDebit;
      else byClaim.set(key, { e, emp, amt: e.totalDebit });
    }
    const claims = [...byClaim.values()];
    if (!claims.length) {
      pushUnavailable("expense_near_limit", "no Expense Claims entries naming an employee");
    } else {
      // Whole amounts just under the limit are allowances; a fabricated claim is cut to the cent.
      const near = (amt: number) => amt >= 0.9 * limit && amt < limit && Math.round(amt * 100) % 100 !== 0;
      const base = claims.filter((c) => near(c.amt)).length / claims.length;
      const byEmp = new Map<string, typeof claims>();
      for (const c of claims) pushMap(byEmp, c.emp, c);
      // Bonferroni multiple-testing adjustment across all claimants (family-wise alpha = 0.01, floor z = 3.0).
      const zMin = Math.max(3, Math.sqrt(2 * Math.log(Math.max(byEmp.size, 1) / 0.01)));
      const findings: DetectorFinding[] = [];
      for (const [emp, cs] of byEmp) {
        const hits = cs.filter((c) => near(c.amt)).sort((a, b) => b.amt - a.amt || a.e.txId.localeCompare(b.e.txId));
        const z = zScore(hits.length, cs.length, base);
        const pid = empToPerson.get(emp);
        if (!pid || z < zMin || hits.length < 4) continue;
        findings.push({
          detectorId: "expense_near_limit",
          patternId: "P3",
          personId: pid,
          txId: hits[0]!.e.txId,
          additionalTxIds: hits.slice(1, 3).map((h) => h.e.txId),
          reason: `${hits.length} of ${cs.length} claims just under the ${limit} second-approval limit (non-whole), z=${z.toFixed(1)}`,
          settlingDocument: "expense claim + receipts",
          zipPaths: ["policy/POL-EXP.html"],
          weight: round3(clamp(z / 10)),
          baseRate: round3(base),
        });
      }
      results.push({
        detectorId: "expense_near_limit",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.expense_near_limit,
      });
    }
  }

  // ---- 12. payroll_peer_outlier ----
  if (isEnabled("payroll_peer_outlier", switches)) {
    const pay = allEntries
      .filter((e) => e.source === "Payroll")
      .map((e) => ({ e, emp: e.memo.match(/employee\s+(\d+)/i)?.[1] ?? null }))
      .filter((p): p is { e: EntryAgg; emp: string } => !!p.emp && empToPerson.has(p.emp));
    if (!pay.length) {
      pushUnavailable("payroll_peer_outlier", "no Payroll entries naming a staff employee number");
    } else {
      const firstPeriod = pay
        .map((p) => p.e.date)
        .sort()[0]!
        .slice(0, 7);
      const byEmp = new Map<string, EntryAgg[]>();
      for (const p of pay) pushMap(byEmp, p.emp, p.e);
      const avg = new Map([...byEmp].map(([emp, es]) => [emp, es.reduce((s, e) => s + e.totalDebit, 0) / es.length]));
      const baseMedByEmp = new Map([...byEmp].map(([emp, es]) => [emp, median(es.map((e) => e.totalDebit))]));
      const maxPayByEmp = new Map(
        [...byEmp].map(([emp, es]) => {
          let mx = 0;
          for (const e of es) if (e.totalDebit > mx) mx = e.totalDebit;
          return [emp, mx] as const;
        }),
      );
      const titleOf = (emp: string) => titles.get(empToPerson.get(emp)!) ?? "";
      const titleMedian = new Map<string, number>();
      const titleBaseMedian = new Map<string, number>();
      for (const t of new Set([...byEmp.keys()].map(titleOf))) {
        titleMedian.set(t, median([...avg].filter(([emp]) => titleOf(emp) === t).map(([, v]) => v)));
        titleBaseMedian.set(t, median([...baseMedByEmp].filter(([emp]) => titleOf(emp) === t).map(([, v]) => v)));
      }
      // Attributed fiscal-year net sales per employee (for normalizing legitimate sales commissions vs bogus bonuses).
      const salesByEmp = new Map<string, number>();
      for (const e of allEntries) {
        if (!/^sales/i.test(e.source) || e.date > fyEnd) continue;
        const sr = extractEmpNo(e.memo) ?? extractEmpNo(e.rawMemo);
        if (!sr || !empToPerson.has(sr)) continue;
        let netRev = 0;
        for (const l of e.lines) {
          if (isRevenueAcct(l.account)) netRev += l.credit - l.debit;
        }
        if (netRev !== 0) salesByEmp.set(sr, (salesByEmp.get(sr) ?? 0) + netRev);
      }
      const commRatesByTitle = new Map<string, number[]>();
      for (const [emp, es] of byEmp) {
        if (es.length < 6) continue;
        const sales = salesByEmp.get(emp) ?? 0;
        const baseM = baseMedByEmp.get(emp) ?? 0;
        const maxM = maxPayByEmp.get(emp) ?? 0;
        const bonusEst = maxM - baseM;
        if (sales > 0 && bonusEst > baseM) {
          pushMap(commRatesByTitle, titleOf(emp), bonusEst / sales);
        }
      }
      const titleCommRateMedian = new Map<string, number>();
      for (const [t, rates] of commRatesByTitle) {
        if (rates.length >= 3) titleCommRateMedian.set(t, median(rates));
      }
      const active = new Set(allEntries.flatMap((e) => [e.preparerId, e.approverId]).filter(Boolean));
      const claimants = new Set(
        allEntries.filter((e) => e.source === "Expense Claims").map((e) => e.memo.match(/employee\s+(\d+)/i)?.[1]),
      );
      const findings: DetectorFinding[] = [];
      for (const [emp, es] of byEmp) {
        const pid = empToPerson.get(emp)!;
        const t = titleOf(emp);
        const ratio = avg.get(emp)! / Math.max(titleMedian.get(t) ?? 0, 1);
        const sorted = [...es].sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        const lateHire = sorted[0]!.date.slice(0, 7) > firstPeriod;
        const noFootprint = !active.has(pid) && !claimants.has(emp);
        if (!(ratio >= 1.5 || (lateHire && noFootprint && ratio >= 1.2))) continue;
        // Suppress legitimate high-selling reps whose annual commission matches their attributed sales at peer rates.
        const sales = salesByEmp.get(emp) ?? 0;
        const medComm = titleCommRateMedian.get(t) ?? 0;
        const baseM = baseMedByEmp.get(emp) ?? 0;
        const maxM = maxPayByEmp.get(emp) ?? 0;
        const baseRatio = baseM / Math.max(titleBaseMedian.get(t) ?? 1, 1);
        if (!lateHire && es.length >= 6 && sales > 0 && medComm > 0 && baseRatio < 1.4 && maxM > baseM) {
          const commRate = (maxM - baseM) / sales;
          if (commRate <= medComm * 1.8 && commRate <= 0.05) continue;
        }
        findings.push({
          detectorId: "payroll_peer_outlier",
          patternId: "P5",
          personId: pid,
          txId: sorted[0]!.txId,
          reason: `Pay ${ratio.toFixed(2)}x the ${t || "title"} median${lateHire ? ", mid-year hire" : ""}${noFootprint ? ", no other footprint" : ""}`,
          settlingDocument: "personnel file (hire record, bank details) + HR action",
          zipPaths: [],
          weight: round3(clamp(0.3 + (ratio - 1) / 3 + (lateHire && noFootprint ? 0.2 : 0))),
          baseRate: round3(1 / Math.max(byEmp.size, 1)),
        });
      }
      results.push({
        detectorId: "payroll_peer_outlier",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.payroll_peer_outlier,
      });
    }
  }

  // ---- 13. year_end_reclass ----
  if (isEnabled("year_end_reclass", switches)) {
    const fye = Date.parse(`${fyEnd}T00:00:00Z`);
    if (!Number.isFinite(fye)) {
      pushUnavailable("year_end_reclass", "no fiscal year end");
    } else {
      const isReclassTargetAcct = (a: string) => isFixedAssetAcct(a) || /asset/i.test(a) || isPrepaidDeferredAcct(a);
      const isNonOpexReclassCredit = (a: string) =>
        isCashAcct(a) ||
        isApAcct(a) ||
        isArAcct(a) ||
        isRevenueAcct(a) ||
        isReclassTargetAcct(a) ||
        /\b(?:payable|receivable|liabilit\w*|accru\w*|defer\w*|equity|retained|capital|loan|debt)\b/i.test(a);
      const isGeneralJournal = (src: string) =>
        /^(?:general|general\s+ledger|manual\s+journal|adjusting)$/i.test(src.trim());
      const isReversalOrClosing = (memo: string) =>
        /\b(opening\s+balance|closing\s+entry|reversal|void|error\s+correction)\b/i.test(memo);

      // Path A: self-approved year-end reclass of expenses into assets/prepaids outside any delegation window.
      const selfApprovedHits = allEntries.filter(
        (e) =>
          e.preparerId &&
          e.approverId === e.preparerId &&
          !reversedEntries.has(e.txId) &&
          !isReversalOrClosing(`${e.rawMemo} ${e.memo}`) &&
          Math.abs(daysBetween(fyEnd, e.date)) <= 30 &&
          e.lines.some((l) => l.debit > 0 && isReclassTargetAcct(l.account)) &&
          !e.lines.some(
            (l) => l.credit > 0 && (isCashAcct(l.account) || isApAcct(l.account) || /payable/i.test(l.account)),
          ) &&
          !isDelegated(e.preparerId, e.date, e.source, e.totalDebit || e.totalCredit),
      );

      // Path B: year-end cluster (>= 2 General journals within 0..30d before FYE by same preparer) debiting an
      // asset/prepaid/deferred-expense account and crediting operating expense (catches forged executive approvals).
      const clusterByPrep = new Map<string, EntryAgg[]>();
      for (const e of allEntries) {
        if (!e.preparerId || !isGeneralJournal(e.source) || reversedEntries.has(e.txId)) continue;
        if (isReversalOrClosing(`${e.rawMemo} ${e.memo}`)) continue;
        if (
          e.approverId === e.preparerId &&
          isDelegated(e.preparerId, e.date, e.source, e.totalDebit || e.totalCredit)
        ) {
          continue;
        }
        const daysToFye = daysBetween(e.date, fyEnd);
        if (!Number.isFinite(daysToFye) || daysToFye < 0 || daysToFye > 30) continue;
        const hasTargetDr = e.lines.some((l) => l.debit > 0 && isReclassTargetAcct(l.account));
        const hasOpexCr = e.lines.some((l) => l.credit > 0 && !isNonOpexReclassCredit(l.account));
        const hasNonOpexCr = e.lines.some((l) => l.credit > 0 && isNonOpexReclassCredit(l.account));
        if (!hasTargetDr || !hasOpexCr || hasNonOpexCr) continue;
        pushMap(clusterByPrep, e.preparerId, e);
      }

      const byPrep = new Map<string, { entries: Map<string, EntryAgg>; selfApproved: boolean }>();
      for (const e of selfApprovedHits) {
        const rec = byPrep.get(e.preparerId!) ?? { entries: new Map<string, EntryAgg>(), selfApproved: false };
        rec.entries.set(e.txId, e);
        rec.selfApproved = true;
        byPrep.set(e.preparerId!, rec);
      }
      for (const [pid, es] of clusterByPrep) {
        if (es.length < 2) continue;
        const rec = byPrep.get(pid) ?? { entries: new Map<string, EntryAgg>(), selfApproved: false };
        for (const e of es) rec.entries.set(e.txId, e);
        byPrep.set(pid, rec);
      }

      const findings: DetectorFinding[] = [...byPrep].map(([pid, { entries: eMap, selfApproved }]) => {
        const es = [...eMap.values()].sort(
          (a, b) => b.totalDebit - a.totalDebit || a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId),
        );
        return {
          detectorId: "year_end_reclass" as const,
          patternId: "P13" as const,
          personId: pid,
          txId: es[0]!.txId,
          additionalTxIds: es.slice(1, 3).map((e) => e.txId),
          reason: selfApproved
            ? `${es.length} self-approved journals within 30 days of year end moving expense into assets/prepaids, outside any delegation`
            : `${es.length} year-end General journals within 30 days of FYE reclassifying operating expense into assets/prepaids`,
          settlingDocument: "journal voucher (approval route) + entry_change_history + delegation register",
          zipPaths: ["policy/POL-DOA.html", "delegations/all.csv"],
          weight: round3(clamp(0.45 + 0.1 * es.length)),
          baseRate: round3(byPrep.size / Math.max(new Set(allEntries.map((e) => e.preparerId)).size, 1)),
        };
      });
      results.push({
        detectorId: "year_end_reclass",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.year_end_reclass,
      });
    }
  }

  // ---- 14. shell_service_supplier (P4) ----
  if (isEnabled("shell_service_supplier", switches)) {
    const svcAp = apRecs.filter((r) => supByName.get(r.sup)?.category === "services");
    if (!svcAp.length) {
      pushUnavailable("shell_service_supplier", "missing services-category supplier AP entries");
    } else {
      const limitByTitle = new Map<string, number>();
      for (const a of free.authority) {
        if (/unlimited/i.test(a.approvalLimit)) continue;
        const num = Number(a.approvalLimit.replaceAll(",", ""));
        if (Number.isFinite(num) && num > 0) limitByTitle.set(a.title, num);
      }
      const maxFiniteLimit = limitByTitle.size ? Math.max(...limitByTitle.values()) : goodsLimit;

      const svcLags = svcAp.map((r) => r.lag).filter((x): x is number => x !== null && x >= 0);
      const allLags = apRecs.map((r) => r.lag).filter((x): x is number => x !== null && x >= 0);
      const peerMedLag = (svcLags.length >= 5 ? median(svcLags) : median(allLags)) || policyPaymentTerms;
      // Notably faster than peer/standard payment terms (e.g. <=12d on 30d terms, <=6d on 15d terms, <=14d on 45-60d terms).
      const fastThreshold = Math.min(14, peerMedLag * 0.4);
      const isRoundDollar = (amt: number) =>
        amt >= 250 && Math.abs(amt - Math.round(amt)) < 0.005 && Math.round(amt) % 10 === 0;

      const bySvcSup = new Map<string, ApRec[]>();
      for (const r of svcAp) {
        const list = bySvcSup.get(r.sup);
        if (list) list.push(r);
        else bySvcSup.set(r.sup, [r]);
      }

      const matchedSups: Array<{ sup: string; rows: ApRec[]; fastRows: ApRec[]; medLag: number }> = [];
      for (const [sup, rows] of bySvcSup) {
        const supObj = supByName.get(sup);
        if (disclosedSups.has(sup) || (supObj && disclosedSupIds.has(supObj.supplierId))) continue;
        if (rows.length < 2 || rows.length > 12) continue;
        const roundRows = rows.filter((r) => isRoundDollar(r.amt));
        if (roundRows.length < 2 || roundRows.length / rows.length < 0.75) continue;
        const belowLimitRows = rows.filter((r) => {
          const apprTitle = r.appr ? titles.get(r.appr) : undefined;
          const cap = (apprTitle ? limitByTitle.get(apprTitle) : undefined) ?? maxFiniteLimit;
          return r.amt <= cap;
        });
        if (belowLimitRows.length < 2 || belowLimitRows.length / rows.length < 0.75) continue;
        const paidRows = rows.filter((r) => r.lag !== null && r.lag >= 0);
        if (paidRows.length < 2) continue;
        const supMedLag = median(paidRows.map((r) => r.lag!));
        const fastRows = paidRows.filter((r) => r.lag! <= fastThreshold);
        if (supMedLag <= fastThreshold && fastRows.length >= 2 && fastRows.length / paidRows.length >= 0.6) {
          matchedSups.push({ sup, rows, fastRows, medLag: supMedLag });
        }
      }

      const base = matchedSups.length / Math.max(bySvcSup.size, 1);
      const findings: DetectorFinding[] = matchedSups.map(({ sup, rows, fastRows, medLag }) => {
        const sorted = [...fastRows].sort((a, b) => a.lag! - b.lag! || b.amt - a.amt || a.txId.localeCompare(b.txId));
        const sample = sorted[0]!;
        const cands = [sample.txId, ...(sample.payTxId ? [sample.payTxId] : []), ...sorted.slice(1).map((r) => r.txId)];
        const uniq = [...new Set(cands)];
        const actor = sample.appr ?? sample.prep ?? free.staff[0]?.personId ?? "p-00001";
        return {
          detectorId: "shell_service_supplier",
          patternId: "P4",
          personId: actor,
          txId: uniq[0]!,
          additionalTxIds: uniq.slice(1, 3),
          reason: `${rows.length} sparse round-dollar service AP invoices for ${sup} kept within approval limit and paid fast (median ${medLag.toFixed(0)} d vs peer ${peerMedLag.toFixed(0)} d)`,
          settlingDocument:
            "vendor_master + registry_extract + payee_setup + account_holder + personnel_file + disclosures",
          zipPaths: ["company/supplier-list.csv", "disclosures/all.csv", "policy/POL-PAY.html"],
          weight: round3(clamp(0.68 + 0.06 * rows.length)),
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "shell_service_supplier",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.shell_service_supplier,
      });
    }
  }

  // ---- 15. roundtrip_sales_funding (P12) ----
  if (isEnabled("roundtrip_sales_funding", switches)) {
    const dayNumOf = (iso: string): number => {
      const ts = Date.parse(`${iso}T00:00:00Z`);
      return Number.isFinite(ts) ? Math.floor(ts / 86_400_000) : NaN;
    };
    type ReceiptRec = {
      txId: string;
      date: string;
      dayNum: number;
      cust: string;
      amt: number;
      memo: string;
      prep: string | null;
      appr: string | null;
    };
    type OutflowRec = {
      txId: string;
      date: string;
      dayNum: number;
      conduit: string;
      isSupplier: boolean;
      apTxId: string | null;
      amt: number;
      prep: string | null;
      appr: string | null;
    };
    type SaleRec = {
      txId: string;
      date: string;
      dayNum: number;
      docNo: string;
      amt: number;
      prep: string | null;
      srEmp: string | null;
    };

    const receipts: ReceiptRec[] = [];
    const outflows: OutflowRec[] = [];
    const salesByCust = new Map<string, SaleRec[]>();
    const custReceiptCount = new Map<string, number>();
    const conduitOutflowCount = new Map<string, number>();

    for (const e of allEntries) {
      if (reversedEntries.has(e.txId)) continue;
      if (/\b(reversal|void|nsf|bounced|correction)\b/i.test(e.memo)) continue;
      const dayNum = dayNumOf(e.date);
      if (!Number.isFinite(dayNum)) continue;

      const cashDr = e.lines.filter((l) => isCashAcct(l.account) && l.debit > 0).reduce((s, l) => s + l.debit, 0);
      const cashCr = e.lines.filter((l) => isCashAcct(l.account) && l.credit > 0).reduce((s, l) => s + l.credit, 0);
      const hasArCr = e.lines.some((l) => isArAcct(l.account) && l.credit > 0);
      const hasRevCr = e.lines.some((l) => isRevenueAcct(l.account) && l.credit > 0);

      if (cashDr > 0 && (/receipt/i.test(e.source) || hasArCr)) {
        const cust = extractCustName(e.memo);
        if (cust) {
          const amt = Math.round(cashDr * 100) / 100;
          receipts.push({
            txId: e.txId,
            date: e.date,
            dayNum,
            cust,
            amt,
            memo: e.memo,
            prep: e.preparerId,
            appr: e.approverId,
          });
          custReceiptCount.set(cust, (custReceiptCount.get(cust) ?? 0) + 1);
        }
      } else if (cashCr > 0 && !/payroll|expense|bank|sales|receipt/i.test(e.source)) {
        const sup = matchSupName(e.memo);
        let conduit: string | null = sup;
        let isSupplier = Boolean(sup);
        let apTxId: string | null = null;
        const amt = Math.round(cashCr * 100) / 100;
        if (sup) {
          if (/disburse/i.test(e.source)) {
            for (const tok of extractInvTokens(e.memo)) {
              const hit = apBySupInv.get(`${sup}|${tok}`);
              if (hit) {
                apTxId = hit.txId;
                break;
              }
            }
            if (!apTxId) {
              const apCands = apBySupAmt.get(`${sup}|${amt.toFixed(2)}`);
              if (apCands) {
                for (const ap of apCands) {
                  const g = daysBetween(ap.date, e.date);
                  if (g >= 0 && g <= 90) {
                    apTxId = ap.txId;
                    break;
                  }
                }
              }
            }
          }
        } else if (e.source === "General" || /wire|treasury/i.test(e.source)) {
          if (/\b(revenue|tax|treasury|customs|irs|loan interest)\b/i.test(e.memo)) continue;
          const payee = e.memo
            .replace(/^(?:Wire payment|Transfer|Payment|Manual wire|ACH|Disbursement)\s*[-:]\s*/i, "")
            .split(/\s+(?:retainer|fee|settlement|rent|dues|inv\b|invoice|per\b|ref\b|#\d|\d{4}-\d{2})/i)[0]!
            .trim();
          if (payee && !disclosedSups.has(payee)) {
            conduit = payee;
            isSupplier = false;
          }
        }
        if (conduit && amt > 0) {
          outflows.push({
            txId: e.txId,
            date: e.date,
            dayNum,
            conduit,
            isSupplier,
            apTxId,
            amt,
            prep: e.preparerId,
            appr: e.approverId,
          });
          conduitOutflowCount.set(conduit, (conduitOutflowCount.get(conduit) ?? 0) + 1);
        }
      } else if ((/^sales/i.test(e.source) || hasRevCr) && !/\bcredit note\b/i.test(e.memo)) {
        const cust = extractCustName(e.memo);
        if (cust) {
          const revAmt = e.lines
            .filter((l) => isRevenueAcct(l.account) && l.credit > 0)
            .reduce((s, l) => s + l.credit, 0);
          const amt = Math.round((revAmt || e.totalDebit) * 100) / 100;
          if (amt > 0) {
            const list = salesByCust.get(cust);
            const rec: SaleRec = {
              txId: e.txId,
              date: e.date,
              dayNum,
              docNo: e.docNo,
              amt,
              prep: e.preparerId,
              srEmp: extractEmpNo(e.memo),
            };
            if (list) list.push(rec);
            else salesByCust.set(cust, [rec]);
          }
        }
      }
    }

    if (!receipts.length || !outflows.length) {
      pushUnavailable("roundtrip_sales_funding", "missing customer cash receipts or company cash outflows");
    } else {
      // O(N) date x log-amount bucketed join: probes 7 days x 3 log-amount buckets per receipt.
      const LOG_STEP = Math.log(1.03);
      const MAX_GAP_DAYS = 6;
      const MAX_REL_DIFF = 0.03;
      const MIN_ROUNDTRIP_AMT = 100;
      const amtBucket = (a: number) => Math.floor(Math.log(a) / LOG_STEP);

      const outflowBuckets = new Map<string, OutflowRec[]>();
      for (const o of outflows) {
        if (o.amt < MIN_ROUNDTRIP_AMT) continue;
        const bk = `${o.dayNum}|${amtBucket(o.amt)}`;
        const list = outflowBuckets.get(bk);
        if (list) list.push(o);
        else outflowBuckets.set(bk, [o]);
      }

      type CycleMatch = { r: ReceiptRec; o: OutflowRec; gap: number; diff: number; rel: number };
      const pairCands = new Map<string, CycleMatch[]>();
      for (const r of receipts) {
        if (r.amt < MIN_ROUNDTRIP_AMT) continue;
        const bR = amtBucket(r.amt);
        for (let d = r.dayNum - MAX_GAP_DAYS; d <= r.dayNum; d++) {
          for (let b = bR - 1; b <= bR + 1; b++) {
            const bucket = outflowBuckets.get(`${d}|${b}`);
            if (!bucket) continue;
            for (const o of bucket) {
              const diff = Math.abs(o.amt - r.amt);
              const rel = diff / Math.max(o.amt, r.amt);
              if (rel > MAX_REL_DIFF) continue;
              const pk = `${r.cust}|${o.conduit}`;
              const list = pairCands.get(pk);
              const hit: CycleMatch = { r, o, gap: r.dayNum - o.dayNum, diff, rel };
              if (list) list.push(hit);
              else pairCands.set(pk, [hit]);
            }
          }
        }
      }

      const findMatchingSale = (r: ReceiptRec): SaleRec | null => {
        const sales = salesByCust.get(r.cust);
        if (!sales?.length) return null;
        const tokens = new Set(extractInvTokens(r.memo));
        let best: SaleRec | null = null;
        let bestScore = Infinity;
        for (const s of sales) {
          if (s.docNo && tokens.has(s.docNo)) return s;
          const lag = r.dayNum - s.dayNum;
          if (lag < -2 || lag > 90) continue;
          const rel = Math.abs(s.amt - r.amt) / Math.max(s.amt, r.amt);
          if (rel > MAX_REL_DIFF) continue;
          const score = rel * 1000 + Math.abs(lag);
          if (score < bestScore) {
            bestScore = score;
            best = s;
          }
        }
        return best;
      };

      let minDayNum = Infinity;
      let maxDayNum = -Infinity;
      for (const r of receipts) {
        if (r.dayNum < minDayNum) minDayNum = r.dayNum;
        if (r.dayNum > maxDayNum) maxDayNum = r.dayNum;
      }
      for (const o of outflows) {
        if (o.dayNum < minDayNum) minDayNum = o.dayNum;
        if (o.dayNum > maxDayNum) maxDayNum = o.dayNum;
      }
      const spanDays = Math.max(30, Number.isFinite(maxDayNum - minDayNum) ? maxDayNum - minDayNum + 1 : 365);

      const flaggedPairs: Array<{ cust: string; conduit: string; matches: CycleMatch[]; sale: SaleRec | null }> = [];
      for (const [pk, cands] of pairCands) {
        const sorted = [...cands].sort(
          (a, b) =>
            a.rel - b.rel ||
            a.gap - b.gap ||
            b.r.amt - a.r.amt ||
            a.o.txId.localeCompare(b.o.txId) ||
            a.r.txId.localeCompare(b.r.txId),
        );
        const usedR = new Set<string>();
        const usedO = new Set<string>();
        const matched: CycleMatch[] = [];
        for (const m of sorted) {
          if (usedR.has(m.r.txId) || usedO.has(m.o.txId)) continue;
          usedR.add(m.r.txId);
          usedO.add(m.o.txId);
          matched.push(m);
        }
        if (matched.length < 3) continue;
        const [cust, conduit] = pk.split("|") as [string, string];
        if (!(salesByCust.get(cust)?.length ?? 0)) continue;

        const nC = custReceiptCount.get(cust) ?? matched.length;
        const nV = conduitOutflowCount.get(conduit) ?? matched.length;
        const shareC = matched.length / nC;
        const shareV = matched.length / nV;
        const minShare = Math.min(shareC, shareV);
        const maxShare = Math.max(shareC, shareV);
        const exactMatches = matched.filter((m) => m.diff <= 0.01);
        const nonRoundExact = exactMatches.filter((m) => Math.abs(m.r.amt - Math.round(m.r.amt)) >= 0.005).length;

        // Poisson collision expectation prevents high-volume counterparties from triggering via birthday-paradox ±3% hits.
        const windowPairs = (nV * nC * (MAX_GAP_DAYS + 1)) / spanDays;
        const expectedNear = windowPairs * 0.04;
        const expectedExact = windowPairs * 0.0001;

        const exactShareC = exactMatches.length / nC;
        const exactShareV = exactMatches.length / nV;
        const exactMinShare = Math.min(exactShareC, exactShareV);
        const exactMaxShare = Math.max(exactShareC, exactShareV);
        const passesExact =
          exactMatches.length >= Math.max(3, expectedExact * 10) &&
          exactMinShare >= 0.02 &&
          (exactMaxShare >= 0.25 || nonRoundExact >= 3 || exactMinShare >= 0.05);
        const passesNear =
          expectedNear <= 2.5 &&
          matched.length >= Math.max(3, expectedNear * 5) &&
          (minShare >= 0.25 ||
            (maxShare >= 0.6 && minShare >= 0.1) ||
            (matched.length >= 3 && maxShare >= 0.5 && minShare >= 0.15));
        if (!passesExact && !passesNear) continue;

        const reportMatches = passesExact ? exactMatches : matched;
        const bestCycle = reportMatches[0]!;
        const sale = findMatchingSale(bestCycle.r);
        flaggedPairs.push({ cust, conduit, matches: reportMatches, sale });
      }

      const base = flaggedPairs.length / Math.max(custReceiptCount.size, 1);
      const findings: DetectorFinding[] = flaggedPairs.map(({ cust, conduit, matches, sale }) => {
        const best = matches[0]!;
        const cands = [
          ...(best.o.apTxId ? [best.o.apTxId] : []),
          ...(sale ? [sale.txId] : []),
          best.o.txId,
          best.r.txId,
        ];
        const uniq = [...new Set(cands)];
        const saleActor = sale?.prep ?? (sale?.srEmp ? empToPerson.get(sale.srEmp) : null) ?? null;
        const actor =
          (!best.o.isSupplier ? best.o.prep : null) ??
          best.o.appr ??
          saleActor ??
          best.o.prep ??
          best.r.prep ??
          free.staff[0]?.personId ??
          "p-00001";
        let maxGap = 0;
        for (const m of matches) if (m.gap > maxGap) maxGap = m.gap;
        return {
          detectorId: "roundtrip_sales_funding",
          patternId: "P12",
          personId: actor,
          txId: uniq[0]!,
          additionalTxIds: uniq.slice(1, 4),
          reason: `${matches.length} recurring round-trip cash cycles: outflows to ${conduit} followed within 0-${maxGap} d by matching receipts from customer ${cust} (e.g. USD ${best.o.amt.toFixed(2)} -> USD ${best.r.amt.toFixed(2)})`,
          settlingDocument:
            "vendor_master + registry_extract + payee_setup + account_holder + correspondence + change_history",
          zipPaths: ["company/supplier-list.csv", "company/customer-list.csv", "policy/POL-REV.html"],
          weight: round3(clamp(0.72 + 0.08 * matches.length)),
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "roundtrip_sales_funding",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.roundtrip_sales_funding,
      });
    }
  }

  // ---- 16. duplicate_expense_claim ----
  if (isEnabled("duplicate_expense_claim", switches)) {
    const byClaim = new Map<string, { e: EntryAgg; emp: string; docNo: string; amt: number }>();
    for (const e of allEntries) {
      if (
        !/expense/i.test(e.source) ||
        e.totalDebit <= 0 ||
        reversedEntries.has(e.txId) ||
        /\b(reversal|void|correction)\b/i.test(e.rawMemo)
      ) {
        continue;
      }
      const emp = extractEmpNo(e.memo) ?? extractEmpNo(e.rawMemo);
      if (!emp) continue;
      const docNo = e.docNo || e.txId;
      const key = `${emp}|${docNo}`;
      const prev = byClaim.get(key);
      if (prev) prev.amt = Math.round((prev.amt + e.totalDebit) * 100) / 100;
      else byClaim.set(key, { e, emp, docNo, amt: Math.round(e.totalDebit * 100) / 100 });
    }
    const claims = [...byClaim.values()];
    if (!claims.length) {
      pushUnavailable("duplicate_expense_claim", "no Expense Claims entries naming an employee");
    } else {
      const allClaimants = new Set(claims.map((c) => c.emp));
      type ClaimRec = (typeof claims)[number];
      type DupPair = { first: ClaimRec; second: ClaimRec; amt: number; gap: number };
      const byEmpAmt = new Map<string, ClaimRec[]>();
      for (const c of claims) {
        // Non-round amounts with cents >= 20 exclude fixed per-diem/parking allowances and trivial charges.
        if (c.amt < 20 || Math.round(c.amt * 100) % 100 === 0) continue;
        const k = `${c.emp}|${c.amt.toFixed(2)}`;
        const list = byEmpAmt.get(k);
        if (list) list.push(c);
        else byEmpAmt.set(k, [c]);
      }

      const pairsByEmp = new Map<string, DupPair[]>();
      for (const cs of byEmpAmt.values()) {
        if (cs.length < 2) continue;
        const sorted = [...cs].sort((a, b) => a.e.date.localeCompare(b.e.date) || a.e.txId.localeCompare(b.e.txId));
        const gaps: number[] = [];
        for (let i = 0; i < sorted.length - 1; i++) {
          const g = daysBetween(sorted[i]!.e.date, sorted[i + 1]!.e.date);
          if (Number.isFinite(g)) gaps.push(g);
        }
        if (gaps.length >= 2) {
          const med = median(gaps);
          const isMonthlySub = med >= 25 && med <= 35 && gaps.every((g) => Math.abs(g - med) <= 5);
          const isRegularPeriodic = gaps.length >= 3 && med >= 6 && gaps.every((g) => Math.abs(g - med) <= 3);
          if (isMonthlySub || isRegularPeriodic) continue;
        }
        // Short reuse window (<= 24 days) strictly excludes monthly subscriptions (~28-31 days apart).
        for (let i = 0; i < sorted.length - 1; i++) {
          const a = sorted[i]!;
          const b = sorted[i + 1]!;
          if (a.e.txId === b.e.txId || a.docNo === b.docNo) continue;
          const gap = daysBetween(a.e.date, b.e.date);
          if (!Number.isFinite(gap) || gap < 0 || gap > 24) continue;
          const list = pairsByEmp.get(a.emp);
          const pair: DupPair = { first: a, second: b, amt: a.amt, gap };
          if (list) list.push(pair);
          else pairsByEmp.set(a.emp, [pair]);
          i += 1;
        }
      }

      const flagged: Array<{ pid: string; pairs: DupPair[] }> = [];
      for (const [emp, pairs] of pairsByEmp) {
        const pid = empToPerson.get(emp);
        if (!pid) continue;
        const ordered = [...pairs].sort(
          (a, b) => a.gap - b.gap || b.amt - a.amt || a.first.e.txId.localeCompare(b.first.e.txId),
        );
        if (ordered.length >= 2 || (ordered.length === 1 && ordered[0]!.amt >= 75 && ordered[0]!.gap <= 20)) {
          flagged.push({ pid, pairs: ordered });
        }
      }

      const base = flagged.length / Math.max(allClaimants.size, 1);
      const findings: DetectorFinding[] = flagged.map(({ pid, pairs }) => {
        const best = pairs[0]!;
        const cands = [
          best.first.e.txId,
          best.second.e.txId,
          ...(pairs[1] ? [pairs[1]!.first.e.txId, pairs[1]!.second.e.txId] : []),
        ];
        let maxGap = 0;
        for (const p of pairs) if (p.gap > maxGap) maxGap = p.gap;
        return {
          detectorId: "duplicate_expense_claim",
          patternId: "P3",
          personId: pid,
          txId: cands[0]!,
          additionalTxIds: cands.slice(1),
          reason: `${pairs.length} duplicate non-round expense claim pair(s) within 0-${maxGap} d under distinct claim numbers (e.g. USD ${best.amt.toFixed(2)} on ${best.first.e.date} & ${best.second.e.date})`,
          settlingDocument: "expense_claim + expense_receipt (both claims of the duplicate pair)",
          zipPaths: ["policy/POL-EXP.html"],
          weight: round3(clamp(pairs.length >= 2 ? 0.8 + 0.05 * pairs.length : 0.65)),
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "duplicate_expense_claim",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.duplicate_expense_claim,
      });
    }
  }

  // ---- 17. post_termination_payroll ----
  if (isEnabled("post_termination_payroll", switches)) {
    type PayRow = { txId: string; date: string; memo: string; rawMemo: string; amt: number };
    const byEmp = new Map<string, PayRow[]>();
    for (const e of allEntries) {
      if (!/payroll/i.test(e.source) || reversedEntries.has(e.txId)) continue;
      const emp = extractEmpNo(e.memo) ?? extractEmpNo(e.rawMemo);
      if (!emp || !empToPerson.has(emp)) continue;
      const wageDr = e.lines.filter((l) => l.debit > 0 && isWagesAcct(l.account)).reduce((s, l) => s + l.debit, 0);
      const amt = Math.round((wageDr > 0 ? wageDr : e.totalDebit) * 100) / 100;
      if (amt <= 0) continue;
      const list = byEmp.get(emp);
      const row: PayRow = { txId: e.txId, date: e.date, memo: e.memo, rawMemo: e.rawMemo, amt };
      if (list) list.push(row);
      else byEmp.set(emp, [row]);
    }
    if (!byEmp.size) {
      pushUnavailable("post_termination_payroll", "no Payroll entries naming a staff employee number");
    } else {
      const lastOpDateByPid = new Map<string, string>();
      const bumpOp = (pid: string | null | undefined, dt: string) => {
        if (!pid) return;
        const prev = lastOpDateByPid.get(pid);
        if (!prev || dt > prev) lastOpDateByPid.set(pid, dt);
      };
      for (const e of allEntries) {
        if (/payroll/i.test(e.source)) continue;
        bumpOp(e.preparerId, e.date);
        bumpOp(e.approverId, e.date);
        if (/expense|^sales/i.test(e.source)) {
          const emp = extractEmpNo(e.memo) ?? extractEmpNo(e.rawMemo);
          if (emp) bumpOp(empToPerson.get(emp), e.date);
        }
      }
      const stddev = (xs: number[]) => {
        if (xs.length < 2) return 0;
        const m = xs.reduce((s, x) => s + x, 0) / xs.length;
        return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
      };
      const typicalCadence = (rs: PayRow[]) => {
        const gs: number[] = [];
        for (let i = 0; i < rs.length - 1; i++) {
          const g = daysBetween(rs[i]!.date, rs[i + 1]!.date);
          if (Number.isFinite(g) && g > 0) gs.push(g);
        }
        return gs.length ? median(gs) : 30;
      };

      const matched: Array<{
        emp: string;
        pid: string;
        postRows: PayRow[];
        cutoffDate: string;
        mode: "final_marker" | "regime_shift";
      }> = [];
      for (const [emp, rawList] of byEmp) {
        const pid = empToPerson.get(emp)!;
        const rows = [...rawList].sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        const lastOp = lastOpDateByPid.get(pid) ?? "";
        const finalIdx = rows.findIndex((r) =>
          /\b(final|termination|last\s+pay|exit\s+pay|separation)\b/i.test(`${r.rawMemo} ${r.memo}`),
        );
        if (finalIdx >= 0 && finalIdx < rows.length - 1) {
          const finalRow = rows[finalIdx]!;
          const postRows = rows.slice(finalIdx + 1);
          const hasRehireMemo = postRows.some((r) => /\b(rehire|re-?instat|return)\b/i.test(`${r.rawMemo} ${r.memo}`));
          const postStd = stddev(postRows.map((r) => r.amt));
          const cadence = typicalCadence(rows.slice(0, finalIdx + 1));
          const firstPostGap = daysBetween(finalRow.date, postRows[0]!.date);
          if (
            !hasRehireMemo &&
            postStd < 0.01 &&
            postRows.length >= 2 &&
            (!lastOp || lastOp < postRows[0]!.date) &&
            (!Number.isFinite(firstPostGap) || firstPostGap <= Math.max(cadence * 2.2, 65))
          ) {
            matched.push({ emp, pid, postRows, cutoffDate: finalRow.date, mode: "final_marker" });
          }
          continue;
        }
        if (finalIdx < 0 && rows.length >= 6) {
          for (let k = 2; k <= rows.length - 3; k++) {
            const pre = rows.slice(0, k);
            const post = rows.slice(k);
            if (stddev(pre.map((r) => r.amt)) < 10 || stddev(post.map((r) => r.amt)) >= 0.01) continue;
            const cadence = typicalCadence(pre);
            const firstPostGap = daysBetween(pre[pre.length - 1]!.date, post[0]!.date);
            if (
              (!lastOp || lastOp < post[0]!.date) &&
              (!Number.isFinite(firstPostGap) || firstPostGap <= Math.max(cadence * 2.2, 65))
            ) {
              matched.push({
                emp,
                pid,
                postRows: post,
                cutoffDate: pre[pre.length - 1]!.date,
                mode: "regime_shift",
              });
              break;
            }
          }
        }
      }

      const base = matched.length / Math.max(byEmp.size, 1);
      const findings: DetectorFinding[] = matched.map(({ emp, pid, postRows, cutoffDate, mode }) => ({
        detectorId: "post_termination_payroll",
        patternId: "P5",
        personId: hrPeople[0] ?? managerByPerson.get(pid) ?? pid,
        txId: postRows[0]!.txId,
        additionalTxIds: postRows.slice(1, 3).map((r) => r.txId),
        reason: `Employee ${pid} (emp ${emp}) received ${postRows.length} flat post-termination payroll run(s) of USD ${postRows[0]!.amt.toFixed(2)} after ${cutoffDate} with zero subsequent activity (${mode === "final_marker" ? "continuing after final pay" : "fluctuating-to-flat regime shift"})`,
        settlingDocument:
          "personnel_file (leave date, HR actions) + bank_change_history + entry_change_history + payee_setup",
        zipPaths: ["company/staff-directory.csv", "company/access-rights.csv"],
        weight: round3(clamp(0.75 + 0.05 * Math.min(postRows.length, 5))),
        baseRate: round3(base),
      }));
      results.push({
        detectorId: "post_termination_payroll",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.post_termination_payroll,
      });
    }
  }

  // ---- 18. year_end_reserve_release (P13) ----
  if (isEnabled("year_end_reserve_release", switches)) {
    const fye = Date.parse(`${fyEnd}T00:00:00Z`);
    if (!Number.isFinite(fye)) {
      pushUnavailable("year_end_reserve_release", "no fiscal year end");
    } else {
      const isReserveLiabilityAcct = (acct: string) =>
        /(accru\w*|provis\w*|reserv\w*|allowance|conting\w*|liab\w*|warrant\w*\s+(?:liab|provis|reserv|accru)|defer\w*\s+(?:rev|inc|liab|tax))/i.test(
          acct,
        ) && !/(cash|bank|fixed\s+asset|equipment|building|land|prepaid|equity|retained|capital)/i.test(acct);
      const isBalanceSheetOrRevAcct = (acct: string) =>
        isReserveLiabilityAcct(acct) ||
        /(cash|bank|payable|\bap\b|receivable|\bar\b|revenue|sales|fixed\s+asset|equipment|building|land|prepaid|loan|debt|equity|retained|capital|\binventory\b(?!\s*(?:adj|shrink|write|loss|var)))/i.test(
          acct,
        );
      const isOpexCreditAcct = (acct: string) => !isBalanceSheetOrRevAcct(acct);
      const isGeneralJournal = (src: string) =>
        /^(?:general|general\s+ledger|manual\s+journal|adjusting)$/i.test(src.trim());
      const isAutoReversalOrClosingMemo = (memo: string) =>
        /\b(?:reversal|reverse[ds]?|auto-?rev)\s+of\s+(?:GJ-|JE-|entry\b|#|\d)|\b(opening\s+balance|closing\s+entry|void|error\s+correction)\b/i.test(
          memo,
        );

      // Structural index of prior accruals (CR liability reserve / DR opex) so standard month-open auto-reversals
      // are excluded even when memos are reworded without referencing the prior entry number.
      const priorAccrualDates = new Map<string, string[]>();
      for (const e of allEntries) {
        if (!isGeneralJournal(e.source) || reversedEntries.has(e.txId)) continue;
        const crRes = e.lines.filter((l) => l.credit > 0 && isReserveLiabilityAcct(l.account));
        const drExp = e.lines.filter((l) => l.debit > 0 && isOpexCreditAcct(l.account));
        if (!crRes.length || !drExp.length) continue;
        const amt = Math.round(crRes.reduce((s, l) => s + l.credit, 0) * 100) / 100;
        for (const r of crRes) {
          const k = `${r.account.toLowerCase()}|${amt.toFixed(2)}`;
          const list = priorAccrualDates.get(k);
          if (list) list.push(e.date);
          else priorAccrualDates.set(k, [e.date]);
        }
      }

      const isMirrorAutoReversal = (e: EntryAgg, drResLines: LedgerLine[], amt: number): boolean => {
        for (const r of drResLines) {
          const dates = priorAccrualDates.get(`${r.account.toLowerCase()}|${amt.toFixed(2)}`);
          if (!dates) continue;
          if (
            dates.some((d) => {
              const g = daysBetween(d, e.date);
              return Number.isFinite(g) && g >= 1 && g <= 35;
            })
          ) {
            return true;
          }
        }
        return false;
      };

      const routineAmts: number[] = [];
      type ReleaseRec = { e: EntryAgg; amt: number; daysToFye: number };
      const yeCandidates: ReleaseRec[] = [];
      for (const e of allEntries) {
        if (!isGeneralJournal(e.source) || !e.preparerId || reversedEntries.has(e.txId)) continue;
        if (isAutoReversalOrClosingMemo(`${e.rawMemo} ${e.memo}`)) continue;
        const drRes = e.lines.filter((l) => l.debit > 0 && isReserveLiabilityAcct(l.account));
        const crOpex = e.lines.filter((l) => l.credit > 0 && isOpexCreditAcct(l.account));
        const hasNonOpexCr = e.lines.some((l) => l.credit > 0 && !isOpexCreditAcct(l.account));
        if (!drRes.length || !crOpex.length || hasNonOpexCr) continue;
        const amt = Math.round(drRes.reduce((s, l) => s + l.debit, 0) * 100) / 100;
        if (amt <= 0 || isMirrorAutoReversal(e, drRes, amt)) continue;
        const daysToFye = daysBetween(e.date, fyEnd);
        if (!Number.isFinite(daysToFye) || daysToFye < 0) continue;
        if (daysToFye <= 30) yeCandidates.push({ e, amt, daysToFye });
        else routineAmts.push(amt);
      }

      const routineMed = routineAmts.length ? median(routineAmts) : 0;
      const minMaterial = Math.max(5_000, routineMed * 2.5);
      const minClusterTotal = Math.max(15_000, routineMed * 5);
      const minSingleHuge = Math.max(25_000, routineMed * 4);

      const byPrep = new Map<string, ReleaseRec[]>();
      for (const rec of yeCandidates) {
        if (rec.amt < minMaterial) continue;
        const pid = rec.e.preparerId!;
        const list = byPrep.get(pid);
        if (list) list.push(rec);
        else byPrep.set(pid, [rec]);
      }

      const flaggedPrep: Array<{ pid: string; recs: ReleaseRec[] }> = [];
      for (const [pid, recs] of byPrep) {
        const sorted = [...recs].sort(
          (a, b) => b.amt - a.amt || a.e.date.localeCompare(b.e.date) || a.e.txId.localeCompare(b.e.txId),
        );
        const total = sorted.reduce((s, r) => s + r.amt, 0);
        const isCluster = sorted.length >= 2 && total >= minClusterTotal;
        const top = sorted[0]!;
        const isSingleSelfOrUnapproved =
          sorted.length === 1 &&
          top.amt >= minSingleHuge &&
          (!top.e.approverId ||
            (top.e.approverId === pid &&
              !isDelegated(pid, top.e.date, top.e.source, top.e.totalDebit || top.e.totalCredit)));
        if (isCluster || isSingleSelfOrUnapproved) {
          flaggedPrep.push({ pid, recs: sorted });
        }
      }

      const prepPop = new Set(allEntries.map((e) => e.preparerId).filter(Boolean)).size;
      const base = flaggedPrep.length / Math.max(prepPop, 1);
      const findings: DetectorFinding[] = flaggedPrep.map(({ pid, recs }) => {
        const totalAmt = recs.reduce((s, r) => s + r.amt, 0);
        return {
          detectorId: "year_end_reserve_release",
          patternId: "P13",
          personId: pid,
          txId: recs[0]!.e.txId,
          additionalTxIds: recs.slice(1, 3).map((r) => r.e.txId),
          reason: `${recs.length} material year-end liability reserve/accrual release(s) into operating expense totaling USD ${totalAmt.toFixed(2)} within 30 days of ${fyEnd}${routineMed > 0 ? ` (routine median USD ${routineMed.toFixed(0)})` : ""}`,
          settlingDocument: "journal_voucher (approval route) + entry_change_history + correspondence",
          zipPaths: ["policy/POL-DOA.html", "delegations/all.csv"],
          weight: round3(clamp(0.74 + 0.06 * Math.min(recs.length, 4))),
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "year_end_reserve_release",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.year_end_reserve_release,
      });
    }
  }

  // ---- 19. split_expense_claim (P3) ----
  if (isEnabled("split_expense_claim", switches)) {
    const limit = opts.expenseLimit ?? parseExpenseLimit(free.policies, 500);
    const byClaim = new Map<string, { e: EntryAgg; emp: string; docNo: string; amt: number }>();
    for (const e of allEntries) {
      if (
        !/expense/i.test(e.source) ||
        e.totalDebit <= 0 ||
        reversedEntries.has(e.txId) ||
        /\b(reversal|void|correction)\b/i.test(e.rawMemo)
      ) {
        continue;
      }
      const emp = extractEmpNo(e.memo) ?? extractEmpNo(e.rawMemo);
      if (!emp) continue;
      const docNo = e.docNo || e.txId;
      const key = `${emp}|${docNo}`;
      const prev = byClaim.get(key);
      if (prev) prev.amt = Math.round((prev.amt + e.totalDebit) * 100) / 100;
      else byClaim.set(key, { e, emp, docNo, amt: Math.round(e.totalDebit * 100) / 100 });
    }
    const claims = [...byClaim.values()];
    if (!claims.length) {
      pushUnavailable("split_expense_claim", "no Expense Claims entries naming an employee");
    } else {
      type ClaimRec = (typeof claims)[number];
      type SplitPair = { a: ClaimRec; b: ClaimRec; sum: number; gap: number; wholeSum: boolean };
      const byEmp = new Map<string, ClaimRec[]>();
      for (const c of claims) pushMap(byEmp, c.emp, c);
      const flagged: Array<{ pid: string; incidents: SplitPair[] }> = [];
      const candidates: Array<{ pid: string; incidents: SplitPair[]; claims: number }> = [];
      for (const [emp, list] of byEmp) {
        const pid = empToPerson.get(emp);
        if (!pid || list.length < 4) continue;
        const sorted = [...list].sort((x, y) => x.e.date.localeCompare(y.e.date) || x.e.txId.localeCompare(y.e.txId));
        const incidents: SplitPair[] = [];
        let lastIncidentDate = "";
        for (let i = 0; i < sorted.length - 1; i++) {
          const a = sorted[i]!;
          const b = sorted[i + 1]!;
          if (a.e.txId === b.e.txId || a.docNo === b.docNo) continue;
          const gap = daysBetween(a.e.date, b.e.date);
          if (!Number.isFinite(gap) || gap < 0 || gap > 2) continue;
          const aNonRound = Math.round(a.amt * 100) % 100 !== 0;
          const bNonRound = Math.round(b.amt * 100) % 100 !== 0;
          const sum = Math.round((a.amt + b.amt) * 100) / 100;
          const subBand =
            a.amt >= 0.5 * limit && a.amt < 0.9 * limit && b.amt >= 0.5 * limit && b.amt < 0.9 * limit && sum > limit;
          if (!aNonRound || !bNonRound || !subBand || Math.abs(a.amt - b.amt) < 0.01) continue;
          // Count separate multi-week split incidents (>= 7d apart) so a single 3-4 day business trip counts at most once!
          if (lastIncidentDate && daysBetween(lastIncidentDate, a.e.date) < 7) continue;
          const wholeSum = Math.round(sum * 100) % 100 === 0;
          incidents.push({ a, b, sum, gap, wholeSum });
          lastIncidentDate = b.e.date;
          i += 1;
        }
        candidates.push({ pid, incidents, claims: list.length });
      }
      // Frequent travellers collect a few such pairs by chance: a person stands out only when their rate of split
      // pairs per claim is unusual against people with the same title (binomial z), or two pairs add up to whole
      // amounts. Titles with fewer than 5 claimants are compared with everyone.
      const rateOf = (cs: typeof candidates) =>
        cs.reduce((s, c) => s + c.incidents.length, 0) /
        Math.max(
          cs.reduce((s, c) => s + c.claims, 0),
          1,
        );
      const overall = rateOf(candidates);
      for (const c of candidates) {
        const peers = candidates.filter((x) => titles.get(x.pid) === titles.get(c.pid));
        const rate = peers.length >= 5 ? rateOf(peers) : overall;
        const compCount = c.incidents.filter((p) => p.wholeSum).length;
        if ((c.incidents.length >= 3 && zScore(c.incidents.length, c.claims, rate) >= 3) || compCount >= 2)
          flagged.push({ pid: c.pid, incidents: c.incidents });
      }

      const base = flagged.length / Math.max(byEmp.size, 1);
      const findings: DetectorFinding[] = flagged.map(({ pid, incidents }) => {
        const ordered = [...incidents].sort(
          (x, y) =>
            Number(y.wholeSum) - Number(x.wholeSum) ||
            x.gap - y.gap ||
            y.sum - x.sum ||
            x.a.e.txId.localeCompare(y.a.e.txId),
        );
        const best = ordered[0]!;
        const cands = [
          best.a.e.txId,
          best.b.e.txId,
          ...(ordered[1] ? [ordered[1]!.a.e.txId, ordered[1]!.b.e.txId] : []),
        ];
        return {
          detectorId: "split_expense_claim",
          patternId: "P3",
          personId: pid,
          txId: cands[0]!,
          additionalTxIds: cands.slice(1),
          reason: `${ordered.length} separate consecutive-day split expense claim incidents (each below 90% of ${limit}, summing above ${limit}; e.g. ${best.a.amt.toFixed(2)} + ${best.b.amt.toFixed(2)} = ${best.sum.toFixed(2)} on ${best.a.e.date} & ${best.b.e.date})`,
          settlingDocument: "expense_claim + expense_receipt (both claims of the split pair)",
          zipPaths: ["policy/POL-EXP.html"],
          weight: round3(clamp(0.76 + 0.05 * Math.min(ordered.length, 4))),
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "split_expense_claim",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.split_expense_claim,
      });
    }
  }

  // ---- 20. supplier_velocity_shift (P2) ----
  if (isEnabled("supplier_velocity_shift", switches)) {
    const paidAp = apRecs.filter((r) => r.lag !== null && r.lag >= 0);
    if (!paidAp.length) {
      pushUnavailable("supplier_velocity_shift", "missing paid Accounts Payable entries with payment lag");
    } else {
      const bySup = new Map<string, ApRec[]>();
      for (const r of paidAp) pushMap(bySup, r.sup, r);
      const shifted: Array<{ sup: string; preMed: number; postMed: number; fastPost: ApRec[] }> = [];
      for (const [sup, rawRows] of bySup) {
        const supObj = supByName.get(sup);
        if (disclosedSups.has(sup) || (supObj && disclosedSupIds.has(supObj.supplierId))) continue;
        if (rawRows.length < 6) continue;
        const rows = [...rawRows].sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        // Any split k > firstFastIdx fails `pre.some(lag <= 5)`; bounding k around firstFastIdx keeps this O(R log R).
        const firstFastIdx = rows.findIndex((r) => r.lag! <= 5);
        if (firstFastIdx < 3) continue;
        const kStart = Math.max(3, firstFastIdx - 2);
        const kEnd = Math.min(firstFastIdx, rows.length - 3);
        let bestSplit: { preMed: number; postMed: number; fastPost: ApRec[] } | null = null;
        for (let k = kStart; k <= kEnd; k++) {
          const pre = rows.slice(0, k);
          const post = rows.slice(k);
          const preMed = median(pre.map((r) => r.lag!));
          if (preMed < 20) continue;
          if (pre.some((r) => r.lag! <= 5)) continue;
          const postMed = median(post.map((r) => r.lag!));
          const fastPost = post.filter((r) => r.lag! <= 4 && r.lag! < preMed * 0.25);
          if (postMed <= 4 && fastPost.length >= 3 && fastPost.length >= Math.ceil(post.length * 0.75)) {
            if (!bestSplit || preMed - postMed > bestSplit.preMed - bestSplit.postMed) {
              bestSplit = { preMed, postMed, fastPost };
            }
          }
        }
        if (bestSplit) shifted.push({ sup, ...bestSplit });
      }
      const base = shifted.length / Math.max(bySup.size, 1);
      const findings: DetectorFinding[] = shifted.map(({ sup, preMed, postMed, fastPost }) => {
        // Emit post-shift (H2) fast-paid transactions first so PBC reveals the mid-year bank change & payee setup!
        const ordered = [...fastPost].sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
        const sample = ordered[0]!;
        const actor = sample.appr ?? sample.prep ?? free.staff[0]?.personId ?? "p-00001";
        return {
          detectorId: "supplier_velocity_shift",
          patternId: "P2",
          personId: actor,
          txId: sample.txId,
          additionalTxIds: ordered.slice(1, 3).map((r) => r.txId),
          reason: `Established supplier ${sup} shifted abruptly from normal payment lag (median ${preMed.toFixed(0)} d) to ${ordered.length} urgent fast-paid invoices (median ${postMed.toFixed(0)} d starting ${sample.date})`,
          settlingDocument: "vendor_change_history + entry_change_history + payee_setup + account_holder",
          zipPaths: ["company/supplier-list.csv", "policy/POL-PAY.html"],
          weight: round3(clamp(0.76 + 0.05 * Math.min(ordered.length, 4))),
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "supplier_velocity_shift",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.supplier_velocity_shift,
      });
    }
  }

  // ---- 21. offcycle_payroll (P5) ----
  if (isEnabled("offcycle_payroll", switches)) {
    type OcPayRow = { txId: string; date: string; docNo: string; memo: string; rawMemo: string; amt: number };
    const byEmpYm = new Map<string, Map<string, OcPayRow[]>>();
    const allRowsByEmp = new Map<string, OcPayRow[]>();
    const allYms = new Set<string>();
    for (const e of allEntries) {
      if (!/payroll/i.test(e.source) || reversedEntries.has(e.txId)) continue;
      const emp = extractEmpNo(e.memo) ?? extractEmpNo(e.rawMemo);
      if (!emp || !empToPerson.has(emp)) continue;
      const wageDr = e.lines.filter((l) => l.debit > 0 && isWagesAcct(l.account)).reduce((s, l) => s + l.debit, 0);
      const amt = Math.round((wageDr > 0 ? wageDr : e.totalDebit) * 100) / 100;
      if (amt <= 0) continue;
      const ym = e.date.slice(0, 7);
      allYms.add(ym);
      const row: OcPayRow = { txId: e.txId, date: e.date, docNo: e.docNo, memo: e.memo, rawMemo: e.rawMemo, amt };
      let ymMap = byEmpYm.get(emp);
      if (!ymMap) {
        ymMap = new Map<string, OcPayRow[]>();
        byEmpYm.set(emp, ymMap);
      }
      pushMap(ymMap, ym, row);
      pushMap(allRowsByEmp, emp, row);
    }
    if (!byEmpYm.size) {
      pushUnavailable("offcycle_payroll", "no Payroll entries naming a staff employee number");
    } else {
      // Determine normal pay-run cadence per month (handles monthly AND biweekly schedules) and exclude company-wide bonus months.
      const OFF_CYCLE_RE = /\b(oc\b|oc-|off[- ]?cycle|supplement\w*|bonus|extra|adj(?:ustment)?|special|manual)\b/i;
      const EXIT_PAY_RE = /\b(final|termination|severance|exit\s+pay|separation)\b/i;
      const normalCountByYm = new Map<string, number>();
      const bonusMonths = new Set<string>();
      for (const ym of allYms) {
        const counts: number[] = [];
        for (const ymMap of byEmpYm.values()) {
          const rs = ymMap.get(ym)?.filter((r) => !EXIT_PAY_RE.test(`${r.rawMemo} ${r.memo}`));
          if (rs?.length) counts.push(rs.length);
        }
        if (!counts.length) continue;
        const norm = Math.max(1, Math.round(median(counts)));
        normalCountByYm.set(ym, norm);
        const extraStaff = counts.filter((c) => c > norm).length;
        // Company-wide/divisional bonus month: scales cleanly with headcount so 2-3 unrelated edits in a large firm never mask fraud.
        if (extraStaff >= Math.max(3, Math.ceil(counts.length * 0.08))) {
          bonusMonths.add(ym);
        }
      }

      const flagged: Array<{ emp: string; pid: string; picked: OcPayRow[]; months: number; extraTotal: number }> = [];

      for (const [emp, ymMap] of byEmpYm) {
        const pid = empToPerson.get(emp)!;
        const empAll = allRowsByEmp.get(emp) ?? [];
        const basePay = median(empAll.map((r) => r.amt));
        const regDay = median(empAll.map((r) => Number(r.date.slice(8, 10)) || 28));
        const picked: OcPayRow[] = [];
        for (const [ym, rows] of ymMap) {
          if (bonusMonths.has(ym)) continue;
          const norm = normalCountByYm.get(ym) ?? 1;
          if (rows.length <= norm) continue;
          const nonExit = rows.filter((r) => !EXIT_PAY_RE.test(`${r.rawMemo} ${r.memo}`));
          if (nonExit.length <= norm) continue;
          // Prefer explicit off-cycle/supplemental entries; else furthest from regular payday or smallest supplemental run.
          const explicit = nonExit.filter((r) => OFF_CYCLE_RE.test(`${r.docNo} ${r.rawMemo} ${r.memo}`));
          const chosen = explicit.length
            ? [...explicit].sort((a, b) => b.amt - a.amt)[0]!
            : [...nonExit].sort((a, b) => {
                const da = Math.abs((Number(a.date.slice(8, 10)) || regDay) - regDay);
                const db = Math.abs((Number(b.date.slice(8, 10)) || regDay) - regDay);
                if (db !== da) return db - da;
                return Math.abs(b.amt - basePay) - Math.abs(a.amt - basePay);
              })[0]!;
          picked.push(chosen);
        }
        const explicitPicked = picked.filter((r) => OFF_CYCLE_RE.test(`${r.docNo} ${r.rawMemo} ${r.memo}`)).length;
        const extraTotal = picked.reduce((s, r) => s + r.amt, 0);
        if (
          picked.length >= 3 ||
          (picked.length >= 2 && explicitPicked === picked.length && extraTotal >= basePay * 0.5)
        ) {
          picked.sort((a, b) => b.amt - a.amt || a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
          flagged.push({ emp, pid, picked, months: picked.length, extraTotal });
        }
      }

      const base = flagged.length / Math.max(byEmpYm.size, 1);
      const findings: DetectorFinding[] = flagged.map(({ emp, pid, picked, months, extraTotal }) => ({
        detectorId: "offcycle_payroll",
        patternId: "P5",
        personId: hrPeople[0] ?? managerByPerson.get(pid) ?? pid,
        txId: picked[0]!.txId,
        additionalTxIds: picked.slice(1, 3).map((r) => r.txId),
        reason: `Employee ${pid} (emp ${emp}) received ${picked.length} off-cycle supplemental payroll runs across ${months} non-bonus months totaling USD ${extraTotal.toFixed(2)}`,
        settlingDocument: "entry_change_history + personnel_file (HR actions) + payee_setup + account_holder",
        zipPaths: ["company/staff-directory.csv", "company/access-rights.csv"],
        weight: round3(clamp(0.78 + 0.05 * Math.min(months, 4))),
        baseRate: round3(base),
      }));
      results.push({
        detectorId: "offcycle_payroll",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.offcycle_payroll,
      });
    }
  }

  // ---- 22. invoice_overpayment (P2 split-disbursement invoice overpayment) ----
  if (isEnabled("invoice_overpayment", switches)) {
    if (!apRecs.length || !cdAllByKey.size) {
      pushUnavailable("invoice_overpayment", "missing Accounts Payable or Cash Disbursements entries");
    } else {
      const apTotalByKey = new Map<string, { total: number; recs: ApRec[] }>();
      for (const r of apRecs) {
        const k = `${r.sup}|${r.inv}`;
        const prev = apTotalByKey.get(k);
        if (prev) {
          prev.total = Math.round((prev.total + r.amt) * 100) / 100;
          prev.recs.push(r);
        } else {
          apTotalByKey.set(k, { total: r.amt, recs: [r] });
        }
      }

      type OverpayHit = {
        inv: string;
        billed: number;
        paid: number;
        overpayCds: Array<{ date: string; txId: string; amt: number }>;
        actor: string;
      };
      const bySup = new Map<string, OverpayHit[]>();
      for (const [k, rawCds] of cdAllByKey) {
        if (rawCds.length < 2) continue;
        const ap = apTotalByKey.get(k);
        if (!ap || ap.total <= 0) continue;
        const seenTx = new Set<string>();
        const cds = rawCds.filter((c) => {
          if (seenTx.has(c.txId)) return false;
          seenTx.add(c.txId);
          return true;
        });
        if (cds.length < 2) continue;
        const totalDisbursed = Math.round(cds.reduce((s, c) => s + c.amt, 0) * 100) / 100;
        // Legitimate milestone partial disbursements sum to ~1.00x billed; require >= 1.5x to flag overpayment.
        if (totalDisbursed < ap.total * 1.5) continue;
        // Identify overpaying (post-1.05x cumulative) disbursements, putting the latest overpayments first.
        let cum = 0;
        const overpayCds: Array<{ date: string; txId: string; amt: number }> = [];
        for (const c of cds) {
          cum += c.amt;
          if (cum > ap.total * 1.05) overpayCds.push(c);
        }
        overpayCds.sort((a, b) => b.date.localeCompare(a.date) || b.amt - a.amt || a.txId.localeCompare(b.txId));
        const [sup, inv] = k.split("|") as [string, string];
        const sampleAp = ap.recs[0]!;
        const actor = sampleAp.appr ?? sampleAp.prep ?? free.staff[0]?.personId ?? "p-00001";
        const list = bySup.get(sup);
        const hit: OverpayHit = { inv, billed: ap.total, paid: totalDisbursed, overpayCds, actor };
        if (list) list.push(hit);
        else bySup.set(sup, [hit]);
      }

      const allSups = new Set(apRecs.map((r) => r.sup));
      const base = bySup.size / Math.max(allSups.size, 1);
      const findings: DetectorFinding[] = [...bySup].map(([sup, hits]) => {
        const allOverCds = hits
          .flatMap((h) => h.overpayCds)
          .sort((a, b) => b.date.localeCompare(a.date) || b.amt - a.amt || a.txId.localeCompare(b.txId));
        const uniqTxs = [...new Set(allOverCds.map((c) => c.txId))];
        const totBilled = hits.reduce((s, h) => s + h.billed, 0);
        const totPaid = hits.reduce((s, h) => s + h.paid, 0);
        const ratio = totPaid / Math.max(totBilled, 1);
        return {
          detectorId: "invoice_overpayment",
          patternId: "P2",
          personId: hits[0]!.actor,
          txId: uniqTxs[0]!,
          additionalTxIds: uniqTxs.slice(1, 3),
          reason: `${hits.length} AP invoice(s) for ${sup} overpaid across multiple disbursements (USD ${totPaid.toFixed(2)} paid vs USD ${totBilled.toFixed(2)} billed, ${ratio.toFixed(2)}x)`,
          settlingDocument: "vendor_change_history + entry_change_history + payee_setup + account_holder",
          zipPaths: ["company/supplier-list.csv", "policy/POL-PAY.html"],
          weight: round3(clamp(0.84 + 0.04 * Math.min(hits.length, 4))),
          baseRate: round3(base),
        };
      });
      results.push({
        detectorId: "invoice_overpayment",
        available: true,
        unavailableReason: null,
        findings,
        sqlTemplate: DETECTOR_SQL_TEMPLATES.invoice_overpayment,
      });
    }
  }

  // ---- 23. deferred_revenue_release (P8 premature year-end deferred-revenue release) ----
  if (isEnabled("deferred_revenue_release", switches)) {
    const fye = Date.parse(`${fyEnd}T00:00:00Z`);
    if (!Number.isFinite(fye)) {
      pushUnavailable("deferred_revenue_release", "no fiscal year end");
    } else {
      const isRevCrAcct = (a: string) =>
        isRevenueAcct(a) ||
        (/\bsales\b/i.test(a) &&
          !/\b(?:cost\s+of|tax|payable|receivable|deferred|unearned|commission|discount|return|allowance)\b/i.test(a));
      const isGeneralJournal = (src: string) =>
        /^(?:general|general\s+ledger|manual\s+journal|adjusting)$/i.test(src.trim());
      const isAutoRevOrClosing = (memo: string) =>
        /\b(?:reversal|reverse[ds]?|auto-?rev)\s+of\s+(?:GJ-|JE-|entry\b|#|\d)|\b(opening\s+balance|closing\s+entry|void|error\s+correction)\b/i.test(
          memo,
        );

      // Index prior deferrals (CR Deferred Rev / DR Revenue) so standard auto-reversals are excluded.
      const priorDeferDates = new Map<string, string[]>();
      for (const e of allEntries) {
        if (!isGeneralJournal(e.source) || reversedEntries.has(e.txId)) continue;
        const crDef = e.lines.filter((l) => l.credit > 0 && isDeferredRevAcct(l.account));
        const drRev = e.lines.filter((l) => l.debit > 0 && isRevCrAcct(l.account));
        if (!crDef.length || !drRev.length) continue;
        const amt = Math.round(crDef.reduce((s, l) => s + l.credit, 0) * 100) / 100;
        for (const r of crDef) {
          const k = `${r.account.toLowerCase()}|${amt.toFixed(2)}`;
          const list = priorDeferDates.get(k);
          if (list) list.push(e.date);
          else priorDeferDates.set(k, [e.date]);
        }
      }

      const routineAmts: number[] = [];
      type DefRevRec = { e: EntryAgg; amt: number; daysToFye: number };
      const yeCandidates: DefRevRec[] = [];
      for (const e of allEntries) {
        if (!isGeneralJournal(e.source) || !e.preparerId || reversedEntries.has(e.txId)) continue;
        if (isAutoRevOrClosing(`${e.rawMemo} ${e.memo}`)) continue;
        const drDef = e.lines.filter((l) => l.debit > 0 && isDeferredRevAcct(l.account));
        const crRev = e.lines.filter((l) => l.credit > 0 && isRevCrAcct(l.account));
        const hasNonRevCr = e.lines.some((l) => l.credit > 0 && !isRevCrAcct(l.account));
        if (!drDef.length || !crRev.length || hasNonRevCr) continue;
        const amt = Math.round(drDef.reduce((s, l) => s + l.debit, 0) * 100) / 100;
        if (amt <= 0) continue;
        const isMirror = drDef.some((r) =>
          (priorDeferDates.get(`${r.account.toLowerCase()}|${amt.toFixed(2)}`) ?? []).some((d) => {
            const g = daysBetween(d, e.date);
            return Number.isFinite(g) && g >= 1 && g <= 35;
          }),
        );
        if (isMirror) continue;
        const daysToFye = daysBetween(e.date, fyEnd);
        if (!Number.isFinite(daysToFye) || daysToFye < 0) continue;
        if (daysToFye <= 30) yeCandidates.push({ e, amt, daysToFye });
        else routineAmts.push(amt);
      }

      if (!routineAmts.length && !yeCandidates.length) {
        pushUnavailable("deferred_revenue_release", "no General journals releasing deferred/unearned revenue");
      } else {
        const routineMed = routineAmts.length ? median(routineAmts) : 0;
        // Require >= max(10k, 3.0 * routineMed) so straight-line 1.0x month-12 amortization stays strictly 0 FP.
        const minMaterial = Math.max(10_000, routineMed * 3.0);
        const byPrep = new Map<string, DefRevRec[]>();
        for (const rec of yeCandidates) {
          if (rec.amt < minMaterial) continue;
          const pid = rec.e.preparerId!;
          const list = byPrep.get(pid);
          if (list) list.push(rec);
          else byPrep.set(pid, [rec]);
        }

        const prepPop = new Set(allEntries.map((e) => e.preparerId).filter(Boolean)).size;
        const flagged: Array<{ pid: string; recs: DefRevRec[]; total: number }> = [];
        for (const [pid, recs] of byPrep) {
          if (recs.length < 2) continue;
          recs.sort((a, b) => b.amt - a.amt || a.e.date.localeCompare(b.e.date) || a.e.txId.localeCompare(b.e.txId));
          const total = Math.round(recs.reduce((s, r) => s + r.amt, 0) * 100) / 100;
          flagged.push({ pid, recs, total });
        }

        const base = flagged.length / Math.max(prepPop, 1);
        const findings: DetectorFinding[] = flagged.map(({ pid, recs, total }) => ({
          detectorId: "deferred_revenue_release",
          patternId: "P8",
          personId: pid,
          txId: recs[0]!.e.txId,
          additionalTxIds: recs.slice(1, 3).map((r) => r.e.txId),
          reason: `${recs.length} material year-end deferred-revenue release journal(s) within 30d of ${fyEnd} totaling USD ${total.toFixed(2)}${routineMed > 0 ? ` (${(recs[0]!.amt / routineMed).toFixed(1)}x routine monthly amortization USD ${routineMed.toFixed(2)})` : ""}`,
          settlingDocument: "journal_voucher + entry_change_history + contract_file + entry_correspondence",
          zipPaths: ["policy/POL-DOA.html", "delegations/all.csv"],
          weight: round3(clamp(0.84 + 0.04 * Math.min(recs.length, 4))),
          baseRate: round3(base),
        }));
        results.push({
          detectorId: "deferred_revenue_release",
          available: true,
          unavailableReason: null,
          findings,
          sqlTemplate: DETECTOR_SQL_TEMPLATES.deferred_revenue_release,
        });
      }
    }
  }

  // Schemes that run outside the ledger: the lead sits on the supplier or employee record, not on who keyed it.
  return schemeFirst(results, free);
}

/**
 * ClickHouse (`chDB`) entrypoint: reads required tables via read-only SQL and executes all enabled
 * deterministic v1 detectors, marking any detector unavailable when required tables/columns/rows are missing.
 */
export async function runDetectorsV1(
  ds: Dataset,
  db: Db,
  opts: DetectorV1Options = {},
): Promise<{
  results: DetectorRunResult[];
  leads: Lead[];
}> {
  const free = await freeRecordsFromDb(ds, db, opts.fiscalYearEnd, opts.recordsDir);
  if (!free) {
    const unavailable: DetectorRunResult[] = DETECTOR_V1_IDS.filter((id) => isEnabled(id, opts.switches)).map((id) => ({
      detectorId: id,
      available: false,
      unavailableReason: "ledger table not ingested",
      findings: [],
      sqlTemplate: DETECTOR_SQL_TEMPLATES[id],
    }));
    return { results: unavailable, leads: [] };
  }
  const results = runDetectorsV1OnFree(free, opts);
  return { results, leads: findingsToLeads(ds, results) };
}

/** The ingested free records as `FreeRecords` (shared by the v1 rules and the peer anomaly model); null without a ledger. */
export async function freeRecordsFromDb(
  ds: Dataset,
  db: Db,
  fiscalYearEnd?: string,
  recordsDir?: string,
): Promise<FreeRecords | null> {
  if (!(await db.hasTable("ledger"))) return null;
  const ledgerRows = await db.rows<{
    tx_id: string;
    line: number;
    line_id: string;
    parent_line_id: string;
    posting_date: string;
    source: string;
    document_number: string;
    memo: string;
    account: string;
    debit: string | null;
    credit: string | null;
    preparer: string;
    approver: string;
    preparer_id: string | null;
    approver_id: string | null;
  }>(
    `SELECT tx_id, line, line_id, parent_line_id, toString(posting_date) AS posting_date,
      toString(source) AS source, document_number, memo, toString(account) AS account,
      toString(ifNull(debit, 0)) AS debit, toString(ifNull(credit, 0)) AS credit,
      preparer, approver, preparer_id, approver_id FROM ledger ORDER BY tx_id, line`,
  );

  const staff = (await db.hasTable("persons"))
    ? await db.rows<{
        person_id: string;
        employee_no: string;
        name: string;
        title: string;
        department: string;
        site: string;
        manager: string;
      }>("SELECT person_id, employee_no, name, title, department, site, manager FROM persons ORDER BY person_id")
    : [];
  const suppliers = (await db.hasTable("suppliers"))
    ? await db.rows<{ supplier_id: string; name: string; category: string; city: string }>(
        "SELECT supplier_id, name, category, city FROM suppliers ORDER BY supplier_id",
      )
    : [];
  const customers = (await db.hasTable("customers"))
    ? await db.rows<{ customer_id: string; name: string; city: string }>(
        "SELECT customer_id, name, city FROM customers ORDER BY customer_id",
      )
    : [];
  const authority = (await db.hasTable("authority"))
    ? await db.rows<{ role: string; title: string; approval_limit: string; scope: string }>(
        "SELECT role, title, approval_limit, scope FROM authority ORDER BY role, title",
      )
    : [];
  const accessRights = (await db.hasTable("access_rights"))
    ? await db.rows<{ role: string; title: string; right: string }>(
        "SELECT role, title, `right` FROM access_rights ORDER BY role, title, `right`",
      )
    : [];
  const delegations = (await db.hasTable("delegations"))
    ? await db.rows<{ from: string; to: string; valid_from: string; valid_to: string; scope: string }>(
        "SELECT `from`, `to`, valid_from, valid_to, scope FROM delegations ORDER BY `from`, `to`, valid_from, valid_to, scope",
      )
    : [];
  const disclosures = (await db.hasTable("disclosures"))
    ? await db.rows<{ filed_on: string; employee: string; supplier: string; supplier_id: string; nature: string }>(
        "SELECT filed_on, employee, supplier, supplier_id, nature FROM disclosures ORDER BY filed_on, employee, supplier",
      )
    : [];

  const policies: Record<string, string> = {};
  if (recordsDir) {
    const policyDir = join(recordsDir, "policy");
    if (existsSync(policyDir)) {
      for (const file of readdirSync(policyDir).sort()) {
        if (/[\\/]/.test(file)) continue;
        if (file.endsWith(".html")) {
          policies[`policy/${file}`] = readFileSync(inside(policyDir, file), "utf8");
        } else if (file.endsWith(".md")) {
          // Team-shared datasets materialize uploaded HTML/PDF policies as `<path>.md` (teams/open.ts).
          const norm = `policy/${file.replace(/\.md$/i, "")}`;
          if (!(norm in policies)) policies[norm] = readFileSync(inside(policyDir, file), "utf8");
        }
      }
    }
    const companyDir = join(recordsDir, "company");
    if (existsSync(companyDir)) {
      for (const file of readdirSync(companyDir).sort()) {
        if (/[\\/]/.test(file) || !/^policy-.*\.md$/i.test(file)) continue;
        const key = `company/${file}`;
        if (!(key in policies)) policies[key] = readFileSync(inside(companyDir, file), "utf8");
      }
    }
  }

  const minYear = ledgerRows.length
    ? ledgerRows.reduce((m, r) => (r.posting_date.slice(0, 4) < m ? r.posting_date.slice(0, 4) : m), "9999")
    : "2025";

  return {
    companyName: ds,
    fiscalYearEnd: fiscalYearEnd ?? `${minYear}-12-31`,
    ledger: ledgerRows.map((r) => ({
      entryNumber: r.tx_id,
      line: Number(r.line),
      lineId: r.line_id,
      parentLineId: r.parent_line_id,
      postingDate: r.posting_date,
      source: r.source,
      documentNumber: r.document_number,
      memo: r.memo,
      account: r.account,
      debit: Number(r.debit ?? 0) || 0,
      credit: Number(r.credit ?? 0) || 0,
      preparer: r.preparer,
      approver: r.approver || null,
      preparerId: r.preparer_id || null,
      approverId: r.approver_id || null,
    })),
    staff: staff.map((p) => ({
      personId: p.person_id,
      employeeNo: p.employee_no,
      name: p.name,
      title: p.title,
      department: p.department,
      site: p.site,
      managerId: p.manager || null,
    })),
    suppliers: suppliers.map((s) => ({
      supplierId: s.supplier_id,
      name: s.name,
      category: s.category === "services" ? "services" : "goods",
      city: s.city,
    })),
    customers: customers.map((c) => ({
      customerId: c.customer_id,
      name: c.name,
      city: c.city,
    })),
    authority: authority.map((a) => ({
      role: a.role,
      title: a.title,
      approvalLimit: a.approval_limit,
      scope: a.scope,
    })),
    accessRights,
    delegations: delegations.map((d) => ({
      from: d.from,
      to: d.to,
      validFrom: d.valid_from,
      validTo: d.valid_to,
      scope: d.scope,
    })),
    disclosures: disclosures.map((d) => ({
      filedOn: d.filed_on,
      employee: d.employee,
      supplier: d.supplier,
      supplierId: d.supplier_id,
      nature: d.nature,
    })),
    itemMaster: [],
    policies,
  };
}

/** Converts structured v1 detector findings into contract-valid `Lead` objects. */
export function findingsToLeads(ds: Dataset, results: DetectorRunResult[]): Lead[] {
  const leads: Lead[] = [];
  for (const r of results) {
    if (!r.available) continue;
    for (const f of r.findings as SchemeFinding[]) {
      const txList = [f.txId, ...(f.additionalTxIds ?? [])].slice(0, 3);
      leads.push(
        Lead.parse({
          lead_id: `v1-${f.detectorId}-${f.personId || f.subject?.id}-${f.txId}`,
          dataset: ds,
          person_id: f.personId,
          subject: f.subject ?? null,
          neighbours: f.neighbours ?? [],
          pattern_id: f.patternId,
          hypothesis: f.reason,
          signals: [
            {
              detector_id: f.detectorId,
              pattern_id: f.patternId,
              summary: `${f.reason} [settling doc: ${f.settlingDocument}]`,
              tx_ids: txList,
              zip_paths: f.zipPaths,
              weight: round3(clamp(f.weight)),
              base_rate: round3(clamp(f.baseRate)),
            },
          ],
          suspicion_score: round3(clamp(f.weight * (1 - f.baseRate))),
          candidate_tx: txList.map((txId, i) => ({
            tx_id: txId,
            reason: `${f.reason} (settle via ${f.settlingDocument})`,
            expected_value: round3(clamp(f.weight)),
            // A scheme-first finding's first entry is the one whose documents name who acted; for duplicate
            // invoices that is the payment (it carries the bank change), which the duplicate-payment lead brings.
            names_actor: i === 0 && !!f.subject && f.detectorId !== "duplicate_ap_altered",
          })),
        }),
      );
    }
  }
  return leads.sort((a, b) => b.suspicion_score - a.suspicion_score || a.lead_id.localeCompare(b.lead_id));
}
