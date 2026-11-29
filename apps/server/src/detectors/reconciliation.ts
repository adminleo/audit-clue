import { Lead, type Dataset } from "@audit-clue/contracts";
import type { Db } from "../db.ts";
import type { Close } from "./controls.ts";

/** One payable/receivable control-account movement per entry. Cents are signed debits minus credits. */
export type Movement = {
  tx: string;
  company: string;
  day: string;
  memo: string;
  doc: string;
  source: string;
  cents: number;
  preparer: string | null;
  approver: string | null;
};
type Finding = { actor: string; entries: Movement[]; summary: string; question: string; zipPaths: string[] };
const key = (...parts: string[]) => JSON.stringify(parts.map((s) => s.trim().toLowerCase()));
const amount = (cents: number) => (cents / 100).toFixed(2);

function bucket<T>(map: Map<string, T[]>, id: string, value: T) {
  const items = map.get(id);
  if (items) items.push(value);
  else map.set(id, [value]);
}

export function duplicatePayments(rows: Movement[]): Finding[] {
  const groups = new Map<string, Movement[]>();
  const bills = new Map<string, number>();
  const paymentGroup = new Map<string, string>();
  const unassigned: Movement[] = [];
  for (const r of rows) {
    const memo = r.memo.replace(/^.*?\bAP (?:pymt|payment)\s*-\s*/i, "");
    const match = memo.match(/^(.+?)\s+inv(?:oice)?\s+([^\s,;]+)/i);
    const reference = match?.[2]?.replace(/\/[2-9]\d*$/, "");
    const supplier = match?.[1];
    const group = supplier && reference ? key(r.company, supplier, reference) : null;
    if (r.source === "Cash Disbursements" && group) {
      bucket(groups, group, r);
      paymentGroup.set(key(r.company, r.tx), group);
      paymentGroup.set(key(r.company, r.doc), group);
    } else if (r.source === "Accounts Payable" && group && r.cents < 0) {
      bills.set(group, Math.max(bills.get(group) ?? 0, -r.cents));
    } else if (r.cents < 0 && /\b(revers\w*|void\w*|refund\w*)\b/i.test(r.memo)) {
      unassigned.push(r);
    }
  }
  // A reversal can be posted in another journal and name only the payment ID or document reference.
  for (const r of unassigned) {
    for (const token of r.memo.match(/[\w/-]+/g) ?? []) {
      const group = paymentGroup.get(key(r.company, token));
      if (group) {
        bucket(groups, group, r);
        break;
      }
    }
  }
  const findings: Finding[] = [];
  for (const [group, entries] of groups) {
    const byAmount = new Map<string, Movement[]>();
    const credits = entries.filter((e) => e.cents < 0);
    const offsets = new Map<string, number>();
    for (const credit of credits) {
      const refs = new Set((credit.memo.match(/[\w/-]+/g) ?? []).map((s) => s.toLowerCase()));
      const original = entries.find(
        (e) => e.cents > 0 && (refs.has(e.tx.toLowerCase()) || refs.has(e.doc.toLowerCase())),
      );
      if (original) offsets.set(original.tx, (offsets.get(original.tx) ?? 0) + credit.cents);
    }
    for (const e of entries) {
      if (e.cents > 0 && e.cents + (offsets.get(e.tx) ?? 0) > 0) bucket(byAmount, String(e.cents), e);
    }
    const net = entries.reduce((sum, e) => sum + e.cents, 0);
    for (const same of byAmount.values()) {
      const first = same[0]!;
      if (same.length < 2 || net <= (bills.get(group) ?? first.cents)) continue;
      // Untargeted refunds can clear a duplicate too. Include the fully refunded originals in the original gross sum.
      const gross = entries.filter((e) => e.cents === first.cents).length * first.cents;
      if (gross + credits.reduce((sum, e) => sum + e.cents, 0) <= first.cents) continue;
      const later = same[1]!;
      const actor = later.approver || later.preparer;
      if (!actor) continue;
      findings.push({
        actor,
        entries: [later, first, ...credits],
        zipPaths: [],
        summary: `${first.doc} and ${later.doc} each paid ${amount(first.cents)} against matching supplier/invoice references. Net payments on that reference total ${amount(net)}. This person appears in the later payment workflow.`,
        question:
          "Do the bank confirmations and invoices show two cleared transfers for one obligation, or distinct invoices, instalments, or a refund? Who authorized the later transfer?",
      });
    }
  }
  return findings;
}

function daysFrom(day: string, close: string) {
  return (Date.parse(day) - Date.parse(close)) / 86_400_000;
}

