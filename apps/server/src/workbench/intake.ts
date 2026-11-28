/**
 * Intake: every file we were given, read once. A file is "Read ✓" when its labelled fields were found and
 * each sits verbatim in the file's text; otherwise "Check my reading" says why. Each field carries the span
 * of the original text it came from, so the split view can highlight it.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseHtml } from "node-html-parser";
import type { WbField, WbIntakeDoc, WbIntakeFile } from "@audit-clue/contracts";
import { parseFile } from "../evidence/parse/index.ts";
import { splitCsvLine } from "../ingest/index.ts";
import type { Facts } from "./facts.ts";
import { n } from "./format.ts";

export const LEDGER_FILE = "ledger";
type Read = Omit<WbIntakeFile, "status" | "why" | "decided" | "fields"> & {
  text: string;
  fields: WbField[];
  fieldCount: number;
  missing: number;
  reason: string | null;
};

const kindOf = (path: string): WbIntakeFile["kind"] =>
  path.endsWith(".pdf") ? "pdf" : path.endsWith(".html") ? "html" : "csv";

/** Finds each value in the text, in order, after its label when the label is printed too. */
function locate(text: string, pairs: { name: string; value: string }[]): { fields: WbField[]; missing: number } {
  const lower = text.toLowerCase();
  let from = 0;
  let missing = 0;
  const fields = pairs.map(({ name, value }) => {
    const labelAt = lower.indexOf(name.toLowerCase(), from);
    const start = lower.indexOf(value.toLowerCase(), labelAt >= 0 ? labelAt : from);
    const found = start >= 0 && value.trim() !== "";
    if (!found) missing++;
    else from = start + value.length;
    return {
      name,
      value,
      start: found ? start : null,
      end: found ? start + value.length : null,
      cell: null,
      confidence: found ? 1 : 0.3,
    };
  });
  return { fields, missing };
}

/** `<h3>label</h3><p>value</p>` sections (policies) the generic reader does not pair. */
function sectionPairs(html: string): { name: string; value: string }[] {
  return parseHtml(html)
    .querySelectorAll("h3")
    .flatMap((h) => {
      const v = h.nextElementSibling;
      return v && v.tagName === "P" ? [{ name: h.text.trim(), value: v.text.trim() }] : [];
    });
}

async function readRecord(f: Facts, path: string): Promise<Read> {
  const bytes = new Uint8Array(readFileSync(join(f.recordsDir, path)));
  const kind = kindOf(path);
  const base = { file_id: path, path, kind, title: path.split("/").pop()!, rows: null as number | null };
  if (kind === "csv") {
    const text = new TextDecoder().decode(bytes);
    // Records CSVs open with a short "Label,value" preamble and a blank line; plain CSVs (index.csv) start with the header.
    const lines = text.split("\n");
    const gap = lines.findIndex((l) => l.trim() === "");
    const blank = gap > 0 && gap <= 12 && lines.slice(0, gap).every((l) => splitCsvLine(l).length <= 2) ? gap : -1;
    const preamble = (blank > 0 ? lines.slice(0, blank) : []).flatMap((l) => {
      const [k, v = ""] = splitCsvLine(l);
      return k ? [{ name: k.trim(), value: v.trim() }] : [];
    });
    const body = lines.slice(blank + 1).filter((l) => l.trim());
    const header = body[0] ?? "";
    const pairs = [...preamble, { name: "Columns", value: header }];
    const { fields, missing } = locate(text, pairs);
    return {
      ...base,
      title: preamble.find((p) => p.name === "Record")?.value ?? base.title,
      rows: Math.max(body.length - 1, 0),
      text,
      fields,
      fieldCount: fields.length,
      missing,
      reason: header ? null : "no table header found",
    };
  }
  const parsed = await parseFile(bytes, base.title, kind === "pdf" ? "application/pdf" : "text/html");
  const text = parsed?.text ?? "";
  // A policy PDF is the printed twin of a policy page: read it for the same rule lines (the generic pairs on
  // these layouts are page furniture such as "Page 1 of 1").
  const rules = kind === "pdf" ? f.policies.filter((p) => p.pdf_path === path) : [];
  const pairs = rules.length
    ? rules.map((p) => ({ name: p.label, value: p.value }))
    : [
        ...(parsed?.fields ?? []).map((x) => ({ name: x.label, value: x.value })),
        ...(kind === "html" ? sectionPairs(new TextDecoder().decode(bytes)) : []),
      ]
        .filter((p, i, all) => all.findIndex((q) => q.name === p.name && q.value === p.value) === i)
        // Page furniture ("Page 1 of 1" in every footer) is not something the file says.
        .filter((p) => !/^page \d+ of \d+$/i.test(p.value.trim()));
  const { fields, missing } = locate(text, pairs);
  const reason =
    text.trim().length < 40
      ? "no text layer: the scan needs OCR"
      : !fields.length
        ? "no labelled fields found"
        : missing
          ? `${n(missing)} of ${n(fields.length)} fields not found verbatim`
          : null;
  const title = rules[0] ? `${rules[0].title} ${rules[0].doc} (printed)` : parsed?.title || base.title;
  return { ...base, title, text, fields, fieldCount: fields.length, missing, reason };
}

