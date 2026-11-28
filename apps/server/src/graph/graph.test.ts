import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { type Db, openDb } from "../db.ts";
import { clusters, neighbourhood, path, sharedNodes } from "./queries.ts";
import { graphSink } from "../evidence/sink.ts";
import { addEdges, addressId, buildFromFreeData, type EdgeInput, readGraph } from "./store.ts";

const FIXTURES = join(import.meta.dir, "fixtures", "field-guide");
const REGISTRY = "04-registry-extract-supplier.html";
const MASTER = "05-supplier-master-record.csv";
const PO = "01-purchase-order.html";
const MAIL = "07-correspondence-supplier.html";
const INNOCENT = "08-innocent-disclosures-register.csv";
const ACCT = "ACCT-924702131267";

/** The text a reader sees: tags, styles and scripts removed, whitespace collapsed. */
const text = (file: string) =>
  readFileSync(join(FIXTURES, file), "utf8")
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

/** The edges the WS-D reader would write for the field-guide bundle (document_id = file name here). */
const FIELD_GUIDE: EdgeInput[] = [
  {
    source: "p-00031",
    target: "supplier-00004",
    relation: "owns",
    quote: "Zara K. Pemwood 100 percent",
    document_id: REGISTRY,
  },
  {
    source: "p-00031",
    target: "supplier-00004",
    relation: "manages",
    quote: "Zara K. Pemwood manager",
    document_id: REGISTRY,
  },
  {
    source: "supplier-00004",
    target: "REG-22900884",
    relation: "registered_as",
    quote: "Registration number REG-22900884",
    document_id: REGISTRY,
  },
  {
    source: "supplier-00004",
    target: addressId("4807 Meadow Road; Dunmore"),
    relation: "registered_at",
    quote: "4807 Meadow Road; Dunmore",
    document_id: MASTER,
  },
  { source: "supplier-00004", target: ACCT, relation: "paid_to_account", quote: ACCT, document_id: MASTER },
  {
    source: "p-00031",
    target: "supplier-00004",
    relation: "onboarded",
    quote: "Zara K. Pemwood (p-00031)",
    document_id: MASTER,
  },
  {
    source: "p-00031",
    target: "PO-55597",
    relation: "requested",
    quote: "Requested by Zara K. Pemwood (p-00031)",
    document_id: PO,
  },
  {
    source: "p-00031",
    target: "p-00014",
    relation: "wrote_to",
    quote: "Please prioritise Dorway Bearings LLC in the next run",
    document_id: MAIL,
  },
  {
    source: "p-00091",
    target: "supplier-00484",
    relation: "declared_interest",
    quote: "ownership, family or signing interest in supplier",
    document_id: INNOCENT,
    stance: "refutes" as const,
  },
].map((e) => ({ ...e, origin: "document" as const }));

/** Planted for the test: an employee who holds the supplier's remittance account. */
const PLANTED: EdgeInput = {
  source: "p-00077",
  target: ACCT,
  relation: "holds_account",
  origin: "human",
  document_id: "test-payroll-record",
  quote: ACCT,
};

let db: Db;

beforeAll(async () => {
  db = await openDb(loadConfig("practice", {}, mkdtempSync(join(tmpdir(), "graph-"))));
  await db.exec(
    "CREATE TABLE persons (person_id String, employee_no String, name String, title String, manager String) ENGINE = MergeTree ORDER BY tuple()",
  );
  await db.exec(`INSERT INTO persons VALUES
    ('p-00031', '100031', 'Zara K. Pemwood', 'Production manager', ''),
    ('p-00014', '100014', 'Tariq S. Cromton', 'AP clerk', 'p-00031'),
    ('p-00059', '100059', 'Amara T. Northridge', 'Stores supervisor', ''),
    ('p-00091', '100091', 'Hugo B. Thornwick', 'Buyer', ''),
    ('p-00077', '100077', 'Pia Q. Planted', 'Payroll clerk', '')`);
  await db.exec(
    "CREATE TABLE suppliers (supplier_id String, name String, category String, city String) ENGINE = MergeTree ORDER BY tuple()",
  );
  await db.exec(`INSERT INTO suppliers VALUES
    ('supplier-00004', 'Dorway Bearings LLC', 'goods', 'Dunmore'),
    ('supplier-00484', 'Norwood Electrical Corp', 'goods', 'Tolland')`);
  await db.exec(`CREATE TABLE ledger (tx_id String, line UInt32, posting_date Date, source String, document_number String,
    memo String, account String, debit Nullable(Decimal(18, 2)), credit Nullable(Decimal(18, 2)),
    preparer_id Nullable(String), approver_id Nullable(String)) ENGINE = MergeTree ORDER BY (tx_id, line)`);
  await db.exec(`INSERT INTO ledger VALUES
    ('GJ-2025-0009640', 1, '2025-02-06', 'Accounts Payable', 'INV-194077', 'Dorway Bearings LLC inv INV-194077', 'INVENTORY', 2524.28, NULL, 'p-00014', 'p-00031'),
    ('GJ-2025-0009640', 2, '2025-02-06', 'Accounts Payable', 'INV-194077', 'Dorway Bearings LLC inv INV-194077', 'AP', NULL, 2524.28, 'p-00014', 'p-00031')`);
  await buildFromFreeData(db, "practice");
  await addEdges(db, [...FIELD_GUIDE, PLANTED]);
});

