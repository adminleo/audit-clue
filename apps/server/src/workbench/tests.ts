/**
 * Exception tests on the free data. Each runs one rule over its population and returns hits (one per entry or
 * claim) attributed to people; a hit the data itself explains (a delegation, a service invoice, a tax payee)
 * stays visible as "explained" so the auditor sees both halves. Generic patterns, no Practice names.
 */
import type { Facts } from "./facts.ts";
import { delegationOn } from "./facts.ts";
import { EMPLOYEE_NO_OF_MEMO } from "../detectors/controls.ts";

export type Hit = {
  /** Entry (tx_id) or claim/document key. */
  key: string;
  tx_ids: string[];
  /** Ledger lines behind the hit. */
  lines: number;
  day: string;
  amount: number;
  /** People whose own act the rule is about: each becomes a case. */
  actors: string[];
  /** People who only keyed or processed it (shown on the test, never a case on their own). */
  keyed: string[];
  /** Why the data explains it, or null. */
  explained: string | null;
  /** One line for the rows view. */
  detail: string;
  meta: Record<string, string | number>;
};

export type TestRun = {
  test_id: string;
  rule_id: string;
  title: string;
  /** Ledger lines the rule was applied to, and what they are. */
  population: number;
  unit: string;
  hits: Hit[];
  /** The rule in words and the query, for "How this was computed". */
  rule: string;
  query: string;
};

export type TestDef = { test_id: string; rule_id: string; title: string; run: (f: Facts) => Promise<TestRun> };

const SPIKE_FACTOR = 3;
const MIN_PAY_MONTHS = 6;
const NEAR_BAND = 0.9;
const NEAR_SHARE = 0.25;
const MIN_CLAIMS = 10;
const DUPLICATE_DAYS = 60;
/** A pay month shared by at least half the people with one job title (3 or more) is a company pay run. */
const MIN_PAY_PEERS = 3;
const SHARED_SPIKE = 0.5;
/** Claims with cents just under the limit: at least this many, and this far above the company's rate. */
const MIN_CENTS_CLAIMS = 4;
const NEAR_Z = 3;
/** An unlisted payee is unusual for its preparer when paid at least this often and this many times their usual. */
const MIN_REPEATS = 3;
const REPEAT_FACTOR = 3;
const MIN_OWN_PAYEES = 3;
const TAX_PAYEE = /\b(revenue|tax|treasury|customs|irs|comptroller|hmrc|finanzamt|municipality|county\s+assessor)\b/i;
const TREASURY_DEBT_ACCT =
  /\b(interest|debt|loan|credit\s+facility|notes?\s+payable|bonds?\s+payable|bank\s+charges?|financing|dividend|revolver|term\s+loan|mortgage)\b/i;
const TREASURY_DEBT_MEMO =
  /\b(interest|principal|repayment|loan|credit\s+facility|revolver|syndicated|bond\s+coupon|dividend|debt\s+service|bank\s+fee|commitment\s+fee|lender)\b/i;
const RENT_ACCT = /\b(rent|lease|occupancy)\b/i;
const RENT_MEMO = /\b(rent|lease|landlord|lessor)\b/i;
const CAPEX_REAL_ESTATE_ACCT = /\b(land|buildings?)\b/i;
const SERVICE_ACCOUNT = /service|installation|maintenance|support/i;

/** "Source account SERVICE REVENUE 001 Product sales" → "Product sales". */
export const accountName = (account: string) => account.replace(/^Source account\s+/, "").replace(/^.*?\d{3}\s+/, "");
export const accountCode = (account: string) =>
  account.replace(/^Source account\s+/, "").match(/^(.*?\d{3})/)?.[1] ?? account;

async function count(f: Facts, where: string): Promise<number> {
  const [r] = await f.db.rows<{ n: number }>(`SELECT toUInt32(count()) AS n FROM ledger WHERE ${where}`);
  return r?.n ?? 0;
}

const run = (def: Omit<TestRun, "hits" | "population"> & { population: number }, hits: Hit[]): TestRun => ({
  ...def,
  hits: hits.sort((a, b) => b.amount - a.amount),
});

