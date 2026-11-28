/**
 * The persistent evidence graph: one node and edge table per dataset in chDB that every source writes into once.
 * Free data (ledger + records zip) is aggregated on build; documents (WS-D) and humans add edges via `addEdges`.
 */
import { z } from "zod";
import { GraphNode, GraphOrigin, Stance } from "@audit-clue/contracts";
import type { Db } from "../db.ts";

type StanceT = z.infer<typeof Stance>;

export const Origin = GraphOrigin;
export type Origin = z.infer<typeof Origin>;

export const NodeType = GraphNode.shape.type;
export type NodeType = z.infer<typeof NodeType>;

export const NodeInput = z.object({
  id: z.string().min(1),
  type: NodeType,
  label: z.string(),
  title: z.string().optional(),
});
export type NodeInput = z.infer<typeof NodeInput>;

/** One edge as a source writes it. Every edge needs a source: tx_ids, zip_path or document_id (+ quote). */
export const EdgeInput = z
  .object({
    source: z.string().min(1),
    target: z.string().min(1),
    /** Snake-case verb: owns, manages, keyed, approved, paid_to_account, holds_account, … */
    relation: z.string().regex(/^[a-z][a-z_]*$/),
    origin: Origin,
    tx_ids: z.array(z.string()).optional(),
    zip_path: z.string().nullish(),
    document_id: z.string().nullish(),
    quote: z.string().max(500).nullish(),
    count: z.number().optional(),
    amount: z.number().optional(),
    detail: z.string().optional(),
    stance: Stance.optional(),
  })
  .refine((e) => e.tx_ids?.length || e.zip_path || e.document_id, {
    message: "an edge needs tx_ids, zip_path or document_id",
  });
export type EdgeInput = z.input<typeof EdgeInput>;

/** An edge as stored and served: the GraphEdge contract plus document_id, quote and origin. */
export type StoredEdge = {
  source: string;
  target: string;
  relation: string;
  origin: Origin;
  tx_ids: string[];
  zip_path: string | null;
  document_id: string | null;
  quote: string | null;
  count?: number;
  amount?: number;
  detail?: string;
  stance?: StanceT;
};
export type StoredNode = NodeInput;

const TABLES = [
  `CREATE TABLE IF NOT EXISTS graph_nodes (
    id String, type LowCardinality(String), label String, title String, dataset LowCardinality(String),
    updated_at DateTime64(6, 'UTC')
  ) ENGINE = ReplacingMergeTree(updated_at) ORDER BY id`,
  `CREATE TABLE IF NOT EXISTS graph_edges (
    key String, source String, target String, relation LowCardinality(String), tx_ids Array(String),
    zip_path String, document_id String, quote String, count UInt32, amount Float64, detail String,
    stance LowCardinality(String), origin LowCardinality(String), dataset LowCardinality(String),
    updated_at DateTime64(6, 'UTC')
  ) ENGINE = ReplacingMergeTree(updated_at) ORDER BY key`,
  `CREATE TABLE IF NOT EXISTS graph_meta (dataset LowCardinality(String), ledger_mtime String, built_at DateTime64(3, 'UTC'))
   ENGINE = MergeTree ORDER BY built_at`,
];

export async function ensureGraphTables(db: Db): Promise<void> {
  for (const sql of TABLES) await db.exec(sql);
}

/** Node IDs: people `p-…`, parties `supplier-…`/`customer-…`, `ACCT-…`, `REG-…`, `addr:<normalised>`. */
export const addressId = (address: string) =>
  `addr:${address
    .toLowerCase()
    .replace(/[;,]+/g, ",")
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .trim()}`;

/** Same edge (endpoints, relation, origin and source document/file) = same key, so writing it twice keeps one. */
export const edgeKey = (
  e: Pick<StoredEdge, "source" | "target" | "relation" | "origin" | "document_id" | "zip_path">,
) => [e.source, e.target, e.relation, e.origin, e.document_id ?? e.zip_path ?? ""].join("|");

const sqlString = (s: string) => `'${s.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const CHUNK = 5000;
let clock = 0;
/** Strictly increasing timestamps so a later write of the same key always wins in ReplacingMergeTree. */
const now = () => {
  clock = Math.max(clock + 1, Date.now() * 1000);
  const iso = new Date(Math.floor(clock / 1000)).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}${String(clock % 1000).padStart(3, "0")}`;
};

