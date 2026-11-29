/**
 * Accusation proof check: before anyone presses "accuse", the case must stand on received documents alone.
 * Pure function over the evidence the reader built from the cited documents (its invariants set `stance`) plus free
 * records; never calls the API, never spends units, never decides for the auditor. It says which checks pass, why,
 * and what is still missing.
 *
 * "proven": citations real, a document names the person, ≥ 2 documents, benefit (money reaches the person or a
 * party they control) and concealment (a bypassed control or a false record). "strong": one of the two.
 */
import type { EvidenceItem } from "@audit-clue/contracts";
import type { BuildResult } from "./build.ts";
import { normAccount } from "./facts.ts";
import { verifyQuote } from "./quote.ts";

export type Draft = {
  person_id: string;
  transaction_ids: string[];
  document_ids: string[];
  reasoning: string;
};

export type DelegationWindow =
  | readonly [string, string]
  | readonly [string, string, string]
  | { validFrom: string; validTo: string; scope?: string | null; approvalLimit?: string | number | null };

const DELEGATION_CAP_RE =
  /(?:\b(?:up\s+to|max(?:imum)?|limit(?:\s+of)?|capped\s+at|under|below|not\s+to\s+exceed|nte)\b|<=|≤)\s*(?:(?:USD|EUR|GBP|CHF|CAD|AUD|JPY|SEK|NOK|DKK)\s*|[$€£]\s*)?([\d,]+(?:\.\d+)?)/i;

const BROAD_DELEGATION_SCOPE_RE =
  /^(?:all(?:\s+(?:transactions?|entries?|approvals?|domains?|sources?))?|unrestricted|full(?:\s+(?:authority|delegation|approvals?))?|general\s+approvals?|acting\s+\w+(?:\s+\w+)?|cover(?:age)?|delegation(?:\s+of\s+authority)?|company[- ]wide|own\s+function)$/i;

const DELEGATION_DOMAINS: Array<{ scope: RegExp; source: RegExp }> = [
  { scope: /\b(expense|travel|reimbursement|claims?|t&e)\b/i, source: /expense|travel|claim/i },
  {
    scope: /\b(purchase|po\b|procurement|payables?|ap\b|supplier|vendor|invoices?|disbursements?|payment\s+runs?)\b/i,
    source: /payable|purchase|procure|disburse/i,
  },
  {
    scope:
      /\b(general(?:\s+ledger|\s+journal)?|journals?|gl\b|manual\s+journals?|adjusting|reclass\w*|accruals?|period[- ]end|month[- ]end|year[- ]end|close)\b/i,
    source: /^general|journal/i,
  },
  { scope: /\b(payroll|salar\w*|wages?|hr|compensation)\b/i, source: /payroll/i },
  {
    scope: /\b(sales|revenue|receivables?|ar\b|billing|customers?|credit\s+notes?|cash\s+receipts?)\b/i,
    source: /sales|receivable|receipt|billing/i,
  },
  { scope: /\b(treasury|cash\s+management|financing)\b/i, source: /treasury/i },
  { scope: /\b(wires?|bank\s+transfers?)\b/i, source: /treasury|general|property/i },
  { scope: /\b(property|lease|rent|facilities|real\s+estate)\b/i, source: /property/i },
  { scope: /\b(inventory|stock|warehouse|goods\s+receipt|stores)\b/i, source: /inventory/i },
];

/**
 * Checks whether a delegation covers an entry on `day` (inclusive of both boundary dates), respecting
 * any domain restriction and currency-agnostic amount ceiling stated in `scope` or `approvalLimit`.
 */
