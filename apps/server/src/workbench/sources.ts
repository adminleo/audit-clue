/**
 * Source views for the evidence drawer. Every chip and every clickable number in the workbench carries a
 * `source_id`; this resolves it to the exact rows (or the document passage) behind it, a chart only where
 * the shape is the story, and "How this was computed" (the rule in words plus the query).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { WbOriginal, WbRows, WbSourceView } from "@audit-clue/contracts";
import { parseFile } from "../evidence/parse/index.ts";
import type { Analysis } from "./analysis.ts";
import { amount, month, n, of, usd } from "./format.ts";
import { rightsOf } from "./rules.ts";
import { accountCode, accountName, type Hit } from "./tests.ts";

export class SourceNotFound extends Error {}

const ROW_LIMIT = 200;
const PASSAGE_LIMIT = 30_000;

type Col = [label: string, numeric?: boolean, mono?: boolean];
const rows = (
  cols: Col[],
  body: { cells: string[]; highlight?: boolean; note?: string | null }[],
  total = body.length,
): WbRows => ({
  columns: cols.map(([label, numeric = false, mono = false]) => ({ label, numeric, mono: mono || numeric })),
  rows: body
    .slice(0, ROW_LIMIT)
    .map((r) => ({ cells: r.cells, highlight: r.highlight ?? false, note: r.note ?? null })),
  total,
  shown: Math.min(body.length, ROW_LIMIT),
});

const view = (
  v: Partial<WbSourceView> & Pick<WbSourceView, "source_id" | "title" | "scope" | "computed">,
): WbSourceView => ({
  chart: null,
  rows: null,
  passage: null,
  original: null,
  originals: [],
  entries: [],
  started_by: [],
  more: null,
  ...v,
});

/** How an original file is shown, from its name or content type. */
export function originalKind(name: string, contentType = ""): WbOriginal["kind"] {
  const n = name.toLowerCase();
  const ct = contentType.toLowerCase();
  if (n.endsWith(".pdf") || ct.includes("pdf")) return "pdf";
  if (n.endsWith(".html") || n.endsWith(".htm") || ct.includes("html")) return "html";
  if (n.endsWith(".csv") || ct.includes("csv")) return "csv";
  if (/\.(png|jpe?g|gif|webp)$/.test(n) || ct.startsWith("image/")) return "image";
  return "text";
}

type LedgerLine = {
  tx: string;
  day: string;
  doc: string;
  account: string;
  debit: number | null;
  credit: number | null;
  memo: string;
  preparer: string;
  approver: string;
};

const LINES_SQL = `SELECT tx_id AS tx, toString(posting_date) AS day, document_number AS doc, toString(account) AS account,
  toFloat64(debit) AS debit, toFloat64(credit) AS credit, memo, preparer, approver
FROM ledger WHERE tx_id IN {ids:Array(String)} ORDER BY tx_id, line`;

async function ledgerLines(a: Analysis, txIds: string[]): Promise<LedgerLine[]> {
  return txIds.length ? a.facts.db.rows<LedgerLine>(LINES_SQL, { ids: txIds }) : [];
}

const signed = (l: LedgerLine) => (l.debit ? amount(l.debit) : l.credit ? `−${amount(l.credit)}` : "");

/** Ledger lines as rows; `compact` keeps document, account and amount (one entry, a narrow drawer). */
function lineRows(
  lines: LedgerLine[],
  highlight: (l: LedgerLine) => boolean = () => false,
  total = lines.length,
  compact = false,
): WbRows {
  const account = (l: LedgerLine) => `${accountCode(l.account)} ${accountName(l.account)}`;
  return rows(
    compact
      ? [
          ["Document", false, true],
          ["Account", false, true],
          ["Amount", true],
        ]
      : [
          ["Entry", false, true],
          ["Date", false, true],
          ["Document", false, true],
          ["Account", false, true],
          ["Amount", true],
        ],
    lines.map((l) => ({
      cells: compact ? [l.doc, account(l), signed(l)] : [l.tx, l.day, l.doc, account(l), signed(l)],
      highlight: highlight(l),
    })),
    total,
  );
}

