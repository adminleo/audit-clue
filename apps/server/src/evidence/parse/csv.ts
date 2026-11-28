/** Records-style CSV: a metadata preamble (Record, Source, Number, Filter, …), a blank line, then one table. */
import { splitCsvLine } from "../../ingest/index.ts";
import type { ParsedDoc } from "../types.ts";

export function parseCsv(text: string): ParsedDoc {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blank = lines.findIndex((l) => l.trim() === "");
  const preamble = blank === -1 ? [] : lines.slice(0, blank);
  const start = blank === -1 ? 0 : blank + 1;
  const columns = splitCsvLine(lines[start] ?? "").map((c) => c.trim());
  const rows = lines
    .slice(start + 1)
    .filter((l) => l.trim())
    .map((l) => splitCsvLine(l).map((c) => c.trim()));

  const fields = preamble
    .map((l) => splitCsvLine(l))
    .filter((cells) => cells.length >= 2 && cells[0]?.trim())
    .map(([label, ...rest]) => ({ label: label!.trim(), value: rest.join(",").trim(), page: null }));
  // A one-row table is a record (supplier master, onboarding form): read it as label → value too.
  if (rows.length === 1) {
    columns.forEach((label, i) => {
      const value = rows[0]![i] ?? "";
      if (label && value) fields.push({ label, value, page: null });
    });
  }
  const title = fields.find((f) => f.label.toLowerCase() === "record")?.value ?? "";
  return {
    format: "csv",
    title,
    text: [...preamble, "", lines[start] ?? "", ...rows.map((r) => r.join(" | "))].join("\n"),
    fields,
    tables: columns.length ? [{ title, columns, rows, page: null }] : [],
    messages: [],
  };
}