async function insertJson(db: Db, table: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const body = rows
      .slice(i, i + CHUNK)
      .map((r) => JSON.stringify(r))
      .join("\n");
    await db.exec(`INSERT INTO ${table} FORMAT JSONEachRow ${body}`);
  }
}

/** The chDB session is already per dataset; the column keeps rows self-describing. Recorded by the last build. */
async function datasetOf(db: Db): Promise<string> {
  const [r] = await db.rows<{ dataset: string }>("SELECT dataset FROM graph_meta ORDER BY built_at DESC LIMIT 1");
  return r?.dataset ?? "";
}

/** Inserts or replaces nodes (last write wins). */
export async function addNodes(db: Db, nodes: NodeInput[]): Promise<void> {
  if (!nodes.length) return;
  await ensureGraphTables(db);
  const dataset = await datasetOf(db);
  await insertJson(
    db,
    "graph_nodes",
    nodes.map((n) => NodeInput.parse(n)).map((n) => ({ ...n, title: n.title ?? "", dataset, updated_at: now() })),
  );
}

const ID_TYPES: [RegExp, NodeType][] = [
  [/^p-\d+$/, "person"],
  [/^supplier[-:]/, "supplier"],
  [/^customer[-:]/, "customer"],
  [/^ACCT-/, "bank_account"],
  [/^REG-/, "registry"],
  [/^addr:/, "address"],
  [/^GJ-/, "entry"],
  [/^(PO|INV|GR)-/, "document"],
];

/** Labels for IDs that are not in the graph yet: people and parties from the records, identifiers as themselves. */
async function inferNodes(db: Db, ids: string[]): Promise<NodeInput[]> {
  const people = (await db.hasTable("persons"))
    ? new Map(
        (
          await db.rows<{ person_id: string; name: string; title: string }>(
            "SELECT person_id, name, title FROM persons WHERE person_id IN {ids:Array(String)}",
            { ids },
          )
        ).map((p) => [p.person_id, p]),
      )
    : new Map();
  const parties = new Map<string, string>();
  for (const [table, col] of [
    ["suppliers", "supplier_id"],
    ["customers", "customer_id"],
  ] as const) {
    if (!(await db.hasTable(table))) continue;
    for (const r of await db.rows<{ id: string; name: string }>(
      `SELECT ${col} AS id, name FROM ${table} WHERE ${col} IN {ids:Array(String)}`,
      { ids },
    ))
      parties.set(r.id, r.name);
  }
  const unknown: string[] = [];
  const out: NodeInput[] = [];
  for (const id of ids) {
    const type = ID_TYPES.find(([re]) => re.test(id))?.[1];
    if (!type) {
      unknown.push(id);
      continue;
    }
    const p = people.get(id);
    const label = p?.name ?? parties.get(id) ?? id.replace(/^(supplier|customer|addr):/, "");
    out.push({ id, type, label, ...(p?.title ? { title: p.title } : {}) });
  }
  if (unknown.length) throw new Error(`addEdges: unknown node IDs ${unknown.join(", ")}; pass them in \`nodes\``);
  return out;
}

/**
 * Writes edges into the graph. Idempotent: an edge with the same key (endpoints, relation, origin, document or
 * file) replaces the earlier one. Endpoints not in the graph yet are created from `nodes`, else inferred from the ID.
 */