function hitRows(a: Analysis, hits: Hit[], withWho: boolean): WbRows {
  const name = (p: string) => a.facts.people.get(p)?.name ?? p;
  const sorted = [...hits].sort((x, y) => Number(!!x.explained) - Number(!!y.explained) || y.amount - x.amount);
  return rows(
    [
      ["Entry", false, true],
      ["Date", false, true],
      ...(withWho ? ([["Who"]] as Col[]) : []),
      ["What"],
      ["Amount", true],
      ["Explained"],
    ],
    sorted.map((h) => ({
      cells: [
        h.tx_ids.join(" · "),
        h.day,
        ...(withWho ? [[...h.actors, ...h.keyed].map(name).join(", ") || "—"] : []),
        h.detail,
        amount(h.amount),
        h.explained ?? "—",
      ],
      highlight: !h.explained,
    })),
  );
}

async function payroll(a: Analysis, emp: string, id: string): Promise<WbSourceView> {
  const run = a.run("pay_spike");
  const months = await a.facts.db.rows<{ m: string; wages: number }>(
    `SELECT toString(toStartOfMonth(posting_date)) AS m, sumIf(toFloat64(ifNull(debit, 0)), account ILIKE '%wages%') AS wages
     FROM ledger WHERE source = 'Payroll' AND extract(memo, 'employee ([0-9]+)') = {emp:String} GROUP BY m ORDER BY m`,
    { emp },
  );
  if (!months.length) throw new SourceNotFound(`no payroll for employee ${emp}`);
  const spikes = run.hits.filter((h) => h.meta.emp === emp);
  const spikeMonths = new Set(spikes.map((h) => String(h.meta.month)));
  const lines = await ledgerLines(
    a,
    spikes.flatMap((h) => h.tx_ids),
  );
  const pid = a.facts.byEmployeeNo.get(emp);
  const entries = await a.facts.db.rows<{ n: number }>(
    "SELECT toUInt32(uniqExact(tx_id)) AS n FROM ledger WHERE source = 'Payroll' AND extract(memo, 'employee ([0-9]+)') = {emp:String}",
    { emp },
  );
  return view({
    source_id: id,
    title: "Source · Payroll",
    scope: `Employee ${emp}${pid ? ` (${a.facts.people.get(pid)?.name})` : ""} · ${month(months[0]!.m)} – ${month(months.at(-1)!.m)}`,
    chart: {
      title: "Wages per month",
      unit: "USD",
      bars: months.map((m) => ({
        label: month(m.m),
        value: m.wages,
        highlight: spikeMonths.has(m.m),
        value_label: spikeMonths.has(m.m) ? usd(m.wages) : null,
      })),
    },
    rows: lines.length ? lineRows(lines, () => false, lines.length, true) : null,
    more: { label: `Open all ${n(entries[0]?.n ?? 0)} payslip entries →`, source_id: `payslips:${emp}` },
    computed: { rule: run.rule, query: run.query },
  });
}

async function payslips(a: Analysis, emp: string, id: string): Promise<WbSourceView> {
  const lines = await a.facts.db.rows<LedgerLine>(
    `SELECT tx_id AS tx, toString(posting_date) AS day, document_number AS doc, toString(account) AS account,
       toFloat64(debit) AS debit, toFloat64(credit) AS credit, memo, preparer, approver
     FROM ledger WHERE source = 'Payroll' AND extract(memo, 'employee ([0-9]+)') = {emp:String} ORDER BY posting_date, tx_id, line`,
    { emp },
  );
  const spikes = new Set(a.run("pay_spike").hits.flatMap((h) => (h.meta.emp === emp ? h.tx_ids : [])));
  return view({
    source_id: id,
    title: "Source · Payroll",
    scope: `Employee ${emp} · ${n(new Set(lines.map((l) => l.tx)).size)} payslip entries, ${n(lines.length)} lines`,
    rows: lineRows(lines, (l) => spikes.has(l.tx)),
    computed: {
      rule: "Every payroll line whose memo names this employee number.",
      query: "SELECT * FROM ledger WHERE source = 'Payroll' AND extract(memo, 'employee ([0-9]+)') = {emp}",
    },
  });
}

