import { expect, test } from "bun:test";
import { coversEntry, expenseThreshold } from "./controls.ts";
import { cutoffSales, duplicatePayments, type Movement } from "./reconciliation.ts";

const entry: Movement = {
  tx: "GJ-2028-0000001",
  company: "A",
  day: "2028-12-21",
  memo: "AP pymt - Bolt LLC inv REF-111",
  doc: "PAY-1",
  source: "Cash Disbursements",
  cents: 12000,
  preparer: "p-2",
  approver: "p-3",
};
const second = { ...entry, tx: "GJ-2028-0000002", doc: "PAY-2", memo: entry.memo + "/2" };
const bill = {
  ...entry,
  tx: "GJ-2028-0000003",
  source: "Accounts Payable",
  memo: "Bolt LLC inv REF-111",
  cents: -12000,
};

test("reads the second-approval amount independently of other limits", () => {
  expect(expenseThreshold("Receipt required from USD 80. Second approval from\nEUR 1,250.50")).toBe(1250.5);
  expect(expenseThreshold("Receipt required from USD 80")).toBeNull();
});

test("a dated close delegation covers close work and respects caps", () => {
  const d = { valid_from: "2028-12-20", valid_to: "2028-12-31", scope: "period-end close up to USD 5,000" };
  const e = { day: entry.day, source: "General", memo: "Accrual - repairs", amt: 1000 };
  expect(coversEntry(d, e)).toBe(true);
  expect(coversEntry(d, { ...e, memo: "Wire payment to supplier" })).toBe(false);
  expect(coversEntry(d, { ...e, amt: 5100 })).toBe(false);
  expect(coversEntry(d, { ...e, day: "2029-01-01" })).toBe(false);
  expect(coversEntry({ ...d, scope: "standing journal approval" }, { ...e, source: "Expense Claims" })).toBe(false);
});

test("two full payments flag the second workflow but split payments, different vendors and full refunds do not", () => {
  expect(duplicatePayments([entry, second, bill])[0]?.entries.map((e) => e.tx)).toEqual([second.tx, entry.tx]);
  expect(duplicatePayments([entry, second, { ...bill, cents: -24000 }])).toHaveLength(0);
  expect(duplicatePayments([entry, { ...second, memo: second.memo.replace("Bolt", "Fork") }, bill])).toHaveLength(0);
  const refund = { ...entry, tx: "GJ-2028-0000005", source: "General", cents: -12000, memo: "Refund of PAY-2" };
  expect(duplicatePayments([entry, second, bill, refund])).toHaveLength(0);
  const third = { ...second, tx: "GJ-2028-0000006", doc: "PAY-3" };
  expect(
    duplicatePayments([entry, second, third, bill, refund])[0]
      ?.entries.slice(0, 2)
      .map((e) => e.tx),
  ).toEqual([third.tx, entry.tx]);
  expect(duplicatePayments([entry, second, bill, { ...refund, cents: -10000 }])[0]?.summary).toContain("140.00");
});

test("cutoff requires an invoice reference or a unique customer/amount link across the recorded close", () => {
  const close = [{ day: "2028-12-31", path: "trial_balance/2028.csv" }];
  const employees = new Map([["11", "p-20"]]);
  const sale = { ...entry, source: "Sales", doc: "INV-99", memo: "Arc Ltd inv INV-99 SR 11" };
  const credit = {
    ...second,
    source: "Sales",
    day: "2029-01-10",
    doc: "CN-1",
    memo: "Arc Ltd credit note CN-1",
    cents: -12000,
  };
  expect(cutoffSales([sale, credit], close, employees)[0]?.actor).toBe("p-20");
  expect(cutoffSales([sale, { ...credit, cents: -2000 }], close, employees)).toHaveLength(0);
  expect(
    cutoffSales([sale, { ...credit, cents: -2000, memo: credit.memo + " for INV-99" }], close, employees),
  ).toHaveLength(1);
  expect(cutoffSales([sale, { ...credit, memo: credit.memo + " for INV-77" }], close, employees)).toHaveLength(0);
  expect(cutoffSales([sale, { ...sale, doc: "INV-88" }, credit], close, employees)).toHaveLength(0);
  expect(cutoffSales([sale, { ...credit, company: "B" }], close, employees)).toHaveLength(0);
  expect(cutoffSales([sale, { ...credit, day: "2029-02-20" }], close, employees)).toHaveLength(0);
});