// ---- pay: a month far above the person's own usual pay -----------------------------------------

const PAY_SPIKE_SQL = `WITH p AS (
  SELECT extract(memo, 'employee ([0-9]+)') AS emp, toStartOfMonth(posting_date) AS m, any(tx_id) AS tx,
    sumIf(toFloat64(ifNull(debit, 0)), account ILIKE '%wages%') AS wages, toUInt32(count()) AS lines
  FROM ledger WHERE source = 'Payroll' GROUP BY emp, m),
med AS (SELECT emp, quantileExact(0.5)(wages) AS med, toUInt32(count()) AS months FROM p GROUP BY emp)
SELECT p.emp AS emp, toString(p.m) AS month, p.tx AS tx, p.wages AS wages, med.med AS med, med.months AS months, p.lines AS lines
FROM p INNER JOIN med USING emp
WHERE med.months >= ${MIN_PAY_MONTHS} AND p.wages > ${SPIKE_FACTOR} * med.med`;

const paySpike: TestDef = {
  test_id: "pay_spike",
  rule_id: "pay-range",
  title: "Pay far above the person's usual month",
  async run(f) {
    const rows = await f.db.rows<{
      emp: string;
      month: string;
      tx: string;
      wages: number;
      med: number;
      months: number;
      lines: number;
    }>(PAY_SPIKE_SQL);
    // How many people of each job title spiked in each month: most of a title at once is a company pay run.
    const titleOf = (emp: string) => f.people.get(f.byEmployeeNo.get(emp) ?? "")?.title;
    const peers = new Map<string, number>();
    for (const p of f.people.values()) peers.set(p.title, (peers.get(p.title) ?? 0) + 1);
    const together = new Map<string, number>();
    for (const r of rows) {
      const title = titleOf(r.emp);
      if (title) together.set(`${title}|${r.month}`, (together.get(`${title}|${r.month}`) ?? 0) + 1);
    }
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "source = 'Payroll'"),
        unit: "payroll lines",
        rule: `A month's wages above ${SPIKE_FACTOR}× the employee's own median month (employees paid in at least ${MIN_PAY_MONTHS} months). A month in which at least half the people with the same job title (${MIN_PAY_PEERS} or more) spike together is a company pay run, such as a bonus or commission, and is explained.`,
        query: PAY_SPIKE_SQL,
      },
      rows.map((r) => {
        const pid = f.byEmployeeNo.get(r.emp);
        const ratio = r.wages / r.med;
        const title = titleOf(r.emp);
        const group = title ? (peers.get(title) ?? 0) : 0;
        const shared = title ? (together.get(`${title}|${r.month}`) ?? 0) : 0;
        return {
          key: r.tx,
          tx_ids: [r.tx],
          lines: r.lines,
          day: r.month,
          amount: r.wages - r.med,
          actors: pid ? [pid] : [],
          keyed: [],
          explained:
            title && group >= MIN_PAY_PEERS && shared / group >= SHARED_SPIKE
              ? `same month as ${shared - 1} of the other ${group - 1} ${title.toLowerCase()} staff: a company pay run (bonus or commission)`
              : null,
          detail: `${r.month.slice(0, 7)} wages ${r.wages.toFixed(2)} vs median ${r.med.toFixed(2)} (${ratio.toFixed(1)}×)`,
          meta: { emp: r.emp, month: r.month, wages: r.wages, median: r.med, ratio, months: r.months },
        };
      }),
    );
  },
};

// ---- approvals: own entries, and above the role's limit ---------------------------------------

const SELF_SQL = `SELECT tx_id AS tx, toString(min(posting_date)) AS day, toString(any(source)) AS src, any(preparer_id) AS p, toUInt32(count()) AS lines,
  sum(toFloat64(ifNull(debit, 0))) AS amt, any(memo) AS memo
FROM ledger WHERE preparer_id IS NOT NULL AND preparer_id = approver_id GROUP BY tx_id`;