export function delegationCovers(d: DelegationWindow, day: string, source?: string, amount?: number): boolean {
  const from = "validFrom" in d ? d.validFrom : d[0];
  const to = "validFrom" in d ? d.validTo : d[1];
  const rawScope = ("validFrom" in d ? (d.scope ?? "") : (d[2] ?? "")).trim();
  const rawLimit = "validFrom" in d ? (d.approvalLimit ?? null) : null;

  if (!day || !from || !to || day < from || day > to) return false;

  // Amount ceiling check (currency-agnostic, inclusive: amount <= cap).
  if (amount !== undefined && Number.isFinite(amount)) {
    let cap: number | null = null;
    if (typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0) {
      cap = rawLimit;
    } else if (typeof rawLimit === "string" && rawLimit.trim() && !/unlimited/i.test(rawLimit)) {
      const n = Number(rawLimit.replaceAll(",", "").replace(/[^\d.]/g, ""));
      if (Number.isFinite(n) && n > 0) cap = n;
    }
    const scopeCapMatch = !/unlimited/i.test(rawScope) ? rawScope.match(DELEGATION_CAP_RE) : null;
    if (scopeCapMatch) {
      const n = Number(scopeCapMatch[1]!.replaceAll(",", ""));
      if (Number.isFinite(n) && n > 0) cap = cap === null ? n : Math.min(cap, n);
    }
    if (cap !== null && amount > cap + 1e-6) return false;
  }

  // Domain check when entry source is supplied and the scope names specific ledger domain(s).
  if (source && rawScope) {
    const domainText = rawScope.replace(DELEGATION_CAP_RE, "").trim();
    if (domainText && !BROAD_DELEGATION_SCOPE_RE.test(domainText)) {
      const matchedDomains = DELEGATION_DOMAINS.filter((dom) => dom.scope.test(domainText));
      if (matchedDomains.length > 0) {
        if (!matchedDomains.some((dom) => dom.source.test(source))) return false;
      }
    }
  }

  return true;
}

export type ProofContext = {
  /** Document IDs our team received (only those can be cited, API rule). */
  received: Set<string>;
  /** Plain text per received document, for the quote check. */
  docText: Map<string, string>;
  /** Posting date per ledger entry; an entry missing here does not exist. */
  entryDate: Map<string, string>;
  /** Optional entry source & amount metadata for scope- and ceiling-aware delegation checks. */
  entryMeta?: Map<string, { source?: string; amount?: number }>;
  /** Delegation windows per person (delegations/all.csv). */
  delegations: Map<string, DelegationWindow[]>;
};

/** `document_ids`: the cited documents the check rests on, so each check can open its document. */
export type ProofCheck = { id: string; ok: boolean; detail: string; evidence_ids: string[]; document_ids: string[] };

export type ProofVerdict = {
  person_id: string;
  verdict: "proven" | "strong" | "insufficient";
  checks: ProofCheck[];
  /** What would close the gap, in plain words (e.g. which record to request). */
  missing: string[];
};

