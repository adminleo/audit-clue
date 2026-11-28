/** Shapes shared by the document reader: a parsed file, the facts read from it, and the file it came from. */

/** A label → value pair as printed in the file (value is verbatim document text). */
export type Field = { label: string; value: string; page: number | null };

/** A table with its heading (e.g. "Members"); cells are verbatim document text. */
export type Table = { title: string | null; columns: string[]; rows: string[][]; page: number | null };

/** One message of a correspondence export. */
export type Message = { from: string; to: string; sent: string; subject: string; body: string };

/** A box on a page in PDF points, origin top-left (how a viewer draws a highlight). */
export type Bbox = { l: number; t: number; r: number; b: number };

/** A piece of text with its position (docling layout); used to locate quotes on the page. */
export type TextBox = { text: string; page: number; bbox: Bbox };

export type ParsedDoc = {
  format: "csv" | "html" | "pdf" | "docling" | "image";
  title: string;
  /** Normalised plain text; every quote we emit is a substring of it. */
  text: string;
  fields: Field[];
  tables: Table[];
  messages: Message[];
  /** Positioned text, when the reader knows layout (docling). */
  boxes?: TextBox[];
};

/** Where a file came from: a received PBC document or a records-zip path. */
export type DocRef = {
  source: "pbc" | "zip";
  document_id: string | null;
  zip_path: string | null;
  filename: string;
  content_type: string;
  local_path: string;
  /** Entries whose request returned the file. */
  tx_ids: string[];
  lead_id: string | null;
};

export type DocKind =
  | "purchase_order"
  | "invoice"
  | "goods_receipt"
  | "registry_extract"
  | "supplier_master"
  | "disclosures"
  | "correspondence"
  | "payee_setup"
  | "account_holder"
  | "personnel_file"
  | "change_history"
  | "vendor_change_history"
  | "bank_change_history"
  | "claim_form"
  | "expense_receipt"
  | "contract_file"
  | "document";

/** A party named in a document: a staff ID when printed, else just the name. */
export type PartyRef = { name: string; person_id: string | null };

/** Graph relation a fact implies, from a party to the document's subject (or to another node). */
export type FactRelation =
  | "requested"
  | "accepted"
  | "onboarded"
  | "approved"
  | "owns"
  | "manages"
  | "paid_to_account"
  | "holds_account"
  | "registered_at"
  | "declared_interest"
  | "wrote_to"
  | "forged_approval"
  | "overrode_control"
  | "changed_bank"
  | "created_record";

/** One rule-read fact. `quote` is verbatim document text; `party`/`target` feed the graph edge. */
export type Fact = {
  field: string;
  value: string;
  quote: string;
  page: number | null;
  relation?: FactRelation;
  party?: PartyRef;
  /** Explicit edge target (account, address, supplier, person); defaults to the document subject. */
  target?: { kind: "supplier" | "person" | "bank_account" | "address"; id: string | null; label: string };
  detail?: string;
  /** 1.0 for labelled fields and IDs; keyword hits in free text are weaker. */
  confidence?: number;
};

/** The supplier (or person) a document is about, as far as the document itself says. */
export type Subject = {
  supplier_id: string | null;
  supplier_name: string | null;
  registry_no: string | null;
  person_id: string | null;
  /** The bank account a record is about (payee setup, bank details on file), from its title. */
  account: string | null;
};

export type DocFacts = {
  ref: DocRef;
  kind: DocKind;
  title: string;
  text: string;
  subject: Subject;
  facts: Fact[];
  boxes?: TextBox[];
};