/** Ten equal bands from 0 to the limit; the last band (just under the limit) is the one that matters. */
function bunching(amounts: number[], limit: number) {
  const width = limit / 10;
  return Array.from({ length: 10 }, (_, i) => {
    const lo = i * width;
    const count = amounts.filter((v) => v >= lo && v < lo + width).length;
    return {
      label: `${Math.round(lo)}`,
      value: count,
      highlight: i === 9,
      value_label: i === 9 ? `${count} claims` : null,
    };
  });
}

async function personHits(a: Analysis, testId: string, personId: string, id: string): Promise<WbSourceView> {
  const run = a.run(testId);
  const mine = run.hits.filter((h) => h.actors.includes(personId) || h.keyed.includes(personId));
  if (!mine.length) throw new SourceNotFound(`no ${testId} hits for ${personId}`);
  const name = a.facts.people.get(personId)?.name ?? personId;
  const open = mine.filter((h) => !h.explained);
  let chart: WbSourceView["chart"] = null;
  if (testId === "expense_near_limit") {
    // The shape is the story: claims bunching just under the limit.
    const emp = a.facts.people.get(personId)?.employee_no ?? "";
    const limit = Number(mine[0]!.meta.limit);
    const claims = await a.facts.db.rows<{ amt: number }>(
      `SELECT sum(toFloat64(ifNull(debit, 0))) AS amt FROM ledger WHERE source = 'Expense Claims'
       AND extract(memo, 'employee ([0-9]+)') = {emp:String} GROUP BY document_number`,
      { emp },
    );
    chart = {
      title: `Claims by amount (bands of ${usd(limit / 10)})`,
      unit: "claims",
      bars: bunching(
        claims.map((c) => c.amt),
        limit,
      ),
    };
  }
  return view({
    source_id: id,
    title: `Source · ${run.title}`,
    scope: `${name} · ${of(open.length, mine.length)} not explained`,
    chart,
    rows: hitRows(a, mine, false),
    more: { label: `Open the ${n(run.hits.length)} hits for everyone →`, source_id: `test:${testId}` },
    computed: { rule: run.rule, query: run.query },
  });
}

function testView(a: Analysis, testId: string, id: string): WbSourceView {
  const run = a.run(testId);
  const open = run.hits.filter((h) => !h.explained);
  return view({
    source_id: id,
    title: `Source · ${run.title}`,
    scope: `${of(
      open.reduce((s, h) => s + h.lines, 0),
      run.population,
    )} ${run.unit} not explained · ${n(run.hits.length)} hits`,
    rows: hitRows(a, run.hits, true),
    more: { label: "Open the ledger lines →", source_id: `test-lines:${testId}` },
    computed: { rule: run.rule, query: run.query },
  });
}

async function testLines(a: Analysis, testId: string, id: string): Promise<WbSourceView> {
  const run = a.run(testId);
  const open = new Set(run.hits.filter((h) => !h.explained).flatMap((h) => h.tx_ids));
  const tx = [...new Set(run.hits.flatMap((h) => h.tx_ids))].sort((x, y) => Number(open.has(y)) - Number(open.has(x)));
  const total = run.hits.reduce((s, h) => s + h.lines, 0);
  const lines = await ledgerLines(a, tx.slice(0, ROW_LIMIT));
  return view({
    source_id: id,
    title: `Source · Ledger`,
    scope: `${run.title} · ${of(total, run.population)} ${run.unit}`,
    rows: lineRows(lines, (l) => open.has(l.tx), total),
    computed: { rule: run.rule, query: run.query },
  });
}