const selfApproval: TestDef = {
  test_id: "self_approval",
  rule_id: "doa-journals",
  title: "Entries approved by the person who prepared them",
  async run(f) {
    const rows = await f.db.rows<{
      tx: string;
      day: string;
      src: string;
      p: string;
      lines: number;
      amt: number;
      memo: string;
    }>(SELF_SQL);
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "approver_id IS NOT NULL"),
        unit: "approved lines",
        rule: "Preparer and approver are the same person; a written delegation covering that day, scope, and amount explains it.",
        query: SELF_SQL,
      },
      rows.map((r) => {
        const d = delegationOn(f, r.p, r.day, r.src, r.amt);
        return {
          key: r.tx,
          tx_ids: [r.tx],
          lines: r.lines,
          day: r.day,
          amount: r.amt,
          actors: [r.p],
          keyed: [],
          explained: d ? `delegation from ${d.from_name} (${d.scope}, ${d.valid_from} – ${d.valid_to})` : null,
          detail: r.memo,
          meta: {},
        };
      }),
    );
  },
};

const OVER_SQL = `SELECT tx_id AS tx, any(approver_id) AS a, toString(min(posting_date)) AS day, toUInt32(count()) AS lines,
  sum(toFloat64(ifNull(debit, 0))) AS amt, any(memo) AS memo, toString(any(source)) AS source
FROM ledger WHERE approver_id IS NOT NULL GROUP BY tx_id`;

const overLimit: TestDef = {
  test_id: "over_limit",
  rule_id: "doa-limits",
  title: "Approvals above the approver's role limit",
  async run(f) {
    const rows = await f.db.rows<{
      tx: string;
      a: string;
      day: string;
      lines: number;
      amt: number;
      memo: string;
      source: string;
    }>(OVER_SQL);
    const hits: Hit[] = [];
    for (const r of rows) {
      const title = f.people.get(r.a)?.title;
      const limit = title === undefined ? undefined : f.limits.get(title);
      if (limit === undefined || r.amt <= limit) continue;
      const d = delegationOn(f, r.a, r.day, r.source, r.amt);
      hits.push({
        key: r.tx,
        tx_ids: [r.tx],
        lines: r.lines,
        day: r.day,
        amount: r.amt,
        actors: [r.a],
        keyed: [],
        // Releasing a payment run pays invoices approved upstream; its size is the run's, not the releaser's call.
        explained: d
          ? `delegation from ${d.from_name} (${d.scope})`
          : r.source === "Cash Disbursements"
            ? "payment of a supplier invoice approved upstream"
            : null,
        detail: `${r.memo} · ${r.amt.toFixed(2)} over a ${limit.toLocaleString("en-US")} limit`,
        meta: { limit },
      });
    }
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "approver_id IS NOT NULL"),
        unit: "approved lines",
        rule: "An entry's debits exceed the approval limit of the approver's job title in the authority matrix; a delegation covering that day explains it.",
        query: OVER_SQL,
      },
      hits,
    );
  },
};

// ---- expenses: claims kept just under the second-approval limit -------------------------------

const claimsSql = (limit: number) => `SELECT ${EMPLOYEE_NO_OF_MEMO} AS emp, document_number AS doc, any(tx_id) AS tx,
  toString(min(posting_date)) AS day, sum(toFloat64(ifNull(debit, 0))) AS amt, toUInt32(count()) AS lines
FROM ledger WHERE source = 'Expense Claims' GROUP BY emp, doc HAVING amt >= ${limit * NEAR_BAND} AND amt < ${limit}`;

const binomialZ = (k: number, n: number, p: number) =>
  n > 0 && p > 0 && p < 1 ? (k - n * p) / Math.sqrt(n * p * (1 - p)) : 0;

