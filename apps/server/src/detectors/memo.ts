/**
 * Format-free memo reading for the v1 detectors. Their SQL and regexes expect one wording ("<supplier> inv <no>",
 * "employee <no>", "SR <no>", "for INV-…"); a company that words its memos differently would hide every finding.
 * This rewrites a memo into that wording only when it does not already match, from parts found by lookup against
 * the free directories (staff employee numbers, supplier and customer names) and the document-number column.
 */
import type { FreeRecords, LedgerLine } from "../benchmark/types.ts";

const REF = /\b[A-Z]{2,}-[A-Z0-9-]*\d[A-Z0-9-]*\b/g;

export function buildLongestMatcher(names: string[]): (memo: string) => string | null {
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
      for (const tok of toks) {
        const cands = byToken.get(tok);
        if (!cands) continue;
        for (const c of cands) {
          if (best && c.name.length <= best.length) break;
          if (lower.includes(c.lower)) {
            best = c.name;
            break;
          }
        }
      }
    }
    if (best) return best;
    for (const c of fallback) if (lower.includes(c.lower)) return c.name;
    return null;
  };
}

function longestName(memo: string, names: string[]): string | null {
  const lower = memo.toLowerCase();
  return names.find((n) => lower.includes(n.toLowerCase())) ?? null;
}

/** One memo in the wording the v1 detectors read; unchanged when it already reads that way or nothing is found. */
export function canonicalMemo(
  l: Pick<LedgerLine, "memo" | "source" | "documentNumber">,
  dir: {
    empNos: Set<string>;
    suppliers: string[];
    customers: string[];
    matchSupplier?: (memo: string) => string | null;
    matchCustomer?: (memo: string) => string | null;
  },
): string {
  const { memo, source } = l;
  const emp = (memo.match(/\d{4,}/g) ?? []).find((t) => dir.empNos.has(t)) ?? null;
  const refs = memo.match(REF) ?? [];
  const correction = /\b(void|reversal|duplicate)\b/i.test(memo)
    ? "Void duplicate entry - "
    : /\b(correction|keying)\b/i.test(memo)
      ? "Correction of keying error - "
      : "";

  if (/payroll|expense/i.test(source)) return emp && !/employee\s+\d+/i.test(memo) ? `${memo} employee ${emp}` : memo;

  if (/payable/i.test(source)) {
    if (/^.+?\s+inv\s+\S+/i.test(memo)) return memo;
    const sup = dir.matchSupplier ? dir.matchSupplier(memo) : longestName(memo, dir.suppliers);
    const ref = l.documentNumber || refs.find((r) => !sup?.includes(r));
    if (!sup || !ref) return memo;
    // Preserve unit-price / item-quantity metadata so price-drift detectors remain format-free on reworded memos.
    const hasPricing =
      /@\s*(?:USD|\$|EUR|€|GBP|£)?\s*[\d,.]+|unit\s*(?:price|cost)|\/\s*(?:ea|each|unit|pc|pcs)\b|\bqty\b/i.test(memo);
    return hasPricing ? `${correction}${sup} inv ${ref} — ${memo}` : `${correction}${sup} inv ${ref}`;
  }

  if (/disburse/i.test(source)) {
    if (/^AP pymt\s*-\s*.+?\s+inv\s+\S+/i.test(memo)) return memo;
    const sup = dir.matchSupplier ? dir.matchSupplier(memo) : longestName(memo, dir.suppliers);
    const ref = refs.find((r) => !sup?.includes(r));
    return sup && ref ? `AP pymt - ${sup} inv ${ref}` : memo;
  }

  if (/^sales/i.test(source)) {
    if (/\binv\s+\S+\s+SR\s+\d+/i.test(memo) || /credit note/i.test(memo)) return memo;
    const cust = dir.matchCustomer ? dir.matchCustomer(memo) : longestName(memo, dir.customers);
    const ref = refs[0] ?? l.documentNumber;
    if (!cust || !ref) return memo;
    if (/\bcredit\b/i.test(memo)) return `${cust} credit note ${ref}`;
    return emp ? `${cust} inv ${ref} SR ${emp}` : `${cust} inv ${ref}`;
  }

  if (/inventory/i.test(source) && !/for\s+INV-\S+/i.test(memo)) {
    const dn = refs.find((r) => !r.startsWith("INV-"));
    const inv = refs.find((r) => r.startsWith("INV-"));
    return dn && inv ? `Cost of goods sold relief on shipment ${dn} for ${inv}` : memo;
  }

  if (/^(transfer|wire)\b\s*[-:]/i.test(memo) && !/^Wire payment\s*-/i.test(memo))
    return memo.replace(/^(transfer|wire)\b\s*[-:]\s*/i, "Wire payment - ");

  return memo;
}

/** The ledger with every memo in the v1 wording (same lines, same order). */
export function canonicalLedger(free: FreeRecords): LedgerLine[] {
  const suppliers = free.suppliers.map((s) => s.name).sort((a, b) => b.length - a.length);
  const customers = free.customers.map((c) => c.name).sort((a, b) => b.length - a.length);
  const dir = {
    empNos: new Set(free.staff.map((p) => p.employeeNo)),
    suppliers,
    customers,
    matchSupplier: buildLongestMatcher(suppliers),
    matchCustomer: buildLongestMatcher(customers),
  };
  return free.ledger.map((l) => {
    const memo = canonicalMemo(l, dir);
    return memo === l.memo ? l : { ...l, memo };
  });
}
