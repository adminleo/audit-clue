/**
 * Ledger recognition and a streaming ledger reader: finds the ledger's columns by flexible names, reads the (optionally
 * gzip-compressed) CSV as a stream, counts what it holds with exact decimal arithmetic, and writes a normalised copy
 * (snake_case columns, ISO dates, plain amounts) as gzip-compressed CSV. No DOM APIs: runs in a Web Worker and under Bun.
 */
import { CsvParser } from "./csv.ts";
import type { Check, LedgerResult, LedgerStats } from "./protocol.ts";

/** Indices into the header row. */
export type LedgerColumns = {
  entry: number;
  date: number;
  account: number;
  debit: number;
  credit: number;
  line?: number;
  preparer?: number;
  approver?: number;
  company?: number;
  memo?: number;
};

type Role = keyof LedgerColumns;

/** The names each role goes by, lower case without spaces or punctuation, best match first. */
const ROLES: { role: Role; label: string; names: string[] }[] = [
  {
    role: "entry",
    label: "entry number",
    names: [
      "entrynumber",
      "entryno",
      "entrynum",
      "entryid",
      "journalentrynumber",
      "journalentryno",
      "journalentryid",
      "journalentry",
      "journalnumber",
      "journalno",
      "journalid",
      "journal",
      "jenumber",
      "jeno",
      "jeid",
      "je",
      "entry",
      "transactionid",
      "transactionnumber",
      "transactionno",
      "voucher",
      "vouchernumber",
      "voucherno",
      "documentnumber",
      "documentno",
      "documentid",
    ],
  },
  {
    role: "date",
    label: "posting date",
    names: [
      "postingdate",
      "postdate",
      "posteddate",
      "transactiondate",
      "entrydate",
      "journaldate",
      "gldate",
      "bookingdate",
      "accountingdate",
      "effectivedate",
      "date",
      "posted",
    ],
  },
  {
    role: "account",
    label: "account",
    names: [
      "account",
      "accountnumber",
      "accountno",
      "accountnum",
      "accountcode",
      "accountid",
      "glaccount",
      "glaccountnumber",
      "glaccountno",
      "glaccountcode",
      "glcode",
      "ledgeraccount",
      "nominalaccount",
      "accountname",
      "glaccountname",
    ],
  },
  { role: "debit", label: "debit", names: ["debit", "debits", "dr", "debitamount", "debitamt", "debitvalue"] },
  { role: "credit", label: "credit", names: ["credit", "credits", "cr", "creditamount", "creditamt", "creditvalue"] },
  {
    role: "line",
    label: "line number",
    names: ["line", "lineno", "linenumber", "linenum", "lineitem", "entryline", "lineseq"],
  },
  {
    role: "preparer",
    label: "preparer",
    names: ["preparer", "preparedby", "createdby", "enteredby", "postedby", "user", "username"],
  },
  { role: "approver", label: "approver", names: ["approver", "approvedby", "authorizedby", "authorisedby"] },
  {
    role: "company",
    label: "company",
    names: ["company", "companyname", "entity", "entityname", "legalentity"],
  },
  {
    role: "memo",
    label: "memo",
    names: ["memo", "description", "linememo", "linedescription", "narrative", "narration", "remarks", "text", "note"],
  },
];

const REQUIRED: Role[] = ["entry", "date", "account", "debit", "credit"];

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

function matchRoles(header: string[]): Partial<Record<Role, number>> {
  const keys = header.map(normName);
  const used = new Set<number>();
  const found: Partial<Record<Role, number>> = {};
  for (const { role, names } of ROLES) {
    for (const name of names) {
      const at = keys.findIndex((k, i) => k === name && !used.has(i));
      if (at < 0) continue;
      found[role] = at;
      used.add(at);
      break;
    }
  }
  return found;
}

/** The ledger columns of `header`, or null when the entry, date, account, debit or credit column is missing. */
export function ledgerColumns(header: string[]): LedgerColumns | null {
  const found = matchRoles(header);
  const { entry, date, account, debit, credit } = found;
  if (entry === undefined || date === undefined || account === undefined) return null;
  if (debit === undefined || credit === undefined) return null;
  return { ...found, entry, date, account, debit, credit };
}

/** True when `header` has everything a ledger needs. */
export function isLedgerHeader(header: string[]): boolean {
  return ledgerColumns(header) !== null;
}

const roleLabel = (role: Role) => ROLES.find((r) => r.role === role)?.label ?? role;

