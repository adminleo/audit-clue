/** Records-style CSV: a metadata preamble (Record, Source, Number, Filter, …), a blank line, then one or more tables. */
import { splitCsvLine } from "../../ingest/index.ts";
import type { ParsedDoc, Table } from "../types.ts";

export function parseCsv(text: string): ParsedDoc {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[][] = [];
  let cur: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") {
      if (cur.length) {
        blocks.push(cur);
        cur = [];
      }
    } else {
      cur.push(line);
    }
  }
  if (cur.length) blocks.push(cur);

  // First block is metadata preamble when there is at least one table block after a blank line.
  const hasBlank = lines.some((l) => l.trim() === "");
  const preamble = hasBlank && blocks.length >= 2 ? blocks[0]! : [];
  const tableBlocks = preamble.length ? blocks.slice(1) : blocks;

  const fields = preamble
    .map((l) => splitCsvLine(l))
    .filter((cells) => cells.length >= 2 && cells[0]?.trim())
    .map(([label, ...rest]) => ({ label: label!.trim(), value: rest.join(",").trim(), page: null }));

  const title = fields.find((f) => f.label.toLowerCase() === "record")?.value ?? "";
  const tables: Table[] = [];
  const textParts: string[] = preamble.length ? [...preamble] : [];

  for (const block of tableBlocks) {
    if (!block.length) continue;
    // A single-cell heading line before the column header (e.g. "HR actions on the employee record").
    let sectionTitle: string | null = tables.length === 0 ? title : null;
    let headerIdx = 0;
    const firstCells = splitCsvLine(block[0]!).map((c) => c.trim());
    if (block.length >= 2 && firstCells.length === 1 && splitCsvLine(block[1]!).length >= 2) {
      sectionTitle = firstCells[0]!;
      headerIdx = 1;
    }
    const columns = splitCsvLine(block[headerIdx] ?? "").map((c) => c.trim());
    const rows = block
      .slice(headerIdx + 1)
      .map((l) => splitCsvLine(l).map((c) => c.trim()))
      .filter((r) => r.some((c) => c !== ""));

    if (columns.length) tables.push({ title: sectionTitle, columns, rows, page: null });
    if (textParts.length) textParts.push("");
    if (headerIdx === 1) textParts.push(block[0]!);
    textParts.push(block[headerIdx] ?? "", ...rows.map((r) => r.join(" | ")));
  }

  // One-row record tables (supplier master, personnel export) and 2-column FIELD/VALUE exports read as label → value too.
  for (const t of tables) {
    if (
      t.columns.length === 2 &&
      /^(?:field|key|attribute|label|property|column|parameter)$/i.test(t.columns[0] ?? "") &&
      /^(?:value|val|data|entry|content)$/i.test(t.columns[1] ?? "")
    ) {
      for (const r of t.rows) {
        const label = r[0] ?? "";
        const value = r[1] ?? "";
        if (label && value) fields.push({ label, value, page: null });
      }
    } else if (
      t.rows.length === 1 &&
      (tables.length === 1 ||
        !t.columns.some((c) => /^(?:changed[\s_]by|hr[\s_]action|stores[\s_]log|contract[\s_]type)$/i.test(c)))
    ) {
      t.columns.forEach((label, i) => {
        const value = t.rows[0]![i] ?? "";
        if (label && value) fields.push({ label, value, page: null });
      });
    }
  }

  return {
    format: "csv",
    title,
    text: textParts.join("\n"),
    fields,
    tables,
    messages: [],
  };
}
