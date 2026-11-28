/**
 * Rules over one parsed document: identifiers by regex, labelled fields, registry/disclosure/stores tables and
 * mail messages become Facts with a verbatim quote. Pure: no Db, no network, no LLM.
 */
import type { DocFacts, DocKind, DocRef, Fact, FactRelation, ParsedDoc, PartyRef, Subject, Table } from "./types.ts";

export const ID = {
  person: /\bp-\d{5}\b/,
  supplier: /\bsupplier-\d{5}\b/,
  customer: /\bcustomer-\d{6}\b/,
  registry: /\bREG-\d{6,}\b/,
  account: /\bACCT-\d{6,}\b/,
  po: /\bPO-\d+\b/,
  invoice: /\bINV-\d+\b/,
  receipt: /\bGR-\d+\b/,
  entry: /\bGJ-\d{4}-\d{7}\b/,
};

const EMPTY = new Set(["", "-", "none", "none recorded", "n/a"]);
const isEmpty = (v: string) => EMPTY.has(v.trim().toLowerCase());

/** "Zara K. Pemwood (p-00031)" → name + staff ID; a bare name keeps person_id null for later resolution. */
export function party(value: string): PartyRef | null {
  if (isEmpty(value)) return null;
  const m = value.match(/^(.*?)\s*\((p-\d{5})\)\s*$/);
  return m ? { name: m[1]!.trim(), person_id: m[2]! } : { name: value.trim(), person_id: null };
}

/** "30 days", "30", "Net 30" → "30". */
export const termsDays = (v: string) => v.match(/(\d{1,3})/)?.[1] ?? null;

/** "USD 2,524.28" → "2524.28" (decimal string, CONTRACTS money convention). */
export const money = (v: string) => {
  const m = v.replace(/,/g, "").match(/(-?\d+(?:\.\d{1,2})?)/);
  return m ? m[1]! : null;
};

export function docKind(doc: ParsedDoc): DocKind {
  const t = `${doc.title} ${doc.fields.map((f) => f.label).join(" ")}`.toLowerCase();
  if (/purchase order/.test(doc.title.toLowerCase())) return "purchase_order";
  if (/invoice/.test(doc.title.toLowerCase())) return "invoice";
  if (/goods receipt|stores log|acceptance/.test(t)) return "goods_receipt";
  if (/registry extract|registrar|company register/.test(t)) return "registry_extract";
  if (/supplier master|onboarded by|remittance account/.test(t)) return "supplier_master";
  if (/disclos|outside interest/.test(t)) return "disclosures";
  if (doc.messages.length || /correspondence|mail archive/.test(t)) return "correspondence";
  return "document";
}

const PREFIX: Record<DocKind, string> = {
  purchase_order: "po",
  invoice: "invoice",
  goods_receipt: "receipt",
  registry_extract: "registry",
  supplier_master: "supplier",
  disclosures: "disclosure",
  correspondence: "correspondence",
  document: "document",
};

type LabelRule = {
  re: RegExp;
  name: string;
  read: "party" | "account" | "address" | "terms" | "amount" | "date" | "id" | "text";
  relation?: FactRelation;
  id?: RegExp;
};

/** Label → field. Generic across record families; the field prefix comes from the document kind. */
const LABELS: LabelRule[] = [
  { re: /^requested by$|^requester$|^ordered by$/i, name: "requested_by", read: "party", relation: "requested" },
  { re: /^accepted by$|^received by$/i, name: "accepted_by", read: "party", relation: "accepted" },
  { re: /^onboarded by$|^set up by$|^created by$/i, name: "onboarded_by", read: "party", relation: "onboarded" },
  { re: /^approved by$|^authori[sz]ed by$/i, name: "approved_by", read: "party", relation: "approved" },
  { re: /remittance account|bank account|account (no|number)|^iban$/i, name: "bank_account", read: "account" },
  { re: /^registered address$|^address$/i, name: "address", read: "address", relation: "registered_at" },
  { re: /^payment terms$|^terms( \(days\))?$/i, name: "payment_terms", read: "terms" },
  { re: /^registry no\.?$|^registration (no\.?|number)$/i, name: "registry_no", read: "id", id: ID.registry },
  { re: /^(order |invoice )?total( due)?$|^amount due$/i, name: "amount", read: "amount" },
  { re: /^no\.?$|^number$|^(invoice|order|po|receipt) (no\.?|number)$/i, name: "number", read: "id" },
  { re: /^purchase order$|^po$/i, name: "po", read: "id", id: ID.po },
  { re: /^supplier id$/i, name: "supplier_id", read: "id", id: ID.supplier },
  { re: /^(order |invoice )?date$/i, name: "date", read: "date" },
  { re: /^accepted on$|^received on$/i, name: "accepted_on", read: "date" },
  { re: /^onboarded on$/i, name: "onboarded_on", read: "date" },
];