/** Plain-English names of the required ledger columns that `header` lacks. */
export function missingLedgerColumns(header: string[]): string[] {
  const found = matchRoles(header);
  return REQUIRED.filter((role) => found[role] === undefined).map(roleLabel);
}

const joinWords = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

const snake = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

/** Unique snake_case names for a header row. */
function snakeColumns(header: string[]): string[] {
  const taken = new Set<string>();
  return header.map((name, i) => {
    const base = snake(name) || `column_${i + 1}`;
    let out = base;
    for (let n = 2; taken.has(out); n++) out = `${base}_${n}`;
    taken.add(out);
    return out;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Amounts: exact decimals as BigInt scaled by 10^DECIMALS (cents, with room for a few more digits).

const DECIMALS = 6;
const AMOUNT = /^(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d*))?$/;
const PLAIN_AMOUNT = /^-?\d+(?:\.\d+)?$/;

/** Reads `1234.5`, `1,234.50`, `-12.5`, `(12.00)`, `12.00-`; null when it is none of these. */
function parseAmount(raw: string): bigint | null {
  let s = raw.trim();
  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1).trim();
  } else if (s.startsWith("-") || s.startsWith("+")) {
    negative = s.startsWith("-");
    s = s.slice(1).trim();
  } else if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  const m = AMOUNT.exec(s);
  if (!m) return null;
  const whole = (m[1] ?? "").replaceAll(",", "");
  let frac = m[2] ?? "";
  if (whole === "" && frac === "") return null;
  if (frac.length > DECIMALS) {
    if (/[^0]/.test(frac.slice(DECIMALS))) return null; // more precision than we keep: say so rather than round
    frac = frac.slice(0, DECIMALS);
  }
  const value = BigInt((whole || "0") + frac.padEnd(DECIMALS, "0"));
  return negative ? -value : value;
}

/** A scaled amount as a plain decimal with at least two decimals: `-1234.50`. */
function formatAmount(value: bigint): string {
  const digits = (value < 0n ? -value : value).toString().padStart(DECIMALS + 1, "0");
  const frac = digits.slice(-DECIMALS).replace(/0+$/, "").padEnd(2, "0");
  return `${value < 0n ? "-" : ""}${digits.slice(0, -DECIMALS)}.${frac}`;
}

/** `1234567.5` -> `1,234,567.5` (what `toLocaleString("en-US")` would print, without going through a float). */
const groupDigits = (amount: string) => {
  const [whole = "", frac] = amount.replace("-", "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${amount.startsWith("-") ? "-" : ""}${grouped}${frac === undefined ? "" : `.${frac}`}`;
};

// ---------------------------------------------------------------------------------------------------------------------
// Dates.

const ISO_DATE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/;
const DOT_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[T ].*)?$/;
const YEAR_LAST_DATE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T ].*)?$/;
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isRealDate(y: number, m: number, d: number): boolean {
  if (y < 1 || m < 1 || m > 12 || d < 1) return false;
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  return d <= (m === 2 && leap ? 29 : (DAYS_IN_MONTH[m] ?? 0));
}

const isoDate = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/**
 * Reads dates one by one. `2025-01-31` and `31.01.2025` say their own order; `01/02/2025` does not, so the order of
 * slash dates is taken from the first date that gives it away (a part above 12). Until then ambiguous dates are only
 * guessed (month first) and the caller holds those rows back; `settle` records them once the order is known.
 */
class DateReader {
  /** The order of slash dates, once known. */
  order: "mdy" | "dmy" | null = null;
  /** The last `read` could not tell day from month yet: the returned text is a month-first guess. */
  ambiguous = false;
  /** A date had a day above 12 in the second place (month first) / the first place (day first). */
  sawMonthFirst = false;
  sawDayFirst = false;
  from: string | null = null;
  to: string | null = null;
  unreadable = 0;
  iso = 0;
  dot = 0;
  slash = 0;