export async function addEdges(
  db: Db,
  edges: EdgeInput[],
  nodes: NodeInput[] = [],
): Promise<{ edges: number; nodes: number }> {
  await ensureGraphTables(db);
  const parsed = edges.map((e) => EdgeInput.parse(e));
  const given = new Map(nodes.map((n) => [n.id, NodeInput.parse(n)]));
  const ids = [...new Set(parsed.flatMap((e) => [e.source, e.target]))];
  const existing = new Set(
    (await db.rows<{ id: string }>("SELECT DISTINCT id FROM graph_nodes WHERE id IN {ids:Array(String)}", { ids })).map(
      (r) => r.id,
    ),
  );
  const missing = ids.filter((id) => !existing.has(id) && !given.has(id));
  const newNodes = [...given.values(), ...(await inferNodes(db, missing))];
  await addNodes(db, newNodes);

  const dataset = await datasetOf(db);
  await insertJson(
    db,
    "graph_edges",
    parsed.map((e) => ({
      key: edgeKey({ ...e, zip_path: e.zip_path ?? null, document_id: e.document_id ?? null }),
      source: e.source,
      target: e.target,
      relation: e.relation,
      tx_ids: e.tx_ids ?? [],
      zip_path: e.zip_path ?? "",
      document_id: e.document_id ?? "",
      quote: e.quote ?? "",
      count: e.count ?? 0,
      amount: e.amount ?? 0,
      detail: e.detail ?? "",
      stance: e.stance ?? "",
      origin: e.origin,
      dataset,
      updated_at: now(),
    })),
  );
  return { edges: parsed.length, nodes: newNodes.length };
}

type EdgeRow = {
  source: string;
  target: string;
  relation: string;
  origin: Origin;
  tx_ids: string[];
  zip_path: string;
  document_id: string;
  quote: string;
  count: number;
  amount: number;
  detail: string;
  stance: string;
};

/** Every node and edge of the dataset (deduplicated). */
export async function readGraph(db: Db): Promise<{ nodes: StoredNode[]; edges: StoredEdge[] }> {
  await ensureGraphTables(db);
  const nodes = await db.rows<{ id: string; type: NodeType; label: string; title: string }>(
    "SELECT id, type, label, title FROM graph_nodes FINAL",
  );
  const edges = await db.rows<EdgeRow>(
    `SELECT source, target, relation, origin, tx_ids, zip_path, document_id, quote, count, amount, detail, stance
     FROM graph_edges FINAL`,
  );
  return {
    nodes: nodes.map((n) => ({ id: n.id, type: n.type, label: n.label, ...(n.title ? { title: n.title } : {}) })),
    edges: edges.map((e) => ({
      source: e.source,
      target: e.target,
      relation: e.relation,
      origin: e.origin,
      tx_ids: e.tx_ids,
      zip_path: e.zip_path || null,
      document_id: e.document_id || null,
      quote: e.quote || null,
      ...(Number(e.count) ? { count: Number(e.count) } : {}),
      ...(Number(e.amount) ? { amount: Number(e.amount) } : {}),
      ...(e.detail ? { detail: e.detail } : {}),
      ...(e.stance ? { stance: Stance.parse(e.stance) } : {}),
    })),
  };
}

/** Cheap fingerprint of the stored graph: changes on every write, from this process or another. */
export async function graphVersion(db: Db): Promise<string> {
  await ensureGraphTables(db);
  const [r] = await db.rows<{ n: string; t: string; m: string }>(
    `SELECT (SELECT count() FROM graph_edges) AS n, (SELECT toString(max(updated_at)) FROM graph_edges) AS t,
       (SELECT toString(max(updated_at)) FROM graph_nodes) AS m`,
  );
  return `${r?.n}|${r?.t}|${r?.m}`;
}

// ---- build from the free data ------------------------------------------------------------------------------

const PARTY = `multiIf(
  source = 'Accounts Payable', extract(memo, '^(?:Correction of keying error - |Void duplicate entry - )?(.*) inv '),
  source = 'Cash Disbursements', extract(memo, 'AP pymt - (.*) inv '),
  source = 'Sales', extract(memo, '^(.*) inv '),
  source = 'Cash Receipts', extract(memo, 'Deposit - (.*)$'), '')`;
const PERSON_LABEL = /\((p-\d+)\)/;
const STAFF = "company/staff-directory.csv";

async function ledgerMtime(db: Db): Promise<string> {
  const [r] = await db.rows<{ t: string }>(
    "SELECT toString(metadata_modification_time) AS t FROM system.tables WHERE database = currentDatabase() AND name = 'ledger'",
  );
  return r?.t ?? "";
}

/** Builds the graph when the free data was (re)ingested since the last build. */
export async function ensureGraph(db: Db, dataset: string): Promise<boolean> {
  await ensureGraphTables(db);
  if (!(await db.hasTable("ledger"))) return false;
  const mtime = await ledgerMtime(db);
  const [meta] = await db.rows<{ ledger_mtime: string }>(
    "SELECT ledger_mtime FROM graph_meta ORDER BY built_at DESC LIMIT 1",
  );
  if (meta?.ledger_mtime === mtime) return false;
  await buildFromFreeData(db, dataset);
  return true;
}