const DOC_NUMBER = new RegExp(`${ID.po.source}|${ID.invoice.source}|${ID.receipt.source}`);

function subjectOf(doc: ParsedDoc, kind: DocKind): Subject {
  const get = (re: RegExp) => doc.fields.find((f) => re.test(f.label) && !isEmpty(f.value))?.value ?? null;
  const all = `${doc.title}\n${doc.fields.map((f) => f.value).join("\n")}`;
  const supplierName =
    kind === "invoice"
      ? (doc.text.split("\n")[0]?.split(" | ")[0] ?? null)
      : get(/^supplier$|^entity$|^name$|^supplier name$/i);
  return {
    supplier_id: get(/^supplier id$/i)?.match(ID.supplier)?.[0] ?? all.match(ID.supplier)?.[0] ?? null,
    supplier_name: supplierName,
    // Only a labelled registry no., or an invoice's first one (its issuer); headers also print our own company's.
    registry_no:
      get(/registry no|registration number/i)?.match(ID.registry)?.[0] ??
      (kind === "invoice" ? (doc.text.match(ID.registry)?.[0] ?? null) : null),
    person_id: get(/^filter$|^employee$/i)?.match(ID.person)?.[0] ?? null,
  };
}

function tableFacts(t: Table, prefix: string, subject: Subject): Fact[] {
  const facts: Fact[] = [];
  const col = (re: RegExp) => t.columns.findIndex((c) => re.test(c));
  const title = (t.title ?? "").toLowerCase();
  const name = col(/^name$/i);
  const holding = col(/holding|share|percent/i);
  const role = col(/^role$|position/i);

  if (name >= 0 && (/members|shareholders|owners|beneficial/.test(title) || holding >= 0)) {
    for (const r of t.rows) {
      const p = party(r[name] ?? "");
      if (!p) continue;
      const detail = holding >= 0 ? r[holding] : undefined;
      facts.push({
        field: `${prefix}.owner`,
        value: p.name,
        quote: r[name]!,
        page: t.page,
        relation: "owns",
        party: p,
        detail,
      });
    }
  } else if (name >= 0 && (/managers|officers|directors/.test(title) || role >= 0)) {
    for (const r of t.rows) {
      const p = party(r[name] ?? "");
      if (!p) continue;
      const detail = role >= 0 ? r[role] : undefined;
      facts.push({
        field: `${prefix}.officer`,
        value: p.name,
        quote: r[name]!,
        page: t.page,
        relation: "manages",
        party: p,
        detail,
      });
    }
  }

  const stores = col(/stores log|logged/i);
  if (stores >= 0 || /logged by stores/.test(title)) {
    const logged = col(/logged by/i);
    for (const r of t.rows) {
      const first = r[0] ?? "";
      if (isEmpty(first)) {
        facts.push({
          field: `${prefix}.stores_log`,
          value: "none recorded",
          quote: first,
          page: t.page,
          detail: t.title ?? t.columns[0],
        });
      } else if (logged >= 0) {
        const p = party(r[logged] ?? "");
        if (p) facts.push({ field: `${prefix}.logged_by`, value: p.name, quote: r[logged]!, page: t.page, party: p });
      }
    }
  }

  const employee = col(/^employee$/i);
  const supplier = col(/^supplier$/i);
  if (employee >= 0 && supplier >= 0) {
    const supplierId = col(/^supplier id$/i);
    const nature = col(/nature|interest/i);
    const filed = col(/filed|date/i);
    for (const r of t.rows) {
      const p = party(r[employee] ?? "");
      if (!p) {
        if (isEmpty(r[0] ?? "") && subject.person_id)
          facts.push({
            field: `${prefix}.none`,
            value: `no interest declared by ${subject.person_id}`,
            quote: r[0]!,
            page: t.page,
            party: { name: subject.person_id, person_id: subject.person_id },
          });
        continue;
      }
      if (isEmpty(r[supplier] ?? "")) continue;
      facts.push({
        field: `${prefix}.interest`,
        value: r[supplier]!,
        quote: r[supplier]!,
        page: t.page,
        relation: "declared_interest",
        party: p,
        target: {
          kind: "supplier",
          id: (supplierId >= 0 ? r[supplierId] : "")?.match(ID.supplier)?.[0] ?? null,
          label: r[supplier]!,
        },
        detail: [nature >= 0 ? r[nature] : "", filed >= 0 ? `filed ${r[filed]}` : ""].filter(Boolean).join(", "),
      });
    }
  }
  return facts;
}