  /** The ISO text for `raw` (or `raw` itself when it cannot be read). */
  read(raw: string): string {
    this.ambiguous = false;
    let m = ISO_DATE.exec(raw);
    if (m) return this.accept(+m[1]!, +m[2]!, +m[3]!, raw, "iso");
    m = DOT_DATE.exec(raw);
    if (m) return this.accept(+m[3]!, +m[2]!, +m[1]!, raw, "dot");
    m = YEAR_LAST_DATE.exec(raw);
    if (!m) return this.reject(raw);

    const a = +m[1]!;
    const b = +m[2]!;
    const y = +m[3]!;
    if (a > 12 && b > 12) return this.reject(raw);
    if (this.order === null) {
      if (a > 12) this.order = "dmy";
      else if (b > 12) this.order = "mdy";
    }
    if (a > 12) this.sawDayFirst = true;
    else if (b > 12) this.sawMonthFirst = true;

    if (this.order === null) {
      if (a < 1 || b < 1) return this.reject(raw);
      this.ambiguous = true;
      return isoDate(y, a, b);
    }
    return this.order === "mdy" ? this.accept(y, a, b, raw, "slash") : this.accept(y, b, a, raw, "slash");
  }

  /** Records a date that `read` had to guess, now that the order is known. */
  settle(iso: string): void {
    this.slash++;
    this.note(iso);
  }

  /** Decides the order when nothing in the data did. */
  assumeMonthFirst(): void {
    this.order ??= "mdy";
  }

  private accept(y: number, m: number, d: number, raw: string, kind: "iso" | "dot" | "slash"): string {
    if (!isRealDate(y, m, d)) return this.reject(raw);
    this[kind]++;
    const iso = isoDate(y, m, d);
    this.note(iso);
    return iso;
  }

  private reject(raw: string): string {
    this.unreadable++;
    return raw;
  }