export function cutoffSales(rows: Movement[], closes: Close[], employees: Map<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const close of closes) {
    const sales = new Map<string, Movement[]>();
    const credits: { customer: string; row: Movement }[] = [];
    for (const row of rows) {
      const gap = daysFrom(row.day, close.day);
      if (gap < -30 || gap > 31) continue;
      const sale = row.memo.match(/^(.+?)\s+inv(?:oice)?\s+/i);
      const credit = row.memo.match(/^(.+?)\s+credit note\b/i);
      if (gap <= 0 && row.cents > 0 && sale) bucket(sales, key(row.company, sale[1]!), row);
      if (gap > 0 && row.cents < 0 && credit) credits.push({ customer: key(row.company, credit[1]!), row });
    }
    for (const { customer, row } of credits) {
      const candidates = sales.get(customer) ?? [];
      const refs = new Set((row.memo.match(/[\w/-]+/g) ?? []).map((t) => t.toLowerCase()));
      const byReference = candidates.filter((sale) => refs.has(sale.doc.toLowerCase()));
      // A different explicit invoice reference precludes a same-amount inference.
      const hasInvoice = /\b(?:inv(?:oice)?[\s#:-]+)\w+/i.test(row.memo);
      const matches =
        byReference.length || hasInvoice ? byReference : candidates.filter((sale) => sale.cents === -row.cents);
      if (matches.length !== 1) continue;
      const sale = matches[0]!;
      const employee = sale.memo.match(/\bSR\s+(\d+)\b/i)?.[1];
      const actor = (employee && employees.get(employee)) || sale.preparer;
      if (!actor) continue;
      const basis = byReference.length
        ? "the credit cites the invoice"
        : "the customer and exact amount match a single sale in the closing window";
      findings.push({
        actor,
        entries: [sale, row],
        zipPaths: [close.path],
        summary: `Sale ${sale.doc} (${sale.day}, ${amount(sale.cents)}) preceded the ${close.day} close. Credit ${row.doc} (${row.day}, ${amount(-row.cents)}) followed it. They are linked because ${basis}.`,
        question:
          "Compare the dispatch and customer acceptance dates with recognition. Did the goods ship on time and the customer later return them, and who chose the booking date?",
      });
    }
  }
  return findings;
}

export async function reconciliationLeads(
  ds: Dataset,
  db: Db,
  closes: Close[],
  employees: Map<string, string>,
): Promise<Lead[]> {
  // Work on control accounts to avoid counting every line of a balanced entry as a separate payment.
  const rows = await db.rows<Movement>(`
    SELECT tx_id AS tx, company_code AS company, toString(min(posting_date)) AS day, argMin(memo, line) AS memo,
      argMin(document_number, line) AS doc, argMin(source, line) AS source, toFloat64(sum(ifNull(debit, 0) - ifNull(credit, 0)) * 100) AS cents,
      argMin(preparer_id, line) AS preparer, argMin(approver_id, line) AS approver
    FROM ledger
    WHERE (positionCaseInsensitive(account, 'accounts payable') > 0 OR positionCaseInsensitive(account, 'accounts receivable') > 0)
    GROUP BY company_code, tx_id ORDER BY day, tx`);
  const sales = rows.filter((r) => r.source === "Sales");
  const payments = rows.filter((r) => r.source !== "Sales");
  const cases = [
    {
      id: "P2",
      detector: "duplicate_net_payment",
      hypothesis: "Two payments may have settled one supplier obligation.",
      findings: duplicatePayments(payments),
      participants: payments.filter((r) => r.source === "Cash Disbursements").map((r) => r.approver || r.preparer),
    },
    {
      id: "P8",
      detector: "year_end_credit",
      hypothesis: "A sale credited after the close may have been recorded before delivery.",
      findings: cutoffSales(sales, closes, employees),
      participants: sales
        .filter((r) => r.cents > 0)
        .map((r) => employees.get(r.memo.match(/\bSR\s+(\d+)/i)?.[1] ?? "") || r.preparer),
    },
  ] as const;
  return cases.flatMap(({ id, detector, hypothesis, findings, participants }) => {
    const base = new Set(findings.map((f) => f.actor)).size / Math.max(1, new Set(participants.filter(Boolean)).size);
    return findings.map((f) =>
      Lead.parse({
        lead_id: `${detector}-${f.entries[0]!.tx}-${f.entries[1]!.tx}`,
        dataset: ds,
        person_id: f.actor,
        pattern_id: id,
        hypothesis,
        signals: [
          {
            detector_id: detector,
            pattern_id: id,
            summary: f.summary,
            tx_ids: f.entries.map((e) => e.tx),
            zip_paths: f.zipPaths,
            weight: 0.7,
            base_rate: base,
          },
        ],
        suspicion_score: 0.7 * (1 - base),
        candidate_tx: f.entries.slice(0, 2).map((e) => ({ tx_id: e.tx, reason: f.question, expected_value: 0.8 })),
      }),
    );
  });
}
