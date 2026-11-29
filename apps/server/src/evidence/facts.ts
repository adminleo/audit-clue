/**
 * Rules over one parsed document: identifiers by regex, labelled fields, registry/disclosure/stores tables and
 * mail messages become Facts with a verbatim quote. Pure: no Db, no network, no LLM.
 */
import type { DocFacts, DocKind, DocRef, Fact, FactRelation, ParsedDoc, PartyRef, Subject, Table } from "./types.ts";

export const ID = {
  person: /\bp\s*-\s*\d{5}\b/i,
  supplier: /\bsupplier\s*-\s*\d{5}\b/i,
  customer: /\bcustomer\s*-\s*\d{6}\b/i,
  registry: /\bREG\s*-\s*\d{6,}\b/i,
  account:
    /\b(?:[Aa][Cc][Cc][Tt](?:\s*-\s*|\s+)(?:\d[\s-]*){5,}\d|[A-Z]{2}\d{2}(?:[\s-]*[A-Z0-9]{4}){2,7}(?:[\s-]*[A-Z0-9]{1,4})?)\b/,
  po: /\bPO\s*-\s*\d+\b/i,
  invoice: /\bINV\s*-\s*\d+\b/i,
  receipt: /\bGR\s*-\s*\d+\b/i,
  claim: /\bEC\s*-\s*\d+\b/i,
  entry: /\bGJ\s*-\s*\d{4}\s*-\s*\d{7}\b/i,
};

/** Normalizes OCR-spaced person IDs (`"p - 00011"` → `"p-00011"`). */
export const normPersonId = (raw: string) => raw.replace(/\s+/g, "").toLowerCase();

/** Normalizes OCR-spaced supplier/customer IDs (`"supplier - 00034"` → `"supplier-00034"`). */
export const normSupplierId = (raw: string) => raw.replace(/\s+/g, "").toLowerCase();

/** Normalizes account IDs (`"ACCT - 8901 0000 3201"` → `"ACCT-890100003201"`; IBANs stripped of spaces/hyphens). */
export const normAccount = (raw: string) => {
  const cleaned = raw.trim();
  if (/^acct/i.test(cleaned)) return `ACCT-${cleaned.replace(/\D+/g, "")}`;
  return cleaned.replace(/[\s-]+/g, "").toUpperCase();
};

