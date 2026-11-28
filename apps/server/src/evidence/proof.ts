/**
 * Accusation proof check: before anyone presses "accuse", the case must stand on received documents alone.
 * Pure function over the evidence built from the cited documents plus free records; never calls the API, never
 * spends units, never decides for the auditor. It says which checks pass, why, and what is still missing.
 *
 * A case is "proven" when every citation is real, a document names the person, at least two documents support it,
 * and it shows both benefit (money reaches the person or a party they control) and concealment (a bypassed control
 * or a false statement). "strong" = one of benefit / concealment proven; "insufficient" = neither.
 */
import type { EvidenceItem, GraphEdge } from "@audit-clue/contracts";
import { verifyQuote } from "./quote.ts";
import type { BuildResult } from "./build.ts";

export type Draft = {
  person_id: string;
  transaction_ids: string[];
  document_ids: string[];
  reasoning: string;
};

export type ProofContext = {
  /** Document IDs our team received (only those can be cited, API rule). */
  received: Set<string>;
  /** Normalised text per received document, for the quote check. */
  docText: Map<string, string>;
  /** Posting date per ledger entry; an entry missing here does not exist. */
  entryDate: Map<string, string>;
  /** Delegation windows [from, to] (ISO dates) per person (delegations/all.csv). */
  delegations: Map<string, [string, string][]>;
};

export type ProofCheck = { id: string; ok: boolean; detail: string; evidence_ids: string[] };

export type ProofVerdict = {
  person_id: string;
  verdict: "proven" | "strong" | "insufficient";
  checks: ProofCheck[];
  /** What would close the gap, in plain words (e.g. which record to request). */
  missing: string[];
};

const check = (id: string, ok: boolean, detail: string, items: EvidenceItem[] = []): ProofCheck => ({
  id,
  ok,
  detail,
  evidence_ids: items.map((i) => i.evidence_id),
});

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