/** Statements a rule can spot in free text; meaning beyond keywords is left to the Gemini reader (confidence < 1). */
const KEYWORDS: { re: RegExp; field: string }[] = [
  {
    re: /\b(prioriti[sz]e|expedite|urgent(ly)?|asap|pay (them|it) (now|today|quickly)|release (the )?payment)\b/i,
    field: "pressure",
  },
  { re: /\bI (signed|approved|accepted|received|booked)\b[^.]*\bmyself\b/i, field: "self_handling" },
];

export function readFacts(doc: ParsedDoc, ref: DocRef): DocFacts {
  const kind = docKind(doc);
  const prefix = PREFIX[kind];
  const subject = subjectOf(doc, kind);
  const facts: Fact[] = [];

  for (const f of doc.fields) {
    const rule = LABELS.find((r) => r.re.test(f.label));
    if (!rule || isEmpty(f.value)) continue;
    const base = { field: `${prefix}.${rule.name}`, quote: f.value, page: f.page };
    switch (rule.read) {
      case "party": {
        const p = party(f.value);
        if (p) facts.push({ ...base, value: p.person_id ?? p.name, relation: rule.relation, party: p });
        break;
      }
      case "account": {
        const acct = f.value.match(ID.account)?.[0] ?? f.value;
        facts.push({
          ...base,
          value: acct,
          relation: subject.supplier_id || subject.supplier_name ? "paid_to_account" : "holds_account",
          target: { kind: "bank_account", id: acct, label: acct },
        });
        break;
      }
      case "address":
        facts.push({
          ...base,
          value: f.value,
          relation: "registered_at",
          target: { kind: "address", id: null, label: f.value },
        });
        break;
      case "terms": {
        const days = termsDays(f.value);
        if (days) facts.push({ ...base, value: days });
        break;
      }
      case "amount": {
        const amount = money(f.value);
        if (amount) facts.push({ ...base, value: amount });
        break;
      }
      case "id": {
        const id = f.value.match(rule.id ?? DOC_NUMBER)?.[0];
        if (id) facts.push({ ...base, value: id });
        break;
      }
      default:
        facts.push({ ...base, value: f.value });
    }
  }
  for (const t of doc.tables) facts.push(...tableFacts(t, prefix, subject));
  for (const m of doc.messages) {
    const from = party(m.from);
    const to = party(m.to);
    if (!from) continue;
    const quote = m.body.slice(0, 500) || m.subject;
    facts.push({
      field: `${prefix}.message`,
      value: m.subject,
      quote,
      page: null,
      relation: to ? "wrote_to" : undefined,
      party: from,
      target: to ? { kind: "person", id: to.person_id, label: to.name } : undefined,
      detail: `${m.sent} ${m.subject}`.trim(),
    });
    for (const k of KEYWORDS) {
      const hit = m.body.split(/(?<=[.!?])\s+/).find((s) => k.re.test(s));
      if (hit)
        facts.push({
          field: `${prefix}.${k.field}`,
          value: m.subject,
          quote: hit,
          page: null,
          party: from,
          detail: m.sent,
          confidence: 0.6,
        });
    }
  }
  // Ledger entries a document names (e.g. a change history about an entry) link it to the ledger (pattern from #6).
  for (const entry of new Set(doc.text.match(new RegExp(ID.entry.source, "g")) ?? []))
    facts.push({ field: `${prefix}.entry_ref`, value: entry, quote: entry, page: null });
  return { ref, kind, title: doc.title, text: doc.text, subject, facts, ...(doc.boxes ? { boxes: doc.boxes } : {}) };
}