const expenseNearLimit: TestDef = {
  test_id: "expense_near_limit",
  rule_id: "exp-second-approval",
  title: "Expense claims just under the second-approval limit",
  async run(f) {
    const policyLimit = f.policies.find((p) => p.doc === "POL-EXP" && /second approval/i.test(p.label));
    const limit = Number(policyLimit?.value.replace(/[^\d.]/g, "") || 500);
    const near = await f.db.rows<{ emp: string; doc: string; tx: string; day: string; amt: number; lines: number }>(
      claimsSql(limit),
    );
    const totals = new Map(
      (
        await f.db.rows<{ emp: string; n: number }>(
          `SELECT ${EMPLOYEE_NO_OF_MEMO} AS emp, toUInt32(uniqExact(document_number)) AS n FROM ledger WHERE source = 'Expense Claims' GROUP BY emp`,
        )
      ).map((r) => [r.emp, r.n]),
    );
    // Whole-number amounts near the limit are allowances or per diems; only amounts cut to the cent count.
    const whole = (amt: number) => Math.round(amt * 100) % 100 === 0;
    const cents = new Map<string, number>();
    for (const c of near) if (!whole(c.amt)) cents.set(c.emp, (cents.get(c.emp) ?? 0) + 1);
    const allClaims = [...totals.values()].reduce((s, v) => s + v, 0);
    const baseRate = [...cents.values()].reduce((s, v) => s + v, 0) / Math.max(allClaims, 1);
    // Bonferroni multiple-testing adjustment across all claimants (family-wise alpha = 0.01, floor NEAR_Z).
    const zMin = Math.max(NEAR_Z, Math.sqrt(2 * Math.log(Math.max(totals.size, 1) / 0.01)));
    const flagged = (emp: string) => {
      const n = totals.get(emp) ?? 0;
      const k = cents.get(emp) ?? 0;
      return (n >= MIN_CLAIMS && k / n >= NEAR_SHARE) || (k >= MIN_CENTS_CLAIMS && binomialZ(k, n, baseRate) >= zMin);
    };
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "source = 'Expense Claims'"),
        unit: "expense claim lines",
        rule: `Claims between ${limit * NEAR_BAND} and ${limit} (the second-approval limit). Whole-number amounts are allowances or per diems and are explained. A claimant is an exception when their claims with cents in that band are ${NEAR_SHARE * 100} % or more of at least ${MIN_CLAIMS} claims, or at least ${MIN_CENTS_CLAIMS} and far above the company's rate (binomial z ≥ ${NEAR_Z}); the rest are within the usual spread.`,
        query: claimsSql(limit),
      },
      near.map((c) => {
        const pid = f.byEmployeeNo.get(c.emp);
        return {
          key: `${c.emp}:${c.doc}`,
          tx_ids: [c.tx],
          lines: c.lines,
          day: c.day,
          amount: c.amt,
          actors: pid ? [pid] : [],
          keyed: [],
          explained: whole(c.amt)
            ? "whole-number amount: an allowance or per diem"
            : flagged(c.emp)
              ? null
              : "claimant's share near the limit is within the usual spread",
          detail: `${c.doc} · ${c.amt.toFixed(2)} (${cents.get(c.emp) ?? 0} of ${totals.get(c.emp)} claims just under ${limit} with cents)`,
          meta: { emp: c.emp, near: cents.get(c.emp) ?? 0, claims: totals.get(c.emp) ?? 0, limit },
        };
      }),
    );
  },
};

// ---- payments by journal to payees missing from the supplier list -------------------------------

const JOURNAL_PAY_SQL = `SELECT tx_id AS tx, toString(min(posting_date)) AS day, toString(any(source)) AS src, any(memo) AS memo,
  any(preparer_id) AS p, any(approver_id) AS a, toUInt32(count()) AS lines,
  groupArrayIf(toString(account), ifNull(debit, 0) > 0) AS dr_accts,
  sumIf(toFloat64(ifNull(credit, 0)),
    (account ILIKE '%cash%' OR account ILIKE '%bank%' OR account ILIKE '%checking%')
    AND NOT (account ILIKE '%fee%' OR account ILIKE '%charge%' OR account ILIKE '%interest%'
      OR account ILIKE '%loan%' OR account ILIKE '%payable%' OR account ILIKE '%receivable%')) AS amt
FROM ledger WHERE source IN ('General', 'Treasury', 'Property') GROUP BY tx_id HAVING amt > 0`;

const CONNECTORS = new Set(["of", "and", "the", "for", "de", "du", "&"]);

/** "Wire payment - State Department of Revenue sales tax" → "State Department of Revenue": up to the first
 * lower-case word that is not a connector, dash separator, or period marker. */
