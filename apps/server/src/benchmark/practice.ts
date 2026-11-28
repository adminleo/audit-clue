/**
 * Zero-dependency loader for real free downloads (`ledger.csv.gz` + `records.zip`) into `FreeRecords`.
 * Uses Node's built-in `zlib` so Practice cache replay works identically on Linux, macOS, and Windows.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { parseRecordCsv, splitCsvLine } from "../ingest/index.ts";
import type {
  AccessRightRow,
  AuthorityRow,
  CustomerRow,
  DelegationRow,
  DisclosureRow,
  FreeRecords,
  ItemMasterRow,
  LedgerLine,
  StaffRow,
  SupplierRow,
  VerifiedLabels,
} from "./types.ts";

/** Minimal ZIP reader supporting stored (method 0) and deflated (method 8) entries via `node:zlib`. */
export function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory (EOCD) signature 0x06054b50 scanning backward from EOF.
  const minOffset = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("invalid zip archive: missing EOCD");

  const cdEntries = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);

  for (let i = 0; i < cdEntries; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/")) continue;
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const slice = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) entries.set(name, Buffer.from(slice));
    else if (method === 8) entries.set(name, inflateRawSync(slice));
  }
  return entries;
}

function parseCsvRows(raw: string): Record<string, string>[] {
  const { columns, body } = parseRecordCsv(raw);
  if (!body.trim()) return [];
  return body
    .split("\n")
    .filter((l) => l.trim())
    .map((line) => {
      const cells = splitCsvLine(line);
      const row: Record<string, string> = {};
      columns.forEach((col, i) => {
        row[col] = (cells[i] ?? "").trim();
      });
      return row;
    });
}

