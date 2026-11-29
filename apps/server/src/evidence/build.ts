/**
 * Facts → EvidenceItems + graph edges. Resolves names and suppliers across the bundle and against master data,
 * then a rule comparator sets the stance (CONTRACTS EvidenceItem; DETECTION-SCOPE §5). Pure: master data and
 * ledger facts come in as plain values (see master.ts for the Db side).
 */
import type { Dataset, EvidenceItem, GraphEdge, GraphNode } from "@audit-clue/contracts";
import { normDate, normPersonId } from "./facts.ts";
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

/** Independent switches for the 4 cross-document evidence invariants (omitted flags default to `true`). */
export type InvariantSwitches = {
  addressConflicts?: boolean;
  approvalAndContractOverrides?: boolean;
  claimVsReceipt?: boolean;
  payrollAuthAndBankChanges?: boolean;
};

export type BuildContext = {
  dataset: Dataset;
  directory: Directory;
  /** By invoice number (INV-…). */
  payments?: Map<string, InvoicePayment>;
  /** Optional toggles to enable/disable each cross-document invariant independently. */
  invariants?: InvariantSwitches;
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

const NON_INVERT_RIGHT =
  /^(?:inc|llc|l\.?l\.?c|ltd|limited|corp|corporation|co|company|gmbh|ag|sa|s\.?a|bv|nv|plc|lp|l\.?p|llp|l\.?l\.?p|pllc|pc|p\.?c|na|n\.?a|jr|sr|ii|iii|iv|phd|md|esq|cpa)\.?$/i;
const ENTITY_NAME_TOKEN =
  /\b(?:inc|llc|ltd|corp|co|company|group|holdings?|partners?|services?|supply|supplies|industries|manufacturing|logistics|solutions|consulting|enterprises?|systems?|technologies)\b/i;

/**
 * "Zara K. Pemwood" or "Pemwood, Zara K." → "zara pemwood": case and middle initials dropped,
 * comma-inverted register names flipped (while keeping corporate/generational suffixes like "Acme, Inc." intact).
 */
export const normName = (s: string) => {
  let raw = s.trim();
  const commaParts = raw.split(",");
  if (commaParts.length === 2) {
    const left = commaParts[0]!.trim();
    const right = commaParts[1]!.trim();
    const leftWords = left.split(/\s+/).filter(Boolean);
    const rightWords = right.split(/\s+/).filter(Boolean);
    if (
      leftWords.length >= 1 &&
      leftWords.length <= 2 &&
      rightWords.length >= 1 &&
      rightWords.length <= 3 &&
      !NON_INVERT_RIGHT.test(right) &&
      !ENTITY_NAME_TOKEN.test(left) &&
      !ENTITY_NAME_TOKEN.test(right)
    ) {
      raw = `${right} ${left}`;
    }
  }
  return raw
    .toLowerCase()
    .replace(/\b[a-z]\s*\.\s*/g, "")
    .replace(/[^a-z' -]/g, "")
    .replace(/\s+/g, " ")
    .replace(/(?<=\b[a-z]{2,})\s+[a-z](?=\s+[a-z]{2,}\b)/g, "")
    .trim();
};

const ADDR_ABBREV: Record<string, string> = {
  st: "street",
  str: "street",
  rd: "road",
  ave: "avenue",
  av: "avenue",
  blvd: "boulevard",
  ln: "lane",
  dr: "drive",
  ct: "court",
  pl: "place",
  pkwy: "parkway",
  ter: "terrace",
  terr: "terrace",
  cir: "circle",
  trl: "trail",
  hwy: "highway",
  sq: "square",
  apt: "apartment",
  ste: "suite",
  fl: "floor",
  bldg: "building",
  rm: "room",
};

/** "100 Sample St., Apt. 4B; Testville" → "100 sample street apartment 4b testville" for exact comparison. */
export const normAddr = (s: string) =>
  s
    .toLowerCase()
    .replace(/\bp\.?\s*o\.?\s+box\b/g, "pobox")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((tok) => ADDR_ABBREV[tok] ?? tok)
    .join(" ");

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

  const resolveSubjectPerson = (d: DocFacts): Resolved | null => {
    if (d.kind !== "payee_setup" && d.kind !== "account_holder") return null;
    const raw = d.subject.supplier_name;
    if (!raw || d.subject.supplier_id || supplierByName.has(normName(raw))) return null;
    const hit = resolvePerson({ name: raw, person_id: null });
    return hit.person_id ? hit : null;
  };

  // ---- facts → items ----
  type Draft = { item: EvidenceItem; fact: Fact; doc: DocFacts; party: Resolved | null; subject: string | null };
  const drafts: Draft[] = [];
  const nodes = new Map<string, GraphNode>();
  for (const d of bundle) {
    const subjPerson = resolveSubjectPerson(d);
    const subj =
      subjPerson ||
      d.kind === "disclosures" ||
      d.kind === "correspondence" ||
      d.kind === "personnel_file" ||
      d.kind === "claim_form" ||
      d.kind === "expense_receipt" ||
      d.kind === "bank_change_history"
        ? null
        : subjectNode(d);
    const docPersonId = subjPerson?.person_id ?? d.subject.person_id;
    const docTx = d.ref.tx_ids.length === 1 ? d.ref.tx_ids[0]! : null;
    for (const f of d.facts) {
      const party = f.party ? resolvePerson(f.party) : null;
      const item: EvidenceItem = {
        evidence_id: `ev-${hash([ctx.dataset, d.ref.document_id ?? d.ref.zip_path, f.field, f.value, f.quote, party?.id, f.detail].join("|"))}`,
        dataset: ctx.dataset,
        lead_id: d.ref.lead_id,
        person_id: party?.person_id ?? docPersonId,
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
  const accounts = drafts.filter((d) => d.fact.target?.kind === "bank_account");
  const acctId = (d: Draft) => d.fact.target?.id ?? d.fact.value;
  const isUnresolvedPlaceholder = (id: string) => /^supplier:(?:name\s+as\s+keyed|none\b|n\/a\b)/i.test(id);
  const acctToSubjects = new Map<string, Set<string>>();
  const subjectToAccts = new Map<string, Set<string>>();
  for (const a of accounts) {
    const id = acctId(a);
    if (id && a.subject && !isUnresolvedPlaceholder(a.subject)) {
      const setS = acctToSubjects.get(id) ?? new Set<string>();
      setS.add(a.subject);
      acctToSubjects.set(id, setS);
      const setA = subjectToAccts.get(a.subject) ?? new Set<string>();
      setA.add(id);
      subjectToAccts.set(a.subject, setA);
    }
  }

  // 2-hop corporate ownership map: non-staff holding/parent entity name -> owned trade supplier subjects.
  const holdingChildren = new Map<string, Set<string>>();
  const holdingOwnerDrafts = new Map<string, Draft[]>();
  const holdingNormOfSubject = (sid: string | null): string | null => {
    if (!sid || !sid.startsWith("supplier:")) return null;
    return normName(sid.slice("supplier:".length)) || null;
  };
  for (const dr of [...owners, ...officers]) {
    if (dr.party?.person_id || !dr.subject) continue;
    const rawName = (dr.party?.label ?? dr.fact.value).trim();
    if (!rawName || isUnresolvedPlaceholder(`supplier:${rawName}`)) continue;
    const hn = normName(rawName);
    if (!hn) continue;
    const kids = holdingChildren.get(hn) ?? new Set<string>();
    kids.add(dr.subject);
    holdingChildren.set(hn, kids);
    const list = holdingOwnerDrafts.get(hn);
    if (list) list.push(dr);
    else holdingOwnerDrafts.set(hn, [dr]);
  }
  const childSubjectsOf = (sid: string | null): string[] => {
    const hn = holdingNormOfSubject(sid);
    if (!hn) return [];
    const out = new Set<string>();
    const queue = [...(holdingChildren.get(hn) ?? [])];
    const seen = new Set<string>([hn]);
    while (queue.length) {
      const cur = queue.shift()!;
      out.add(cur);
      const nextHn = holdingNormOfSubject(cur);
      if (nextHn && !seen.has(nextHn)) {
        seen.add(nextHn);
        for (const k of holdingChildren.get(nextHn) ?? []) queue.push(k);
      }
    }
    return [...out];
  };
  const acctLinkedCanonicals = (sid: string | null): string[] => {
    if (!sid || !sid.startsWith("supplier:")) return [];
    const out = new Set<string>();
    for (const acct of subjectToAccts.get(sid) ?? []) {
      for (const peer of acctToSubjects.get(acct) ?? []) {
        if (/^(?:supplier|customer)-\d+$/i.test(peer)) out.add(peer);
      }
    }
    return [...out];
  };
  const resolvedChildrenOf = (sid: string | null): string[] => {
    const owned = childSubjectsOf(sid);
    const canonicalOwned = owned.filter((c) => /^(?:supplier|customer)-\d+$/i.test(c));
    if (canonicalOwned.length) return canonicalOwned;
    const viaAcct = acctLinkedCanonicals(sid);
    return viaAcct.length ? viaAcct : owned;
  };

  const declaredDirect = (pid: string, sid: string | null) =>
    interests.find(
      (i) =>
        i.party!.person_id === pid &&
        (!sid || supplierNode(i.fact.target?.id ?? null, i.fact.target?.label ?? null)?.id === sid),
    );
  const declared = (pid: string, sid: string | null, acct?: string | null) => {
    const direct = declaredDirect(pid, sid);
    if (direct) return direct;
    // 2-hop disclosure propagation: if sid is an unlisted holding entity owning (or sharing an account with) a
    // disclosed trade supplier, treat the holding entity as disclosed so disclosed multi-entity groups stay 0 FP.
    if (sid?.startsWith("supplier:")) {
      for (const childSid of childSubjectsOf(sid)) {
        const hit = declaredDirect(pid, childSid);
        if (hit) return hit;
      }
      for (const peerSid of acctLinkedCanonicals(sid)) {
        const hit = declaredDirect(pid, peerSid);
        if (hit) return hit;
      }
    } else if (sid) {
      // Reverse 2-hop: if pid disclosed the corporate parent holding entity directly, cover its owned subsidiary.
      for (const [hn, kids] of holdingChildren) {
        if (!kids.has(sid)) continue;
        const parentHit = interests.find(
          (i) => i.party!.person_id === pid && normName(i.fact.target?.label ?? i.fact.value) === hn,
        );
        if (parentHit) return parentHit;
      }
    }
    if (acct) {
      const linked = acctToSubjects.get(acct);
      if (linked) {
        for (const s of linked) {
          const hit = declaredDirect(pid, s);
          if (hit) return hit;
          for (const childSid of childSubjectsOf(s)) {
            const childHit = declaredDirect(pid, childSid);
            if (childHit) return childHit;
          }
        }
      }
    }
    return undefined;
  };

  const linkHoldingChildrenToPerson = (holdingSid: string | null, pid: string, sourceDoc: DocFacts, detail: string) => {
    const hn = holdingNormOfSubject(holdingSid);
    if (!hn) return;
    for (const ownerDr of holdingOwnerDrafts.get(hn) ?? []) {
      if (!ownerDr.subject || declared(pid, ownerDr.subject)) continue;
      if (ownerDr.item.stance === "neutral") {
        ownerDr.item.person_id = pid;
        set(ownerDr, "supports", docLabel(sourceDoc), detail);
      }
    }
  };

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
    else {
      set(dr, "supports", p.source ?? "company/staff-directory.csv", `employee ${who(p)}`);
      if (dr.subject?.startsWith("supplier:")) {
        const hName = nodes.get(dr.subject)?.label ?? dr.subject.slice("supplier:".length);
        linkHoldingChildrenToPerson(
          dr.subject,
          p.person_id,
          dr.doc,
          `employee ${who(p)} controls parent holding entity ${hName}`,
        );
      }
    }
  }

  // Co-resident / household members (e.g. spouse with different surname) listed in personnel_file.
  type HouseholdEntry = { pid: string; name: string; rel: string; addr: string; doc: DocFacts; dr: Draft };
  const householdByNormName = new Map<string, HouseholdEntry[]>();
  const householdAddrs: Array<{ pid: string; addr: string; doc: DocFacts }> = [];
  for (const dr of byField(".household_member")) {
    const pid = dr.item.person_id ?? dr.doc.subject.person_id;
    if (!pid) continue;
    const cleanName = dr.fact.value.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const nName = normName(cleanName);
    const parts = (dr.fact.detail ?? "").split(" | ");
    const rel = (parts[0] ?? "").trim();
    const addr = (parts[1] ?? "").trim();
    if (nName) {
      const list = householdByNormName.get(nName);
      const rec: HouseholdEntry = { pid, name: cleanName, rel, addr, doc: dr.doc, dr };
      if (list) list.push(rec);
      else householdByNormName.set(nName, [rec]);
    }
    if (addr) householdAddrs.push({ pid, addr, doc: dr.doc });
  }

  // Track household-owned subjects so account_holder / payee_setup records for a disclosed spouse vendor also stay clear.
  const subjectsByMemberNorm = new Map<string, Set<string>>();
  for (const dr of [...owners, ...officers]) {
    if (dr.party?.person_id || !dr.party?.label || !dr.subject) continue;
    const nn = normName(dr.party.label);
    if (!nn) continue;
    const s = subjectsByMemberNorm.get(nn) ?? new Set<string>();
    s.add(dr.subject);
    subjectsByMemberNorm.set(nn, s);
  }
  const declaredForMember = (pid: string, memberNorm: string, sid: string | null, acct?: string | null) => {
    const d0 = declared(pid, sid, acct);
    if (d0) return d0;
    for (const s of subjectsByMemberNorm.get(memberNorm) ?? []) {
      const d1 = declared(pid, s);
      if (d1) return d1;
    }
    return undefined;
  };

  const householdLinks: Array<{ pid: string; subject: string | null; doc: DocFacts; memberName: string; rel: string }> =
    [];
  const externalControlDrafts = [
    ...owners,
    ...officers,
    ...byField(".account_holder").filter((d) => d.party),
    ...byField(".payee_name").filter((d) => d.party),
  ];
  for (const dr of externalControlDrafts) {
    if (!dr.party || dr.party.person_id) continue;
    const nn = normName(dr.party.label);
    const matches = nn ? householdByNormName.get(nn) : undefined;
    if (!matches?.length) continue;
    const acct = dr.doc.subject.account;
    for (const m of matches) {
      const disclosure = declaredForMember(m.pid, nn, dr.subject, acct);
      if (disclosure) {
        set(
          dr,
          "neutral",
          docLabel(disclosure.doc),
          `interest declared: ${disclosure.fact.detail ?? disclosure.fact.value}`,
        );
        continue;
      }
      const empLabel = `${m.pid} ${personName.get(m.pid) ?? m.pid}`;
      const subjLabel = (dr.subject && nodes.get(dr.subject)?.label) ?? dr.subject ?? acct ?? dr.fact.value;
      dr.item.person_id = m.pid;
      set(dr, "supports", docLabel(m.doc), `household member (${m.rel || "co-resident"}) of employee ${empLabel}`);
      if (m.dr.item.stance === "neutral") {
        set(
          m.dr,
          "supports",
          docLabel(dr.doc),
          `owns or controls undisclosed counterparty ${subjLabel} (${dr.fact.value})`,
        );
      }
      householdLinks.push({ pid: m.pid, subject: dr.subject, doc: dr.doc, memberName: m.name, rel: m.rel });
      if (dr.subject?.startsWith("supplier:")) {
        const hName = nodes.get(dr.subject)?.label ?? dr.subject.slice("supplier:".length);
        linkHoldingChildrenToPerson(
          dr.subject,
          m.pid,
          dr.doc,
          `household member (${m.rel || "co-resident"}) of employee ${empLabel} controls parent holding entity ${hName}`,
        );
        for (const childSid of resolvedChildrenOf(dr.subject)) {
          if (!declared(m.pid, childSid)) {
            householdLinks.push({ pid: m.pid, subject: childSid, doc: dr.doc, memberName: m.name, rel: m.rel });
          }
        }
      }
    }
  }

  for (const dr of interests) set(dr, "refutes", "declared interest", dr.fact.detail ?? dr.fact.value);

  for (const dr of byField(".none")) {
    const pid = dr.party?.person_id;
    const link = [...owners, ...officers].find(
      (o) => (o.party?.person_id === pid || o.item.person_id === pid) && o.item.stance === "supports",
    );
    const hhLink = householdLinks.find((l) => l.pid === pid);
    if (pid && link) {
      const empName = `${pid} ${personName.get(pid) ?? pid}`;
      set(
        dr,
        "supports",
        docLabel(link.doc),
        `${link.party?.person_id ? who(link.party) : empName} is ${link.fact.field.endsWith("owner") ? "a member" : "an officer"} of ${nodes.get(link.subject ?? "")?.label ?? link.subject}`,
      );
    } else if (pid && hhLink)
      set(
        dr,
        "supports",
        docLabel(hhLink.doc),
        `no interest declared despite household member ${hhLink.memberName} controlling ${(hhLink.subject && nodes.get(hhLink.subject)?.label) ?? hhLink.subject ?? "counterparty"}`,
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
    if (acc?.party?.person_id) dr.item.person_id ??= acc.party.person_id;
    set(
      dr,
      "supports",
      acc ? `${docLabel(dr.doc)} accepted by` : "stores log",
      acc?.party ? who(acc.party) : "no independent receipt",
    );
    if (acc && acc.item.stance === "neutral") {
      set(acc, "supports", "stores log", "accepted goods receipt with no stores log entry");
    }
  }
  for (const dr of byField(".onboarded_by").filter((d) => d.party?.person_id)) {
    const own = owners.find(
      (o) => o.party?.person_id === dr.party!.person_id && o.subject === dr.subject && o.item.stance === "supports",
    );
    if (own) set(dr, "supports", `${docLabel(own.doc)} member`, who(own.party!));
  }

  // Shared bank account: the same ACCT linked to two distinct, resolved parties (two suppliers, supplier + employee).
  const sharedAcctLinks: Array<{ pid: string; subject: string; doc: DocFacts; acct: string }> = [];
  const sharesDeclaredCorporateGroup = (a: string, b: string, acct: string): boolean => {
    const related =
      childSubjectsOf(a).includes(b) ||
      childSubjectsOf(b).includes(a) ||
      [...holdingChildren.values()].some((kids) => kids.has(a) && kids.has(b));
    if (!related) return false;
    return interests.some(
      (i) => i.party?.person_id && (declared(i.party.person_id, a, acct) || declared(i.party.person_id, b, acct)),
    );
  };
  for (const dr of accounts) {
    const holder = dr.subject ?? dr.item.person_id;
    const acct = acctId(dr);
    if (!holder || !acct || isUnresolvedPlaceholder(holder)) continue;
    const holderNorm = dr.item.person_id ? normName(personName.get(dr.item.person_id) ?? "") : "";
    const isPeerMatch = (o: Draft) => {
      if (acctId(o) !== acct) return false;
      const otherHolder = o.subject ?? o.item.person_id;
      if (!otherHolder || otherHolder === holder || isUnresolvedPlaceholder(otherHolder)) return false;
      if (
        holderNorm &&
        otherHolder.startsWith("supplier:") &&
        normName(otherHolder.slice("supplier:".length)) === holderNorm
      ) {
        return false;
      }
      const otherNorm = o.item.person_id ? normName(personName.get(o.item.person_id) ?? "") : "";
      if (otherNorm && holder.startsWith("supplier:") && normName(holder.slice("supplier:".length)) === otherNorm) {
        return false;
      }
      // Respect declared outside interests between an employee and a supplier (including 2-hop parent/subsidiary groups).
      if (!dr.subject && dr.item.person_id && o.subject && declared(dr.item.person_id, o.subject, acct)) return false;
      if (dr.subject && !o.subject && o.item.person_id && declared(o.item.person_id, dr.subject, acct)) return false;
      if (dr.subject && o.subject && sharesDeclaredCorporateGroup(dr.subject, o.subject, acct)) return false;
      return true;
    };
    const matchingPeers = accounts.filter(isPeerMatch);
    // Prefer a canonical supplier/customer ID match first, else any matched holding/employee account.
    const other = matchingPeers.find((o) => /^(?:supplier|customer)-\d+$/i.test(o.subject ?? "")) ?? matchingPeers[0];
    if (other) {
      const otherKids = other.subject?.startsWith("supplier:") ? resolvedChildrenOf(other.subject) : [];
      const hName = other.subject?.startsWith("supplier:")
        ? (nodes.get(other.subject)?.label ?? other.subject.slice("supplier:".length))
        : null;
      const otherDisplay =
        otherKids.length && hName ? `${otherKids.join(", ")} (via ${hName})` : (other.subject ?? other.item.person_id);
      set(dr, "supports", docLabel(other.doc), `${acct} also used by ${otherDisplay}`);
      if (!dr.subject && dr.item.person_id && other.subject) {
        const pid = dr.item.person_id;
        const empLabel = `${pid} ${personName.get(pid) ?? pid}`;
        sharedAcctLinks.push({ pid, subject: other.subject, doc: dr.doc, acct });
        for (const childSid of otherKids) {
          if (!declared(pid, childSid, acct)) {
            sharedAcctLinks.push({ pid, subject: childSid, doc: dr.doc, acct });
          }
        }
        if (other.subject.startsWith("supplier:") && hName) {
          linkHoldingChildrenToPerson(
            other.subject,
            pid,
            dr.doc,
            `employee ${empLabel} shares ${acct} with parent holding entity ${hName}`,
          );
        }
        // Also propagate if other matching peers on the same account are undisclosed holding entities owning subsidiaries.
        for (const extra of matchingPeers) {
          if (extra === other || !extra.subject?.startsWith("supplier:")) continue;
          if (declared(pid, extra.subject, acct)) continue;
          const extraName = nodes.get(extra.subject)?.label ?? extra.subject.slice("supplier:".length);
          for (const childSid of resolvedChildrenOf(extra.subject)) {
            if (!declared(pid, childSid, acct)) {
              sharedAcctLinks.push({ pid, subject: childSid, doc: dr.doc, acct });
            }
          }
          linkHoldingChildrenToPerson(
            extra.subject,
            pid,
            dr.doc,
            `employee ${empLabel} shares ${acct} with parent holding entity ${extraName}`,
          );
        }
      }
    }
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

  const invSw = ctx.invariants ?? {};

  // ---- Invariant 1: Address consistency (payee/bank setup vs. employee home & corporate registry) ----
  const sharedAddrLinks: Array<{ pid: string; subject: string; doc: DocFacts }> = [];
  if (invSw.addressConflicts !== false) {
    const personHomeAddrs = drafts.filter(
      (d) =>
        d.fact.target?.kind === "address" &&
        !d.subject &&
        d.item.person_id &&
        (d.item.field === "personnel.home_address" ||
          d.item.field === "account_holder.holder_address" ||
          d.item.field === "payee_setup.keyed_address"),
    );
    const regAddrs = drafts.filter(
      (d) =>
        d.fact.target?.kind === "address" &&
        d.subject &&
        (d.item.field === "registry.address" || d.item.field === "supplier.address"),
    );
    const payeeAddrs = drafts.filter(
      (d) =>
        d.fact.target?.kind === "address" &&
        d.subject &&
        (d.item.field === "payee_setup.keyed_address" || d.item.field === "account_holder.holder_address"),
    );
    for (const dr of payeeAddrs) {
      const keyed = normAddr(dr.fact.value);
      if (!keyed) continue;
      const empMatch = personHomeAddrs.find((p) => normAddr(p.fact.value) === keyed);
      const hhAddrMatch = !empMatch ? householdAddrs.find((h) => normAddr(h.addr) === keyed) : undefined;
      const matchedPid = empMatch?.item.person_id ?? hhAddrMatch?.pid ?? null;
      const matchedDoc = empMatch?.doc ?? hhAddrMatch?.doc ?? null;
      if (matchedPid && matchedDoc) {
        if (declared(matchedPid, dr.subject, dr.doc.subject.account)) continue;
        const empLabel = `${matchedPid} ${personName.get(matchedPid) ?? matchedPid}`;
        dr.item.person_id = matchedPid;
        set(dr, "supports", docLabel(matchedDoc), `matches home address of employee ${empLabel}`);
        if (dr.subject) {
          sharedAddrLinks.push({ pid: matchedPid, subject: dr.subject, doc: dr.doc });
          if (dr.subject.startsWith("supplier:")) {
            const hName = nodes.get(dr.subject)?.label ?? dr.subject.slice("supplier:".length);
            for (const childSid of resolvedChildrenOf(dr.subject)) {
              if (!declared(matchedPid, childSid, dr.doc.subject.account)) {
                sharedAddrLinks.push({ pid: matchedPid, subject: childSid, doc: dr.doc });
              }
            }
            linkHoldingChildrenToPerson(
              dr.subject,
              matchedPid,
              matchedDoc,
              `employee ${empLabel} shares home address with parent holding entity ${hName}`,
            );
          }
        }
        continue;
      }
      const regMatch = regAddrs.find((r) => r.subject === dr.subject);
      if (regMatch && normAddr(regMatch.fact.value) !== keyed) {
        const setupSrc = dr.doc.facts.find((f) => f.field === "payee_setup.setup_source")?.value.toLowerCase();
        if (dr.item.field === "account_holder.holder_address" || (setupSrc && setupSrc !== "supplier master")) {
          set(
            dr,
            "supports",
            docLabel(regMatch.doc),
            `keyed/bank address differs from registered address (${regMatch.fact.value})`,
          );
        }
      }
    }
    // Registered/supplier address matching an employee's or household member's undeclared home address.
    for (const dr of regAddrs) {
      const addr = normAddr(dr.fact.value);
      if (!addr || !dr.subject) continue;
      const empMatch = personHomeAddrs.find((p) => normAddr(p.fact.value) === addr);
      const hhAddrMatch = !empMatch ? householdAddrs.find((h) => normAddr(h.addr) === addr) : undefined;
      const matchedPid = empMatch?.item.person_id ?? hhAddrMatch?.pid ?? null;
      const matchedDoc = empMatch?.doc ?? hhAddrMatch?.doc ?? null;
      if (matchedPid && matchedDoc && !declared(matchedPid, dr.subject)) {
        const empLabel = `${matchedPid} ${personName.get(matchedPid) ?? matchedPid}`;
        dr.item.person_id = matchedPid;
        set(dr, "supports", docLabel(matchedDoc), `matches home address of employee ${empLabel}`);
        sharedAddrLinks.push({ pid: matchedPid, subject: dr.subject, doc: dr.doc });
        if (dr.subject.startsWith("supplier:")) {
          const hName = nodes.get(dr.subject)?.label ?? dr.subject.slice("supplier:".length);
          for (const childSid of resolvedChildrenOf(dr.subject)) {
            if (!declared(matchedPid, childSid)) {
              sharedAddrLinks.push({ pid: matchedPid, subject: childSid, doc: dr.doc });
            }
          }
          linkHoldingChildrenToPerson(
            dr.subject,
            matchedPid,
            matchedDoc,
            `employee ${empLabel} shares home address with parent holding entity ${hName}`,
          );
        }
      }
    }
  }

  // Personal contact consistency: supplier/registry/payee phone or email matching a unique employee's personal contact.
  const sharedContactLinks: Array<{ pid: string; subject: string; doc: DocFacts; kind: "phone" | "email" }> = [];
  if (invSw.addressConflicts !== false) {
    const normPhone = (v: string): string | null => {
      // Strip trailing phone extensions (e.g. "ext. 402", "x101") so switchboard extensions collapse to one main number.
      const base = v.replace(/(?:\s*(?:ext\.?|extension|x|#)\s*\d+)\s*$/i, "");
      const d = base.replace(/\D+/g, "");
      return d.length >= 7 ? d : null;
    };
    const phoneKey = (d: string) => (d.length > 10 ? d.slice(-10) : d);
    const normEmail = (v: string): string | null => {
      const s = v.trim().toLowerCase();
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
    };
    const GENERIC_ROLE_EMAIL =
      /^(?:info|contact|support|sales|admin|accounts|ap|ar|billing|finance|procurement|purchasing|hr|payroll|office|helpdesk|noreply|no-reply|desk|team|general|reception|enquiries|inquiries)@/i;

    const empPhones = new Map<string, { pids: Set<string>; drafts: Draft[] }>();
    const empEmails = new Map<string, { pids: Set<string>; drafts: Draft[] }>();
    for (const d of drafts) {
      if (d.subject || !d.item.person_id) continue;
      if (d.item.field === "personnel.phone" || d.item.field === "account_holder.phone") {
        const digits = normPhone(d.fact.value);
        if (!digits) continue;
        const k = phoneKey(digits);
        const rec = empPhones.get(k) ?? { pids: new Set<string>(), drafts: [] };
        rec.pids.add(d.item.person_id);
        rec.drafts.push(d);
        empPhones.set(k, rec);
      } else if (d.item.field === "personnel.email" || d.item.field === "account_holder.email") {
        const em = normEmail(d.fact.value);
        if (!em || GENERIC_ROLE_EMAIL.test(em)) continue;
        const rec = empEmails.get(em) ?? { pids: new Set<string>(), drafts: [] };
        rec.pids.add(d.item.person_id);
        rec.drafts.push(d);
        empEmails.set(em, rec);
      }
    }

    for (const dr of drafts) {
      const subjKey = dr.subject ?? (!dr.item.person_id ? dr.doc.subject.account : undefined);
      if (!subjKey) continue;
      const isPhone = dr.item.field.endsWith(".phone");
      const isEmail = dr.item.field.endsWith(".email");
      if (!isPhone && !isEmail) continue;
      let hit: { pids: Set<string>; drafts: Draft[] } | undefined;
      if (isPhone) {
        const digits = normPhone(dr.fact.value);
        if (!digits) continue;
        hit = empPhones.get(phoneKey(digits));
      } else {
        const em = normEmail(dr.fact.value);
        if (!em || GENERIC_ROLE_EMAIL.test(em)) continue;
        hit = empEmails.get(em);
      }
      // Require unique employee mapping so shared company switchboards or department desks never false-fire.
      if (!hit || hit.pids.size !== 1) continue;
      const pid = [...hit.pids][0]!;
      const empMatch = hit.drafts.find((m) => m.item.document_id !== dr.item.document_id);
      if (!empMatch) continue;
      if (declared(pid, dr.subject, dr.doc.subject.account)) continue;
      const kind: "phone" | "email" = isPhone ? "phone" : "email";
      const empLabel = `${pid} ${personName.get(pid) ?? pid}`;
      const subjLabel = nodes.get(subjKey)?.label ?? subjKey;
      dr.item.person_id = pid;
      set(dr, "supports", docLabel(empMatch.doc), `matches personal ${kind} of employee ${empLabel}`);
      if (empMatch.item.stance === "neutral") {
        set(
          empMatch,
          "supports",
          docLabel(dr.doc),
          `shares personal ${kind} with undisclosed counterparty ${subjLabel}`,
        );
      }
      if (dr.subject) {
        sharedContactLinks.push({ pid, subject: dr.subject, doc: dr.doc, kind });
        if (dr.subject.startsWith("supplier:")) {
          const hName = nodes.get(dr.subject)?.label ?? dr.subject.slice("supplier:".length);
          for (const childSid of resolvedChildrenOf(dr.subject)) {
            if (!declared(pid, childSid, dr.doc.subject.account)) {
              sharedContactLinks.push({ pid, subject: childSid, doc: dr.doc, kind });
            }
          }
          linkHoldingChildrenToPerson(
            dr.subject,
            pid,
            empMatch.doc,
            `employee ${empLabel} shares personal ${kind} with parent holding entity ${hName}`,
          );
        }
      }
    }
  }

  // Secondary cross-links: self-onboarding, missing disclosure, or self-entered payee setup on hidden employee↔counterparty links.
  for (const dr of byField(".onboarded_by").filter((d) => d.party?.person_id && d.item.stance === "neutral")) {
    const pid = dr.party!.person_id!;
    const subj = dr.fact.target?.id ?? dr.subject;
    if (!subj || declared(pid, subj)) continue;
    const own = owners.find(
      (o) =>
        (o.party?.person_id === pid || o.item.person_id === pid) && o.subject === subj && o.item.stance === "supports",
    );
    const hhLink = householdLinks.find((l) => l.pid === pid && (!l.subject || l.subject === subj));
    const bankLink = sharedAcctLinks.find((l) => l.pid === pid && l.subject === subj);
    const addrLink = sharedAddrLinks.find((l) => l.pid === pid && l.subject === subj);
    const contactLink = sharedContactLinks.find((l) => l.pid === pid && l.subject === subj);
    if (own)
      set(
        dr,
        "supports",
        `${docLabel(own.doc)} member`,
        own.party?.person_id ? who(own.party) : `${pid} ${personName.get(pid) ?? pid}`,
      );
    else if (hhLink)
      set(
        dr,
        "supports",
        docLabel(hhLink.doc),
        `onboarded counterparty controlled by household member ${hhLink.memberName}`,
      );
    else if (bankLink) set(dr, "supports", docLabel(bankLink.doc), `onboarded counterparty sharing ${bankLink.acct}`);
    else if (addrLink) set(dr, "supports", docLabel(addrLink.doc), `onboarded counterparty at employee home address`);
    else if (contactLink)
      set(
        dr,
        "supports",
        docLabel(contactLink.doc),
        `onboarded counterparty sharing employee personal ${contactLink.kind}`,
      );
  }
  for (const dr of byField(".none").filter((d) => d.party?.person_id && d.item.stance === "neutral")) {
    const pid = dr.party!.person_id!;
    const ownLink = [...owners, ...officers].find(
      (o) => (o.party?.person_id === pid || o.item.person_id === pid) && o.item.stance === "supports",
    );
    const bankLink = sharedAcctLinks.find((l) => l.pid === pid);
    const addrLink = sharedAddrLinks.find((l) => l.pid === pid);
    const contactLink = sharedContactLinks.find((l) => l.pid === pid);
    if (ownLink)
      set(
        dr,
        "supports",
        docLabel(ownLink.doc),
        `no interest declared despite controlling ${nodes.get(ownLink.subject ?? "")?.label ?? ownLink.subject}`,
      );
    else if (bankLink)
      set(
        dr,
        "supports",
        docLabel(bankLink.doc),
        `no interest declared despite sharing ${bankLink.acct} with ${nodes.get(bankLink.subject)?.label ?? bankLink.subject}`,
      );
    else if (addrLink)
      set(
        dr,
        "supports",
        docLabel(addrLink.doc),
        `no interest declared despite home address match with ${nodes.get(addrLink.subject)?.label ?? addrLink.subject}`,
      );
    else if (contactLink)
      set(
        dr,
        "supports",
        docLabel(contactLink.doc),
        `no interest declared despite personal ${contactLink.kind} match with ${nodes.get(contactLink.subject)?.label ?? contactLink.subject}`,
      );
  }
  for (const dr of byField("payee_setup.entered_by").filter((d) => d.party?.person_id && d.item.stance === "neutral")) {
    const pid = dr.party!.person_id!;
    const selfConflict = drafts.find(
      (o) => o !== dr && o.doc === dr.doc && o.item.stance === "supports" && o.item.person_id === pid,
    );
    if (selfConflict) {
      set(dr, "supports", docLabel(dr.doc), `entered payee setup tied to own account or address (${who(dr.party!)})`);
      continue;
    }
    const addrConflict = drafts.find(
      (o) =>
        o !== dr &&
        o.doc === dr.doc &&
        o.item.stance === "supports" &&
        o.item.field === "payee_setup.keyed_address" &&
        /differs from registered address/i.test(o.item.compared_to?.value ?? ""),
    );
    if (addrConflict) {
      set(
        dr,
        "supports",
        addrConflict.item.compared_to?.source ?? docLabel(dr.doc),
        `entered payee setup with address contradicting registered address (${who(dr.party!)})`,
      );
    }
  }

  // ---- Invariant 2: Workflow & control override integrity (forged approvals, bank changes, expired release_hold) ----
  if (invSw.approvalAndContractOverrides !== false) {
    for (const dr of byField(".forged_approval")) {
      const asPidRaw = dr.fact.value.match(/approved as (p\s*-\s*\d{5})/i)?.[1] ?? null;
      const asPid = asPidRaw ? normPersonId(asPidRaw) : null;
      const actor = dr.party;
      if (actor && asPid && actor.person_id !== asPid) {
        set(
          dr,
          "supports",
          "workflow approval invariant",
          `${who(actor)} entered approval under ${asPid} without authorization`,
        );
      }
    }

    for (const dr of byField(".approval_override")) {
      const asPidRaw = dr.fact.value.match(/recorded approval as (p\s*-\s*\d{5})/i)?.[1] ?? null;
      const asPid = asPidRaw ? normPersonId(asPidRaw) : null;
      const actor = dr.party;
      if (actor && asPid && actor.person_id !== asPid && dr.item.stance === "neutral") {
        set(
          dr,
          "supports",
          "workflow approval invariant",
          `${who(actor)} recorded approval under ${asPid} without authorization`,
        );
      }
    }

    for (const dr of byField(".control_override")) {
      if (dr.party && dr.item.stance === "neutral") {
        set(dr, "supports", "workflow control invariant", `${who(dr.party)} overrode control (${dr.fact.value})`);
      }
    }

    // Self-approval recorded via explicit approval override on a journal voucher (e.g. year-end window dressing).
    const overrideRoutes = byField(".approval_route").filter((d) => /override/i.test(d.fact.value));
    for (const dr of byField(".self_approval")) {
      const matchingOverride = overrideRoutes.find(
        (r) =>
          (dr.item.tx_id && r.item.tx_id === dr.item.tx_id) ||
          r.doc.ref.tx_ids.some((t) => dr.doc.ref.tx_ids.includes(t)),
      );
      if (matchingOverride && dr.party) {
        set(
          dr,
          "supports",
          docLabel(matchingOverride.doc),
          `${who(dr.party)} self-approved journal entry via approval override`,
        );
      }
    }

    const vendorBankChanges = byField("vendor_change_history.bank_change");
    const dupOverrides = byField(".dup_override");
    for (const dr of byField("change_history.bank_change")) {
      const acct = dr.fact.value;
      const notice = vendorBankChanges.find((v) => v.fact.value === acct);
      const sameDocDup = dupOverrides.find(
        (d) => d.subject === dr.subject || (dr.item.tx_id && d.item.tx_id === dr.item.tx_id),
      );
      // The holder must come from another record: the change itself names its author, not the account's owner.
      const sharedHolder = accounts.find(
        (a) =>
          a !== dr &&
          !/\.bank_change$/.test(a.item.field) &&
          acctId(a) === acct &&
          !a.subject &&
          a.item.person_id &&
          a.item.person_id === dr.party?.person_id,
      );
      const sharedAddrOnAcct = drafts.find(
        (a) =>
          a.doc.subject.account === acct &&
          a.item.stance === "supports" &&
          a.item.person_id &&
          a.item.person_id === dr.party?.person_id &&
          /\.(keyed_address|holder_address)$/.test(a.item.field),
      );
      const tiedDoc = sharedHolder?.doc ?? sharedAddrOnAcct?.doc;
      if (tiedDoc) {
        set(dr, "supports", docLabel(tiedDoc), `redirected bank account to ${acct} tied to ${who(dr.party!)}`);
      } else if (notice || sameDocDup) {
        const refDoc = notice ? docLabel(notice.doc) : docLabel(sameDocDup!.doc);
        set(
          dr,
          "supports",
          refDoc,
          `bank details changed to ${acct}${sameDocDup ? " alongside duplicate-check override" : " (unverified bank notice)"}`,
        );
      }
    }

    const advanceContracts = byField("contract.term").filter((c) => /advance_billing/i.test(c.fact.value));
    const noContracts = byField("contract.none");
    const customerOf = (d: DocFacts) => `${d.title}\n${d.text}`.match(/\bcustomer-\d{6}\b/)?.[0] ?? null;
    const sameTxOrSingleBundle = (dr: Draft, c: Draft) => {
      if (dr.item.tx_id && c.item.tx_id) return dr.item.tx_id === c.item.tx_id;
      if (dr.doc.ref.tx_ids.length && c.doc.ref.tx_ids.length) {
        return dr.doc.ref.tx_ids.some((t) => c.doc.ref.tx_ids.includes(t));
      }
      return true;
    };
    for (const dr of byField(".release_hold")) {
      const releaseDate = dr.fact.detail?.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1] ?? null;
      if (!releaseDate) continue;
      const customer = customerOf(dr.doc);
      const related = (c: Draft) => sameTxOrSingleBundle(dr, c) && (!customer || customerOf(c.doc) === customer);
      const scopedContracts = advanceContracts.filter(related);
      const scopedNoContracts = noContracts.filter(related);
      const covering = scopedContracts.find((c) => {
        const m = c.fact.value.match(/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})/);
        return m ? m[1]! <= releaseDate && releaseDate <= m[2]! : false;
      });
      if (covering) {
        set(
          dr,
          "refutes",
          docLabel(covering.doc),
          `covered by active advance_billing contract (${covering.fact.detail})`,
        );
        continue;
      }
      const expired = scopedContracts.find((c) => {
        const m = c.fact.value.match(/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})/);
        return m ? releaseDate > m[2]! : false;
      });
      if (expired) {
        set(
          dr,
          "supports",
          docLabel(expired.doc),
          `released after advance_billing contract expired (${expired.fact.detail})`,
        );
      } else if (scopedNoContracts.length) {
        set(
          dr,
          "supports",
          docLabel(scopedNoContracts[0]!.doc),
          "billing hold released with no advance_billing contract on file",
        );
      }
    }

    // Collusion in uncovered billing-hold releases: an employee messaging the clerk who released an uncovered
    // hold on the same entry to instruct lifting the hold or booking ahead of period close / shipment.
    const HOLD_RELEASE_DIRECTIVE =
      /\b(?:release|lift|remove|override|clear)\b[^.\n]{0,40}\b(?:billing\s+)?hold\b|\b(?:bill|book|invoice|post|record)\b[^.\n]{0,50}\b(?:before|prior to)\b[^.\n]{0,30}\b(?:year[- ]?end|period[- ]?end|close|cutoff|ship)/i;
    const messages = byField(".message");
    for (const dr of byField(".release_hold")) {
      if (dr.item.stance !== "supports") continue;
      const actorId = dr.party?.person_id;
      if (!actorId) continue;
      for (const msg of messages) {
        if (!sameTxOrSingleBundle(dr, msg)) continue;
        const senderId = msg.party?.person_id;
        if (!senderId || senderId === actorId) continue;
        const target = msg.fact.target;
        const recipientId =
          target?.kind === "person"
            ? (target.id ?? resolvePerson({ name: target.label, person_id: null }).person_id)
            : null;
        if (recipientId !== actorId) continue;
        const text = `${msg.fact.value} ${msg.fact.quote}`;
        if (!HOLD_RELEASE_DIRECTIVE.test(text)) continue;
        set(msg, "supports", docLabel(dr.doc), `directed uncovered billing hold release executed by ${who(dr.party!)}`);
      }
    }

    // Stock-count self-verification & unverified write-off corroboration (exact analogue of stores_log / accepted_by).
    const noIndepCounts = byField(".no_independent_count");
    for (const dr of noIndepCounts) {
      set(dr, "supports", "independent count invariant", `no independent stock-count verification (${dr.fact.value})`);
    }
    for (const dr of byField(".counted_by").filter((d) => d.party)) {
      const sameDocCheck = drafts.find(
        (o) =>
          o.doc === dr.doc &&
          (o.item.field.endsWith(".verified_by") || o.item.field.endsWith(".approved_by")) &&
          o.party &&
          o.party.id === dr.party!.id,
      );
      if (sameDocCheck) {
        set(
          dr,
          "supports",
          docLabel(dr.doc),
          `${who(dr.party!)} both counted and ${sameDocCheck.item.field.endsWith(".verified_by") ? "verified" : "approved"} own stock write-off`,
        );
        continue;
      }
      const missingWitness = noIndepCounts.find((n) => n.doc === dr.doc || sameTxOrSingleBundle(dr, n));
      const bundleBypass = drafts.find(
        (b) =>
          b !== dr &&
          b.item.stance === "supports" &&
          sameTxOrSingleBundle(dr, b) &&
          /\.(forged_approval|approval_override|self_approval|control_override|self_handling)$/.test(b.item.field),
      );
      if (missingWitness && bundleBypass) {
        set(
          dr,
          "supports",
          docLabel(bundleBypass.doc),
          `signed unverified stock count without independent verification alongside control bypass`,
        );
      }
    }

    // Collusive control-bypass directive in correspondence (strictly attributes to sender, never recipient,
    // and only when the same bundle already carries a confirmed control bypass or unverified count).
    const BYPASS_DIRECTIVE =
      /\b(?:skip|waive|bypass|override|ignore|omit)\b[^.\n]{0,45}\b(?:count|recount|verification|witness|check|approval|review|log|match|audit|policy|quote|tender|threshold)\b|\b(?:write\s*off|book|post|record|capitali[sz]e|reclassif\w*|release|reverse)\b[^.\n]{0,50}\b(?:without|skipping|no\s+need\s+for)\b[^.\n]{0,35}\b(?:count|verification|witness|check|approval|receipt|review|audit|second)\b|\b(?:split|share)\b[^.\n]{0,30}\b(?:proceeds|cash|cut|margin|kickback|rebate)\b/i;
    const confirmedBypasses = drafts.filter(
      (b) =>
        b.item.stance === "supports" &&
        /\.(forged_approval|approval_override|self_approval|control_override|dup_override|no_independent_count|stores_log|self_handling)$/.test(
          b.item.field,
        ),
    );
    const SIDE_LETTER_DIRECTIVE =
      /\b(?:side\s+letter|(?:issue|raise|send|post)\s+(?:a\s+)?credit\s+(?:note|memo)\s+(?:in\s+(?:jan(?:uary)?|q1|next\s+year)|after\s+(?:year[- ]end|close))|(?:book|invoice|recogni[sz]e)\b[^.\n]{0,55}\b(?:before\s+(?:year[- ]end|dec(?:ember)?\s*31|close)|hit\s+(?:the\s+)?(?:q4|year[- ]end|revenue|sales)\s+(?:target|quota|number))[^.\n]{0,80}\b(?:credit|reverse|return|cancel)\b|(?:cancel|reverse|return|credit)\b[^.\n]{0,50}\b(?:in\s+(?:jan(?:uary)?|q1|next\s+year)|after\s+(?:year[- ]end|close))\b[^.\n]{0,80}\b(?:target|quota|quarter|year[- ]end|revenue|no\s+obligation|no\s+penalty|free\s+to\s+return|full\s+credit)|keep\s+(?:this|it)\s+off\s+the\s+(?:contract|books|record)|off[- ]the[- ]books|do\s+not\s+(?:mention|put\s+this\s+in)\s+(?:the\s+)?(?:contract|order|system))\b/i;
    for (const msg of messages) {
      if (msg.item.stance !== "neutral" || !msg.party?.person_id) continue;
      const text = `${msg.fact.value} ${msg.fact.quote}`;
      if (SIDE_LETTER_DIRECTIVE.test(text)) {
        set(msg, "supports", docLabel(msg.doc), `directed off-contract side-letter / post-close revenue reversal`);
        continue;
      }
      if (!BYPASS_DIRECTIVE.test(text)) continue;
      const bypass = confirmedBypasses.find((b) => sameTxOrSingleBundle(b, msg));
      if (bypass) {
        set(
          msg,
          "supports",
          docLabel(bypass.doc),
          `directed or coordinated control bypass (${bypass.item.field.split(".").pop()})`,
        );
      }
    }
  }

  // ---- Invariant 3: Expense claim form line amounts vs. merchant receipts (incl. cross-claim duplicate receipts) ----
  if (invSw.claimVsReceipt !== false) {
    const claimDocs = bundle.filter((d) => d.kind === "claim_form");
    const receiptDocs = bundle.filter((d) => d.kind === "expense_receipt");
    const receiptLineNo = (filename: string) => {
      const m = filename.match(/\.(\d+)\.[^.]+$/);
      return m ? Number(m[1]) : null;
    };
    type ClaimLineRecord = {
      claimDoc: DocFacts;
      claimNo: string;
      claimantId: string | null;
      lineDr: Draft;
      merchant: string;
      date: string | null;
      amt: string;
      rcptNo: string | null;
      receiptAmt: number | null;
    };
    type ClaimSummary = {
      claimDoc: DocFacts;
      claimantId: string | null;
      lineCount: number;
      overclaimedCount: number;
      matchedCount: number;
      duplicateCount: number;
    };
    const allClaimLines: ClaimLineRecord[] = [];
    const claimSummaries = new Map<DocFacts, ClaimSummary>();

    for (const claimDoc of claimDocs) {
      const rawLines = drafts.filter((d) => d.doc === claimDoc && d.item.field === "claim_form.line");
      const lineDrafts = rawLines.length
        ? rawLines
        : drafts.filter(
            (d) =>
              d.doc === claimDoc && (d.item.field === "claim_form.claimed" || d.item.field === "claim_form.amount"),
          );
      if (!lineDrafts.length) continue;
      const claimantId =
        drafts.find((d) => d.doc === claimDoc && d.item.field === "claim_form.claimant")?.party?.person_id ??
        claimDoc.subject.person_id;
      const claimNo =
        claimDoc.facts.find((f) => f.field === "claim_form.claim_no")?.value ??
        claimDoc.ref.document_id ??
        claimDoc.ref.filename;
      const matchingReceipts = receiptDocs.filter(
        (r) => claimDocs.length === 1 || r.ref.tx_ids.some((tx) => claimDoc.ref.tx_ids.includes(tx)),
      );
      const usedReceipts = new Set<DocFacts>();
      let overclaimedCount = 0;
      let matchedCount = 0;

      for (const lineDr of lineDrafts) {
        const parts = (lineDr.fact.detail ?? "").split(" | ");
        const lineNum = Number(parts[0]?.match(/line\s+(\d+)/i)?.[1] ?? "0");
        const lineMerchant = normName(parts[1] ?? "");
        const lineDate = normDate(parts[2] ?? "");
        const noteRcpt =
          parts
            .slice(3)
            .join(" ")
            .match(/\b(?:RCPT|RCT|REC|VCH|INV|R)[-\s#]?[A-Z0-9]*\d[A-Z0-9-]*\b/i)?.[0] ?? null;

        let rcptDoc = matchingReceipts.find(
          (r) => !usedReceipts.has(r) && lineNum > 0 && receiptLineNo(r.ref.filename) === lineNum,
        );
        if (!rcptDoc && lineMerchant) {
          rcptDoc = matchingReceipts.find((r) => {
            if (usedReceipts.has(r)) return false;
            const rm = r.facts.find((f) => f.field === "expense_receipt.merchant")?.value ?? "";
            return rm && normName(rm) === lineMerchant;
          });
        }
        if (
          !rcptDoc &&
          lineDrafts.length === 1 &&
          matchingReceipts.length === 1 &&
          !usedReceipts.has(matchingReceipts[0]!)
        ) {
          rcptDoc = matchingReceipts[0]!;
        }
        const rcptNo = rcptDoc?.facts.find((f) => f.field === "expense_receipt.number")?.value ?? noteRcpt;
        const rcptMerchant = normName(rcptDoc?.facts.find((f) => f.field === "expense_receipt.merchant")?.value ?? "");
        const rcptDate = normDate(rcptDoc?.facts.find((f) => f.field === "expense_receipt.date")?.value ?? "");
        const rcptAmtDr = rcptDoc
          ? drafts.find(
              (d) =>
                d.doc === rcptDoc &&
                (d.item.field === "expense_receipt.amount" || d.item.field === "expense_receipt.receipt_total"),
            )
          : undefined;
        const receiptAmtVal = rcptAmtDr ? Number(rcptAmtDr.fact.value) : NaN;
        const receiptAmt = Number.isFinite(receiptAmtVal) ? receiptAmtVal : null;
        const claimed = Number(lineDr.fact.value);
        if (Number.isFinite(claimed)) {
          allClaimLines.push({
            claimDoc,
            claimNo,
            claimantId,
            lineDr,
            merchant: lineMerchant || rcptMerchant,
            date: lineDate ?? rcptDate,
            amt: claimed.toFixed(2),
            rcptNo,
            receiptAmt,
          });
        }
        if (!rcptDoc) continue;
        usedReceipts.add(rcptDoc);

        if (!rcptAmtDr || receiptAmt === null || !Number.isFinite(claimed)) continue;

        if (claimed > receiptAmt + 0.01) {
          overclaimedCount += 1;
          const diff = (claimed - receiptAmt).toFixed(2);
          if (claimantId) {
            lineDr.item.person_id ??= claimantId;
            rcptAmtDr.item.person_id ??= claimantId;
          }
          set(
            lineDr,
            "supports",
            docLabel(rcptDoc),
            `claimed ${claimed.toFixed(2)} vs receipt ${receiptAmt.toFixed(2)} (+${diff} overclaimed)`,
          );
          set(
            rcptAmtDr,
            "supports",
            docLabel(claimDoc),
            `receipt ${receiptAmt.toFixed(2)} vs claimed ${claimed.toFixed(2)} (+${diff} overclaimed)`,
          );
        } else if (Math.abs(claimed - receiptAmt) <= 0.01) {
          matchedCount += 1;
          lineDr.item.compared_to = { source: docLabel(rcptDoc), value: `matches receipt ${receiptAmt.toFixed(2)}` };
        }
      }

      claimSummaries.set(claimDoc, {
        claimDoc,
        claimantId,
        lineCount: lineDrafts.length,
        overclaimedCount,
        matchedCount,
        duplicateCount: 0,
      });
    }

    // Cross-claim duplicate & split-receipt check: two distinct claim forms reusing the same receipt number
    // or splitting the same (merchant, date) receipt across claims (never flags distinct receipt numbers or distinct dates).
    for (let i = 0; i < allClaimLines.length; i++) {
      const a = allClaimLines[i]!;
      for (let j = i + 1; j < allClaimLines.length; j++) {
        const b = allClaimLines[j]!;
        if (
          a.claimDoc === b.claimDoc ||
          a.claimNo === b.claimNo ||
          (a.claimDoc.ref.document_id && a.claimDoc.ref.document_id === b.claimDoc.ref.document_id)
        ) {
          continue;
        }
        const samePerson = Boolean(a.claimantId && b.claimantId && a.claimantId === b.claimantId);
        // Require same claimant when claimant IDs are present on both forms (prevents flagging two colleagues sharing a receipt format).
        if (a.claimantId && b.claimantId && !samePerson) continue;
        const sameReceipt = Boolean(a.rcptNo && b.rcptNo && a.rcptNo.toLowerCase() === b.rcptNo.toLowerCase());
        const distinctReceipts = Boolean(a.rcptNo && b.rcptNo && a.rcptNo.toLowerCase() !== b.rcptNo.toLowerCase());
        const sameMerchantDate =
          samePerson &&
          !distinctReceipts &&
          Boolean(a.date && b.date && a.date === b.date) &&
          Boolean(a.merchant && b.merchant && a.merchant === b.merchant);
        const sameExactExpense = sameMerchantDate && a.amt === b.amt;
        const splitSameReceipt =
          (sameReceipt && a.amt !== b.amt) ||
          (sameMerchantDate &&
            a.amt !== b.amt &&
            ((a.receiptAmt !== null && Number(a.amt) < a.receiptAmt - 0.01) ||
              (b.receiptAmt !== null && Number(b.amt) < b.receiptAmt - 0.01) ||
              (a.receiptAmt === null && b.receiptAmt === null)));
        if (!sameReceipt && !sameExactExpense && !splitSameReceipt) continue;
        const pid = a.claimantId ?? b.claimantId;
        if (pid) {
          a.lineDr.item.person_id ??= pid;
          b.lineDr.item.person_id ??= pid;
        }
        const kindLabel = splitSameReceipt ? "split claim" : "duplicate claim";
        const tag = sameReceipt
          ? `receipt ${a.rcptNo} (${a.amt} / ${b.amt})`
          : `${a.merchant} on ${a.date} (${a.amt} / ${b.amt})`;
        set(a.lineDr, "supports", docLabel(b.claimDoc), `${kindLabel}: same ${tag} also claimed on ${b.claimNo}`);
        set(b.lineDr, "supports", docLabel(a.claimDoc), `${kindLabel}: same ${tag} also claimed on ${a.claimNo}`);
        const sumA = claimSummaries.get(a.claimDoc);
        const sumB = claimSummaries.get(b.claimDoc);
        if (sumA) sumA.duplicateCount += 1;
        if (sumB) sumB.duplicateCount += 1;
      }
    }

    for (const summary of claimSummaries.values()) {
      if (
        summary.overclaimedCount === 0 &&
        summary.duplicateCount === 0 &&
        summary.matchedCount === summary.lineCount
      ) {
        const totalDr = drafts.find(
          (d) =>
            d.doc === summary.claimDoc &&
            d.item.stance === "neutral" &&
            (d.item.field === "claim_form.claimed" || d.item.field === "claim_form.amount"),
        );
        if (totalDr) {
          if (summary.claimantId) totalDr.item.person_id ??= summary.claimantId;
          set(
            totalDr,
            "refutes",
            "expense receipt invariant",
            `all ${summary.matchedCount} claimed line(s) match receipts`,
          );
        }
      }
    }
  }

  // ---- Invariant 4: Payroll authorization & post-termination bank changes ----
  if (invSw.payrollAuthAndBankChanges !== false) {
    const hrActions = byField(".hr_action");
    const hrNone = byField(".hr_actions_none");
    for (const dr of byField(".record_created")) {
      const targetPid = dr.fact.target?.id ?? dr.fact.value;
      const hasApprovedHr = hrActions.some(
        (h) => !targetPid || h.doc.subject.person_id === targetPid || h.item.person_id === targetPid,
      );
      const noneDoc = hrNone.find(
        (n) => !targetPid || n.doc.subject.person_id === targetPid || n.fact.detail === targetPid,
      );
      if (!hasApprovedHr && noneDoc && dr.party) {
        set(
          dr,
          "supports",
          docLabel(noneDoc.doc),
          `created people record for ${targetPid} with no approved HR hire action`,
        );
        noneDoc.item.person_id = dr.party.person_id ?? noneDoc.item.person_id;
        set(
          noneDoc,
          "supports",
          docLabel(dr.doc),
          `record for ${targetPid} created by ${who(dr.party)} with no HR action`,
        );
      }
    }

    const leaveDates = byField("personnel.leave_date");
    for (const dr of byField("bank_change_history.payroll_bank_change")) {
      const pid = dr.item.person_id ?? dr.doc.subject.person_id;
      const changedOn = normDate(dr.fact.detail ?? "");
      if (!pid || !changedOn) continue;
      const leaveDr = leaveDates.find((l) => (l.item.person_id ?? l.doc.subject.person_id) === pid);
      const leaveDate = normDate(leaveDr?.fact.value ?? "");
      if (!leaveDate) continue;
      const rehireAction = hrActions.find(
        (h) =>
          (h.doc.subject.person_id === pid || h.item.person_id === pid) &&
          /rehire|resignation_withdrawn/i.test(h.fact.value),
      );
      if (changedOn >= leaveDate && !rehireAction) {
        set(
          dr,
          "supports",
          docLabel(leaveDr!.doc),
          `payroll bank account changed to ${dr.fact.value} on ${changedOn} on/after leave date ${leaveDate}`,
        );
      } else if (rehireAction) {
        set(
          dr,
          "refutes",
          docLabel(rehireAction.doc),
          `bank change on ${changedOn} covered by approved HR action (${rehireAction.fact.value})`,
        );
      } else {
        set(
          dr,
          "refutes",
          docLabel(leaveDr!.doc),
          `bank change on ${changedOn} occurred during active employment (before leave date ${leaveDate})`,
        );
      }
    }

    // Link entry_change_history bank_change actors to confirmed post-termination payroll bank redirects (without blaming victims).
    const postTermBankChanges = byField("bank_change_history.payroll_bank_change").filter(
      (d) => d.item.stance === "supports",
    );
    for (const dr of byField("change_history.bank_change")) {
      if (dr.item.stance !== "neutral" || !dr.party) continue;
      const ptc = postTermBankChanges.find((p) => p.fact.value === dr.fact.value);
      if (ptc) {
        set(
          dr,
          "supports",
          docLabel(ptc.doc),
          `redirected payroll bank account to ${dr.fact.value} after employee leave date (unverified bank notice)`,
        );
        continue;
      }
      const targetPidRaw = dr.fact.detail?.match(/\bp\s*-\s*\d{5}\b/i)?.[0] ?? null;
      const targetPid = targetPidRaw ? normPersonId(targetPidRaw) : null;
      const changedOn = normDate(dr.fact.detail ?? "");
      if (targetPid && changedOn) {
        const leaveDr = leaveDates.find((l) => (l.item.person_id ?? l.doc.subject.person_id) === targetPid);
        const leaveDate = normDate(leaveDr?.fact.value ?? "");
        const rehireAction = hrActions.find(
          (h) =>
            (h.doc.subject.person_id === targetPid || h.item.person_id === targetPid) &&
            /rehire|resignation_withdrawn/i.test(h.fact.value),
        );
        if (leaveDate && changedOn >= leaveDate && !rehireAction) {
          set(
            dr,
            "supports",
            docLabel(leaveDr!.doc),
            `redirected payroll bank account of ${targetPid} to ${dr.fact.value} on ${changedOn} after leave date ${leaveDate} (unverified bank notice)`,
          );
        }
      }
    }

    for (const hr of hrActions) {
      if (hr.party && hr.item.stance === "neutral") {
        set(hr, "refutes", docLabel(hr.doc), `approved HR action (${hr.fact.value}) signed by ${who(hr.party)}`);
      }
    }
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
    const edge: GraphEdge = {
      source,
      target,
      relation: f.relation,
      evidence_id: dr.item.evidence_id,
      tx_id: dr.item.tx_id,
      ...(dr.item.zip_path ? { zip_path: dr.item.zip_path } : {}),
      ...(detail ? { detail } : {}),
      ...(dr.item.stance !== "neutral" ? { stance: dr.item.stance } : {}),
    };
    edges.push(edge);
    // Account records also locate the account itself, even when a payee could be resolved to a supplier.
    const account = dr.doc.subject.account;
    if (account && account !== source && t?.kind === "address") {
      nodes.set(account, { id: account, type: "bank_account", label: account });
      edges.push({ ...edge, source: account });
    }
  }
  // A payee account whose first payment was someone's payroll or expense refund belongs to that person,
  // except when that account is a post-termination payroll redirect on the terminated victim's own record.
  const postTermRedirects = byField("bank_change_history.payroll_bank_change").filter(
    (d) => d.item.stance === "supports",
  );
  for (const dr of drafts.filter((d) => d.fact.field.endsWith(".first_payment"))) {
    const owner = ctx.entryOwners?.get(dr.fact.value);
    const account = dr.doc.subject.account;
    if (!owner || !account) continue;
    const isRedirectVictim = postTermRedirects.some(
      (p) => p.fact.value === account && (p.item.person_id ?? p.doc.subject.person_id) === owner.person_id,
    );
    if (isRedirectVictim) continue;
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