afterAll(() => db.close());

test("every document edge quotes its file verbatim", () => {
  for (const e of FIELD_GUIDE) expect(text(e.document_id!)).toContain(e.quote!);
});

test("addEdges is idempotent and infers labels for new nodes", async () => {
  const before = await readGraph(db);
  await addEdges(db, FIELD_GUIDE);
  const after = await readGraph(db);
  expect(after.edges.length).toBe(before.edges.length);
  expect(after.nodes.find((n) => n.id === "supplier-00004")?.label).toBe("Dorway Bearings LLC");
  expect(after.nodes.find((n) => n.id === ACCT)?.type).toBe("bank_account");
  expect(after.nodes.find((n) => n.id === "REG-22900884")?.type).toBe("registry");
});

test("addEdges rejects edges without a source and unknown node IDs", async () => {
  expect(
    addEdges(db, [{ source: "p-00031", target: "p-00014", relation: "wrote_to", origin: "human" }]),
  ).rejects.toThrow();
  expect(
    addEdges(db, [{ source: "p-00031", target: "mystery", relation: "wrote_to", origin: "human", document_id: "d" }]),
  ).rejects.toThrow(/unknown node/);
});

test("free-data build: ledger edges with entries, document edges survive a rebuild", async () => {
  await buildFromFreeData(db, "practice");
  const { edges } = await readGraph(db);
  const keyed = edges.find((e) => e.relation === "keyed" && e.source === "p-00014");
  expect(keyed).toMatchObject({ target: "supplier-00004", origin: "ledger", count: 1, tx_ids: ["GJ-2025-0009640"] });
  expect(edges.find((e) => e.relation === "reports_to")?.zip_path).toBe("company/staff-directory.csv");
  expect(edges.filter((e) => e.origin === "document")).toHaveLength(FIELD_GUIDE.length);
});

test("path(Zara, Dorway Bearings) = owns, with its quote", async () => {
  const found = await path(db, "p-00031", "supplier-00004");
  expect(found?.edges.map((e) => e.relation)).toEqual(["owns"]);
  expect(found?.edges[0]?.quote).toBe("Zara K. Pemwood 100 percent");
});

test("path through the planted shared account", async () => {
  const found = await path(db, "p-00077", "p-00031");
  expect(found?.edges.map((e) => e.relation)).toEqual(["holds_account", "paid_to_account", "owns"]);
  expect(await path(db, "p-00077", "p-00059")).toBeNull();
});

test("shared-node query finds the planted shared ACCT", async () => {
  const [first] = await sharedNodes(db);
  expect(first?.node.id).toBe(ACCT);
  expect(first?.mixed).toBe(true);
  expect(first?.parties.map((p) => p.id).sort()).toEqual(["p-00077", "supplier-00004"]);
});

test("clusters link suspects with a direct edge, not lone suspects", async () => {
  const found = await clusters(db, ["p-00031", "p-00014", "p-00091"]);
  expect(found.map((c) => c.person_ids)).toEqual([["p-00014", "p-00031"]]);
});

test("neighbourhood keeps every document edge and marks the focus", async () => {
  const view = await neighbourhood(db, "p-00031");
  expect(view?.nodes.find((n) => n.focus)?.id).toBe("p-00031");
  for (const r of ["owns", "manages", "onboarded", "requested", "wrote_to"])
    expect(view?.edges.some((e) => e.relation === r)).toBe(true);
});

test("the evidence reader's edges (single tx_id, no origin) land in the store as document edges", async () => {
  const sink = graphSink(db);
  await sink(
    [
      {
        source: "p-00091",
        target: "supplier-00484",
        relation: "requested",
        evidence_id: "ev-x",
        tx_id: "GJ-2025-0009640",
      },
    ],
    [],
  );
  const stored = (await readGraph(db)).edges.find((e) => e.source === "p-00091" && e.relation === "requested");
  expect(stored?.origin).toBe("document");
  expect(stored?.tx_ids).toEqual(["GJ-2025-0009640"]);
});
