/**
 * PDF text layer (unpdf / pdf.js, pure JS). Positioned text items are grouped into lines; a caps label with a
 * value directly below it ("PAYMENT TERMS" / "30 days") or to its right on the same line ("Total due" /
 * "USD 2,524.28") becomes a field; a caps header line with aligned rows below it becomes a table.
 */
import { getDocumentProxy } from "unpdf";
import type { Field, ParsedDoc, Table } from "../types.ts";
import { clean } from "./html.ts";

type Item = { str: string; x: number; y: number; w: number; page: number };

const isLabel = (s: string) => /^[A-Z][A-Z .&/()-]{1,40}$/.test(s) && /[A-Z]{2}/.test(s);
const SAME_LINE = 2;
const BELOW_MAX = 30;

function lines(items: Item[]): Item[][] {
  const sorted = [...items].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const out: Item[][] = [];
  for (const it of sorted) {
    const last = out.at(-1);
    if (last && last[0]!.page === it.page && Math.abs(last[0]!.y - it.y) <= SAME_LINE) last.push(it);
    else out.push([it]);
  }
  return out.map((l) => l.sort((a, b) => a.x - b.x));
}

export function layoutPdf(items: Item[]): Omit<ParsedDoc, "format" | "title"> {
  const words = items.filter((i) => clean(i.str));
  const rows = lines(words);
  const fields: Field[] = [];
  const tables: Table[] = [];
  const used = new Set<Item>();

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    // Table: ≥3 caps headers on one line, followed by lines with ≥3 cells.
    if (row.length >= 3 && row.every((i) => isLabel(clean(i.str)))) {
      const columns = row.map((i) => clean(i.str));
      const body: string[][] = [];
      for (let n = r + 1; n < rows.length && rows[n]!.length >= 3 && rows[n]![0]!.page === row[0]!.page; n++) {
        const cells = columns.map(() => "");
        for (const it of rows[n]!) {
          const right = it.x + it.w;
          // Right-aligned numbers end under their header's right edge; text starts under its left edge.
          let best = 0;
          let dist = Infinity;
          row.forEach((h, k) => {
            const d = Math.min(Math.abs(h.x - it.x), Math.abs(h.x + h.w - right));
            if (d < dist) [best, dist] = [k, d];
          });
          cells[best] = clean(`${cells[best]} ${it.str}`);
          used.add(it);
        }
        body.push(cells);
      }
      row.forEach((i) => used.add(i));
      tables.push({ title: null, columns, rows: body, page: row[0]!.page });
      continue;
    }
    for (const it of row) {
      const text = clean(it.str);
      if (used.has(it) || !/^[A-Za-z][A-Za-z .&/()-]{1,40}$/.test(text)) continue;
      const right = row.find((o) => o !== it && o.x > it.x && !used.has(o));
      const below = rows
        .slice(r + 1)
        .filter((l) => l[0]!.page === it.page && it.y - l[0]!.y <= BELOW_MAX)
        .flat()
        .find((o) => Math.abs(o.x - it.x) <= 3);
      if (isLabel(text) && below && !isLabel(clean(below.str)) && !used.has(below)) {
        fields.push({ label: text, value: clean(below.str), page: it.page });
        used.add(it).add(below);
      } else if (!isLabel(text) && right && /\d/.test(right.str) && row.length === 2) {
        fields.push({ label: text, value: clean(right.str), page: it.page });
        used.add(it).add(right);
      }
    }
  }
  const text = rows.map((l) => l.map((i) => clean(i.str)).join(" | ")).join("\n");
  return { text, fields, tables, messages: [] };
}

export async function parsePdf(bytes: Uint8Array): Promise<ParsedDoc> {
  // pdf.js takes ownership of (detaches) the buffer it is given; keep the caller's bytes usable.
  const pdf = await getDocumentProxy(bytes.slice());
  const items: Item[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    const content = await (await pdf.getPage(page)).getTextContent();
    for (const it of content.items) {
      if (!("str" in it)) continue;
      items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, page });
    }
  }
  const layout = layoutPdf(items);
  const title = layout.text.split("\n").find((l) => /invoice|order|receipt|statement|certificate/i.test(l)) ?? "";
  return { format: "pdf", title: clean(title.replaceAll("|", " ")), ...layout };
}