export function payeeOf(memo: string): string {
  const rest = memo.replace(
    /^.*?(?:wire\s+payment|wire\s+transfer|manual\s+wire|treasury\s+wire|property\s+wire|bank\s+transfer|wire|payment|transfer|ach|disbursement)\s*[-:]\s*/i,
    "",
  );
  const words = rest.split(/\s+/);
  const cut = words.findIndex(
    (w, i) =>
      i > 0 &&
      ((/^[a-z]/.test(w) && !CONNECTORS.has(w)) || /^[-–—]$/.test(w) || /^(?:Q[1-4]|#\d|\d{4}-\d{2})$/i.test(w)),
  );
  return (cut === -1 ? words : words.slice(0, cut)).join(" ").trim();
}

const journalPayments: TestDef = {
  test_id: "payee_not_in_master",
  rule_id: "proc-new-supplier",
  title: "Payments by journal to payees missing from the supplier list",
  async run(f) {
    const rows = await f.db.rows<{
      tx: string;
      day: string;
      src: string;
      memo: string;
      p: string | null;
      a: string | null;
      lines: number;
      dr_accts: string[];
      amt: number;
    }>(JOURNAL_PAY_SQL);
    const suppliers = f.suppliers.map((s) => s.toLowerCase());
    const disclosed = new Set(f.disclosures.map((d) => d.supplier.toLowerCase()));
    const median = (values: number[]) => {
      const s = [...values].sort((a, b) => a - b);
      const mid = s.length >> 1;
      return !s.length ? 0 : s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
    };
    const pays = rows.flatMap((r) => {
      const payee = payeeOf(r.memo);
      if (!payee || suppliers.some((s) => r.memo.toLowerCase().includes(s))) return [];
      const alone = !!r.p && r.p === r.a && !delegationOn(f, r.p, r.day, r.src, r.amt);
      const isTax = TAX_PAYEE.test(payee) || r.dr_accts.some((a) => /\bproperty\s+tax\b/i.test(a));
      const isTreasuryDebt =
        r.src === "Treasury" &&
        !alone &&
        r.dr_accts.some((a) => TREASURY_DEBT_ACCT.test(a)) &&
        TREASURY_DEBT_MEMO.test(r.memo);
      const known = isTax
        ? "tax authority"
        : f.lessors.has(payee.toLowerCase())
          ? "lessor in the rent records"
          : !alone && disclosed.has(payee.toLowerCase())
            ? "disclosed related party in the disclosures register"
            : isTreasuryDebt
              ? "treasury financing or debt-service obligation"
              : null;
      // The preparer starts the payment; an approver who only signed it off is shown, not suspected.
      return [{ r, payee, actor: r.p ?? r.a, alone, known }];
    });
    // Evaluate Property recurring rent/lease schedules across ALL preparers (alternating clerks must not break
    // a landlord's monthly/quarterly cadence) and single real-estate capital acquisitions.
    const propByPayee = new Map<string, typeof pays>();
    for (const item of pays) {
      if (item.known || item.r.src !== "Property") continue;
      const list = propByPayee.get(item.payee);
      if (list) list.push(item);
      else propByPayee.set(item.payee, [item]);
    }
    for (const group of propByPayee.values()) {
      if (group.some((item) => item.alone)) continue;
      const sorted = [...group].sort((a, b) => a.r.day.localeCompare(b.r.day) || a.r.tx.localeCompare(b.r.tx));
      const allRent = sorted.every(
        (item) => item.r.dr_accts.some((a) => RENT_ACCT.test(a)) && RENT_MEMO.test(item.r.memo),
      );
      const gaps: number[] = [];
      for (let i = 0; i < sorted.length - 1; i++) {
        const g = Math.round((Date.parse(sorted[i + 1]!.r.day) - Date.parse(sorted[i]!.r.day)) / 86_400_000);
        if (Number.isFinite(g) && g > 0) gaps.push(g);
      }
      const medGap = median(gaps);
      const isRegularMonthlyRent =
        allRent && sorted.length >= 4 && medGap >= 25 && medGap <= 35 && gaps.every((g) => Math.abs(g - medGap) <= 7);
      const isRegularQuarterlyRent =
        allRent && sorted.length >= 3 && medGap >= 80 && medGap <= 100 && gaps.every((g) => Math.abs(g - medGap) <= 10);
      const isSingleRealEstateCapex =
        sorted.length === 1 && sorted[0]!.r.dr_accts.some((a) => CAPEX_REAL_ESTATE_ACCT.test(a));
      if (isRegularMonthlyRent || isRegularQuarterlyRent) {
        for (const item of group) item.known = "recurring lease or rent schedule";
      } else if (isSingleRealEstateCapex) {
        for (const item of group) item.known = "single real-estate capital acquisition";
      }
    }
    // How often each preparer paid each unlisted payee, against what is usual for them: their median over three or
    // more such payees, else the company's. A payee several preparers pay is the company's, not tied to one person.
    const paid = new Map<string, Map<string, number>>();
    const preparersOf = new Map<string, Set<string>>();
    for (const { payee, actor, known } of pays) {
      if (known || !actor) continue;
      const byPayee = paid.get(actor) ?? new Map<string, number>();
      byPayee.set(payee, (byPayee.get(payee) ?? 0) + 1);
      paid.set(actor, byPayee);
      preparersOf.set(payee, (preparersOf.get(payee) ?? new Set()).add(actor));
    }
    const company = median([...paid.values()].flatMap((m) => [...m.values()]));
    const usualFor = new Map(
      [...paid].map(([p, m]) => [p, m.size >= MIN_OWN_PAYEES ? median([...m.values()]) : company] as const),
    );
    const hits: Hit[] = pays.map(({ r, payee, actor, alone, known }) => {
      const times = actor ? (paid.get(actor)?.get(payee) ?? 0) : 0;
      const usual = (actor && usualFor.get(actor)) || company;
      const isTreasOrProp = r.src === "Treasury" || r.src === "Property";
      const unusual = times >= MIN_REPEATS && times >= REPEAT_FACTOR * usual;
      const repeatedTreasOrProp = isTreasOrProp && times >= 2;
      const preparers = preparersOf.get(payee)?.size ?? 0;
      return {
        key: r.tx,
        tx_ids: [r.tx],
        lines: r.lines,
        day: r.day,
        amount: r.amt,
        actors: actor ? [actor] : [],
        keyed: r.a && r.a !== actor ? [r.a] : [],
        explained:
          known ??
          (alone
            ? null
            : preparers > 1
              ? `paid by ${preparers} different preparers: not tied to one person`
              : repeatedTreasOrProp || unusual
                ? null
                : `paid about as often as the preparer's other unlisted payees (${times}×, usually ${usual}×)`),
        detail: `${payee} · ${r.memo}`,
        meta: { payee, source: r.src, times, usual },
      };
    });
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "source IN ('General', 'Treasury', 'Property')"),
        unit: "journal lines",
        rule: `A General, Treasury, or Property journal that pays cash out to a payee not on the supplier list. Explained: tax authorities, lessors in the rent records, disclosed related parties, Treasury financing/debt-service obligations, recurring Property lease/rent schedules or single real-estate capex, a payee several preparers pay, and a General payee its preparer pays about as often as their other unlisted payees. Open: a payment its preparer approved alone outside any delegation, repeated Treasury/Property wires (≥ 2) by one preparer, or a General payee only one preparer pays at least ${MIN_REPEATS} times and ${REPEAT_FACTOR}× more often than usual for them. The case is about the preparer; an approver who only signed it off is shown.`,
        query: JOURNAL_PAY_SQL,
      },
      hits,
    );
  },
};