function rightsView(a: Analysis, personId: string, id: string): WbSourceView {
  const p = a.facts.people.get(personId);
  if (!p) throw new SourceNotFound(`no person ${personId}`);
  const { role, rights, limit } = rightsOf(a.facts, personId);
  const delegated = a.facts.delegations.filter((d) => d.to === personId || d.from === personId);
  return view({
    source_id: id,
    title: "Source · Access rights + authority matrix",
    scope: `${p.name} · ${p.title} (role ${role || "none"})`,
    rows: rows(
      [["File", false, true], ["What"], ["Value"]],
      [
        ...rights.map((r) => ({ cells: ["access_rights/all.csv", "Right", r] })),
        {
          cells: [
            "authority_matrix/all.csv",
            "Approval limit",
            limit === null ? "none listed" : Number.isFinite(limit) ? amount(limit) : "Unlimited",
          ],
          highlight: true,
        },
        ...delegated.map((d) => ({
          cells: [
            "delegations/all.csv",
            d.to === personId ? `Delegated from ${d.from_name}` : `Delegated to ${d.to_name}`,
            `${d.scope}, ${d.valid_from} – ${d.valid_to}`,
          ],
        })),
      ],
    ),
    computed: {
      rule: "Access rights and approval limit are read by the person's job title; delegations by their person ID.",
      query:
        "access_rights WHERE title = {title}; authority WHERE title = {title}; delegations WHERE from/to = {person_id}",
    },
  });
}

function titleRights(a: Analysis, title: string, id: string): WbSourceView {
  const r = a.facts.rights.get(title);
  if (!r) throw new SourceNotFound(`no rights for ${title}`);
  const people = [...a.facts.people.values()].filter((p) => p.title === title);
  return view({
    source_id: id,
    title: "Source · Access rights",
    scope: `${title} (role ${r.role}) · ${n(people.length)} ${people.length === 1 ? "person" : "people"}`,
    rows: rows(
      [["Right"], ["Holders"]],
      r.rights.map((right) => ({ cells: [right, people.map((p) => p.name).join(", ")] })),
    ),
    computed: {
      rule: "Every right listed for this job title.",
      query: "SELECT right FROM access_rights WHERE title = {title}",
    },
  });
}

async function zipPassage(a: Analysis, path: string, id: string, highlight: string | null): Promise<WbSourceView> {
  if (!a.facts.recordFiles.includes(path) && path !== "index.csv") throw new SourceNotFound(`no record file ${path}`);
  const file = join(a.facts.recordsDir, path);
  const bytes = new Uint8Array(readFileSync(file));
  const ct = path.endsWith(".pdf") ? "application/pdf" : path.endsWith(".html") ? "text/html" : "text/csv";
  const text = path.endsWith(".csv")
    ? new TextDecoder().decode(bytes)
    : ((await parseFile(bytes, path.split("/").pop()!, ct))?.text ?? "");
  const at = highlight ? text.toLowerCase().indexOf(highlight.toLowerCase()) : -1;
  return view({
    source_id: id,
    title: `Source · ${path.split("/")[0]!.replaceAll("_", " ")}`,
    scope: `records/${path}`,
    passage: {
      text: text.slice(0, PASSAGE_LIMIT),
      highlights: at >= 0 ? [{ start: at, end: at + highlight!.length }] : [],
      open_url: `/api/zip/${path}?raw=1`,
      pdf_url: path.endsWith(".pdf") ? `/api/zip/${path}?raw=1` : null,
    },
    original: {
      url: `/api/zip/${path}?raw=1`,
      kind: originalKind(path, ct),
      name: path.split("/").pop()!,
      quotes: highlight && at >= 0 ? [text.slice(at, at + highlight.length)] : [],
    },
    computed: { rule: "The file as it sits in the records zip, read as text.", query: `records/${path}` },
  });
}

function folderView(a: Analysis, folder: string, id: string): WbSourceView {
  const files = a.facts.recordFiles.filter((f) => f.startsWith(`${folder}/`));
  if (!files.length) throw new SourceNotFound(`no folder ${folder}`);
  return view({
    source_id: id,
    title: `Source · ${folder.replaceAll("_", " ")}`,
    scope: `${n(files.length)} files in records/${folder}`,
    rows: rows(
      [["File", false, true], ["Names"]],
      files.map((f) => ({
        cells: [
          f,
          f.endsWith(".csv")
            ? (readFileSync(join(a.facts.recordsDir, f), "utf8").match(/^Lessor,"?([^"\n]+)/m)?.[1] ?? "—")
            : "—",
        ],
      })),
    ),
    more: files[0] ? { label: "Open the first file →", source_id: `zip:${files[0]}` } : null,
    computed: { rule: `Every file in records/${folder}.`, query: `ls records/${folder}` },
  });
}