export function checkProof(draft: Draft, built: BuildResult, ctx: ProofContext): ProofVerdict {
  const p = draft.person_id;
  const cited = new Set(draft.document_ids);
  const items = built.evidence.filter((e) => e.document_id && cited.has(e.document_id));
  const edges = built.edges.filter((e) => items.some((i) => i.evidence_id === e.evidence_id));
  const checks: ProofCheck[] = [];
  const missing: string[] = [];

  // ---- citations: entries exist, documents were received, quotes are verbatim ----
  const unknownTx = draft.transaction_ids.filter((t) => !ctx.entryDate.has(t));
  const notReceived = draft.document_ids.filter((d) => !ctx.received.has(d));
  checks.push(
    check(
      "citations",
      draft.transaction_ids.length > 0 && draft.document_ids.length > 0 && !unknownTx.length && !notReceived.length,
      unknownTx.length || notReceived.length
        ? `not in the ledger: ${unknownTx.join(", ") || "-"}; not received: ${notReceived.join(", ") || "-"}`
        : `${draft.transaction_ids.length} entries in the ledger, ${draft.document_ids.length} documents received`,
    ),
  );
  const allText = draft.document_ids.map((d) => ctx.docText.get(d) ?? "").join("\n");
  const quotes = quotesIn(draft.reasoning);
  const looseText = loose(allText);
  const unverified = quotes.filter((q) => !verifyQuote(q, allText, 1).verified && !looseText.includes(loose(q)));
  checks.push(
    check(
      "quotes_verbatim",
      !unverified.length,
      unverified.length
        ? `not found word for word in the cited documents: ${unverified.map((q) => `"${q}"`).join("; ")}`
        : `${quotes.length} quoted passages found word for word`,
    ),
  );

  // ---- a document names the person; at least two documents support the case ----
  const naming = items.filter((i) => i.person_id === p);
  checks.push(
    check(
      "names_person",
      naming.length > 0,
      naming.length ? `${naming.length} facts name ${p}` : `no cited document names ${p}`,
      naming,
    ),
  );

  // ---- benefit ----
  const holders = new Map<string, Set<string>>(); // account → holders (persons or names)
  for (const e of built.edges.filter((x) => x.relation === "holds_account"))
    holders.set(e.target, (holders.get(e.target) ?? new Set()).add(e.source));
  const addressOf = new Map<string, Set<string>>(); // account → addresses
  for (const e of built.edges.filter((x) => x.relation === "registered_at" && x.source.startsWith("ACCT-")))
    addressOf.set(e.source, (addressOf.get(e.source) ?? new Set()).add(e.target));
  const ownAccounts = [...holders].filter(([, h]) => h.has(p)).map(([a]) => a);
  const ownAddresses = new Set(ownAccounts.flatMap((a) => [...(addressOf.get(a) ?? [])]));
  const byEdge = (e: GraphEdge) => items.filter((i) => i.evidence_id === e.evidence_id);
  /** Every cited fact about who holds an account and where it is registered. */
  const accountProof = (a: string) =>
    edges
      .filter(
        (e) => (e.target === a && e.relation === "holds_account") || (e.source === a && e.relation === "registered_at"),
      )
      .flatMap(byEdge);

  const benefit: { why: string; items: EvidenceItem[]; conceals: boolean }[] = [];
  // B1: an account held in someone else's name belongs to the person (first payment was their payroll / refund).
  for (const a of ownAccounts) {
    const others = [...(holders.get(a) ?? [])].filter((h) => h !== p);
    if (others.length) {
      benefit.push({
        why: `${a} is set up for ${others.join(", ")} but belongs to ${p}`,
        items: accountProof(a),
        conceals: true,
      });
    }
  }
  // B1b: an account in someone else's name is registered at the person's own address.
  for (const [a, addrs] of addressOf) {
    if (ownAccounts.includes(a)) continue;
    const shared = [...addrs].filter((x) => ownAddresses.has(x));
    if (shared.length) {
      const proof = edges.filter(
        (e) => (e.source === a || ownAccounts.includes(e.source)) && shared.includes(e.target),
      );
      benefit.push({
        why: `${a} (held by ${[...(holders.get(a) ?? ["?"])].join(", ")}) is registered at ${p}'s address ${shared[0]!.replace(/^address:/, "")}`,
        items: [...proof.flatMap(byEdge), ...accountProof(a)],
        conceals: true,
      });
    }
  }
  // B2: the person redirected someone else's payments to an account not held by that party.
  for (const e of edges.filter((x) => x.relation === "changed_bank" && x.source === p)) {
    const record = e.detail?.split(" · ")[0] ?? "";
    const accountHolders = [...(holders.get(e.target) ?? [])];
    if (record && record !== p && accountHolders.length && !accountHolders.includes(record))
      benefit.push({
        why: `${p} changed the bank account of ${record} to ${e.target}, held by ${accountHolders.join(", ")}`,
        items: [...byEdge(e), ...accountProof(e.target)],
        conceals: true,
      });
  }
  // B3: a claim by the person exceeds its receipts.
  const claimed = items.filter((i) => i.field.endsWith(".claimed"));
  const receipts = items.filter((i) => i.field.endsWith(".receipt_total"));
  const receiptSum = receipts.reduce((s, r) => s + Number(r.extracted_value), 0);
  for (const c of claimed.filter((x) => naming.some((n) => n.document_id === x.document_id))) {
    if (receipts.length && Number(c.extracted_value) > receiptSum + 0.005)
      benefit.push({
        why: `claimed ${c.extracted_value}, receipts total ${receiptSum.toFixed(2)}`,
        items: [c, ...receipts],
        conceals: true,
      });
  }
  checks.push(
    check(
      "benefit",
      benefit.length > 0,
      benefit.length ? benefit.map((b) => b.why).join("; ") : "no document shows money reaching the person",
      benefit.flatMap((b) => b.items),
    ),
  );
  if (!benefit.length)
    missing.push(
      `a record tying a paid account to ${p}: personnel file (home address, payroll account), payee setup, bank details`,
    );

  // ---- concealment ----
  const windows = ctx.delegations.get(p) ?? [];
  const covered = (day: string | undefined) => !!day && windows.some(([f, t]) => f <= day && day <= t);
  const overrides = items.filter((i) => i.person_id === p && /\.(approval_override|self_approval)$/.test(i.field));
  const uncoveredTx = draft.transaction_ids.filter((t) => !covered(ctx.entryDate.get(t)));
  const conceal: { why: string; items: EvidenceItem[] }[] = [];
  if (overrides.some((o) => o.field.endsWith(".approval_override")))
    conceal.push({ why: "approval recorded under someone else's ID", items: overrides });
  else if (overrides.length && uncoveredTx.length)
    conceal.push({
      why: `approved own entries outside any delegation window (${uncoveredTx.slice(0, 3).join(", ")})`,
      items: overrides,
    });
  else if (overrides.length) missing.push(`${p}'s self-approvals fall inside a delegation window: not a bypass`);
  for (const b of benefit.filter((x) => x.conceals)) conceal.push({ why: `hidden: ${b.why}`, items: b.items });
  // Created a person record whose pay lands in an account tied to the person (ghost employee).
  const tied = new Set(benefit.flatMap((b) => b.why.match(/p-\d{5}/g) ?? []));
  const created = edges.filter((e) => e.source === p && e.relation === "created_record" && tied.has(e.target));
  if (created.length)
    conceal.push({
      why: `created the record of ${created.map((e) => e.target).join(", ")}`,
      items: created.flatMap(byEdge),
    });
  const onboarded = edges.filter((e) => e.source === p && e.relation === "onboarded");
  const declared = built.edges.some((e) => e.source === p && e.relation === "declared_interest");
  if (onboarded.length && benefit.length && !declared)
    conceal.push({
      why: `onboarded ${onboarded[0]!.target} with no declared interest`,
      items: onboarded.flatMap(byEdge),
    });
  checks.push(
    check(
      "concealment",
      conceal.length > 0,
      conceal.length ? conceal.map((c) => c.why).join("; ") : "no bypassed control or false statement shown",
      conceal.flatMap((c) => c.items),
    ),
  );
  if (!conceal.length) missing.push("a bypassed control or false record: change history, journal voucher, disclosures");

  const supportingDocs = new Set(
    [...benefit.flatMap((b) => b.items), ...conceal.flatMap((c) => c.items)].map((i) => i.document_id),
  );
  checks.push(
    check(
      "independent_documents",
      supportingDocs.size >= 2,
      `${supportingDocs.size} cited documents support benefit or concealment`,
    ),
  );

  const ok = (id: string) => checks.find((c) => c.id === id)!.ok;
  // Misquoted reasoning is reported for the auditor to fix, but does not change what the documents prove.
  const base = ok("citations") && ok("names_person");
  const verdict =
    base && ok("benefit") && ok("concealment") && ok("independent_documents")
      ? "proven"
      : base && (ok("benefit") || ok("concealment"))
        ? "strong"
        : "insufficient";
  return { person_id: p, verdict, checks, missing };
}
