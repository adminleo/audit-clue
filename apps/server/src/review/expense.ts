import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { AccusationDraft, EvidenceItem, ExpenseReview, Lead, TxId } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import { parseHtml } from "../evidence/parse/html.ts";
import type { ParsedDoc } from "../evidence/types.ts";
import type { PbcClient, PbcDocument } from "../pbc/client.ts";
import { confinedPath, inside } from "../safe-path.ts";

function field(doc: ParsedDoc, label: string) {
  return doc.fields.find((f) => f.label.toLowerCase() === label)?.value;
}

function money(raw: string | undefined) {
  const match = /^([A-Z]{3})\s+(\d+(?:,\d{3})*)\.(\d{2})$/.exec(raw ?? "");
  if (!match) return null;
  const cents = Number(match[2]!.replaceAll(",", "") + match[3]!);
  return Number.isSafeInteger(cents) ? { currency: match[1]!, cents } : null;
}

/** Compare one fully documented line. A partial, adjusted, or ambiguous bundle remains open. */
export function compareExpense(
  cfg: Config,
  tx: string,
  claimId: string,
  claimHtml: string,
  receiptId: string,
  receiptHtml: string,
  created: string,
): ExpenseReview | null {
  const claim = parseHtml(claimHtml);
  const receipt = parseHtml(receiptHtml);
  const lineTable = claim.tables.find(
    (table) => table.columns.includes("Merchant") && table.columns.includes("Expense date"),
  );
  if (!lineTable || lineTable.rows.length !== 1) return null;
  const line = lineTable.rows[0]!;
  const merchant = line[lineTable.columns.indexOf("Merchant")];
  const date = line[lineTable.columns.indexOf("Expense date")];
  if (
    !merchant ||
    field(receipt, "merchant")?.toLowerCase() !== merchant.toLowerCase() ||
    !date ||
    field(receipt, "date") !== date ||
    !field(receipt, "receipt no.")
  )
    return null;
  const adjustment = field(claim, "later adjustments");
  if (adjustment && !/^none recorded$/i.test(adjustment)) return null;
  const claimed = money(field(claim, "total claimed"));
  const receipted = money(field(receipt, "total"));
  if (!claimed || !receipted || claimed.currency !== receipted.currency || claimed.cents <= receipted.cents)
    return null;
  const claimNumber = field(claim, "claim");
  const name = field(claim, "claimant");
  const personId = field(claim, "person id");
  const approvedBy = field(claim, "approved by");
  if (!name || !personId || !/^p-\d+$/.test(personId) || !claimNumber || !approvedBy) return null;
  const approverId = approvedBy.match(/\((p-\d+)\)\s*$/)?.[1] ?? null;
  const difference = (claimed.cents - receipted.cents) / 100;
  const draft = AccusationDraft.parse({
    draft_id: `expense-${tx}`,
    dataset: cfg.dataset,
    lead_id: `receipt-${tx}`,
    name,
    employee_id: personId,
    person_id: personId,
    transaction_ids: [tx],
    document_ids: [claimId, receiptId],
    evidence_ids: [`claimed-${tx}`, `receipt-${tx}`],
    created_at: created,
    reasoning: `Entry ${tx}: ${name} submitted ${claimNumber} for ${field(claim, "total claimed")} (${claimId}). The ${merchant} receipt dated ${date} records ${field(receipt, "total")} (${receiptId}), a difference of ${claimed.currency} ${difference.toFixed(2)}. The claim lists ${approvedBy} as approver. The two records establish the discrepancy. Knowing involvement requires further review.`,
  });
  return {
    tx_id: tx,
    claim_number: claimNumber,
    claimant: { person_id: personId, name },
    approver: { person_id: approverId, name: approvedBy.replace(/\s*\(p-\d+\)\s*$/, "") },
    currency: claimed.currency,
    claim_quote: field(claim, "total claimed")!,
    receipt_quote: field(receipt, "total")!,
    claimed: claimed.cents / 100,
    receipted: receipted.cents / 100,
    difference,
    claim_doc_id: claimId,
    receipt_doc_id: receiptId,
    draft,
  };
}