/**
 * Aggregated edges from the free data for everyone at once (the same links egoGraph drew per person): org,
 * keyed/approved suppliers and customers, claim approvers, sales, delegations, declared interests. Replaces the
 * earlier ledger/records edges; document and human edges stay.
 */
export async function buildFromFreeData(db: Db, dataset: string): Promise<{ nodes: number; edges: number }> {
  await ensureGraphTables(db);
  // Recorded first, so the rows written below carry the dataset; ledger_mtime '' marks the build as unfinished.
  await db.exec(`INSERT INTO graph_meta VALUES (${sqlString(dataset)}, '', now64(3))`);
  const people = await db.rows<{
    person_id: string;
    employee_no: string;
    name: string;
    title: string;
    manager: string;
  }>("SELECT person_id, employee_no, name, title, manager FROM persons");
  const personIds = new Set(people.map((p) => p.person_id));
  const byEmployeeNo = new Map(people.map((p) => [p.employee_no, p.person_id]));
  const nodes: NodeInput[] = people.map((p) => ({ id: p.person_id, type: "person", label: p.name, title: p.title }));

  // Parties: canonical IDs from the supplier/customer lists; memo names resolve to them, unknown names keep a name ID.
  const partyIds = new Map<string, string>();
  for (const [table, col, type] of [
    ["suppliers", "supplier_id", "supplier"],
    ["customers", "customer_id", "customer"],
  ] as const) {
    if (!(await db.hasTable(table))) continue;
    for (const r of await db.rows<{ id: string; name: string }>(`SELECT ${col} AS id, name FROM ${table}`)) {
      nodes.push({ id: r.id, type, label: r.name });
      partyIds.set(`${type}|${r.name}`, r.id);
    }
  }
  const party = (type: "supplier" | "customer", name: string) => {
    const id = partyIds.get(`${type}|${name}`);
    if (id) return id;
    const fallback = `${type}:${name}`;
    partyIds.set(`${type}|${name}`, fallback);
    nodes.push({ id: fallback, type, label: name });
    return fallback;
  };

  const edges: EdgeInput[] = [];
  for (const p of people)
    if (p.manager && personIds.has(p.manager))
      edges.push({
        source: p.person_id,
        target: p.manager,
        relation: "reports_to",
        origin: "records",
        zip_path: STAFF,
      });

  for (const r of await db.rows<{
    party: string;
    customer: number;
    pid: string;
    rel: "keyed" | "approved";
    n: string;
    amt: number;
    txs: string[];
    sources: string[];
  }>(
    `WITH entries AS (
       SELECT tx_id, any(p) AS party, any(s) AS src, any(preparer_id) AS prep, any(approver_id) AS appr,
         sum(toFloat64(ifNull(debit, 0))) AS debit
       FROM (SELECT tx_id, ${PARTY} AS p, source AS s, preparer_id, approver_id, debit FROM ledger)
       GROUP BY tx_id HAVING party != '')
     SELECT party, src IN ('Sales', 'Cash Receipts') AS customer, pid, rel, uniqExact(tx_id) AS n,
       round(sum(debit)) AS amt, arraySlice(groupUniqArray(tx_id), 1, 5) AS txs, groupUniqArray(src) AS sources
     FROM (
       SELECT tx_id, party, src, debit, assumeNotNull(prep) AS pid, 'keyed' AS rel FROM entries WHERE prep IS NOT NULL
       UNION ALL
       SELECT tx_id, party, src, debit, assumeNotNull(appr) AS pid, 'approved' AS rel FROM entries WHERE appr IS NOT NULL)
     GROUP BY party, customer, pid, rel`,
  )) {
    if (!personIds.has(r.pid)) continue;
    const n = Number(r.n);
    edges.push({
      source: r.pid,
      target: party(Number(r.customer) ? "customer" : "supplier", r.party),
      relation: r.rel,
      origin: "ledger",
      count: n,
      amount: r.amt,
      tx_ids: [...r.txs].sort(),
      detail: `${n} ${n === 1 ? "entry" : "entries"} (${r.sources.map((s) => s.toLowerCase()).join(", ")})`,
    });
  }

  for (const r of await db.rows<{ a: string; emp: string; n: string; amt: number; txs: string[] }>(
    `SELECT assumeNotNull(approver_id) AS a, extract(memo, 'employee ([0-9]+)') AS emp, uniqExact(document_number) AS n,
       round(sumIf(toFloat64(debit), debit > 0)) AS amt, arraySlice(groupUniqArray(tx_id), 1, 5) AS txs
     FROM ledger WHERE source = 'Expense Claims' AND approver_id IS NOT NULL AND emp != ''
     GROUP BY a, emp`,
  )) {
    const claimant = byEmployeeNo.get(r.emp);
    if (!claimant || !personIds.has(r.a)) continue;
    edges.push({
      source: r.a,
      target: claimant,
      relation: "approved_claims_of",
      origin: "ledger",
      count: Number(r.n),
      amount: r.amt,
      tx_ids: [...r.txs].sort(),
      detail: `${r.n} expense claims`,
    });
  }

  for (const r of await db.rows<{ emp: string; party: string; n: string; amt: number; txs: string[] }>(
    `SELECT extract(memo, 'SR ([0-9]+)') AS emp, ${PARTY} AS party, uniqExact(tx_id) AS n,
       round(sum(toFloat64(ifNull(credit, 0)))) AS amt, arraySlice(groupUniqArray(tx_id), 1, 5) AS txs
     FROM ledger WHERE source = 'Sales' AND account LIKE '%REVENUE%' AND emp != '' AND party != ''
     GROUP BY emp, party`,
  )) {
    const rep = byEmployeeNo.get(r.emp);
    if (!rep) continue;
    edges.push({
      source: rep,
      target: party("customer", r.party),
      relation: "sold_to",
      origin: "ledger",
      count: Number(r.n),
      amount: r.amt,
      tx_ids: [...r.txs].sort(),
      detail: `${r.n} sales`,
    });
  }

  if (await db.hasTable("delegations")) {
    for (const d of await db.rows<{ from: string; to: string; valid_from: string; valid_to: string; scope: string }>(
      "SELECT `from`, `to`, valid_from, valid_to, scope FROM delegations",
    )) {
      const a = d.from.match(PERSON_LABEL)?.[1];
      const b = d.to.match(PERSON_LABEL)?.[1];
      if (!a || !b || !personIds.has(a) || !personIds.has(b)) continue;
      edges.push({
        source: a,
        target: b,
        relation: "delegated_to",
        origin: "records",
        zip_path: "delegations/all.csv",
        detail: `${d.scope}, ${d.valid_from} → ${d.valid_to}`,
      });
    }
  }
  if (await db.hasTable("disclosures")) {
    for (const d of await db.rows<{
      employee: string;
      supplier: string;
      supplier_id: string;
      nature: string;
      filed_on: string;
    }>("SELECT employee, supplier, supplier_id, nature, filed_on FROM disclosures")) {
      const pid = d.employee.match(PERSON_LABEL)?.[1];
      if (!pid || !personIds.has(pid) || d.supplier === "-") continue;
      const target = /^supplier-/.test(d.supplier_id) ? d.supplier_id : party("supplier", d.supplier);
      if (target === d.supplier_id && !nodes.some((n) => n.id === target))
        nodes.push({ id: target, type: "supplier", label: d.supplier });
      edges.push({
        source: pid,
        target,
        relation: "declared_interest",
        origin: "records",
        zip_path: "disclosures/all.csv",
        detail: `${d.nature} (filed ${d.filed_on})`,
        stance: "refutes",
      });
    }
  }

  // Free-data edges are rebuilt as a whole; edges from documents and humans are kept.
  await db.exec("DELETE FROM graph_edges WHERE origin IN ('ledger', 'records')");
  await addNodes(db, nodes);
  await addEdges(db, edges);
  await db.exec(`INSERT INTO graph_meta VALUES (${sqlString(dataset)}, ${sqlString(await ledgerMtime(db))}, now64(3))`);
  return { nodes: nodes.length, edges: edges.length };
}
