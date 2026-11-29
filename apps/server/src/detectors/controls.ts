import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseHtml } from "../evidence/parse/html.ts";
import { parsePdf } from "../evidence/parse/pdf.ts";
import { delegationCovers } from "../evidence/proof.ts";

export type Delegation = { valid_from: string; valid_to: string; scope: string; approval_limit?: string };
export type EntryControl = { day: string; source: string; memo: string; amt: number };
export type Close = { day: string; path: string };

/**
 * ClickHouse expression: the staff employee number a ledger memo names, whatever its wording. Memos carry other
 * numbers too (a claim number "EC-1234" comes first in "Expense claim EC-1234 employee 567890"), so the first
 * 4+ digit run that is in the staff directory wins; '' when none is.
 */
export const EMPLOYEE_NO_OF_MEMO =
  "arrayFirst(t -> has((SELECT groupArray(employee_no) FROM persons), t), extractAll(memo, '[0-9]{4,}'))";

export function expenseThreshold(policy: string): number | null {
  const value = policy.match(
    /\bsecond\s+approval\s+(?:from|at|threshold(?:\s+of)?)\s*[:|]?\s*(?:[A-Z]{3}|[$€£])?\s*([\d,]+(?:\.\d{1,2})?)/i,
  );
  const amount = Number(value?.[1]?.replaceAll(",", ""));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function files(root: string, dir: string): string[] {
  return existsSync(join(root, dir))
    ? readdirSync(join(root, dir))
        .sort()
        .map((f) => dir + "/" + f)
    : [];
}

export async function readControls(recordsDir: string) {
  const expensePolicies: { amount: number; path: string }[] = [];
  for (const path of files(recordsDir, "policy").filter((p) => p.endsWith(".html"))) {
    const text = parseHtml(readFileSync(join(recordsDir, path), "utf8")).text;
    if (!/expense|travel/i.test(text)) continue;
    const amount = expenseThreshold(text);
    if (amount !== null) expensePolicies.push({ amount, path });
  }
  if (!expensePolicies.length) {
    const pdfs = [
      ...files(recordsDir, "policy").filter((p) => /\.pdf$/i.test(p)),
      ...files(recordsDir, "company").filter((p) => /policy.*(?:exp|travel).*\.pdf$/i.test(p)),
    ];
    for (const path of pdfs) {
      try {
        const { text } = await parsePdf(readFileSync(join(recordsDir, path)));
        if (!/expense|travel/i.test(text)) continue;
        const amount = expenseThreshold(text);
        if (amount !== null) expensePolicies.push({ amount, path });
      } catch {
        console.warn(`detectors: expense policy text unavailable in ${path}`);
      }
    }
  }
  if (!expensePolicies.length) {
    // Team-shared datasets materialize uploaded PDFs/HTMLs as `<path>.md` (teams/open.ts).
    const markdowns = [
      ...files(recordsDir, "policy").filter((p) => /\.md$/i.test(p)),
      ...files(recordsDir, "company").filter((p) => /policy.*(?:exp|travel).*\.md$/i.test(p)),
    ];
    for (const path of markdowns) {
      const text = readFileSync(join(recordsDir, path), "utf8");
      if (!/expense|travel/i.test(text)) continue;
      const amount = expenseThreshold(text);
      if (amount !== null) expensePolicies.push({ amount, path });
    }
  }
  // A financial-year trial balance supplies the reporting year. A dated period end takes precedence.
  const closes: Close[] = [];
  for (const path of files(recordsDir, "trial_balance").filter((p) => /\/\d{4}\.csv$/.test(p))) {
    const header = readFileSync(join(recordsDir, path), "utf8").split(/\r?\n\s*\r?\n/, 1)[0] ?? "";
    const year = header.match(/financial year\s+(\d{4})/i)?.[1];
    const end = header.match(/^(?:financial year end|period end|closing date),\s*(\d{4}-\d{2}-\d{2})/im)?.[1];
    if (end || year) closes.push({ day: end ?? year + "-12-31", path });
  }
  return { expense: new Set(expensePolicies.map((p) => p.amount)).size === 1 ? expensePolicies[0]! : null, closes };
}

/** Check the granted action, amount ceiling, and dates. Unknown scopes require auditor review. */
export function coversEntry(d: Delegation, entry: EntryControl): boolean {
  if (!d.scope) return false;
  if (
    !delegationCovers(
      { validFrom: d.valid_from, validTo: d.valid_to, scope: d.scope, approvalLimit: d.approval_limit },
      entry.day,
      entry.source,
      entry.amt,
    )
  ) {
    return false;
  }
  const scope = d.scope.toLowerCase().trim();
  const action = scope.replace(/\s+(?:up to|max(?:imum)?|limit(?: of)?|capped at|under|below|<=|≤)\s+.*$/, "").trim();
  if (/^period[- ]end close$/.test(action)) {
    return /\b(close|accrual|reclass|reversal|amorti[sz]ation|depreciation)\b/i.test(entry.memo);
  }
  return true;
}