// ---- revenue: goods invoiced without a shipment -------------------------------------------------

const NO_SHIP_SQL = `WITH inv AS (
  SELECT document_number AS doc, any(tx_id) AS tx, toString(min(posting_date)) AS day, any(memo) AS memo, any(preparer_id) AS p,
    anyIf(toString(account), account ILIKE '%revenue%') AS acct, sumIf(toFloat64(ifNull(credit, 0)), account ILIKE '%revenue%') AS amt,
    toUInt32(count()) AS lines
  FROM ledger WHERE source = 'Sales' GROUP BY document_number HAVING amt > 0),
shipped AS (SELECT DISTINCT extract(memo, '(INV-[0-9]+)') AS doc FROM ledger WHERE source = 'Inventory')
SELECT * FROM inv WHERE doc NOT IN (SELECT doc FROM shipped)`;

const noShipment: TestDef = {
  test_id: "no_shipment",
  rule_id: "rev-goods-on-shipment",
  title: "Sales invoices with no shipment",
  async run(f) {
    const rows = await f.db.rows<{
      doc: string;
      tx: string;
      day: string;
      memo: string;
      p: string | null;
      acct: string;
      amt: number;
      lines: number;
    }>(NO_SHIP_SQL);
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "source = 'Sales'"),
        unit: "sales lines",
        rule: "An invoice whose number no delivery note in the inventory ledger refers to; invoices booked to service revenue have nothing to ship.",
        query: NO_SHIP_SQL,
      },
      rows.map((r) => {
        const rep = f.byEmployeeNo.get(r.memo.match(/\bSR (\d+)/)?.[1] ?? "");
        return {
          key: r.doc,
          tx_ids: [r.tx],
          lines: r.lines,
          day: r.day,
          amount: r.amt,
          actors: rep ? [rep] : [],
          keyed: r.p && r.p !== rep ? [r.p] : [],
          explained: SERVICE_ACCOUNT.test(accountName(r.acct)) ? "service revenue, nothing to ship" : null,
          detail: `${r.doc} · ${r.memo} · ${accountName(r.acct)}`,
          meta: { doc: r.doc, account: accountName(r.acct), rep: rep ?? "" },
        };
      }),
    );
  },
};