function repRevenue(a: Analysis, id: string): WbSourceView {
  const spiked = new Set(a.run("pay_spike").hits.flatMap((h) => h.actors));
  const reps = [...a.reps.values()].sort((x, y) => y.revenue - x.revenue);
  return view({
    source_id: id,
    title: "Source · Sales",
    scope: `${n(reps.length)} sales reps named on invoices`,
    rows: rows(
      [["Rep"], ["Employee", false, true], ["Revenue", true], ["Invoices", true], ["Unusual pay month"]],
      reps.map((r) => ({
        cells: [
          (r.person_id && a.facts.people.get(r.person_id)?.name) || "—",
          r.emp,
          amount(r.revenue),
          n(r.invoices),
          r.person_id && spiked.has(r.person_id) ? "yes" : "no",
        ],
        highlight: !!r.person_id && spiked.has(r.person_id),
      })),
    ),
    computed: {
      rule: "Revenue credited per sales rep (the SR number in the invoice memo), next to whether their pay had an unusual month.",
      query:
        "SELECT extract(memo, ' SR ([0-9]+)') AS emp, sum(revenue credits), count(invoices) FROM ledger WHERE source = 'Sales' GROUP BY emp",
    },
  });
}

async function repShipments(a: Analysis, emp: string, id: string): Promise<WbSourceView> {
  const inv = await a.facts.db.rows<{ doc: string; day: string; acct: string; amt: number; dn: string }>(
    `WITH shipped AS (SELECT extract(memo, '(INV-[0-9]+)') AS doc, any(extract(memo, '(DN-[0-9]+)')) AS dn FROM ledger WHERE source = 'Inventory' GROUP BY doc)
     SELECT document_number AS doc, toString(min(posting_date)) AS day, anyIf(toString(account), account ILIKE '%revenue%') AS acct,
       sumIf(toFloat64(ifNull(credit, 0)), account ILIKE '%revenue%') AS amt, any(shipped.dn) AS dn
     FROM ledger LEFT JOIN shipped ON shipped.doc = ledger.document_number
     WHERE source = 'Sales' AND extract(memo, ' SR ([0-9]+)') = {emp:String} GROUP BY document_number HAVING amt > 0 ORDER BY day`,
    { emp },
  );
  const shipped = inv.filter((i) => i.dn).length;
  return view({
    source_id: id,
    title: "Source · Ledger",
    scope: `Sales rep ${emp} · ${of(shipped, inv.length)} invoices shipped`,
    rows: rows(
      [
        ["Invoice", false, true],
        ["Date", false, true],
        ["Revenue account"],
        ["Amount", true],
        ["Shipment", false, true],
      ],
      inv.map((i) => ({
        cells: [i.doc, i.day, accountName(i.acct), amount(i.amt), i.dn || "—"],
        highlight: !i.dn && !/service|installation/i.test(i.acct),
      })),
    ),
    computed: {
      rule: "Each invoice naming this rep, matched to the delivery note in the inventory ledger that refers to it.",
      query: "Sales invoices for SR {emp} LEFT JOIN Inventory lines on 'for INV-…'",
    },
  });
}

function personView(a: Analysis, personId: string, id: string): WbSourceView {
  const p = a.facts.people.get(personId);
  if (!p) throw new SourceNotFound(`no person ${personId}`);
  return view({
    source_id: id,
    title: "Source · Staff directory",
    scope: `${p.name} · ${p.person_id}`,
    rows: rows(
      [["Field"], ["Value", false, true]],
      [
        ["Person ID", p.person_id],
        ["Employee no", p.employee_no],
        ["Name", p.name],
        ["Title", p.title],
        ["Department", p.department],
        ["Site", p.site],
        ["Manager", p.manager],
      ].map((cells) => ({ cells })),
    ),
    computed: {
      rule: "The person's row in the staff directory.",
      query: "SELECT * FROM persons WHERE person_id = {person_id}",
    },
  });
}