/** Quoted passages in the reasoning ("…", “…”), at least 6 characters; single quotes are apostrophes too often. */
export function quotesIn(reasoning: string): string[] {
  return [...reasoning.matchAll(/["“]([^"”]{6,300})["”]/g)].map((m) => m[1]!.trim());
}

/** Quote comparison that ignores punctuation and arrows ("Field: old -> new" vs. a CSV row "Field,old,new"). */
const loose = (s: string) =>
  s
    .toLowerCase()
    .replace(/->|→|[^\p{L}\p{N}@.-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

type Finding = { why: string; items: EvidenceItem[] };

/** Reader findings that show money reaching the person (stance "supports", person = the accused). */
const BENEFIT: { field: RegExp; text?: RegExp; label: string }[] = [
  { field: /\.first_payment$/, label: "account first paid as their payroll or refund" },
  {
    field: /\.(keyed_address|holder_address|address)$/,
    text: /home address/i,
    label: "account or counterparty registered at their home address",
  },
  {
    field: /\.(phone|email)$/,
    text: /matches personal (?:phone|email) of employee|shares personal (?:phone|email) with undisclosed counterparty/i,
    label: "counterparty uses employee's personal phone or email (undeclared)",
  },
  { field: /\.bank_change$/, label: "bank details redirected" },
  {
    field: /\.(line|amount|claimed)$/,
    text: /overclaimed|duplicate claim|split claim/i,
    label: "claimed more than the receipts or claimed/split the same receipt twice",
  },
  {
    field: /\.(owner|officer|account_holder|payee_name|household_member)$/,
    text: /^(?:employee |household member|owns or controls undisclosed counterparty)/i,
    label: "owns, manages, or controls the counterparty directly or via a household member (undeclared)",
  },
  {
    field: /\.(bank_account|account_holder)$/,
    text: /also used by (?:p-\d+|supplier-\d+|customer-\d+)/i,
    label: "shares a bank account with a counterparty or another employee",
  },
  {
    field: /\.entered_by$/,
    text: /address contradicting registered address/i,
    label: "entered off-registry payee account with falsified address",
  },
];

/** Reader findings that show a bypassed control or a false record. */
const CONCEALMENT: { field: RegExp; text?: RegExp; label: string }[] = [
  { field: /\.(forged_approval|approval_override)$/, label: "approval recorded under someone else's ID" },
  { field: /\.control_override$/, label: "control check overridden" },
  { field: /\.(record_created|hr_actions_none)$/, label: "record created without an approved HR action" },
  { field: /\.dup_override$/, label: "duplicate check overridden" },
  { field: /\.bank_change$/, text: /unverified bank notice|tied to/i, label: "bank change without a verified notice" },
  { field: /\.release_hold$/, label: "billing hold released without cover" },
  {
    field: /\.message$/,
    text: /directed uncovered billing hold release|directed or coordinated control bypass|directed off-contract side-letter/i,
    label: "directed or coordinated a control bypass or off-contract side-letter",
  },
  {
    field: /\.counted_by$/,
    text: /own stock write-off|without independent verification/i,
    label: "signed off an unverified or self-approved stock write-off",
  },
  {
    field: /\.(keyed_address|holder_address|address)$/,
    text: /home address/i,
    label: "payee set up under another name",
  },
  {
    field: /\.(phone|email)$/,
    text: /matches personal (?:phone|email) of employee|shares personal (?:phone|email) with undisclosed counterparty/i,
    label: "undeclared counterparty linked to employee's personal phone or email",
  },
  {
    field: /\.(bank_account|account_holder)$/,
    text: /also used by (?:supplier-\d+|customer-\d+)/i,
    label: "counterparty paid to employee's own bank account",
  },
  {
    field: /\.entered_by$/,
    text: /tied to own/i,
    label: "entered payee setup tied to their own account or address",
  },
  { field: /\.first_payment$/, label: "payee account set up under another name" },
  {
    field: /\.(line|amount|claimed)$/,
    text: /overclaimed|duplicate claim|split claim/i,
    label: "false expense claim (overclaimed, duplicate, or split receipt)",
  },
  { field: /\.none$/, label: "no interest declared despite ownership" },
  {
    field: /\.(owner|officer|account_holder|payee_name|household_member)$/,
    text: /^(?:employee |household member|owns or controls undisclosed counterparty)/i,
    label: "undeclared interest in the counterparty (direct or via household member)",
  },
  { field: /\.accepted_by$/, label: "accepted own order or unlogged goods receipt" },
  { field: /\.onboarded_by$/, label: "onboarded their own company" },
  { field: /\.self_handling$/, label: "says they handled it themselves" },
];

const acctRefs = (i: EvidenceItem): string[] =>
  (
    `${i.extracted_value ?? ""} ${i.compared_to?.value ?? ""}`.match(
      /\b(?:[Aa][Cc][Cc][Tt](?:\s*-\s*|\s+)(?:\d[\s-]*){5,}\d|[A-Z]{2}\d{2}(?:[\s-]*[A-Z0-9]{4}){2,7}(?:[\s-]*[A-Z0-9]{1,4})?)\b/g,
    ) ?? []
  ).map(normAccount);

function match(rules: typeof BENEFIT, items: EvidenceItem[]): Finding[] {
  // "also used by <the same person>" is their own account in two records, not a link to someone else.
  const other = (i: EvidenceItem) =>
    !/also used by/i.test(i.compared_to?.value ?? "") ||
    !(i.compared_to?.value ?? "").includes(i.person_id ?? "\u0000");
  return rules.flatMap((r) => {
    const hit = items.filter(
      (i) => r.field.test(i.field) && (!r.text || r.text.test(i.compared_to?.value ?? "")) && other(i),
    );
    return hit.length
      ? [{ why: `${r.label}: ${hit[0]!.compared_to?.value ?? hit[0]!.extracted_value}`, items: hit }]
      : [];
  });
}

/**
 * Reusable proof check over a person's received PBC evidence items: returns true only when at least two
 * distinct supporting documents establish BOTH benefit and concealment (matching `checkProof()`).
 */
export function isProvenByEvidence(personId: string, evidence: readonly EvidenceItem[]): boolean {
  // A person record created without an HR action by someone else is a ghost instrument, never the culprit.
  if (
    evidence.some(
      (e) =>
        e.stance === "supports" &&
        /\.record_created$/.test(e.field) &&
        e.extracted_value === personId &&
        e.person_id !== personId,
    )
  ) {
    return false;
  }
  // A terminated employee whose payroll bank account was redirected by someone else is a victim/instrument, not the culprit.
  const redirectedByOther = new Set(
    evidence
      .filter((e) => e.stance === "supports" && e.field === "change_history.bank_change" && e.person_id !== personId)
      .flatMap(acctRefs),
  );
  if (
    redirectedByOther.size > 0 &&
    evidence.some(
      (e) =>
        e.stance === "supports" &&
        e.field === "bank_change_history.payroll_bank_change" &&
        e.person_id === personId &&
        acctRefs(e).some((a) => redirectedByOther.has(a)),
    )
  ) {
    return false;
  }
  const supporting = evidence.filter(
    (e) => e.person_id === personId && e.source === "pbc" && e.stance === "supports" && e.document_id,
  );
  const benefit = match(BENEFIT, supporting);
  const conceal = match(CONCEALMENT, supporting);
  const selfApproval = supporting.filter((i) => i.field.endsWith(".self_approval"));
  if (!benefit.length || (!conceal.length && !selfApproval.length)) return false;
  const accounts = new Set(benefit.flatMap((b) => b.items.flatMap(acctRefs)));
  const hasBankChange = benefit.some((b) => b.items.some((x) => x.field.endsWith(".bank_change")));
  // Corroborate with the person's own documents, unattributed counterparty bank records, or the payroll bank change
  // log for the exact account this person redirected (never an unrelated employee's file).
  const corroborating = evidence.filter(
    (i) =>
      i.source === "pbc" &&
      i.stance === "supports" &&
      i.document_id &&
      (!i.person_id ||
        i.person_id === personId ||
        (hasBankChange && i.field === "bank_change_history.payroll_bank_change")) &&
      acctRefs(i).some((a) => accounts.has(a)),
  );
  const docs = new Set(
    [...benefit, ...conceal, { why: "", items: [...selfApproval, ...corroborating] }].flatMap((f) =>
      f.items.map((i) => i.document_id),
    ),
  );
  return docs.size >= 2;
}

export function checkProof(draft: Draft, built: BuildResult, ctx: ProofContext): ProofVerdict {
  const p = draft.person_id;
  const cited = new Set(draft.document_ids);
  const items = built.evidence.filter((e) => e.document_id && cited.has(e.document_id));
  const checks: ProofCheck[] = [];
  const missing: string[] = [];
  const push = (id: string, ok: boolean, detail: string, found: EvidenceItem[] = []) =>
    checks.push({
      id,
      ok,
      detail,
      evidence_ids: [...new Set(found.map((i) => i.evidence_id))],
      document_ids: [...new Set(found.flatMap((i) => (i.document_id ? [i.document_id] : [])))],
    });

  // ---- citations: entries exist, documents were received, quotes are verbatim ----
  const unknownTx = draft.transaction_ids.filter((t) => !ctx.entryDate.has(t));
  const notReceived = draft.document_ids.filter((d) => !ctx.received.has(d));
  push(
    "citations",
    draft.transaction_ids.length > 0 && draft.document_ids.length > 0 && !unknownTx.length && !notReceived.length,
    unknownTx.length || notReceived.length
      ? `not in the ledger: ${unknownTx.join(", ") || "-"}; not received: ${notReceived.join(", ") || "-"}`
      : `${draft.transaction_ids.length} entries in the ledger, ${draft.document_ids.length} documents received`,
  );
  const allText = draft.document_ids.map((d) => ctx.docText.get(d) ?? "").join("\n");
  const looseText = loose(allText);
  const quotes = quotesIn(draft.reasoning);
  const unverified = quotes.filter((q) => !verifyQuote(q, allText, 1).verified && !looseText.includes(loose(q)));
  push(
    "quotes_verbatim",
    !unverified.length,
    unverified.length
      ? `not found in the cited documents: ${unverified.map((q) => `"${q}"`).join("; ")}`
      : `${quotes.length} quoted passages found in the cited documents`,
  );

  // ---- a document names the person ----
  const naming = items.filter((i) => i.person_id === p);
  push(
    "names_person",
    naming.length > 0,
    naming.length ? `${naming.length} facts name ${p}` : `no cited document names ${p}`,
    naming,
  );

  // ---- benefit / concealment from the reader's supporting findings about this person ----
  const mine = naming.filter((i) => i.stance === "supports");
  const benefit = match(BENEFIT, mine);
  push(
    "benefit",
    benefit.length > 0,
    benefit.length ? benefit.map((b) => b.why).join("; ") : "no document shows money reaching the person",
    benefit.flatMap((b) => b.items),
  );
  if (!benefit.length)
    missing.push(
      `a record tying a paid account to ${p}: personnel file (home address, payroll account), payee setup, bank details`,
    );

  const conceal = match(CONCEALMENT, mine);
  // Self-approval ("approved as" the actor's own ID or override route) only counts outside every delegation window.
  const windows = ctx.delegations.get(p) ?? [];
  const self = naming.filter(
    (i) =>
      (i.field.endsWith(".forged_approval") && i.stance !== "supports") ||
      (i.field.endsWith(".self_approval") && i.stance === "supports"),
  );
  const uncovered = draft.transaction_ids.filter((t) => {
    const day = ctx.entryDate.get(t);
    const meta = ctx.entryMeta?.get(t);
    return !!day && !windows.some((w) => delegationCovers(w, day, meta?.source, meta?.amount));
  });
  if (self.length && uncovered.length)
    conceal.push({
      why: `approved own entries outside any delegation window (${uncovered.slice(0, 3).join(", ")})`,
      items: self,
    });
  else if (self.length) missing.push(`${p}'s self-approvals fall inside a delegation window: not a bypass`);
  push(
    "concealment",
    conceal.length > 0,
    conceal.length ? conceal.map((c) => c.why).join("; ") : "no bypassed control or false record shown",
    conceal.flatMap((c) => c.items),
  );
  if (!conceal.length) missing.push("a bypassed control or false record: change history, journal voucher, disclosures");

  // A second record of the same account (holder, payee setup, statement, or payroll bank change log) corroborates the benefit.
  const accounts = new Set(benefit.flatMap((b) => b.items.flatMap(acctRefs)));
  const hasBankChange = benefit.some((b) => b.items.some((x) => x.field.endsWith(".bank_change")));
  const corroborating = items.filter(
    (i) =>
      i.stance === "supports" &&
      (!i.person_id || i.person_id === p || (hasBankChange && i.field === "bank_change_history.payroll_bank_change")) &&
      acctRefs(i).some((a) => accounts.has(a)),
  );
  const supportingDocs = new Set(
    [...benefit, ...conceal, { why: "", items: corroborating }].flatMap((f) => f.items.map((i) => i.document_id)),
  );
  push(
    "independent_documents",
    supportingDocs.size >= 2,
    `${supportingDocs.size} cited documents support benefit or concealment`,
  );

  const ok = (id: string) => checks.find((c) => c.id === id)!.ok;
  // Misquoted reasoning is reported for the auditor to fix; it does not change what the documents prove.
  const base = ok("citations") && ok("names_person");
  const verdict =
    base && ok("benefit") && ok("concealment") && ok("independent_documents")
      ? "proven"
      : base && (ok("benefit") || ok("concealment"))
        ? "strong"
        : "insufficient";
  return { person_id: p, verdict, checks, missing };
}