// ---- payables: the same supplier billed the same amount twice -----------------------------------

const AP_SQL = `SELECT tx_id AS tx, toString(min(posting_date)) AS day, any(memo) AS memo, any(preparer_id) AS p, toUInt32(count()) AS lines,
  sumIf(toFloat64(ifNull(credit, 0)), account ILIKE '%payable%') AS billed, sumIf(toFloat64(ifNull(debit, 0)), account ILIKE '%payable%') AS credited
FROM ledger WHERE source = 'Accounts Payable' GROUP BY tx_id`;

const duplicateInvoice: TestDef = {
  test_id: "duplicate_invoice",
  rule_id: "pay-duplicate-check",
  title: "Same supplier billed the same amount twice",
  async run(f) {
    const rows = await f.db.rows<{
      tx: string;
      day: string;
      memo: string;
      p: string | null;
      lines: number;
      billed: number;
      credited: number;
    }>(AP_SQL);
    const supplierOf = (memo: string) => memo.replace(/\s+inv\s+.*$/i, "").trim();
    const invoiceOf = (memo: string) => memo.replace(/^.*\binv\s+/i, "").trim();
    const core = (inv: string) => inv.replace(/^[A-Z]+-(?=[A-Z]+-|\d)/, "").replace(/[^0-9]/g, "");
    const paid = new Set(
      (await f.db.rows<{ memo: string }>("SELECT DISTINCT memo FROM ledger WHERE source = 'Cash Disbursements'")).map(
        (r) => r.memo.replace(/^.*?-\s*/, "").toLowerCase(),
      ),
    );
    const bills = new Map<string, typeof rows>();
    const credits = new Set<string>();
    for (const r of rows) {
      const key = `${supplierOf(r.memo)}|${(r.billed || r.credited).toFixed(2)}`;
      if (r.credited > 0) credits.add(key);
      if (r.billed > 0) {
        const list = bills.get(key);
        if (list) list.push(r);
        else bills.set(key, [r]);
      }
    }
    const hits: Hit[] = [];
    for (const [key, group] of bills) {
      const sorted = group.sort((a, b) => a.day.localeCompare(b.day));
      for (let i = 1; i < sorted.length; i++) {
        const first = sorted[i - 1]!;
        const second = sorted[i]!;
        const gap = (Date.parse(second.day) - Date.parse(first.day)) / 86_400_000;
        if (gap > DUPLICATE_DAYS) continue;
        const [inv1, inv2] = [invoiceOf(first.memo), invoiceOf(second.memo)];
        const rekeyed = core(inv1) !== "" && core(inv1) === core(inv2);
        const bothPaid = [first, second].every((r) => paid.has(r.memo.toLowerCase()));
        const explained = credits.has(key)
          ? "a credit note for the same amount reversed it"
          : !rekeyed && sorted.length >= 3
            ? `recurring fixed amount (${sorted.length} bills)`
            : !bothPaid
              ? "only one of the two was paid"
              : null;
        hits.push({
          key: second.tx,
          tx_ids: [first.tx, second.tx],
          lines: first.lines + second.lines,
          day: second.day,
          amount: second.billed,
          // Whoever keyed them is shown, never the case: the supplier's change history and the payment instruction
          // name who acted (the scheme-first lead on the supplier).
          actors: [],
          keyed: [...new Set([first.p, second.p].filter((x): x is string => !!x))],
          explained,
          detail: `${supplierOf(second.memo)} · ${second.billed.toFixed(2)} billed ${Math.round(gap)} days apart (${inv1} / ${inv2})${bothPaid ? ", both paid" : ""}`,
          meta: { supplier: supplierOf(second.memo), gap, rekeyed: rekeyed ? 1 : 0, both_paid: bothPaid ? 1 : 0 },
        });
      }
    }
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "source = 'Accounts Payable'"),
        unit: "payables lines",
        rule: `Two supplier invoices from the same supplier for the same amount within ${DUPLICATE_DAYS} days, both paid. Explained: a credit note for that amount, or a fixed amount billed every period. Whoever keyed them is shown, never the case: the supplier's change history and the payment instruction name who acted.`,
        query: AP_SQL,
      },
      hits,
    );
  },
};