/** Converts MM/DD/YYYY (Cortea ledger format) or YYYY-MM-DD into ISO YYYY-MM-DD. */
function toIsoDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return s;
  return `${m[3]!}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
}

/** Loads free records from a directory containing `ledger.csv.gz` (or `ledger.csv`) and `records.zip`. */
export function loadFreeRecordsFromDir(rawDir: string): FreeRecords {
  const dir = resolve(rawDir);
  const gzPath = join(dir, "ledger.csv.gz");
  const csvPath = join(dir, "ledger.csv");
  const zipPath = join(dir, "records.zip");

  let ledgerRaw: string;
  if (existsSync(gzPath)) ledgerRaw = gunzipSync(readFileSync(gzPath)).toString("utf8");
  else if (existsSync(csvPath)) ledgerRaw = readFileSync(csvPath, "utf8");
  else throw new Error(`missing ledger.csv.gz or ledger.csv in ${dir}`);

  const lines = ledgerRaw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => l.trim());
  const hdr = splitCsvLine(lines[0] ?? "").map((h) => h.trim().toLowerCase());
  const idx = (name: string) => hdr.indexOf(name.toLowerCase());

  const iEntry = idx("Entry number");
  const iLine = idx("Line");
  const iLineId = idx("Line ID");
  const iParent = idx("Parent line ID");
  const iDate = idx("Posting date");
  const iSource = idx("Source");
  const iDoc = idx("Document number");
  const iMemo = idx("Memo");
  const iAcc = idx("Account");
  const iDebit = idx("Debit");
  const iCredit = idx("Credit");
  const iPrep = idx("Preparer");
  const iAppr = idx("Approver");
  const iCompany = idx("Company");
  const iPrepId = idx("Preparer ID");
  const iApprId = idx("Approver ID");

  let companyName = "Unknown Company";
  const ledger: LedgerLine[] = [];
  for (let r = 1; r < lines.length; r++) {
    const c = splitCsvLine(lines[r]!);
    if (r === 1 && iCompany >= 0 && c[iCompany]?.trim()) companyName = c[iCompany]!.trim();
    const debit = Number((c[iDebit] ?? "").replaceAll(",", "")) || 0;
    const credit = Number((c[iCredit] ?? "").replaceAll(",", "")) || 0;
    const approver = (c[iAppr] ?? "").trim();
    const prepId = (c[iPrepId] ?? "").trim();
    const apprId = (c[iApprId] ?? "").trim();
    ledger.push({
      entryNumber: (c[iEntry] ?? "").trim(),
      line: Number(c[iLine] ?? "1") || 1,
      lineId: (c[iLineId] ?? "").trim(),
      parentLineId: (c[iParent] ?? "").trim(),
      postingDate: toIsoDate(c[iDate] ?? ""),
      source: (c[iSource] ?? "").trim(),
      documentNumber: (c[iDoc] ?? "").trim(),
      memo: (c[iMemo] ?? "").trim(),
      account: (c[iAcc] ?? "").trim(),
      debit,
      credit,
      preparer: (c[iPrep] ?? "").trim(),
      approver: approver || null,
      preparerId: prepId || null,
      approverId: apprId || null,
    });
  }

  const zip = existsSync(zipPath) ? readZipEntries(readFileSync(zipPath)) : new Map<string, Buffer>();
  const readZipText = (path: string) => zip.get(path)?.toString("utf8") ?? "";

  const staff: StaffRow[] = parseCsvRows(readZipText("company/staff-directory.csv")).map((r) => ({
    personId: r.person_id ?? "",
    employeeNo: r.employee_no ?? "",
    name: r.name ?? "",
    title: r.title ?? "",
    department: r.department ?? "",
    site: r.site ?? "",
    managerId: r.manager || null,
  }));

  const suppliers: SupplierRow[] = parseCsvRows(readZipText("company/supplier-list.csv")).map((r) => ({
    supplierId: r.supplier_id ?? "",
    name: r.name ?? "",
    category: (r.category === "services" ? "services" : "goods") as "goods" | "services",
    city: r.city ?? "",
  }));

  const customers: CustomerRow[] = parseCsvRows(readZipText("company/customer-list.csv")).map((r) => ({
    customerId: r.customer_id ?? "",
    name: r.name ?? "",
    city: r.city ?? "",
  }));

  const authority: AuthorityRow[] = parseCsvRows(
    readZipText("authority_matrix/all.csv") || readZipText("company/authority-matrix.csv"),
  ).map((r) => ({
    role: r.role ?? "",
    title: r.title ?? "",
    approvalLimit: r.approval_limit ?? "",
    scope: r.scope ?? "",
  }));

  const accessRights: AccessRightRow[] = parseCsvRows(
    readZipText("access_rights/all.csv") || readZipText("company/access-rights.csv"),
  ).map((r) => ({
    role: r.role ?? "",
    title: r.title ?? "",
    right: r.right ?? "",
  }));

  const delegations: DelegationRow[] = parseCsvRows(readZipText("delegations/all.csv")).map((r) => ({
    from: r.from ?? "",
    to: r.to ?? "",
    validFrom: r.valid_from ?? "",
    validTo: r.valid_to ?? "",
    scope: r.scope ?? "",
  }));

  const disclosures: DisclosureRow[] = parseCsvRows(readZipText("disclosures/all.csv")).map((r) => ({
    filedOn: r.filed_on ?? "",
    employee: r.employee ?? "",
    supplier: r.supplier ?? "",
    supplierId: r.supplier_id ?? "",
    nature: r.nature ?? "",
  }));

  const itemMaster: ItemMasterRow[] = parseCsvRows(readZipText("item_master/list.csv")).map((r) => ({
    item: r.item ?? "",
    description: r.description ?? "",
    unit: r.unit ?? "",
    standardCost: Number((r.standard_cost ?? "").replaceAll(",", "")) || 0,
  }));

  const policies: Record<string, string> = {};
  for (const [name, content] of zip) {
    if (name.startsWith("policy/") && name.endsWith(".html")) {
      policies[name] = content.toString("utf8");
    }
  }

  // Infer fiscal year-end from the majority posting year in the ledger (fallback 2025-12-31).
  const years = ledger.map((l) => l.postingDate.slice(0, 4)).filter((y) => /^\d{4}$/.test(y));
  const minYear = years.length ? years.reduce((a, b) => (a < b ? a : b)) : "2025";

  return {
    companyName,
    fiscalYearEnd: `${minYear}-12-31`,
    ledger,
    staff,
    suppliers,
    customers,
    authority,
    accessRights,
    delegations,
    disclosures,
    itemMaster,
    policies,
  };
}

/** Loads optional externally verified labels for Practice evaluation (never required). */
export function loadVerifiedLabels(labelsPath: string): VerifiedLabels {
  const parsed = JSON.parse(readFileSync(resolve(labelsPath), "utf8")) as VerifiedLabels;
  if (!Array.isArray(parsed.culprits)) throw new Error("verified labels must contain a culprits array");
  return parsed;
}
