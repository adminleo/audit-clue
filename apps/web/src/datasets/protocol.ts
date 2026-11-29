/**
 * The Datasets tab's shared shapes: what the ingest worker says while it works, what one dropped file becomes, and
 * what a saved dataset holds. Everything runs on this device; nothing here touches the server.
 */

/** What a dropped file (or an archive entry) is, decided from its name and first bytes. */
export type FileKind = "ledger" | "archive" | "table" | "document" | "image" | "unsupported";

/** The parts of processing, in the order the widget lists them. */
export type Stage = "unpack" | "ledger" | "tables" | "documents" | "ocr";

/** One line of what processing found: fine, worth a look, or a problem. Plain words; shown as written. */
export type Check = { level: "ok" | "warn" | "error"; text: string };

/** What the ledger reader learned. Amounts are exact decimal strings ("125339012.45"); dates are ISO. */
export type LedgerStats = {
  rows: number;
  entries: number;
  dateFrom: string | null;
  dateTo: string | null;
  debit: string;
  credit: string;
  unbalancedEntries: number;
  accounts: number;
  preparers: number;
  approvers: number;
  /** The company most lines name, to suggest the dataset's name. */
  company: string | null;
};

/** The ledger, read and normalised: snake_case columns, ISO dates where the format is certain, plain amounts. */
export type LedgerResult = {
  /** Column names as the file has them. */
  sourceColumns: string[];
  /** The normalised column names, in the stored CSV's order. */
  columns: string[];
  /**
   * Which normalised column each role was found under (entry, date, account, debit, credit, line, preparer, …), so
   * the server reads a shared ledger the same way. Missing on datasets saved before it was recorded.
   */
  roles?: Partial<Record<string, string>>;
  stats: LedgerStats;
  checks: Check[];
  /** The normalised ledger as gzip-compressed CSV (header line first). */
  csv: Blob;
};

/** A records table: the key/value preamble some record CSVs carry, then the table itself. */
export type ProcessedTable = {
  path: string;
  title?: string;
  meta: [string, string][];
  columns: string[];
  rows: string[][];
};

/** A document turned into Markdown, by docling's converters (text layer) or its on-device OCR. */
export type ProcessedDocument = {
  path: string;
  title?: string;
  /** The file's extension, lower case ("pdf", "html", "docx", "png"). */
  format: string;
  method: "docling" | "ocr";
  pages?: number;
  markdown: string;
};

/** A file or archive entry that was not read, and why (shown to the user). */
export type Skipped = { path: string; reason: string };

/** Everything one dropped file produced. */
export type JobResult = {
  ledger?: LedgerResult;
  tables: ProcessedTable[];
  documents: ProcessedDocument[];
  skipped: Skipped[];
  checks: Check[];
};

/** Page → worker. A `File` is structured-cloned into the worker; its bytes are read there, never on the page. */
export type ToWorker = { type: "process"; job: string; file: File } | { type: "cancel"; job: string };

/** Worker → page. Progress messages are throttled; `done` and `failed` always arrive, once per job. */
export type FromWorker =
  | { type: "kind"; job: string; kind: FileKind; note?: string }
  | { type: "progress"; job: string; stage: Stage; done: number; total: number; note?: string }
  | { type: "entries"; job: string; entries: { path: string; size: number; kind: FileKind }[] }
  | { type: "entry"; job: string; path: string; state: "working" | "done" | "skipped" | "failed"; note?: string }
  | { type: "models"; label: string; loaded: number; total: number }
  | { type: "done"; job: string; result: JobResult }
  | { type: "failed"; job: string; message: string };

/** A dataset as saved in this browser (IndexedDB): only the processed result, never the dropped files. */
export type StoredDataset = {
  id: string;
  name: string;
  createdAt: string;
  sources: { name: string; size: number; kind: FileKind }[];
  ledger: LedgerResult | null;
  tables: ProcessedTable[];
  documents: ProcessedDocument[];
  skipped: Skipped[];
  checks: Check[];
};

/** The list view of a saved dataset, without its contents. */
export type DatasetSummary = {
  id: string;
  name: string;
  createdAt: string;
  bytes: number;
  rows: number;
  tables: number;
  documents: number;
};