async function readLedger(f: Facts, ledgerPath: string): Promise<Read> {
  const [s] = await f.db.rows<{ entries: number; first: string; last: string; sources: number; preparers: number }>(
    `SELECT toUInt32(uniqExact(tx_id)) AS entries, toString(min(posting_date)) AS first, toString(max(posting_date)) AS last,
       toUInt32(uniqExact(source)) AS sources, toUInt32(uniqExact(preparer)) AS preparers FROM ledger`,
  );
  const header = existsSync(ledgerPath)
    ? (Bun.gunzipSync(new Uint8Array(readFileSync(ledgerPath))) as Uint8Array)
    : new Uint8Array();
  const head = new TextDecoder().decode(header.slice(0, 4000)).split("\n").slice(0, 12).join("\n");
  const summary = [
    `Lines: ${n(f.ledgerLines)}`,
    `Entries: ${n(s?.entries ?? 0)}`,
    `Posting dates: ${s?.first} – ${s?.last}`,
    `Sources: ${n(s?.sources ?? 0)}`,
    `Preparers: ${n(s?.preparers ?? 0)}`,
  ].join("\n");
  const text = `${summary}\n\n${head}`;
  const pairs = summary.split("\n").map((l) => {
    const [name, value] = l.split(": ");
    return { name: name!, value: value! };
  });
  pairs.push({ name: "Columns", value: head.split("\n")[0] ?? "" });
  const { fields, missing } = locate(text, pairs);
  return {
    file_id: LEDGER_FILE,
    path: "ledger.csv.gz",
    kind: "ledger",
    title: "General ledger",
    rows: f.ledgerLines,
    text,
    fields,
    fieldCount: fields.length,
    missing,
    reason: null,
  };
}

/** Reads every file once per dataset; the result is cached by the caller. */
export async function readAll(f: Facts, ledgerPath: string): Promise<Read[]> {
  const files = ["index.csv", ...f.recordFiles];
  return [await readLedger(f, ledgerPath), ...(await Promise.all(files.map((p) => readRecord(f, p))))];
}

export function toFile(r: Read, decidedReading: WbIntakeFile["decided"]): WbIntakeFile {
  return {
    file_id: r.file_id,
    path: r.path,
    kind: r.kind,
    title: r.title,
    status: r.reason && !decidedReading ? "check" : "read",
    why: r.reason,
    fields: r.fieldCount,
    rows: r.rows,
    decided: decidedReading,
  };
}

export function toDoc(r: Read, decidedReading: WbIntakeFile["decided"]): WbIntakeDoc {
  return {
    file: toFile(r, decidedReading),
    original: {
      text: r.text,
      table: null,
      raw_url: r.kind === "ledger" ? null : `/api/zip/${r.path}?raw=1`,
    },
    fields: r.fields,
  };
}

export type IntakeRead = Read;