// ---- payments outside the payment-run days -----------------------------------------------------

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

const paymentRunDays: TestDef = {
  test_id: "payment_run_day",
  rule_id: "pay-runs",
  title: "Supplier payments outside the payment-run days",
  async run(f) {
    const runs =
      f.policies.find((p) => p.doc === "POL-PAY" && /payment runs/i.test(p.label))?.value.toLowerCase() ?? "";
    const days = WEEKDAYS.flatMap((d, i) => (runs.includes(d) ? [i + 1] : []));
    const sql = `SELECT tx_id AS tx, toString(min(posting_date)) AS day, any(memo) AS memo, any(preparer_id) AS p, any(approver_id) AS a,
  toUInt32(count()) AS lines, sum(toFloat64(ifNull(debit, 0))) AS amt
FROM ledger WHERE source = 'Cash Disbursements' GROUP BY tx_id HAVING toDayOfWeek(toDate(day)) NOT IN (${days.join(", ") || "0"})`;
    const rows = days.length
      ? await f.db.rows<{
          tx: string;
          day: string;
          memo: string;
          p: string | null;
          a: string | null;
          lines: number;
          amt: number;
        }>(sql)
      : [];
    return run(
      {
        test_id: this.test_id,
        rule_id: this.rule_id,
        title: this.title,
        population: await count(f, "source = 'Cash Disbursements'"),
        unit: "disbursement lines",
        rule: `A supplier payment posted on a day other than the payment runs in POL-PAY (${runs || "none found"}).`,
        query: sql,
      },
      rows.map((r) => ({
        key: r.tx,
        tx_ids: [r.tx],
        lines: r.lines,
        day: r.day,
        amount: r.amt,
        actors: [],
        keyed: [...new Set([r.p, r.a].filter((x): x is string => !!x))],
        explained: null,
        detail: r.memo,
        meta: {},
      })),
    );
  },
};

export const TESTS: TestDef[] = [
  paySpike,
  journalPayments,
  selfApproval,
  overLimit,
  expenseNearLimit,
  noShipment,
  duplicateInvoice,
  paymentRunDays,
];

export async function runTests(f: Facts): Promise<TestRun[]> {
  return Promise.all(TESTS.map((t) => t.run(f)));
}