export function readReviews(cfg: Config): ExpenseReview[] {
  const dir = join(cfg.stateDir, "expense-reviews");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ExpenseReview.parse(JSON.parse(readFileSync(inside(dir, f), "utf8"))))
    .sort((a, b) => b.difference - a.difference);
}

/** A singleton PBC response establishes entry provenance. A batch cannot establish it. */
export async function indexExpense(pbc: PbcClient, tx: string, download = false) {
  TxId.parse(tx);
  const dir = join(pbc.cfg.stateDir, "expense-reviews");
  const path = join(dir, tx + ".json");
  if (existsSync(path)) return;
  const cached = pbc.cached(tx);
  if (!cached || cached._requested_ids?.length !== 1 || cached._requested_ids[0] !== tx || cached.unavailable?.length)
    return;
  const docs = cached.documents ?? [];
  const claims = docs.filter((d) => /^claim_form[-.]/i.test(d.filename));
  const receipts = docs.filter((d) => /^expense_receipt[-.]/i.test(d.filename));
  if (claims.length !== 1 || receipts.length !== 1) return;
  const claim = claims[0]!;
  const receipt = receipts[0]!;
  if (claim.document_id === receipt.document_id || [claim, receipt].some((d) => d.content_type !== "text/html")) return;
  const read = async (doc: PbcDocument) => {
    // Received documents are read only inside the PBC document folder (path guard, #24).
    const path = confinedPath([pbc.docDir], download ? await pbc.download(doc) : pbc.localPath(doc));
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  };
  const [claimHtml, receiptHtml] = await Promise.all([read(claim), read(receipt)]);
  if (!claimHtml || !receiptHtml) return;
  const review = compareExpense(
    pbc.cfg,
    tx,
    claim.document_id,
    claimHtml,
    receipt.document_id,
    receiptHtml,
    new Date().toISOString(),
  );
  if (!review) return;
  mkdirSync(dir, { recursive: true });
  const tmp = path + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, JSON.stringify(review));
  renameSync(tmp, path);
}

export function reviewLead(r: ExpenseReview): Lead {
  const summary = `Claim ${r.claim_number} exceeds the matching receipt by ${r.currency} ${r.difference.toFixed(2)}.`;
  return Lead.parse({
    lead_id: r.draft.lead_id,
    dataset: r.draft.dataset,
    person_id: r.claimant.person_id,
    pattern_id: "P3",
    hypothesis: summary,
    suspicion_score: r.difference / r.claimed,
    status: "suspect",
    created_at: r.draft.created_at,
    updated_at: r.draft.created_at,
    candidate_tx: [{ tx_id: r.tx_id, reason: "Review the matching claim and merchant receipt.", expected_value: 1 }],
    evidence_ids: r.draft.evidence_ids,
    neighbours: r.approver.person_id ? [{ person_id: r.approver.person_id, relation: "approver" }] : [],
  });
}

export function reviewEvidence(r: ExpenseReview): EvidenceItem[] {
  const items = [
    {
      id: `claimed-${r.tx_id}`,
      field: "Total claimed",
      quote: r.claim_quote,
      other: r.receipt_quote,
      doc: r.claim_doc_id,
      otherDoc: r.receipt_doc_id,
    },
    {
      id: `receipt-${r.tx_id}`,
      field: "Receipt total",
      quote: r.receipt_quote,
      other: r.claim_quote,
      doc: r.receipt_doc_id,
      otherDoc: r.claim_doc_id,
    },
  ];
  return items.map((i) =>
    EvidenceItem.parse({
      dataset: r.draft.dataset,
      evidence_id: i.id,
      lead_id: r.draft.lead_id,
      person_id: r.claimant.person_id,
      source: "pbc",
      document_id: i.doc,
      tx_id: r.tx_id,
      field: i.field,
      extracted_value: i.quote,
      compared_to: { source: i.otherDoc, value: i.other },
      stance: "supports",
      quote: i.quote,
      extractor: "rule",
      confidence: 1,
    }),
  );
}