const ACTIVITY_SQL = `SELECT source, toUInt32(uniqExactIf(tx_id, preparer_id = {p:String})) AS prepared,
  toUInt32(uniqExactIf(tx_id, approver_id = {p:String})) AS approved
FROM ledger WHERE preparer_id = {p:String} OR approver_id = {p:String}
GROUP BY source ORDER BY prepared + approved DESC, source`;

export type Activity = { source: string; prepared: number; approved: number };

/** Every entry a person prepared or approved, by ledger source: the work they do every day. */
export function personActivity(a: Analysis, personId: string): Promise<Activity[]> {
  return a.facts.db.rows<Activity>(ACTIVITY_SQL, { p: personId });
}

async function activityView(a: Analysis, personId: string, id: string): Promise<WbSourceView> {
  const p = a.facts.people.get(personId);
  if (!p) throw new SourceNotFound(`no person ${personId}`);
  const by = await personActivity(a, personId);
  return view({
    source_id: id,
    title: "Source · Ledger",
    scope: `${p.name} · everyday work: entries prepared or approved`,
    rows: rows(
      [["Ledger source"], ["Prepared", true], ["Approved", true]],
      by.map((r) => ({ cells: [r.source, n(r.prepared), n(r.approved)] })),
    ),
    computed: { rule: "Distinct entries the person prepared or approved, by ledger source.", query: ACTIVITY_SQL },
  });
}

export async function resolveSource(a: Analysis, id: string): Promise<WbSourceView> {
  const [kind, ...rest] = id.split(":");
  const arg = rest.join(":");
  switch (kind) {
    case "payroll":
      return payroll(a, arg, id);
    case "payslips":
      return payslips(a, arg, id);
    case "hits": {
      const [testId, personId] = [rest[0]!, rest[1]!];
      return personHits(a, testId, personId, id);
    }
    case "test":
      return testView(a, arg, id);
    case "test-lines":
      return testLines(a, arg, id);
    case "rights":
      return rest[0] === "title" ? titleRights(a, rest.slice(1).join(":"), id) : rightsView(a, arg, id);
    case "policy": {
      const [doc, label] = [rest[0]!, rest.slice(1).join(":")];
      const p = a.facts.policies.find((x) => x.doc === doc && x.label === label);
      if (!p) throw new SourceNotFound(`no policy line ${doc} · ${label}`);
      const v = await zipPassage(a, p.zip_path, id, p.value);
      return {
        ...v,
        title: `Source · ${p.doc}`,
        scope: `${p.title} · “${p.label}”`,
        passage: v.passage && {
          ...v.passage,
          open_url: `/api/zip/${p.pdf_path ?? p.zip_path}?raw=1`,
          pdf_url: p.pdf_path ? `/api/zip/${p.pdf_path}?raw=1` : v.passage.pdf_url,
        },
        computed: {
          rule: `The “${p.label}” line of ${p.doc}, as printed.`,
          query: `records/${p.zip_path} · <h3>${p.label}</h3><p>…</p>`,
        },
      };
    }
    case "zip":
      return zipPassage(a, arg, id, null);
    case "zip-folder":
      return folderView(a, arg, id);
    case "tx": {
      const lines = await ledgerLines(a, [arg]);
      if (!lines.length) throw new SourceNotFound(`no entry ${arg}`);
      return view({
        source_id: id,
        title: "Source · Ledger",
        scope: `${arg} · ${lines[0]!.day} · ${lines[0]!.memo}`,
        rows: lineRows(lines, () => false, lines.length, true),
        computed: { rule: "Every line of the entry.", query: `SELECT * FROM ledger WHERE tx_id = '${arg}'` },
      });
    }
    case "person":
      return personView(a, arg, id);
    case "activity":
      return activityView(a, arg, id);
    case "query":
      if (arg === "rep-revenue") return repRevenue(a, id);
      if (rest[0] === "rep-shipments") return repShipments(a, rest[1]!, id);
      throw new SourceNotFound(`no query ${arg}`);
    default:
      throw new SourceNotFound(`unknown source ${id}`);
  }
}
