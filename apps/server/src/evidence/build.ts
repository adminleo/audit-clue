/**
 * Facts → EvidenceItems + graph edges. Resolves names and suppliers across the bundle and against master data,
 * then a rule comparator sets the stance (CONTRACTS EvidenceItem; DETECTION-SCOPE §5). Pure: master data and
 * ledger facts come in as plain values (see master.ts for the Db side).
 */
import type { Dataset, EvidenceItem, GraphEdge, GraphNode } from "@audit-clue/contracts";
import type { Bbox, DocFacts, Fact, PartyRef, TextBox } from "./types.ts";
import { verifyQuote } from "./quote.ts";

type Stance = EvidenceItem["stance"];

export type DirectoryPerson = { person_id: string; name: string; title?: string | null };
export type DirectorySupplier = { supplier_id: string; name: string };

/** Staff directory + supplier list (or what a test knows). */
export type Directory = { persons: DirectoryPerson[]; suppliers: DirectorySupplier[] };

/** Ledger view of one supplier invoice: when it was booked and when it was paid. */
export type InvoicePayment = {
  invoice_no: string;
  invoice_tx: string;
  invoice_date: string;
  payment_tx: string | null;
  payment_date: string | null;
  days: number | null;
};

export type BuildContext = {
  dataset: Dataset;
  directory: Directory;
  /** By invoice number (INV-…). */
  payments?: Map<string, InvoicePayment>;
  /** Ledger entry → the employee it pays (payroll / expense memo), for "first payment" on payee setup records. */
  entryOwners?: Map<string, EntryOwner>;
};

export type EntryOwner = { tx_id: string; person_id: string; employee_no: string; source: string };

/** Where a quote sits on its page, when the reader knew the layout (docling). */
export type QuoteLocation = { page: number; bbox: Bbox };

export type BuildResult = { evidence: EvidenceItem[]; edges: GraphEdge[]; nodes: GraphNode[] };

/** The tightest positioned text that equals or contains the quote (on the item's page when known). */
export function locateQuote(quote: string, page: number | null, boxes: TextBox[]): QuoteLocation | null {
  const area = (b: Bbox) => Math.abs((b.r - b.l) * (b.b - b.t));
  const hits = boxes
    .filter((b) => (page === null || b.page === page) && b.text.includes(quote))
    .sort((a, b) => Number(b.text === quote) - Number(a.text === quote) || area(a.bbox) - area(b.bbox));
  return hits[0] ? { page: hits[0].page, bbox: hits[0].bbox } : null;
}

/** Fast payment threshold: paid in less than this share of the agreed terms. */
const FAST_PAYMENT_SHARE = 0.5;

