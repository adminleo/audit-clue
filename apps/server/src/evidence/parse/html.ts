/**
 * HTML records (POs, goods receipts, registry extracts, correspondence exports): drop style/script/svg, then read
 * label → value pairs (label/value cells, two-cell table rows, "Label <b>value</b>"), tables with their heading,
 * and mail messages (From/Sent/To/Subject header table + body).
 */
import { type HTMLElement, NodeType, parse } from "node-html-parser";
import type { Field, Message, ParsedDoc, Table } from "../types.ts";

/** Collapses whitespace (incl. &nbsp;) so values and quotes match the normalised text. */
export const clean = (s: string) => s.replace(/[\s ]+/g, " ").trim();
const label = (s: string) =>
  clean(s)
    .replace(/[:·]+$/, "")
    .trim();

const BLOCK = new Set(["P", "DIV", "TR", "H1", "H2", "H3", "LI", "SECTION", "HEADER", "TABLE", "ASIDE", "BR"]);

/** Plain text with one line per block element and " | " between table cells. */
function toText(root: HTMLElement): string {
  const out: string[] = [];
  const walk = (node: HTMLElement) => {
    for (const child of node.childNodes) {
      if (child.nodeType === NodeType.TEXT_NODE) out.push(child.text);
      else if (child.nodeType === NodeType.ELEMENT_NODE) {
        const el = child as HTMLElement;
        if (el.tagName === "TD" || el.tagName === "TH") out.push(" | ");
        walk(el);
        if (BLOCK.has(el.tagName)) out.push("\n");
      }
    }
  };
  walk(root);
  return out
    .join("")
    .split("\n")
    .map((l) => clean(l.replace(/^(\s*\|\s*)+/, "")))
    .filter(Boolean)
    .join("\n");
}

/** The nearest h2/h3 sibling before the table, e.g. "Members" in a registry section. */
function headingBefore(table: HTMLElement): string | null {
  const siblings = table.parentNode?.childNodes ?? [];
  for (let i = siblings.indexOf(table) - 1; i >= 0; i--) {
    const el = siblings[i] as HTMLElement;
    if (el.nodeType !== NodeType.ELEMENT_NODE) continue;
    if (el.tagName === "H2" || el.tagName === "H3") return clean(el.text);
    if (el.tagName === "TABLE") return null;
  }
  return null;
}

export function parseHtml(html: string): ParsedDoc {
  const root = parse(html);
  for (const el of root.querySelectorAll("style, script, svg, noscript")) el.remove();
  const title = clean(root.querySelector("title")?.text ?? root.querySelector("h1")?.text ?? "");
  const body = root.querySelector("body") ?? root;

  const messages: Message[] = [];
  const inMessage = new Set<HTMLElement>();
  for (const table of body.querySelectorAll("table")) {
    const head = new Map<string, string>();
    for (const tr of table.querySelectorAll("tr")) {
      const th = tr.querySelector("th");
      const td = tr.querySelector("td");
      if (th && td) head.set(label(th.text).toLowerCase(), clean(td.text));
    }
    if (!head.has("from") || !head.has("to")) continue;
    const box = table.parentNode;
    if (!box) continue;
    inMessage.add(table);
    const text = box.childNodes
      .filter((n) => n !== table)
      .map((n) => (n.nodeType === NodeType.ELEMENT_NODE ? (n as HTMLElement) : null))
      .filter((n): n is HTMLElement => n !== null)
      .flatMap((n) => [...n.querySelectorAll("p")].map((p) => clean(p.text)).filter(Boolean));
    messages.push({
      from: head.get("from") ?? "",
      to: head.get("to") ?? "",
      sent: head.get("sent") ?? head.get("date") ?? "",
      subject: head.get("subject") ?? "",
      body: text.join("\n"),
    });
  }

  const fields: Field[] = [];
  const push = (l: string, v: string) => {
    const value = clean(v);
    if (l && value) fields.push({ label: label(l), value, page: null });
  };
  for (const cell of body.querySelectorAll(".cell, .party, .ref")) {
    const lb = cell.querySelector(".lb");
    const vl = cell.querySelector(".vl") ?? cell.querySelector(".a-name");
    if (lb && vl) push(lb.text, vl.text);
  }
  if (/^receipt\b/i.test(title)) {
    const merchant = body.querySelector(".c .name") ?? body.querySelector(".name");
    if (merchant) push("Merchant", merchant.text);
  }
  for (const table of body.querySelectorAll("table")) {
    if (inMessage.has(table) || table.querySelector("thead")) continue;
    for (const tr of table.querySelectorAll("tr")) {
      const cells = tr.childNodes.filter((n) => n.nodeType === NodeType.ELEMENT_NODE) as HTMLElement[];
      if (cells.length !== 2) continue;
      const [first, second] = [cells[0]!, cells[1]!];
      if (first.tagName === "TH" && second.tagName === "TD") {
        push(first.text, second.text);
      } else if (
        first.tagName === "TD" &&
        second.tagName === "TD" &&
        !tr.classNames.includes("pfrow") &&
        !/^synthetic challenge record$/i.test(clean(first.text)) &&
        clean(second.text)
      ) {
        push(first.text, second.text);
      }
    }
  }
  // "No. <b>PO-55597</b> · Order date <b>30 January 2025</b>", "Registration number <b>REG-…</b>"
  for (const b of body.querySelectorAll("b, strong")) {
    const siblings = b.parentNode?.childNodes ?? [];
    const prev = siblings[siblings.indexOf(b) - 1];
    if (prev?.nodeType === NodeType.TEXT_NODE) push(prev.text.split("·").pop() ?? "", b.text);
  }

  const tables: Table[] = [];
  if (body.classList.contains("t-expense_receipt") || /^Receipt\s+\S+/i.test(title)) {
    const merchant = body.querySelector(".name");
    if (merchant) push("Merchant", merchant.text);
    for (const tr of body.querySelectorAll("tr")) {
      const cells = tr.querySelectorAll("td");
      if (cells.length === 2 && /^(?:Total|Date|Receipt No\.)$/i.test(clean(cells[0]!.text))) {
        push(cells[0]!.text, cells[1]!.text);
      }
    }
  }
  for (const table of body.querySelectorAll("table")) {
    const thead = table.querySelector("thead");
    if (!thead) continue;
    const columns = thead.querySelectorAll("th").map((th) => clean(th.text));
    const rows = table
      .querySelectorAll("tbody tr")
      .map((tr) => tr.querySelectorAll("td").map((td) => clean(td.text)))
      .filter((r) => r.length);
    tables.push({ title: headingBefore(table), columns, rows, page: null });
  }

  return { format: "html", title, text: toText(body), fields, tables, messages };
}