/** Normalizes ISO (`YYYY-MM-DD`) and European (`DD/MM/YYYY`, `DD.MM.YYYY`, `DD-MM-YYYY`) dates to `YYYY-MM-DD`. */
export function normDate(v: string): string | null {
  const iso = v.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = v.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  if (dmy) {
    let d = Number(dmy[1]);
    let m = Number(dmy[2]);
    const y = dmy[3]!;
    if (m > 12 && d <= 12) [d, m] = [m, d];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return null;
}

// "name as keyed on the payment" = the setup record kept no name of its own.
const EMPTY = new Set(["", "-", "none", "none recorded", "n/a", "name as keyed on the payment"]);
const isEmpty = (v: string) => EMPTY.has(v.trim().toLowerCase());

/** "Zara K. Pemwood (p-00031)" or OCR "( p - 00031 )" → name + staff ID; bare name keeps person_id null. */
export function party(value: string): PartyRef | null {
  if (isEmpty(value)) return null;
  const trimmed = value.trim();
  const bare = trimmed.match(/^(p\s*-\s*\d{5})$/i);
  if (bare) {
    const pid = normPersonId(bare[1]!);
    return { name: pid, person_id: pid };
  }
  const m = trimmed.match(/^(.*?)\s*\(\s*(p\s*-\s*\d{5})\s*\)\s*$/i);
  return m ? { name: m[1]!.trim(), person_id: normPersonId(m[2]!) } : { name: trimmed, person_id: null };
}

/** "30 days", "30", "Net 30" → "30". */
export const termsDays = (v: string) => v.match(/(\d{1,3})/)?.[1] ?? null;

/** "USD 2,524.28" / "EUR 2.524,28" / "£495.00" / "CHF 1'234.50" → decimal string (CONTRACTS money convention). */
export const money = (v: string) => {
  const s = v.trim();
  // European comma-decimal format (e.g. "EUR 2.524,28" or "€ 450,00")
  if (/\d,\d{1,2}(?:[^\d.]|$)/.test(s) && !/\.\d{1,2}(?:[^\d]|$)/.test(s)) {
    const m = s.replace(/[\s.']/g, "").match(/(-?\d+(?:,\d{1,2})?)/);
    return m ? m[1]!.replace(",", ".") : null;
  }
  const m = s.replace(/[,' ]/g, "").match(/(-?\d+(?:\.\d{1,2})?)/);
  return m ? m[1]! : null;
};

const ERP_ABBREV: Record<string, string> = {
  vend: "supplier",
  vendor: "supplier",
  supp: "supplier",
  suppl: "supplier",
  sup: "supplier",
  creditor: "supplier",
  cust: "customer",
  client: "customer",
  debtor: "customer",
  addr: "address",
  address1: "address",
  streetaddr: "address",
  acct: "account",
  acc: "account",
  acnt: "account",
  dt: "date",
  emp: "employee",
  empl: "employee",
  staff: "employee",
  worker: "employee",
  reg: "registered",
  regd: "registered",
  appr: "approval",
  apprv: "approval",
  approv: "approval",
  auth: "authorized",
  authd: "authorized",
  ctrl: "control",
  ctl: "control",
  amt: "amount",
  val: "amount",
  no: "number",
  num: "number",
  nbr: "number",
  org: "company",
  co: "company",
  corp: "company",
  comp: "company",
  benef: "beneficiary",
  ben: "beneficiary",
  remit: "remittance",
  remitt: "remittance",
  pers: "person",
  usr: "user",
  req: "requested",
  rcvd: "received",
  recv: "received",
  ovrd: "override",
  ovr: "override",
  pmt: "payment",
  pymt: "payment",
  inv: "invoice",
  rcpt: "receipt",
  grn: "receipt",
  sal: "salary",
  res: "residential",
  resid: "residential",
  tel: "phone",
  ph: "phone",
  dir: "director",
  mgr: "manager",
  own: "owner",
  hldr: "holder",
  crtd: "created",
  creat: "created",
  prep: "prepared",
  cnt: "count",
  verif: "verified",
  discl: "disclosure",
};

/**
 * Normalizes field/column labels across English prose and ERP system exports (e.g. `VEND_IBAN` → `"supplier iban"`,
 * `APPR_OVERRIDE_BY` → `"approval override by"`, `EMP_HOME_ADDR` → `"employee home address"`).
 */
export function normLabel(raw: string): string {
  const split = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[_./:-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!split) return "";
  return split
    .split(" ")
    .map((tok) => ERP_ABBREV[tok] ?? tok)
    .join(" ");
}

export function docKind(doc: ParsedDoc): DocKind {
  const titleLower = normLabel(doc.title);
  const t = `${titleLower} ${doc.fields.map((f) => normLabel(f.label)).join(" ")}`;
  if (/purchase order|\bpo\b.*(?:export|extract|header|record)/.test(titleLower)) return "purchase_order";
  if (/expense claim/.test(titleLower)) return "claim_form";
  if (/^receipt\b|expense receipt/.test(titleLower)) return "expense_receipt";
  if (/payee setup|payee master|wire payee/.test(titleLower)) return "payee_setup";
  if (/bank details on file|account holder|bank account (?:master|export|extract|details)/.test(titleLower))
    return "account_holder";
  if (/personnel file|employee (?:master|record|profile|export|extract)|hr master/.test(titleLower))
    return "personnel_file";
  if (/supplier bank.*change/.test(titleLower)) return "vendor_change_history";
  if (/payroll bank.*change|employee bank.*change/.test(titleLower)) return "bank_change_history";
  if (/change history|audit log|change log|audit trail/.test(titleLower)) return "change_history";
  if (/contract file/.test(titleLower)) return "contract_file";
  if (/invoice/.test(titleLower)) return "invoice";
  if (/goods receipt|stores log|acceptance/.test(t)) return "goods_receipt";
  if (/disclos|outside interest|conflict of interest/.test(t)) return "disclosures";
  if (
    /registry extract|registrar|company register|company registry|registered owner|beneficial owner|beneficiary owner/.test(
      t,
    )
  )
    return "registry_extract";
  if (/employee person id|employee home address|employee residential address/.test(t)) return "personnel_file";
  if (/account holder name|bank holder address|account holder/.test(t) && !/supplier master|onboarded by/.test(t))
    return "account_holder";
  if (/supplier master|onboarded by|supplier created by|remittance account|supplier iban/.test(t))
    return "supplier_master";
  if (/\bpo number\b/.test(t) && /\b(?:requested|ordered|approved|approval override) by\b/.test(t))
    return "purchase_order";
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
  payee_setup: "payee_setup",
  account_holder: "account_holder",
  personnel_file: "personnel",
  change_history: "change_history",
  vendor_change_history: "vendor_change_history",
  bank_change_history: "bank_change_history",
  claim_form: "claim_form",
  expense_receipt: "expense_receipt",
  contract_file: "contract",
  document: "document",
};

type LabelRule = {
  re: RegExp;
  name: string;
  read: "party" | "account" | "address" | "terms" | "amount" | "date" | "id" | "text";
  relation?: FactRelation;
  id?: RegExp;
};

/** Normalized label → field. Generic across prose records and ERP exports; field prefix comes from doc kind. */
const LABELS: LabelRule[] = [
  {
    re: /^(?:requested|ordered)\s+by(?:\s+user)?$|^requester(?:\s+user)?$/,
    name: "requested_by",
    read: "party",
    relation: "requested",
  },
  { re: /^(?:accepted|received)\s+by(?:\s+user)?$/, name: "accepted_by", read: "party", relation: "accepted" },
  {
    re: /^(?:supplier\s+)?(?:onboarded|set\s+up|created)\s+by(?:\s+user)?$/,
    name: "onboarded_by",
    read: "party",
    relation: "onboarded",
  },
  {
    re: /^(?:approved|authori[sz]ed|approval)\s+by(?:\s+user)?$/,
    name: "approved_by",
    read: "party",
    relation: "approved",
  },
  { re: /^claimant(?:\s+(?:name|user))?$/, name: "claimant", read: "party" },
  { re: /^employee(?:\s+(?:name|user))?$/, name: "employee", read: "party" },
  { re: /^account entered on that payment by(?:\s+user)?$/, name: "entered_by", read: "party" },
  {
    re: /remittance account|(?:bank|payroll|salary|reimbursement|employee|supplier)\s+account|reimbursed to account|^paid to account$|(?:payer|remitting|originating|sender|beneficiary|receiving|destination|paid from|from|to|customer)\s+account|account\s+number|\biban\b|^account$/,
    name: "bank_account",
    read: "account",
  },
  {
    re: /^(?:(?:employee|residential|personal)\s+)?home(?:\s+street)?\s+address$|^(?:employee\s+)?residential\s+address$/,
    name: "home_address",
    read: "address",
    relation: "registered_at",
  },
  { re: /^address as keyed$/, name: "keyed_address", read: "address", relation: "registered_at" },
  {
    re: /^(?:(?:bank|account)\s+)?holder\s+address$/,
    name: "holder_address",
    read: "address",
    relation: "registered_at",
  },
  {
    re: /^(?:(?:supplier|company|business|entity)\s+)?registered\s+address$|^(?:supplier\s+)?address$/,
    name: "address",
    read: "address",
    relation: "registered_at",
  },
  { re: /^set up from$/, name: "setup_source", read: "text" },
  { re: /^merchant(?:\s+name)?$/, name: "merchant", read: "text" },
  {
    re: /^(?:bank\s+)?account\s+holder(?:\s+name)?$|^bank\s+beneficiary(?:\s+name)?$|^beneficiary\s+name$/,
    name: "account_holder",
    read: "party",
    relation: "holds_account",
  },
  { re: /^payee name(?:\s+as\s+keyed)?$/, name: "payee_name", read: "party", relation: "holds_account" },
  { re: /^total claimed$/, name: "claimed", read: "amount" },
  { re: /^first payment$/, name: "first_payment", read: "id", id: ID.entry },
  { re: /^prepared by(?:\s+user)?$/, name: "prepared_by", read: "party" },
  { re: /^counted by(?:\s+user)?$|^count (?:performed|recorded) by(?:\s+user)?$/, name: "counted_by", read: "party" },
  {
    re: /^(?:independent\s+)?(?:verified by|witness(?:ed by)?|second count(?:\s+by)?|counter\s+signed by|independent verification)(?:\s+user)?$/,
    name: "verified_by",
    read: "party",
  },
  {
    re: /^(?:stores?|warehouse)\s+log(?:\s+entry)?$|^logged\s+by\s+stores$/,
    name: "stores_log_field",
    read: "text",
  },
  {
    re: /^(?:approval\s+(?:recorded|entered|overridden|override|logged|bypass(?:ed)?)\s+by|approved\s+on\s+behalf\s+by|(?:control\s+)?(?:override|bypass)\s+(?:(?:recorded|entered)\s+)?by)(?:\s+user)?$/,
    name: "approval_recorded_by",
    read: "party",
  },
  { re: /^approval route$/, name: "approval_route", read: "text" },
  { re: /^payment terms$|^terms( \(days\))?$/, name: "payment_terms", read: "terms" },
  {
    re: /^(?:(?:supplier|company)\s+)?(?:registry|registration|registered)\s+number$/,
    name: "registry_no",
    read: "id",
    id: ID.registry,
  },
  { re: /^(?:order |invoice |po )?total(?: due| claimed)?$|^amount due$/, name: "amount", read: "amount" },
  {
    re: /^number$|^(?:invoice|order|po|receipt|voucher)\s+(?:number|id|ref|reference)$/,
    name: "number",
    read: "id",
  },
  { re: /^claim(?:\s+(?:number|id))?$/, name: "claim_no", read: "id", id: ID.claim },
  { re: /^purchase order$|^po$/, name: "po", read: "id", id: ID.po },
  { re: /^supplier id$/, name: "supplier_id", read: "id", id: ID.supplier },
  { re: /^(?:(?:order|invoice|receipt|transaction|expense|po)\s+)?date$/, name: "date", read: "date" },
  { re: /^(?:accepted|received) (?:on|date)$/, name: "accepted_on", read: "date" },
  { re: /^(?:supplier )?(?:onboarded|created) (?:on|date)$/, name: "onboarded_on", read: "date" },
  { re: /^(?:leave|termination|separation|end)\s+date$/, name: "leave_date", read: "date" },
  {
    re: /^(?:emergency\s+contact|spouse|partner|next\s+of\s+kin|household\s+member)$/,
    name: "household_member",
    read: "text",
  },
  {
    re: /^(?:(?:contact|personal|mobile|cell|home|business|office|direct|primary|remittance|supplier|employee)\s+)?(?:phone|telephone|mobile)(?:\s+number)?$/,
    name: "phone",
    read: "text",
  },
  {
    re: /^(?:(?:contact|personal|private|remittance|work|business|primary|supplier|employee)\s+)?e\s?mail(?:\s+address)?$/,
    name: "email",
    read: "text",
  },
  {
    re: /^(?:(?:beneficial|beneficiary|registered|sole|corporate|majority)\s+)?owner(?:\s+name)?$|^sole\s+member$|^parent\s+(?:company|entity|holding(?:\s+company)?)$|^holding\s+company$/,
    name: "owner",
    read: "party",
    relation: "owns",
  },
  {
    re: /^managing\s+member$|^company\s+director$|^(?:registered|company)\s+officer$/,
    name: "officer",
    read: "party",
    relation: "manages",
  },
];

const DOC_NUMBER = new RegExp(`${ID.po.source}|${ID.invoice.source}|${ID.receipt.source}`);

function subjectOf(doc: ParsedDoc, kind: DocKind): Subject {
  const get = (re: RegExp) => doc.fields.find((f) => re.test(normLabel(f.label)) && !isEmpty(f.value))?.value ?? null;
  const all = `${doc.title}\n${doc.fields.map((f) => f.value).join("\n")}`;
  const isPersonDoc = kind === "personnel_file" || kind === "claim_form" || kind === "bank_change_history";
  const supplierName = isPersonDoc
    ? null
    : kind === "invoice"
      ? (doc.text.split("\n")[0]?.split(" | ")[0] ?? null)
      : kind === "payee_setup"
        ? get(/^payee name(?:\s+as\s+keyed)?$/)
        : kind === "account_holder"
          ? get(/^(?:bank\s+)?account\s+holder(?:\s+name)?$|^bank\s+beneficiary(?:\s+name)?$/)
          : (get(/^supplier$|^entity$|^name$|^supplier name$|^company name$/) ?? get(/^customer$|^customer name$/));
  const recordsField = get(/^records$/) ?? "";
  const rawSupId =
    get(/^(?:supplier|party)\s+id$/)?.match(ID.supplier)?.[0] ??
    recordsField.match(ID.supplier)?.[0] ??
    all.match(ID.supplier)?.[0] ??
    null;
  const rawRegNo =
    get(/(?:registry|registration|registered)\s+number/)?.match(ID.registry)?.[0] ??
    (kind === "invoice" ? (doc.text.match(ID.registry)?.[0] ?? null) : null);
  const rawPid =
    [/^(?:employee\s+)?person\s+id$/, /^employee(?:\s+id)?$/, /^filter$/]
      .map((re) => get(re)?.match(ID.person)?.[0])
      .find(Boolean) ??
    recordsField.match(ID.person)?.[0] ??
    null;
  return {
    supplier_id: rawSupId ? normSupplierId(rawSupId) : null,
    supplier_name: supplierName,
    // Only a labelled registry no., or an invoice's first one (its issuer); headers also print our own company's.
    registry_no: rawRegNo ? rawRegNo.replace(/\s+/g, "").toUpperCase() : null,
    person_id: rawPid ? normPersonId(rawPid) : null,
    account: (() => {
      const m =
        doc.title.match(ID.account)?.[0] ??
        (kind === "account_holder" || kind === "payee_setup"
          ? get(/^(?:(?:supplier|bank|remittance|beneficiary)\s+)?(?:account(?:\s+number)?|iban)$/)?.match(
              ID.account,
            )?.[0]
          : null);
      return m ? normAccount(m) : null;
    })(),
  };
}

function tableFacts(t: Table, prefix: string, subject: Subject): Fact[] {
  const facts: Fact[] = [];
  const col = (re: RegExp) => t.columns.findIndex((c) => re.test(normLabel(c)));
  const title = normLabel(t.title ?? "");
  const name = col(/^name$|^(?:owner|member|shareholder|officer|director)\s+name$/);
  const holding = col(/holding|share|percent/);
  const role = col(/^role$|position/);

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

  // Personnel file household / emergency contacts table: Name | Relationship | Address | [Phone]
  const relCol = col(/relationship|relation/i);
  const contactNameCol = col(/^name$|^contact(?:\s+name)?$|^household\s+member$|^family\s+member$/i);
  if (
    contactNameCol >= 0 &&
    (relCol >= 0 || /emergency|household|next\s+of\s+kin|family|dependen/i.test(title)) &&
    !/members|shareholders|owners|beneficial|managers|officers|directors/.test(title)
  ) {
    const addrCol = col(/address/i);
    for (const r of t.rows) {
      const rawName = (r[contactNameCol] ?? "").trim();
      const p = party(rawName);
      if (!p) continue;
      const rel = relCol >= 0 ? (r[relCol] ?? "").trim() : "";
      const addr = addrCol >= 0 ? (r[addrCol] ?? "").trim() : "";
      facts.push({
        field: `${prefix}.household_member`,
        value: p.name,
        quote: rawName,
        page: t.page,
        detail: [rel && !isEmpty(rel) ? rel : "", addr && !isEmpty(addr) ? addr : ""].filter(Boolean).join(" | "),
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

  const employee = col(/^employee(?:\s+(?:name|person\s+id|id))?$/);
  const supplier = col(/^supplier(?:\s+name)?$/);
  if (employee >= 0 && supplier >= 0) {
    const supplierId = col(/^supplier id$/);
    const nature = col(/nature|interest/);
    const filed = col(/filed|date/);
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
          id: (() => {
            const raw = (supplierId >= 0 ? r[supplierId] : "")?.match(ID.supplier)?.[0] ?? null;
            return raw ? normSupplierId(raw) : null;
          })(),
          label: r[supplier]!,
        },
        detail: [nature >= 0 ? r[nature] : "", filed >= 0 ? `filed ${r[filed]}` : ""].filter(Boolean).join(", "),
      });
    }
  }

  // Entry change history table: Changed at | Changed by | Record | Record type | Field | Old value | New value
  const changedByCol = col(/^changed by$/i);
  const fieldCol = col(/^field$/i);
  const newValCol = col(/^new value$/i);
  if (changedByCol >= 0 && fieldCol >= 0 && newValCol >= 0) {
    const changedAtCol = col(/^changed at$/i);
    const recordCol = col(/^record$/i);
    const recordTypeCol = col(/^record type$/i);
    const oldValCol = col(/^old value$/i);
    for (const r of t.rows) {
      const actor = party(r[changedByCol] ?? "");
      const fld = (r[fieldCol] ?? "").trim();
      const newVal = (r[newValCol] ?? "").trim();
      if (!actor || isEmpty(fld) || isEmpty(newVal)) continue;
      const changedAt = changedAtCol >= 0 ? (r[changedAtCol] ?? "").trim() : "";
      const record = recordCol >= 0 ? (r[recordCol] ?? "").trim() : "";
      const recordType = recordTypeCol >= 0 ? (r[recordTypeCol] ?? "").trim() : "";
      const oldVal = oldValCol >= 0 ? (r[oldValCol] ?? "").trim() : "";
      const baseDetail = [changedAt, record, `${recordType ? `${recordType}.` : ""}${fld}: ${oldVal} -> ${newVal}`]
        .filter(Boolean)
        .join(" | ");

      const base = {
        quote: newVal,
        page: t.page,
        party: actor,
        detail: [record, `${fld}: ${oldVal} ? ${newVal}`].join(" ? "),
      };
      facts.push({ ...base, field: `${prefix}.change`, value: `${fld}: ${newVal}` });
      const onBehalfRaw = newVal.match(/approved as (p\s*-\s*\d{5})/i)?.[1];
      const onBehalf = onBehalfRaw ? normPersonId(onBehalfRaw) : undefined;
      if (onBehalf && onBehalf !== actor.person_id)
        facts.push({
          ...base,
          field: `${prefix}.approval_override`,
          value: `${actor.person_id ?? actor.name} recorded approval as ${onBehalf}`,
        });
      else if (onBehalf)
        facts.push({ ...base, field: `${prefix}.self_approval`, value: `${onBehalf} approved own entry` });
      if (/approval/i.test(fld) && onBehalf) {
        facts.push({
          field: `${prefix}.forged_approval`,
          value: newVal,
          quote: newVal,
          page: t.page,
          relation: "forged_approval",
          party: actor,
          target: { kind: "person", id: onBehalf, label: onBehalf },
          detail: baseDetail,
        });
      } else if (/bank|remittance|account|iban/i.test(fld) && ID.account.test(newVal)) {
        const acct = normAccount(newVal.match(ID.account)![0]!);
        facts.push({
          field: `${prefix}.bank_change`,
          value: acct,
          quote: newVal,
          page: t.page,
          relation: "changed_bank",
          party: actor,
          target: { kind: "bank_account", id: acct, label: acct },
          detail: baseDetail,
        });
      } else if (/^dup_check$/i.test(fld) && /overrid/i.test(newVal)) {
        facts.push({
          field: `${prefix}.dup_override`,
          value: newVal,
          quote: newVal,
          page: t.page,
          relation: "overrode_control",
          party: actor,
          detail: baseDetail,
        });
      } else if (/^release_hold$/i.test(fld) && /releas/i.test(newVal)) {
        facts.push({
          field: `${prefix}.release_hold`,
          value: newVal,
          quote: newVal,
          page: t.page,
          relation: "overrode_control",
          party: actor,
          detail: baseDetail,
        });
      } else if (ID.person.test(record) && /^created$/i.test(newVal)) {
        const rawTargetPid = record.match(ID.person)?.[0] ?? null;
        const targetPid = rawTargetPid ? normPersonId(rawTargetPid) : null;
        facts.push({
          field: `${prefix}.${/^record$/i.test(fld) && /people|employee|payroll/i.test(recordType) ? "record_created" : "created_record"}`,
          value: targetPid ?? record,
          quote: newVal,
          page: t.page,
          relation: "created_record",
          party: actor,
          target: targetPid ? { kind: "person", id: targetPid, label: targetPid } : undefined,
          detail: baseDetail,
        });
      } else if (ID.supplier.test(record) && /^(created|onboarded)$/i.test(newVal)) {
        const sid = normSupplierId(record.match(ID.supplier)![0]!);
        facts.push({
          field: `${prefix}.onboarded_by`,
          value: actor.person_id ?? actor.name,
          quote: newVal,
          page: t.page,
          relation: "onboarded",
          party: actor,
          target: { kind: "supplier", id: sid, label: sid },
          detail: baseDetail,
        });
      } else if (
        /\b(overrid\w*|bypass\w*|waiv\w*|forced|manual_override)\b/i.test(newVal) &&
        /(check|price|variance|tolerance|match|count|stock|writeoff|write_off|verif|witness|limit|capex|capital|policy|control|override|schedule|amortiz|defer|rev_rec|revenue|cutoff|period|release|accrual|reserve)/i.test(
          fld,
        )
      ) {
        facts.push({
          field: `${prefix}.control_override`,
          value: `${fld}: ${newVal}`,
          quote: newVal,
          page: t.page,
          relation: "overrode_control",
          party: actor,
          detail: baseDetail,
        });
      }
    }
  }

  // HR actions table (personnel_file and entry_change_history): HR action | Effective on | Amount | [Approved by] | Reference
  const hrActionCol = col(/^hr action$/i);
  if (hrActionCol >= 0) {
    const effCol = col(/^effective on$/i);
    const apprCol = col(/^approved by$/i);
    const refCol = col(/^reference$/i);
    for (const r of t.rows) {
      const action = (r[hrActionCol] ?? "").trim();
      if (!action) continue;
      if (isEmpty(action)) {
        facts.push({
          field: `${prefix}.hr_actions_none`,
          value: "none recorded",
          quote: action,
          page: t.page,
          detail: subject.person_id ?? undefined,
        });
      } else {
        const appr = apprCol >= 0 ? party(r[apprCol] ?? "") : null;
        facts.push({
          field: `${prefix}.hr_action`,
          value: action,
          quote: action,
          page: t.page,
          party: appr ?? undefined,
          detail: [effCol >= 0 ? r[effCol] : "", refCol >= 0 ? r[refCol] : ""]
            .filter((x) => x && !isEmpty(x))
            .join(" "),
        });
      }
    }
  }

  // Supplier / Payroll bank detail change notices table
  const newRemitCol = col(/new remittance|new account|new iban/i);
  if (newRemitCol >= 0) {
    const effCol = col(/^effective on$|^changed on$|^date$/i);
    const oldCol = col(/^old account$|^previous account$|^old iban$/i);
    const reasonCol = col(/^reason|^request/i);
    const isPayroll = prefix === "bank_change_history";
    for (const r of t.rows) {
      const rawAcct = (r[newRemitCol] ?? "").trim();
      const rawMatch = rawAcct.match(ID.account)?.[0];
      if (!rawMatch) continue;
      const acct = normAccount(rawMatch);
      const effRaw = effCol >= 0 ? (r[effCol] ?? "").trim() : "";
      const effNorm = effRaw ? (normDate(effRaw) ?? effRaw) : "";
      facts.push({
        field: isPayroll ? `${prefix}.payroll_bank_change` : `${prefix}.bank_change`,
        value: acct,
        quote: rawAcct,
        page: t.page,
        relation: isPayroll ? "holds_account" : "paid_to_account",
        target: { kind: "bank_account", id: acct, label: acct },
        detail: [
          effNorm,
          oldCol >= 0 && r[oldCol] && !isEmpty(r[oldCol]!) ? `${r[oldCol]} -> ${acct}` : "",
          reasonCol >= 0 ? r[reasonCol] : "",
        ]
          .filter(Boolean)
          .join(" | "),
      });
    }
  }

  // Expense claim form line items: Line | Category | Merchant | Expense date | Claimed | Note
  const lineCol = col(/^line$/i);
  const merchantCol = col(/^merchant$/i);
  const claimedCol = col(/^claimed$|^amount$/i);
  if (lineCol >= 0 && merchantCol >= 0 && claimedCol >= 0) {
    const expDateCol = col(/expense date|^date$/i);
    const noteCol = col(/^note$/i);
    const rcptCol = col(/receipt|voucher/i);
    for (const r of t.rows) {
      const rawClaimed = (r[claimedCol] ?? "").trim();
      const amt = money(rawClaimed);
      if (!amt) continue;
      const lineNo = (r[lineCol] ?? "").trim();
      const merchant = (r[merchantCol] ?? "").trim();
      const expDateRaw = expDateCol >= 0 ? (r[expDateCol] ?? "").trim() : "";
      const expDate = expDateRaw ? (normDate(expDateRaw) ?? expDateRaw) : "";
      const rcptRef = rcptCol >= 0 ? (r[rcptCol] ?? "").trim() : "";
      const note = noteCol >= 0 ? (r[noteCol] ?? "").trim() : "";
      facts.push({
        field: `${prefix}.line`,
        value: amt,
        quote: rawClaimed,
        page: t.page,
        detail: [
          `line ${lineNo}`,
          merchant,
          expDate,
          ...(rcptRef && !isEmpty(rcptRef) ? [rcptRef] : []),
          ...(note && !isEmpty(note) ? [note] : []),
        ]
          .filter(Boolean)
          .join(" | "),
      });
    }
  }

  // Customer / Supplier contract file table: Reference | Contract type | Signed on | Term start | Term end | Contract value
  const contractTypeCol = col(/^contract type$/i);
  const termStartCol = col(/^term start$/i);
  const termEndCol = col(/^term end$/i);
  if (contractTypeCol >= 0 && termStartCol >= 0 && termEndCol >= 0) {
    const refCol = col(/^reference$/i);
    for (const r of t.rows) {
      const refVal = refCol >= 0 ? (r[refCol] ?? "").trim() : "";
      const ctype = (r[contractTypeCol] ?? "").trim();
      const start = (r[termStartCol] ?? "").trim();
      const end = (r[termEndCol] ?? "").trim();
      if (isEmpty(refVal) && isEmpty(ctype)) {
        if (refVal) {
          facts.push({
            field: `${prefix}.none`,
            value: "none recorded",
            quote: refVal,
            page: t.page,
          });
        }
        continue;
      }
      if (ctype && start && end) {
        const startNorm = normDate(start) ?? start;
        const endNorm = normDate(end) ?? end;
        facts.push({
          field: `${prefix}.term`,
          value: `${ctype} ${startNorm}..${endNorm}`,
          quote: end,
          page: t.page,
          detail: [refVal, ctype, `${startNorm}..${endNorm}`].filter(Boolean).join(" | "),
        });
      }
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
    const norm = normLabel(f.label);
    const rule = LABELS.find((r) => r.re.test(norm));
    if (!rule) continue;
    if (
      rule.name === "verified_by" &&
      (isEmpty(f.value) || /\b(waiv\w*|skip\w*|bypass\w*|none|not\s+(?:performed|verified|witnessed))\b/i.test(f.value))
    ) {
      facts.push({
        field: `${prefix}.no_independent_count`,
        value: f.value.trim() || "none recorded",
        quote: f.value,
        page: f.page,
        detail: f.label,
      });
      continue;
    }
    if (rule.name === "stores_log_field") {
      if (isEmpty(f.value) || /\b(none|not\s+(?:logged|recorded)|missing|n\/a)\b/i.test(f.value)) {
        facts.push({
          field: `${prefix}.stores_log`,
          value: "none recorded",
          quote: f.value,
          page: f.page,
          detail: f.label,
        });
      } else {
        const p = party(f.value);
        if (p) facts.push({ field: `${prefix}.logged_by`, value: p.name, quote: f.value, page: f.page, party: p });
      }
      continue;
    }
    if (isEmpty(f.value)) continue;
    const base = { field: `${prefix}.${rule.name}`, quote: f.value, page: f.page };
    switch (rule.read) {
      case "party": {
        const p = party(f.value);
        if (p) {
          const resolved =
            !p.person_id && subject.person_id && (rule.name === "employee" || rule.name === "claimant")
              ? { name: p.name, person_id: subject.person_id }
              : p;
          const target =
            (rule.name === "account_holder" || rule.name === "payee_name") && subject.account
              ? { kind: "bank_account" as const, id: subject.account, label: subject.account }
              : undefined;
          if (rule.relation !== "holds_account" || target) {
            facts.push({
              ...base,
              value: resolved.person_id ?? resolved.name,
              relation: rule.relation,
              party: resolved,
              target,
            });
          }
        }
        break;
      }
      case "account": {
        const rawAcct = f.value.match(ID.account)?.[0];
        if (!rawAcct) break;
        const acct = normAccount(rawAcct);
        const isPersonAccount = kind === "personnel_file" || kind === "claim_form";
        facts.push({
          ...base,
          value: acct,
          relation:
            !isPersonAccount && (subject.supplier_id || subject.supplier_name) ? "paid_to_account" : "holds_account",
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
        const rawId =
          f.value.match(rule.id ?? DOC_NUMBER)?.[0] ??
          ((kind === "expense_receipt" && rule.name === "number") || (kind === "claim_form" && rule.name === "claim_no")
            ? (f.value.match(/[A-Za-z0-9][\w/-]*\d[\w/-]*/)?.[0] ?? f.value.trim())
            : null);
        if (rawId) {
          const id =
            rule.name === "supplier_id"
              ? normSupplierId(rawId)
              : /^(?:PO|INV|GR|EC|REG|GJ)\s*-/i.test(rawId)
                ? rawId.replace(/\s+/g, "").toUpperCase()
                : rawId;
          facts.push({ ...base, value: id });
        }
        break;
      }
      case "date": {
        facts.push({ ...base, value: normDate(f.value) ?? f.value });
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
  // A receipt prints its total in running text ("Total USD 395.63", "Total EUR 395,63", "Total £395.63"), not as a labelled field.
  if (/^receipt\b/i.test(doc.title) || /\bReceipt No\.?\s/.test(doc.text)) {
    const m = doc.text.match(/\bTotal\s*\|?\s*(?:(?:USD|EUR|GBP|CHF|CAD|AUD)\s*|[€£$]\s*)?([\d,'. ]+[.,]\d{2})/);
    const parsed = m ? money(m[1]!) : null;
    if (m && parsed) facts.push({ field: `${prefix}.receipt_total`, value: parsed, quote: m[0], page: null });
  }

  // Key-value disclosure records (e.g. ERP export without a multi-row disclosure table).
  if (kind === "disclosures" && !facts.some((f) => f.field === `${prefix}.interest` || f.field === `${prefix}.none`)) {
    const empFact = facts.find((f) => f.field === `${prefix}.employee`)?.party;
    const empParty = empFact ?? (subject.person_id ? { name: subject.person_id, person_id: subject.person_id } : null);
    const statusField = doc.fields.find((f) => /disclosure|interest|status|nature/.test(normLabel(f.label)));
    if (empParty) {
      if (
        (statusField &&
          (isEmpty(statusField.value) || /\b(none|no\s+(?:interest|disclosure))\b/i.test(statusField.value))) ||
        (!subject.supplier_id && !subject.supplier_name)
      ) {
        if (empParty.person_id) {
          facts.push({
            field: `${prefix}.none`,
            value: `no interest declared by ${empParty.person_id}`,
            quote: statusField?.value ?? empParty.name,
            page: statusField?.page ?? null,
            party: empParty,
          });
        }
      } else if (subject.supplier_id || subject.supplier_name) {
        const supLabel = subject.supplier_name ?? subject.supplier_id!;
        facts.push({
          field: `${prefix}.interest`,
          value: supLabel,
          quote: supLabel,
          page: null,
          relation: "declared_interest",
          party: empParty,
          target: { kind: "supplier", id: subject.supplier_id, label: supLabel },
          detail: statusField?.value,
        });
      }
    }
  }

  // Approval recorded by someone other than the approver it names (an override on someone else's behalf).
  const byName = (name: string) => facts.find((f) => f.field === `${prefix}.${name}`)?.party;
  const approver = byName("approved_by");
  const recorderFact = facts.find((f) => f.field === `${prefix}.approval_recorded_by`);
  const recorder = recorderFact?.party;
  const preparer = byName("prepared_by") ?? byName("requested_by");
  const route = facts.find((f) => f.field === `${prefix}.approval_route`)?.value ?? "";
  const explicitOverrideField = doc.fields.find((f) =>
    /^(?:approval\s+(?:overridden|override|bypass(?:ed)?)\s+by|(?:control\s+)?(?:override|bypass)\s+(?:(?:recorded|entered)\s+)?by)(?:\s+user)?$/.test(
      normLabel(f.label),
    ),
  );
  if (approver && recorder && (approver.person_id ?? approver.name) !== (recorder.person_id ?? recorder.name))
    facts.push({
      field: `${prefix}.approval_override`,
      value: `${recorder.person_id ?? recorder.name} recorded approval as ${approver.person_id ?? approver.name}`,
      quote: recorderFact!.quote,
      page: null,
      party: recorder,
    });
  else if (
    recorder &&
    explicitOverrideField &&
    !isEmpty(explicitOverrideField.value) &&
    (!approver || (approver.person_id ?? approver.name) === (recorder.person_id ?? recorder.name))
  )
    facts.push({
      field: `${prefix}.approval_override`,
      value: `${recorder.person_id ?? recorder.name} overrode approval control`,
      quote: recorderFact!.quote,
      page: null,
      party: recorder,
    });
  else if (
    preparer &&
    approver &&
    /override/i.test(route) &&
    (preparer.person_id ?? preparer.name) === (approver.person_id ?? approver.name)
  )
    facts.push({
      field: `${prefix}.self_approval`,
      value: `${preparer.person_id ?? preparer.name} approved own entry via override`,
      quote: doc.fields.find((f) => /^approval route$/.test(normLabel(f.label)))?.value ?? route,
      page: null,
      party: preparer,
    });

  // Ledger entries a document names (e.g. a change history about an entry) link it to the ledger (pattern from #6).
  for (const entry of new Set(doc.text.match(new RegExp(ID.entry.source, "gi")) ?? []))
    facts.push({
      field: `${prefix}.entry_ref`,
      value: entry.replace(/\s+/g, "").toUpperCase(),
      quote: entry,
      page: null,
    });
  return { ref, kind, title: doc.title, text: doc.text, subject, facts, ...(doc.boxes ? { boxes: doc.boxes } : {}) };
}