/** "Zara K. Pemwood" → "zara pemwood": case and middle initials dropped, first name + surname kept exact. */
export const normName = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b[a-z]\.\s*/g, "")
    .replace(/[^a-z' -]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const hash = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex").slice(0, 16);

type Resolved = { id: string; person_id: string | null; label: string; source: string | null };

export function buildEvidence(bundle: DocFacts[], ctx: BuildContext): BuildResult {
  // ---- name and supplier resolution (exact first, then normalised; never fuzzy) ----
  const byExact = new Map<string, { id: string; source: string }>();
  const byNorm = new Map<string, Set<string>>();
  const learn = (name: string, id: string, source: string) => {
    if (!byExact.has(name)) byExact.set(name, { id, source });
    const n = normName(name);
    byNorm.set(n, (byNorm.get(n) ?? new Set()).add(id));
  };
  for (const p of ctx.directory.persons) learn(p.name, p.person_id, "company/staff-directory.csv");
  for (const d of bundle)
    for (const f of d.facts) {
      for (const p of [f.party, f.target?.kind === "person" ? { name: f.target.label, person_id: f.target.id } : null])
        if (p?.person_id) learn(p.name, p.person_id, docLabel(d));
    }
  const resolvePerson = (p: PartyRef): Resolved => {
    if (p.person_id) return { id: p.person_id, person_id: p.person_id, label: p.name, source: null };
    const exact = byExact.get(p.name);
    if (exact) return { id: exact.id, person_id: exact.id, label: p.name, source: exact.source };
    const norm = byNorm.get(normName(p.name));
    if (norm?.size === 1) {
      const [id] = norm;
      return { id: id!, person_id: id!, label: p.name, source: byExact.get(p.name)?.source ?? "name match" };
    }
    return { id: `name:${p.name}`, person_id: null, label: p.name, source: null };
  };
  const personName = new Map(ctx.directory.persons.map((p) => [p.person_id, p.name]));
  for (const [name, { id }] of byExact) if (!personName.has(id)) personName.set(id, name);

  const supplierByName = new Map(ctx.directory.suppliers.map((s) => [normName(s.name), s.supplier_id]));
  const supplierName = new Map(ctx.directory.suppliers.map((s) => [s.supplier_id, s.name]));
  const supplierByReg = new Map<string, string>();
  for (const d of bundle) {
    const s = d.subject;
    if (s.supplier_id && s.supplier_name) {
      supplierByName.set(normName(s.supplier_name), s.supplier_id);
      if (!supplierName.has(s.supplier_id)) supplierName.set(s.supplier_id, s.supplier_name);
    }
    if (s.supplier_id && s.registry_no) supplierByReg.set(s.registry_no, s.supplier_id);
  }
  const supplierNode = (id: string | null, name: string | null) => {
    const sid = id ?? (name ? supplierByName.get(normName(name)) : undefined) ?? null;
    if (sid) return { id: sid, label: supplierName.get(sid) ?? name ?? sid };
    return name ? { id: `supplier:${name}`, label: name } : null;
  };
  const subjectNode = (d: DocFacts) => {
    const s = d.subject;
    const viaReg = s.registry_no ? supplierByReg.get(s.registry_no) : undefined;
    // An invoice's subject is its issuer; on other records a Supplier ID field names the subject directly.
    return supplierNode(s.supplier_id ?? viaReg ?? null, s.supplier_name);
  };

  // ---- facts → items ----
  type Draft = { item: EvidenceItem; fact: Fact; doc: DocFacts; party: Resolved | null; subject: string | null };
  const drafts: Draft[] = [];
  const nodes = new Map<string, GraphNode>();
  for (const d of bundle) {
    const subj = d.kind === "disclosures" || d.kind === "correspondence" ? null : subjectNode(d);
    const docTx = d.ref.tx_ids.length === 1 ? d.ref.tx_ids[0]! : null;
    for (const f of d.facts) {
      const party = f.party ? resolvePerson(f.party) : null;
      const item: EvidenceItem = {
        evidence_id: `ev-${hash([ctx.dataset, d.ref.document_id ?? d.ref.zip_path, f.field, f.value, f.quote, party?.id, f.detail].join("|"))}`,
        dataset: ctx.dataset,
        lead_id: d.ref.lead_id,
        person_id: party?.person_id ?? d.subject.person_id,
        source: d.ref.source,
        document_id: d.ref.document_id,
        zip_path: d.ref.zip_path,
        tx_id: docTx,
        field: f.field,
        extracted_value: f.value,
        compared_to: null,
        stance: "neutral",
        quote: f.quote.slice(0, 500),
        extractor: "rule",
        confidence: verifyQuote(f.quote, d.text, f.confidence ?? 1).confidence,
        page: f.page,
      };
      drafts.push({ item, fact: f, doc: d, party, subject: subj?.id ?? null });
      if (subj) nodes.set(subj.id, { id: subj.id, type: "supplier", label: subj.label });
    }
  }
  const set = (dr: Draft, stance: Stance, source: string, value: string) => {
    dr.item.stance = stance;
    dr.item.compared_to = { source, value };
  };
  const byField = (suffix: string) => drafts.filter((d) => d.item.field.endsWith(suffix));
  const who = (r: Resolved) => (r.person_id ? `${r.person_id} ${personName.get(r.person_id) ?? r.label}` : r.label);

  // ---- comparator ----
  const owners = byField(".owner").filter((d) => d.party);
  const officers = byField(".officer").filter((d) => d.party);
  const interests = byField(".interest").filter((d) => d.party);
  const declared = (pid: string, sid: string | null) =>
    interests.find(
      (i) =>
        i.party!.person_id === pid &&
        (!sid || supplierNode(i.fact.target?.id ?? null, i.fact.target?.label ?? null)?.id === sid),
    );
  for (const dr of [...owners, ...officers]) {
    const p = dr.party!;
    if (!p.person_id) continue; // not on the staff list: an outsider owning a supplier is no lead by itself
    const disclosure = declared(p.person_id, dr.subject);
    if (disclosure)
      set(
        dr,
        "neutral",
        docLabel(disclosure.doc),
        `interest declared: ${disclosure.fact.detail ?? disclosure.fact.value}`,
      );
    else set(dr, "supports", p.source ?? "company/staff-directory.csv", `employee ${who(p)}`);
  }
  for (const dr of interests) set(dr, "refutes", "declared interest", dr.fact.detail ?? dr.fact.value);

  for (const dr of byField(".none")) {
    const pid = dr.party?.person_id;
    const link = [...owners, ...officers].find((o) => o.party?.person_id === pid);
    if (pid && link)
      set(
        dr,
        "supports",
        docLabel(link.doc),
        `${who(link.party!)} is ${link.fact.field.endsWith("owner") ? "a member" : "an officer"} of ${nodes.get(link.subject ?? "")?.label ?? link.subject}`,
      );
  }

  const poOf = (d: DocFacts) =>
    d.facts.find((f) => /\.(number|po)$/.test(f.field) && f.value.startsWith("PO-"))?.value ?? null;
  const requested = byField(".requested_by").filter((d) => d.party);
  for (const dr of byField(".accepted_by").filter((d) => d.party)) {
    const po = poOf(dr.doc);
    const req = requested.find((r) => (po && poOf(r.doc) === po) || (!po && r.subject && r.subject === dr.subject));
    if (req && req.party!.id === dr.party!.id)
      set(dr, "supports", `${docLabel(req.doc)} requested by`, who(req.party!));
  }
  for (const dr of byField(".stores_log")) {
    const acc = byField(".accepted_by").find((a) => a.doc === dr.doc);
    set(
      dr,
      "supports",
      acc ? `${docLabel(dr.doc)} accepted by` : "stores log",
      acc?.party ? who(acc.party) : "no independent receipt",
    );
  }
  for (const dr of byField(".onboarded_by").filter((d) => d.party?.person_id)) {
    const own = owners.find((o) => o.party?.person_id === dr.party!.person_id && o.subject === dr.subject);
    if (own) set(dr, "supports", `${docLabel(own.doc)} member`, who(own.party!));
  }

  // Shared bank account: the same ACCT linked to two different parties (two suppliers, supplier + employee).
  const accounts = drafts.filter((d) => d.fact.target?.kind === "bank_account");
  for (const dr of accounts) {
    const holder = dr.subject ?? dr.item.person_id;
    const other = accounts.find((o) => o.fact.value === dr.fact.value && (o.subject ?? o.item.person_id) !== holder);
    if (other)
      set(
        dr,
        "supports",
        docLabel(other.doc),
        `${dr.fact.value} also used by ${other.subject ?? other.item.person_id}`,
      );
  }

  // Terms vs. ledger payment timing (e.g. 30-day terms paid in 5 days).
  for (const dr of byField("invoice.payment_terms")) {
    const inv = dr.doc.facts.find((f) => f.field === "invoice.number")?.value;
    const pay = inv ? ctx.payments?.get(inv) : undefined;
    if (!pay || pay.days === null || !pay.payment_tx) continue;
    dr.item.tx_id ??= pay.payment_tx;
    const terms = Number(dr.fact.value);
    const fast = pay.days < terms * FAST_PAYMENT_SHARE;
    set(
      dr,
      fast ? "supports" : "neutral",
      `ledger ${pay.invoice_tx} → ${pay.payment_tx}`,
      `invoice ${pay.invoice_date}, paid ${pay.payment_date} (${pay.days} days vs ${terms}-day terms)`,
    );
  }
  for (const dr of drafts.filter((d) => d.item.confidence < 1)) set(dr, "supports", "keyword rule", dr.fact.quote);

  // ---- edges ----
  const edges: GraphEdge[] = [];
  const addPerson = (r: Resolved) => {
    if (!nodes.has(r.id)) nodes.set(r.id, { id: r.id, type: "person", label: personName.get(r.id) ?? r.label });
    return r.id;
  };
  for (const dr of drafts) {
    const f = dr.fact;
    if (!f.relation) continue;
    let source: string | null = null;
    let target: string | null = null;
    const t = f.target;
    if (t?.kind === "bank_account" || t?.kind === "address") {
      // The acting person for a bank change or an account holder; else the record's supplier, person or account.
      const actor = dr.party && (f.relation === "changed_bank" || f.relation === "holds_account");
      const account = dr.doc.subject.account;
      source = actor
        ? addPerson(dr.party!)
        : (dr.subject ??
          (dr.item.person_id &&
            addPerson({
              id: dr.item.person_id,
              person_id: dr.item.person_id,
              label: dr.item.person_id,
              source: null,
            })) ??
          (account && account !== t.label
            ? (nodes.set(account, { id: account, type: "bank_account", label: account }), account)
            : null));
      target = t.kind === "address" ? `address:${t.label}` : t.label;
      nodes.set(target, { id: target, type: t.kind, label: t.label });
    } else if (dr.party) {
      source = addPerson(dr.party);
      if (t?.kind === "person") target = addPerson(resolvePerson({ name: t.label, person_id: t.id }));
      else if (t?.kind === "supplier") {
        const s = supplierNode(t.id, t.label);
        if (s) nodes.set(s.id, { id: s.id, type: "supplier", label: s.label });
        target = s?.id ?? null;
      } else target = dr.subject;
    }
    if (!source || !target) continue;
    const detail = [poOf(dr.doc), f.detail].filter(Boolean).join(" · ") || undefined;
    edges.push({
      source,
      target,
      relation: f.relation,
      evidence_id: dr.item.evidence_id,
      tx_id: dr.item.tx_id,
      ...(dr.item.zip_path ? { zip_path: dr.item.zip_path } : {}),
      ...(detail ? { detail } : {}),
      ...(dr.item.stance !== "neutral" ? { stance: dr.item.stance } : {}),
    });
  }
  // A payee account whose first payment was someone's payroll or expense refund belongs to that person.
  for (const dr of drafts.filter((d) => d.fact.field.endsWith(".first_payment"))) {
    const owner = ctx.entryOwners?.get(dr.fact.value);
    const account = dr.doc.subject.account;
    if (!owner || !account) continue;
    set(dr, "supports", `ledger ${owner.tx_id}`, `${owner.source} of employee ${owner.employee_no}`);
    dr.item.person_id = owner.person_id;
    nodes.set(account, { id: account, type: "bank_account", label: account });
    edges.push({
      source: addPerson({ id: owner.person_id, person_id: owner.person_id, label: owner.person_id, source: null }),
      target: account,
      relation: "holds_account",
      evidence_id: dr.item.evidence_id,
      tx_id: owner.tx_id,
      ...(dr.item.zip_path ? { zip_path: dr.item.zip_path } : {}),
      detail: `first paid via ${owner.tx_id} (${owner.source}, employee ${owner.employee_no})`,
      stance: "supports",
    });
  }
  for (const dr of drafts) {
    const loc = dr.doc.boxes ? locateQuote(dr.item.quote, dr.item.page, dr.doc.boxes) : null;
    if (!loc) continue;
    dr.item.bbox = loc.bbox;
    dr.item.page ??= loc.page;
  }
  return { evidence: drafts.map((d) => d.item), edges, nodes: [...nodes.values()] };
}

/** Short name of the record a fact came from, for compared_to.source. */
function docLabel(d: DocFacts): string {
  return d.ref.document_id ? `document ${d.ref.document_id}` : (d.ref.zip_path ?? d.ref.filename);
}