  private note(iso: string): void {
    if (this.from === null || iso < this.from) this.from = iso;
    if (this.to === null || iso > this.to) this.to = iso;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The reader.

const NEEDS_QUOTE = /[",\r\n]/;
const OUT_CHUNK = 1 << 18;
const PROGRESS_EVERY = 5000;

const csvField = (f: string) => (NEEDS_QUOTE.test(f) ? `"${f.replaceAll('"', '""')}"` : f);

function isBlankRow(row: string[]): boolean {
  for (const f of row) if (f.trim() !== "") return false;
  return true;
}

/** An amount cell: its value and normalised text; blank is zero with empty text; null when unreadable. */
function readAmount(raw: string): { value: bigint; text: string } | null {
  const trimmed = raw.trim();
  if (trimmed === "") return { value: 0n, text: "" };
  const value = parseAmount(trimmed);
  if (value === null) return null;
  return { value, text: PLAIN_AMOUNT.test(trimmed) ? trimmed : formatAmount(value) };
}

/** Everything the ledger reader learns from the rows, and the normalised CSV lines it produces. */
class LedgerTally {
  readonly sourceColumns: string[];
  readonly columns: string[];
  readonly dates = new DateReader();
  rows = 0;

  private readonly width: number;
  readonly cols: LedgerColumns;
  private out: string[] = [];
  private head = 0;
  private outChars = 0;
  /** Lines held back while the order of slash dates is unknown, and where each one's date sits (-1: none). */
  private pending: string[] = [];
  private pendingAt: number[] = [];

  private debit = 0n;
  private credit = 0n;
  private currentEntry: string | null = null;
  private currentNet = 0n;
  private readonly entryNets = new Map<string, bigint>();
  private readonly accounts = new Set<string>();
  private readonly preparers = new Set<string>();
  private readonly approvers = new Set<string>();
  private readonly companies = new Map<string, number>();
  private badLines = 0;
  private badAmountLines = 0;
  private raggedLines = 0;
  private noEntryLines = 0;

  constructor(header: string[], cols: LedgerColumns) {
    this.cols = cols;
    this.sourceColumns = header;
    this.width = header.length;
    this.columns = snakeColumns(header);
    this.emit(this.columns.map(csvField).join(","));
  }

  add(row: string[]): void {
    if (isBlankRow(row)) return;
    this.rows++;
    const { cols, width, dates } = this;
    if (row.length !== width) this.raggedLines++;

    const parts = new Array<string>(width);
    for (let k = 0; k < width; k++) parts[k] = row[k] ?? "";

    // Amounts.
    const debit = readAmount(parts[cols.debit]!);
    const credit = readAmount(parts[cols.credit]!);
    const amountBad = debit === null || credit === null;
    if (debit) parts[cols.debit] = debit.text;
    if (credit) parts[cols.credit] = credit.text;
    const d = debit?.value ?? 0n;
    const c = credit?.value ?? 0n;
    this.debit += d;
    this.credit += c;

    // Date. Reading it may fix the order of slash dates, which releases the rows held back so far.
    const unreadableBefore = dates.unreadable;
    const orderBefore = dates.order;
    parts[cols.date] = dates.read(parts[cols.date]!.trim());
    const ambiguous = dates.ambiguous;
    if (orderBefore === null && dates.order !== null) this.release();

    if (amountBad) this.badAmountLines++;
    if (amountBad || dates.unreadable !== unreadableBefore) this.badLines++;

    // What the row says about entries, accounts, people and the company.
    const entry = (row[cols.entry] ?? "").trim();
    if (entry === "") {
      this.noEntryLines++;
    } else {
      if (entry !== this.currentEntry) {
        if (this.currentEntry !== null) this.entryNets.set(this.currentEntry, this.currentNet);
        this.currentEntry = entry;
        this.currentNet = this.entryNets.get(entry) ?? 0n;
      }
      this.currentNet += d - c;
    }
    this.count(this.accounts, row[cols.account]);
    if (cols.preparer !== undefined) this.count(this.preparers, row[cols.preparer]);
    if (cols.approver !== undefined) this.count(this.approvers, row[cols.approver]);
    if (cols.company !== undefined) {
      const company = (row[cols.company] ?? "").trim();
      if (company !== "") this.companies.set(company, (this.companies.get(company) ?? 0) + 1);
    }

    // The normalised line.
    for (let k = 0; k < width; k++) parts[k] = csvField(parts[k]!);
    const line = parts.join(",");
    if (ambiguous || this.pending.length > 0) {
      let at = -1;
      if (ambiguous) {
        at = 0;
        for (let k = 0; k < cols.date; k++) at += parts[k]!.length + 1;
      }
      this.pending.push(line);
      this.pendingAt.push(at);
    } else {
      this.emit(line);
    }
  }

  /** The next piece of normalised CSV (a few hundred KiB at most) once enough is ready, or any rest when `force`. */
  take(force: boolean): string | null {
    const waiting = this.out.length - this.head;
    if (waiting === 0 || (!force && this.outChars < OUT_CHUNK)) return null;
    let end = this.head;
    let chars = 0;
    while (end < this.out.length && chars < OUT_CHUNK) chars += this.out[end++]!.length + 1;
    const text = `${this.out.slice(this.head, end).join("\n")}\n`;
    this.head = end;
    this.outChars -= chars;
    if (this.head === this.out.length) {
      this.out = [];
      this.head = 0;
    }
    return text;
  }

  /** Ends the input: settles any order of slash dates still open, and returns the stats and checks. */
  finish(): { stats: LedgerStats; checks: Check[] } {
    if (this.dates.order === null) {
      this.dates.assumeMonthFirst();
      this.release();
    }
    if (this.currentEntry !== null) this.entryNets.set(this.currentEntry, this.currentNet);

    let unbalanced = 0;
    for (const net of this.entryNets.values()) if (net !== 0n) unbalanced++;
    let company: string | null = null;
    let best = 0;
    for (const [name, n] of this.companies) {
      if (n > best) {
        best = n;
        company = name;
      }
    }

    const stats: LedgerStats = {
      rows: this.rows,
      entries: this.entryNets.size,
      dateFrom: this.dates.from,
      dateTo: this.dates.to,
      debit: formatAmount(this.debit),
      credit: formatAmount(this.credit),
      unbalancedEntries: unbalanced,
      accounts: this.accounts.size,
      preparers: this.preparers.size,
      approvers: this.approvers.size,
      company,
    };
    return { stats, checks: this.checks(stats) };
  }

  private count(into: Set<string>, value: string | undefined): void {
    const v = (value ?? "").trim();
    if (v !== "") into.add(v);
  }

  private emit(line: string): void {
    this.out.push(line);
    this.outChars += line.length + 1;
  }

  /** The order of slash dates is known: write the held-back lines, with the held-back dates in their real order. */
  private release(): void {
    const dayFirst = this.dates.order === "dmy";
    for (let i = 0; i < this.pending.length; i++) {
      let line = this.pending[i]!;
      const at = this.pendingAt[i]!;
      if (at >= 0) {
        // The guess is `YYYY-MM-DD` with the two parts as written: month first. Day first swaps them in place.
        if (dayFirst)
          line = `${line.slice(0, at + 5)}${line.slice(at + 8, at + 10)}-${line.slice(at + 5, at + 7)}${line.slice(at + 10)}`;
        this.dates.settle(line.slice(at, at + 10));
      }
      this.emit(line);
    }
    this.pending = [];
    this.pendingAt = [];
  }

  private checks(stats: LedgerStats): Check[] {
    const { cols, dates } = this;
    const n = (v: number) => v.toLocaleString("en-US");
    const checks: Check[] = [];
    const src = this.sourceColumns;
    // The mapping is only worth saying for a column found under another name ("Journal" read as the entry number).
    const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const renamed = (["entry", "date", "account", "debit", "credit"] as const)
      .filter((role) => plain(src[cols[role]] ?? "") !== plain(roleLabel(role)))
      .map((role) => `"${src[cols[role]]}" read as the ${roleLabel(role)}`);
    checks.push({
      level: "ok",
      text: `Read ${n(src.length)} columns, including the entry number, posting date, account, debit and credit${renamed.length ? ` (${renamed.join(", ")})` : ""}.`,
    });
    for (const role of ["preparer", "approver", "company"] as const) {
      if (cols[role] === undefined) checks.push({ level: "warn", text: `No ${roleLabel(role)} column was found.` });
    }

    const lineWord = stats.rows === 1 ? "line" : "lines";
    const entryWord = stats.entries === 1 ? "entry" : "entries";
    checks.push({ level: "ok", text: `Read ${n(stats.rows)} ${lineWord} in ${n(stats.entries)} ${entryWord}.` });

    if (this.debit === this.credit) {
      checks.push({ level: "ok", text: `Debits equal credits: both total ${groupDigits(stats.debit)}.` });
    } else {
      const gap = formatAmount(this.debit > this.credit ? this.debit - this.credit : this.credit - this.debit);
      checks.push({
        level: "error",
        text: `Debits and credits do not match: debits total ${groupDigits(stats.debit)} and credits total ${groupDigits(stats.credit)}, a difference of ${groupDigits(gap)}.`,
      });
    }

    if (stats.unbalancedEntries > 0) {
      const u = stats.unbalancedEntries;
      checks.push({
        level: "warn",
        text: `${n(u)} of ${n(stats.entries)} ${entryWord} ${u === 1 ? "does" : "do"} not balance: the debits and credits differ.`,
      });
    } else {
      checks.push({ level: "ok", text: "Every entry balances: its debits equal its credits." });
    }

    checks.push(this.dateCheck());

    const many = (count: number, one: string, more: string) => `${n(count)} ${count === 1 ? one : more}`;
    if (this.badLines > 0) {
      checks.push({
        level: "warn",
        text: `${many(this.badLines, "line has", "lines have")} a date or an amount that could not be read (${n(dates.unreadable)} dates, ${n(this.badAmountLines)} amounts). Those values are kept as written.`,
      });
    } else {
      checks.push({ level: "ok", text: "Every date and amount could be read." });
    }
    if (this.raggedLines > 0) {
      checks.push({
        level: "warn",
        text: `${many(this.raggedLines, "line does", "lines do")} not have as many fields as the header row. Extra fields were dropped and missing ones left empty.`,
      });
    }
    if (this.noEntryLines > 0) {
      checks.push({
        level: "warn",
        text: `${many(this.noEntryLines, "line has", "lines have")} no entry number and cannot be matched to an entry.`,
      });
    }
    return checks;
  }

  private dateCheck(): Check {
    const { dates } = this;
    if (dates.from === null || dates.to === null) {
      return { level: "error", text: "No date in the ledger could be read, so it has no date range." };
    }
    const range = `Dates run from ${dates.from} to ${dates.to}`;
    const slashStyle = dates.order === "dmy" ? "day/month/year" : "month/day/year";
    const confirmed = dates.sawDayFirst || dates.sawMonthFirst;

    if (dates.slash > 0 && dates.sawDayFirst && dates.sawMonthFirst) {
      return {
        level: "warn",
        text: `${range}, but some dates are written day first and others month first. They were read as ${slashStyle}; the others were kept as written.`,
      };
    }
    if (dates.slash > 0 && !confirmed) {
      return {
        level: "warn",
        text: `${range}. The dates look like 05/06/2025 and none has a day above 12, so the order could not be confirmed. They were read as month/day/year; check this before relying on them.`,
      };
    }
    const styles: string[] = [];
    if (dates.iso > 0) styles.push("year-month-day");
    if (dates.dot > 0) styles.push("day.month.year");
    if (dates.slash > 0) styles.push(slashStyle);
    const why = dates.slash > 0 ? " (the order is certain: some dates have a day above 12)" : "";
    return { level: "ok", text: `${range}, written ${joinWords(styles)}${why}.` };
  }
}

const abortError = () => {
  const e = new Error("Reading the ledger was cancelled.");
  e.name = "AbortError";
  return e;
};

/** Reads a ledger CSV (optionally gzip-compressed) as a stream, and returns its stats, checks and normalised copy. */
export async function readLedger(
  source: ReadableStream<Uint8Array>,
  opts: { gzip: boolean; onProgress?: (rows: number) => void; signal?: AbortSignal },
): Promise<LedgerResult> {
  const { signal, onProgress } = opts;
  if (signal?.aborted) throw abortError();

  // The compression streams are typed for ArrayBuffer-backed chunks; file and fetch streams deliver exactly those.
  const bytes = source as ReadableStream<Uint8Array<ArrayBuffer>>;
  const unpacked = opts.gzip ? bytes.pipeThrough(new DecompressionStream("gzip")) : bytes;
  const reader = unpacked.pipeThrough(new TextDecoderStream()).getReader();
  const onAbort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", onAbort, { once: true });

  // The normalised CSV is written through a gzip compressor as it is made; its output is collected here.
  const compressor = new CompressionStream("gzip");
  const writer = compressor.writable.getWriter();
  const gzipped: Uint8Array[] = [];
  const collected = (async () => {
    const out = compressor.readable.getReader();
    for (;;) {
      const { done, value } = await out.read();
      if (done) return;
      gzipped.push(value);
    }
  })();
  collected.catch(() => undefined); // a failed read is reported below; this only stops an unhandled-rejection report
  const encoder = new TextEncoder();
  const drain = async (tally: LedgerTally, force: boolean) => {
    for (let text = tally.take(force); text !== null; text = tally.take(force)) {
      await writer.write(encoder.encode(text));
    }
  };

  let ok = false;
  try {
    const parser = new CsvParser();
    // Held in an object so the closure below can set it without the compiler narrowing it to `null`.
    const state: { tally: LedgerTally | null } = { tally: null };
    let reported = 0;

    const accept = (rows: string[][]) => {
      for (const row of rows) {
        if (state.tally === null) {
          if (isBlankRow(row)) continue;
          const cols = ledgerColumns(row);
          if (cols === null) throw notALedger(row);
          state.tally = new LedgerTally(row, cols);
        } else {
          state.tally.add(row);
        }
      }
    };

    for (;;) {
      const chunk = await reader.read().catch((err: unknown): never => {
        if (signal?.aborted) throw abortError();
        if (opts.gzip) {
          throw new Error("The ledger could not be unpacked: the gzip data is damaged or incomplete.", { cause: err });
        }
        throw err;
      });
      if (chunk.done) break;
      accept(parser.push(chunk.value));
      if (signal?.aborted) throw abortError();
      const { tally } = state;
      if (tally !== null) {
        if (onProgress && tally.rows - reported >= PROGRESS_EVERY) {
          reported = tally.rows;
          onProgress(reported);
        }
        await drain(tally, false);
      }
    }
    if (signal?.aborted) throw abortError();
    accept(parser.end());

    const { tally } = state;
    if (tally === null) throw new Error("The ledger file is empty: it has no rows.");
    if (tally.rows === 0) throw new Error("The ledger file has a header row but no lines below it.");
    const { stats, checks } = tally.finish();
    await drain(tally, true);
    await writer.close();
    await collected;
    ok = true;
    return {
      sourceColumns: tally.sourceColumns,
      columns: tally.columns,
      roles: Object.fromEntries(
        Object.entries(tally.cols)
          .filter((e): e is [string, number] => e[1] !== undefined)
          .map(([role, i]) => [role, tally.columns[i]!]),
      ),
      stats,
      checks,
      csv: new Blob(gzipped as BlobPart[], { type: "application/gzip" }),
    };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (!ok) {
      await reader.cancel().catch(() => undefined);
      await writer.abort().catch(() => undefined);
    }
  }
}

function notALedger(header: string[]): Error {
  const missing = missingLedgerColumns(header);
  const shown = header.filter((h) => h.trim() !== "").slice(0, 10);
  const more = header.length - shown.length;
  return new Error(
    `This file does not look like a ledger: it has no ${joinWords(missing)} column. ` +
      `A ledger needs an entry number, a date, an account, a debit and a credit. ` +
      `Its columns are ${joinWords(more > 0 ? [...shown, `${more} more`] : shown)}.`,
  );
}
