import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvidenceItem, GraphEdge } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import type { Db } from "../db.ts";
import { PbcClient } from "../pbc/client.ts";
import {
  buildEvidence,
  type EntryOwner,
  type InvariantSwitches,
  type InvoicePayment,
  normAddr,
  normName,
} from "./build.ts";
import { readBundle, readReceived } from "./index.ts";
import { money, normAccount, normDate, normPersonId, readFacts } from "./facts.ts";
import { parseFile } from "./parse/index.ts";
import { verifyQuote } from "./quote.ts";
import type { DocRef } from "./types.ts";

const FIXTURES = join(import.meta.dir, "fixtures", "field-guide");

const fixtureRefs = (): DocRef[] =>
  readdirSync(FIXTURES)
    .sort()
    .map((filename) => ({
      source: "pbc",
      document_id: `DOC-${filename.slice(0, 2)}`,
      zip_path: null,
      filename,
      content_type: "",
      local_path: join(FIXTURES, filename),
      tx_ids: ["GJ-2025-0000001"],
      lead_id: "L-1",
    }));

/** A fake docling-serve with the async API: submit → poll (done at once) → result from `answer`. */
const doclingServe = (answer: () => Response | Promise<Response>, calls: string[] = []) =>
  (async (url: string) => {
    calls.push(url);
    if (url.endsWith("/v1/convert/file/async")) return Response.json({ task_id: "t1", task_status: "pending" });
    if (url.includes("/v1/status/poll/")) return Response.json({ task_id: "t1", task_status: "success" });
    return answer();
  }) as unknown as typeof fetch;

async function fieldGuide(payments?: Map<string, InvoicePayment>) {
  const { docs, skipped } = await readBundle(fixtureRefs(), { roots: [FIXTURES] });
  return {
    docs,
    skipped,
    ...buildEvidence(docs, { dataset: "practice", directory: { persons: [], suppliers: [] }, payments }),
  };
}

const has = (edges: GraphEdge[], source: string, relation: string, target: string) =>
  edges.find((e) => e.source === source && e.relation === relation && e.target === target);

test("field-guide bundle yields the edges of the /docs worked example", async () => {
  const { edges, skipped } = await fieldGuide();
  expect(skipped).toHaveLength(0);
  expect(has(edges, "p-00031", "requested", "supplier-00004")).toBeTruthy();
  expect(has(edges, "p-00031", "accepted", "supplier-00004")?.stance).toBe("supports");
  // The registry names her by name only; the bundle's "Name (p-00031)" occurrences resolve her.
  expect(has(edges, "p-00031", "owns", "supplier-00004")?.stance).toBe("supports");
  expect(has(edges, "p-00031", "manages", "supplier-00004")).toBeTruthy();
  expect(has(edges, "p-00031", "onboarded", "supplier-00004")?.stance).toBe("supports");
  expect(has(edges, "supplier-00004", "paid_to_account", "ACCT-924702131267")).toBeTruthy();
  expect(has(edges, "supplier-00004", "registered_at", "address:4807 Meadow Road; Dunmore")).toBeTruthy();
  expect(has(edges, "p-00031", "wrote_to", "p-00014")).toBeTruthy();
  // An outside officer stays a name node and is not a suspect.
  expect(has(edges, "name:Fatima C. Carrridge", "manages", "supplier-00004")?.stance).toBeUndefined();
  for (const e of edges) {
    GraphEdge.parse(e);
    expect(e.evidence_id).toMatch(/^ev-/);
  }
});

test("the declared-interest look-alike refutes, the missing disclosure supports", async () => {
  const { evidence, edges } = await fieldGuide();
  expect(has(edges, "p-00091", "declared_interest", "supplier-00484")?.stance).toBe("refutes");
  expect(evidence.find((e) => e.field === "disclosure.interest")?.stance).toBe("refutes");
  const none = evidence.find((e) => e.field === "disclosure.none");
  expect(none).toMatchObject({ person_id: "p-00031", stance: "supports", quote: "None recorded" });
  expect(evidence.find((e) => e.field === "receipt.stores_log")?.stance).toBe("supports");
  expect(evidence.find((e) => e.field === "correspondence.pressure")).toMatchObject({
    stance: "supports",
    confidence: 0.6,
  });
});

test("every EvidenceItem is valid and its quote appears verbatim in its file", async () => {
  const { evidence, docs } = await fieldGuide();
  expect(evidence.length).toBeGreaterThan(20);
  expect(new Set(evidence.map((e) => e.evidence_id)).size).toBe(evidence.length);
  for (const item of evidence) {
    EvidenceItem.parse(item);
    const doc = docs.find((d) => d.ref.document_id === item.document_id)!;
    expect(doc.text).toContain(item.quote);
    if (!doc.ref.filename.endsWith(".pdf")) expect(readFileSync(doc.ref.local_path, "utf8")).toContain(item.quote);
  }
  const terms = evidence.find((e) => e.field === "invoice.payment_terms")!;
  expect(terms).toMatchObject({ extracted_value: "30", quote: "30 days", page: 1 });
});

test("invoice terms vs. ledger payment timing", async () => {
  const pay = (days: number): Map<string, InvoicePayment> =>
    new Map([
      [
        "INV-194077",
        {
          invoice_no: "INV-194077",
          invoice_tx: "GJ-2025-0000100",
          invoice_date: "2025-02-13",
          payment_tx: "GJ-2025-0000200",
          payment_date: "2025-02-18",
          days,
        },
      ],
    ]);
  const fast = (await fieldGuide(pay(5))).evidence.find((e) => e.field === "invoice.payment_terms")!;
  expect(fast.stance).toBe("supports");
  expect(fast.compared_to?.value).toContain("5 days vs 30-day terms");
  const normal = (await fieldGuide(pay(29))).evidence.find((e) => e.field === "invoice.payment_terms")!;
  expect(normal.stance).toBe("neutral");
});

test("name normalisation keeps first name and surname exact", () => {
  expect(normName("Zara K. Pemwood")).toBe(normName("zara pemwood"));
  expect(normName("Zara K. Pemwood")).not.toBe(normName("Zora Pemwood"));
});

test("docling is optional: used when configured, text layer as fallback, images need a reader", async () => {
  const pdf = new Uint8Array(readFileSync(join(FIXTURES, "02-supplier-invoice.pdf")));
  const calls: string[] = [];
  const docling = doclingServe(
    () =>
      Response.json({
        document: {
          md_content: "",
          json_content: {
            texts: [
              { text: "Invoice", label: "title", prov: [{ page_no: 1, bbox: { l: 10, t: 10, r: 60, b: 20 } }] },
              {
                text: "Remittance account: ACCT-111122223333",
                prov: [{ page_no: 1, bbox: { l: 10, t: 30, r: 200, b: 40 } }],
              },
            ],
            tables: [],
          },
        },
      }),
    calls,
  );
  const viaDocling = await parseFile(pdf, "inv.pdf", "application/pdf", {
    doclingUrl: "http://docling:5001",
    http: docling,
  });
  expect(calls).toEqual([
    "http://docling:5001/v1/convert/file/async",
    "http://docling:5001/v1/status/poll/t1?wait=0.2",
    "http://docling:5001/v1/result/t1",
  ]);
  expect(viaDocling?.fields).toContainEqual({ label: "Remittance account", value: "ACCT-111122223333", page: 1 });
  expect(viaDocling?.fields.find((f) => f.label === "PAYMENT TERMS")?.value).toBe("30 days");

  const broken = (async () => new Response("down", { status: 503 })) as unknown as typeof fetch;
  const fallback = await parseFile(pdf, "inv.pdf", "application/pdf", {
    doclingUrl: "http://docling:5001",
    http: broken,
  });
  expect(fallback?.format).toBe("pdf");

  expect(await parseFile(new Uint8Array([1, 2]), "scan.jpg", "image/jpeg")).toBeNull();
});

test("docling layout (recorded docling-serve response): quotes located on the page, no duplicate fields", async () => {
  const recorded = readFileSync(join(import.meta.dir, "fixtures", "docling-02-supplier-invoice.json"), "utf8");
  const http = doclingServe(() => new Response(recorded, { headers: { "Content-Type": "application/json" } }));
  const ref = fixtureRefs().find((r) => r.filename.endsWith(".pdf"))!;
  const { docs } = await readBundle([ref], { doclingUrl: "http://docling:5001", http, roots: [FIXTURES] });
  expect(docs[0]!.kind).toBe("invoice");
  const res = buildEvidence(docs, { dataset: "practice", directory: { persons: [], suppliers: [] } });
  const fields = res.evidence.map((e) => e.field);
  expect(new Set(fields).size).toBe(fields.length);
  const terms = res.evidence.find((e) => e.field === "invoice.payment_terms")!;
  // "30 days" sits below "PAYMENT TERMS", ~299 pt from the top of a 792 pt page (docling reports bottom-left).
  expect(terms.page).toBe(1);
  expect(Math.round(terms.bbox!.t)).toBe(299);
  expect(Math.round(terms.bbox!.l)).toBe(316);
  expect(res.evidence.every((e) => e.bbox && EvidenceItem.parse(e).bbox)).toBe(true);
});

test("readReceived reads cached PBC documents, writes evidence idempotently, hands edges to the sink", async () => {
  const root = mkdtempSync(join(tmpdir(), "evidence-"));
  const cfg = loadConfig("practice", { AUDIT_CLUE_DRY_RUN: "1" }, root);
  const client = new PbcClient(cfg, (() => {
    throw new Error("no network in tests");
  }) as unknown as typeof fetch);
  const doc = {
    document_id: "D-REG",
    filename: "registry-extract-supplier.html",
    content_type: "text/html",
    download_path: "/x",
  };
  mkdirSync(client.pbcDir, { recursive: true });
  writeFileSync(
    join(client.pbcDir, "GJ-2025-0000001.json"),
    JSON.stringify({ documents: [doc], _requested_ids: ["GJ-2025-0000001"] }),
  );
  writeFileSync(client.localPath(doc), readFileSync(join(FIXTURES, "04-registry-extract-supplier.html")));
  const db: Db = {
    rows: async () => [],
    exec: async () => {},
    insertCsv: async () => {},
    insertJson: async () => {},
    hasTable: async () => false,
    close: () => {},
  };
  const sent: GraphEdge[] = [];
  const sink = async (edges: GraphEdge[]) => (sent.push(...edges), true);

  const first = await readReceived(cfg, db, client, { sink, doclingUrl: null });
  expect(first.evidence.every((e) => e.document_id === "D-REG" && e.tx_id === "GJ-2025-0000001")).toBe(true);
  expect(first.written.added).toBe(first.evidence.length);
  expect(sent.find((e) => e.relation === "owns")?.target).toBe("supplier:Dorway Bearings LLC");
  const again = await readReceived(cfg, db, client, { sink, doclingUrl: null });
  expect(again.written).toEqual({ added: 0, total: first.evidence.length });
});

async function runSyntheticBundle(
  files: Array<{ id: string; filename: string; content: string; tx_ids?: string[] }>,
  directory = {
    persons: [] as Array<{ person_id: string; name: string }>,
    suppliers: [] as Array<{ supplier_id: string; name: string }>,
  },
  invariants?: InvariantSwitches,
  entryOwners?: Map<string, EntryOwner>,
) {
  const dir = mkdtempSync(join(tmpdir(), "inv-test-"));
  const refs: DocRef[] = files.map((f) => {
    const local_path = join(dir, f.filename);
    writeFileSync(local_path, f.content, "utf8");
    return {
      source: "pbc",
      document_id: f.id,
      zip_path: null,
      filename: f.filename,
      content_type: f.filename.endsWith(".csv") ? "text/csv" : "text/html",
      local_path,
      tx_ids: f.tx_ids ?? ["GJ-2025-0001001"],
      lead_id: "L-INV",
    };
  });
  const { docs, skipped } = await readBundle(refs, { doclingUrl: null, roots: [dir] });
  expect(skipped).toHaveLength(0);
  const res = buildEvidence(docs, { dataset: "practice", directory, invariants, entryOwners });
  for (const item of res.evidence) {
    EvidenceItem.parse(item);
    const doc = docs.find((d) => d.ref.document_id === item.document_id)!;
    expect(doc.text).toContain(item.quote);
  }
  for (const edge of res.edges) GraphEdge.parse(edge);
  return { docs, ...res };
}

test("invariant 1: address consistency links supplier payee setup to employee home address and clears clean supplier", async () => {
  const { evidence, edges } = await runSyntheticBundle(
    [
      {
        id: "D-PS-BAD",
        filename: "payee_setup-ACCT-990011223344.html",
        content: `<!doctype html><html><head><title>Payee setup record ACCT-990011223344</title></head><body>
          <div class="tb"><h1>Payee setup record</h1><div class="ref"><div class="lb">Account</div><div class="vl">ACCT-990011223344</div></div></div>
          <div class="fx">
            <div class="cell"><div class="lb">Payee name as keyed</div><div class="vl">Northstar Valves Co</div></div>
            <div class="cell"><div class="lb">Address as keyed</div><div class="vl">412 Harbor Street; Redport</div></div>
            <div class="cell"><div class="lb">Set up from</div><div class="vl">payee setup form</div></div>
          </div></body></html>`,
      },
      {
        id: "D-REG-BAD",
        filename: "registry_extract-REG-55001122.html",
        content: `<!doctype html><html><head><title>Company registry extract REG-55001122</title></head><body>
          <table><tr><th>Registration number</th><td>REG-55001122</td></tr>
          <tr><th>Entity</th><td>Northstar Valves Co</td></tr>
          <tr><th>Registered address</th><td>901 Industrial Way; Millhaven</td></tr></table></body></html>`,
      },
      {
        id: "D-EMP",
        filename: "personnel_file-p-00801.html",
        content: `<!doctype html><html><head><title>Personnel file 801001</title></head><body>
          <table><tr><th>Employee</th><td>Robin T. Vale</td></tr>
          <tr><th>Person ID</th><td>p-00801</td></tr>
          <tr><th>Home address</th><td>412 Harbor Street; Redport</td></tr>
          <tr><th>Payroll account</th><td>ACCT-110022003300</td></tr></table></body></html>`,
      },
      {
        id: "D-EMP-OWN-BANK",
        filename: "account_holder-ACCT-110022003300.html",
        content: `<!doctype html><html><head><title>Bank details on file ACCT-110022003300</title></head><body>
          <div class="tb"><h1>Bank details on file</h1><div class="ref"><div class="lb">Account</div><div class="vl">ACCT-110022003300</div></div></div>
          <div class="fx">
            <div class="cell"><div class="lb">Account holder</div><div class="vl">Robin T. Vale</div></div>
            <div class="cell"><div class="lb">Holder address</div><div class="vl">412 Harbor Street; Redport</div></div>
          </div></body></html>`,
      },
      {
        id: "D-PS-CLEAN",
        filename: "payee_setup-ACCT-770088009900.html",
        content: `<!doctype html><html><head><title>Payee setup record ACCT-770088009900</title></head><body>
          <div class="tb"><h1>Payee setup record</h1><div class="ref"><div class="lb">Account</div><div class="vl">ACCT-770088009900</div></div></div>
          <div class="fx">
            <div class="cell"><div class="lb">Payee name as keyed</div><div class="vl">Clean Fasteners Ltd</div></div>
            <div class="cell"><div class="lb">Address as keyed</div><div class="vl">88 Quarry Lane; Millhaven</div></div>
            <div class="cell"><div class="lb">Set up from</div><div class="vl">supplier master</div></div>
          </div></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00801", name: "Robin T. Vale" }],
      suppliers: [
        { supplier_id: "supplier-00801", name: "Northstar Valves Co" },
        { supplier_id: "supplier-00802", name: "Clean Fasteners Ltd" },
      ],
    },
  );

  expect(normAddr("412 Harbor Street; Redport")).toBe("412 harbor street redport");
  const badAddr = evidence.find((e) => e.document_id === "D-PS-BAD" && e.field === "payee_setup.keyed_address")!;
  expect(badAddr.stance).toBe("supports");
  expect(badAddr.person_id).toBe("p-00801");
  expect(badAddr.compared_to?.value).toContain("Robin T. Vale");

  // Both supplier and employee connect to the exact same shared address node in the graph.
  expect(has(edges, "supplier-00801", "registered_at", "address:412 Harbor Street; Redport")?.stance).toBe("supports");
  expect(has(edges, "p-00801", "registered_at", "address:412 Harbor Street; Redport")).toBeTruthy();

  // Employee's own bank account and clean supplier remain neutral (zero false positives).
  const ownBankAddr = evidence.find(
    (e) => e.document_id === "D-EMP-OWN-BANK" && e.field === "account_holder.holder_address",
  )!;
  expect(ownBankAddr.stance).toBe("neutral");
  const cleanAddr = evidence.find((e) => e.document_id === "D-PS-CLEAN" && e.field === "payee_setup.keyed_address")!;
  expect(cleanAddr.stance).toBe("neutral");
});

test("invariant 2: workflow overrides catch forged approval, bank redirect, and expired vs. active release_hold", async () => {
  const { evidence, edges } = await runSyntheticBundle(
    [
      {
        id: "D-CH-FORGE",
        filename: "entry_change_history-1001.csv",
        content: [
          "Record,Change history about a ledger entry",
          'Source,"Example Corp"',
          "Journal entry,GJ-2025-0001001",
          "Records,GJ-2025-0001001",
          "Further changes,no",
          "",
          "Changed at,Changed by,Record,Record type,Field,Old value,New value",
          "2025-03-14 14:08,Alex P. Vance (p-00810),GJ-2025-0001001,manual_journals,approval,pending,approved as p-00811",
        ].join("\n"),
      },
      {
        id: "D-CH-BANK",
        filename: "entry_change_history-1002.csv",
        tx_ids: ["GJ-2025-0001002"],
        content: [
          "Record,Change history about a ledger entry",
          'Source,"Example Corp"',
          "Journal entry,GJ-2025-0001002",
          'Records,"GJ-2025-0001002, supplier-00810"',
          "Further changes,no",
          "",
          "Changed at,Changed by,Record,Record type,Field,Old value,New value",
          "2025-02-04 09:55,Sam R. Hale (p-00812),supplier-00810,vendors,bank_notice,-,ACCT-555566667777",
        ].join("\n"),
      },
      {
        id: "D-VCH",
        filename: "vendor_change_history-supplier-00810.csv",
        tx_ids: ["GJ-2025-0001002"],
        content: [
          "Record,Supplier bank detail change notices",
          'Source,"Example Corp"',
          "Supplier ID,supplier-00810",
          "Supplier,Delta Security LLC",
          "Onboarded on,2024-01-10",
          "",
          "Effective on,New remittance account,Reason given",
          "2025-02-04,ACCT-555566667777,supplier notified new bank details",
        ].join("\n"),
      },
      {
        id: "D-CH-EXP",
        filename: "entry_change_history-1003.csv",
        tx_ids: ["GJ-2025-0001003"],
        content: [
          "Record,Change history about a ledger entry",
          'Source,"Example Corp"',
          "Journal entry,GJ-2025-0001003",
          'Records,"GJ-2025-0001003, customer-000810"',
          "Further changes,no",
          "",
          "Changed at,Changed by,Record,Record type,Field,Old value,New value",
          "2025-12-29 09:23,Pat K. Reed (p-00813),GJ-2025-0001003,sales,release_hold,awaiting shipment,released",
        ].join("\n"),
      },
      {
        id: "D-CT-EXP",
        filename: "contract_file-customer-000810.html",
        tx_ids: ["GJ-2025-0001003"],
        content: `<!doctype html><html><head><title>Customer contract file customer-000810</title></head><body>
          <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
          <tbody><tr><td>CT-9001</td><td>advance_billing</td><td>2024-09-01</td><td>2024-09-01</td><td>2025-09-01</td><td>120,000.00</td></tr></tbody></table>
          </body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00810", name: "Alex P. Vance" },
        { person_id: "p-00811", name: "Jordan M. Cole" },
        { person_id: "p-00812", name: "Sam R. Hale" },
        { person_id: "p-00813", name: "Pat K. Reed" },
      ],
      suppliers: [{ supplier_id: "supplier-00810", name: "Delta Security LLC" }],
    },
  );

  const forged = evidence.find((e) => e.field === "change_history.forged_approval")!;
  expect(forged).toMatchObject({ stance: "supports", person_id: "p-00810", quote: "approved as p-00811" });
  expect(has(edges, "p-00810", "forged_approval", "p-00811")?.stance).toBe("supports");

  const bankChg = evidence.find((e) => e.field === "change_history.bank_change")!;
  expect(bankChg).toMatchObject({ stance: "supports", person_id: "p-00812", extracted_value: "ACCT-555566667777" });
  expect(has(edges, "p-00812", "changed_bank", "ACCT-555566667777")?.stance).toBe("supports");

  const expiredRel = evidence.find((e) => e.field === "change_history.release_hold")!;
  expect(expiredRel.stance).toBe("supports");
  expect(expiredRel.compared_to?.value).toContain("expired");

  // Active advance_billing contract refutes a release_hold flag cleanly.
  const activeRes = await runSyntheticBundle([
    {
      id: "D-CH-ACT",
      filename: "entry_change_history-1004.csv",
      content: [
        "Record,Change history about a ledger entry",
        'Source,"Example Corp"',
        "Journal entry,GJ-2025-0001004",
        "Records,GJ-2025-0001004",
        "",
        "Changed at,Changed by,Record,Record type,Field,Old value,New value",
        "2025-11-24 11:36,Pat K. Reed (p-00813),GJ-2025-0001004,sales,release_hold,awaiting shipment,released",
      ].join("\n"),
    },
    {
      id: "D-CT-ACT",
      filename: "contract_file-customer-000811.html",
      content: `<!doctype html><html><head><title>Customer contract file customer-000811</title></head><body>
        <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
        <tbody><tr><td>CT-9002</td><td>advance_billing</td><td>2023-03-09</td><td>2023-03-09</td><td>2026-03-08</td><td>250,000.00</td></tr></tbody></table>
        </body></html>`,
    },
  ]);
  expect(activeRes.evidence.find((e) => e.field === "change_history.release_hold")?.stance).toBe("refutes");
});

test("release_hold: only the released invoice's own customer's contract can cover it", async () => {
  const contract = (customer: string, ref: string, start: string, end: string) =>
    `<!doctype html><html><head><title>Customer contract file ${customer}</title></head><body>
      <table><tr><th>Party ID</th><td>${customer}</td></tr></table>
      <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
      <tbody><tr><td>${ref}</td><td>advance_billing</td><td>${start}</td><td>${start}</td><td>${end}</td><td>100,000.00</td></tr></tbody></table>
      </body></html>`;
  const release = (tx: string, customer: string) => ({
    id: `D-CH-${tx}`,
    filename: `entry_change_history-${tx}.csv`,
    content: [
      "Record,Change history about a ledger entry",
      'Source,"Example Corp"',
      `Journal entry,${tx}`,
      `Records,"${tx}, ${customer}"`,
      "",
      "Changed at,Changed by,Record,Record type,Field,Old value,New value",
      `2025-12-29 09:23,Pat K. Reed (p-00813),${tx},sales,release_hold,awaiting shipment,released`,
    ].join("\n"),
  });
  // Customer A's own contract expired; customer B's active contract sits in the same bundle.
  const res = await runSyntheticBundle([
    release("GJ-2025-0001005", "customer-000820"),
    {
      id: "D-CT-A",
      filename: "contract_file-customer-000820.html",
      content: contract("customer-000820", "CT-1", "2024-01-01", "2025-06-30"),
    },
    {
      id: "D-CT-B",
      filename: "contract_file-customer-000821.html",
      content: contract("customer-000821", "CT-2", "2025-01-01", "2026-12-31"),
    },
  ]);
  const rel = res.evidence.find((e) => e.field === "change_history.release_hold")!;
  expect(rel.stance).toBe("supports");
  expect(rel.compared_to?.value).toContain("expired");

  // The same release with its own customer's active contract stays covered.
  const covered = await runSyntheticBundle([
    release("GJ-2025-0001006", "customer-000821"),
    {
      id: "D-CT-B2",
      filename: "contract_file-customer-000821.html",
      content: contract("customer-000821", "CT-2", "2025-01-01", "2026-12-31"),
    },
  ]);
  expect(covered.evidence.find((e) => e.field === "change_history.release_hold")?.stance).toBe("refutes");
});

test("release_hold correspondence: links employee directing an uncovered hold release, never on active contracts or neutral queries", async () => {
  const corr = (tx: string, subject: string, body: string) => ({
    id: `D-CORR-${tx}`,
    filename: `entry_correspondence-${tx}.html`,
    tx_ids: [tx],
    content: `<!doctype html><html><head><title>Correspondence about a ledger entry ${tx}</title></head><body>
      <div class="msg"><table>
        <tr><th>From</th><td>Morgan S. Bell (p-00830)</td></tr>
        <tr><th>To</th><td>Pat K. Reed (p-00813)</td></tr>
        <tr><th>Sent</th><td>2025-12-29 09:00</td></tr>
        <tr><th>Subject</th><td>${subject}</td></tr>
      </table><div class="body"><p>${body}</p></div></div>
    </body></html>`,
  });
  const ch = (tx: string) => ({
    id: `D-CH-${tx}`,
    filename: `entry_change_history-${tx}.csv`,
    tx_ids: [tx],
    content: [
      "Record,Change history about a ledger entry",
      'Source,"Example Corp"',
      `Journal entry,${tx}`,
      `Records,"${tx}, customer-000830"`,
      "",
      "Changed at,Changed by,Record,Record type,Field,Old value,New value",
      `2025-12-29 09:23,Pat K. Reed (p-00813),${tx},sales,release_hold,awaiting shipment,released`,
    ].join("\n"),
  });
  const contract = (tx: string, start: string, end: string) => ({
    id: `D-CT-${tx}`,
    filename: "contract_file-customer-000830.html",
    tx_ids: [tx],
    content: `<!doctype html><html><head><title>Customer contract file customer-000830</title></head><body>
      <table><tr><th>Party ID</th><td>customer-000830</td></tr></table>
      <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
      <tbody><tr><td>CT-9100</td><td>advance_billing</td><td>${start}</td><td>${start}</td><td>${end}</td><td>100,000.00</td></tr></tbody></table>
    </body></html>`,
  });
  const dir = {
    persons: [
      { person_id: "p-00813", name: "Pat K. Reed" },
      { person_id: "p-00830", name: "Morgan S. Bell" },
    ],
    suppliers: [],
  };

  // 1. Expired contract + hold-release directive -> supports collusion concealment for sender.
  const expired = await runSyntheticBundle(
    [
      ch("GJ-2025-0001010"),
      contract("GJ-2025-0001010", "2024-01-01", "2025-06-30"),
      corr(
        "GJ-2025-0001010",
        "Release INV-99 before close",
        "Please release the billing hold on INV-99 before year-end.",
      ),
    ],
    dir,
  );
  const msg = expired.evidence.find((e) => e.field === "correspondence.message")!;
  expect(msg).toMatchObject({ stance: "supports", person_id: "p-00830" });
  expect(msg.compared_to?.value).toContain("directed uncovered billing hold release");

  // 2. Active advance-billing contract + same email -> release_hold refuted, email stays neutral.
  const active = await runSyntheticBundle(
    [
      ch("GJ-2025-0001011"),
      contract("GJ-2025-0001011", "2025-01-01", "2026-12-31"),
      corr(
        "GJ-2025-0001011",
        "Release INV-99 before close",
        "Please release the billing hold on INV-99 before year-end.",
      ),
    ],
    dir,
  );
  expect(active.evidence.find((e) => e.field === "change_history.release_hold")?.stance).toBe("refutes");
  expect(active.evidence.find((e) => e.field === "correspondence.message")?.stance).toBe("neutral");

  // 3. Expired contract + unrelated status email -> email stays neutral.
  const unrelated = await runSyntheticBundle(
    [
      ch("GJ-2025-0001012"),
      contract("GJ-2025-0001012", "2024-01-01", "2025-06-30"),
      corr("GJ-2025-0001012", "Shipment status", "Could you confirm the carrier tracking number once shipped?"),
    ],
    dir,
  );
  expect(unrelated.evidence.find((e) => e.field === "change_history.release_hold")?.stance).toBe("supports");
  expect(unrelated.evidence.find((e) => e.field === "correspondence.message")?.stance).toBe("neutral");
});

test("invariant 3: expense claim vs. receipt flags partial overclaim without refuting, and refutes exact clean claim", async () => {
  // Partially inflated claim: line 1 inflated (+45.00), line 2 exact match.
  const inflated = await runSyntheticBundle([
    {
      id: "D-CLM-1",
      filename: "claim_form-2001.html",
      content: `<!doctype html><html><head><title>Expense claim form EC-9001</title></head><body>
        <table><tr><th>Claimant</th><td>Casey L. Ward</td></tr><tr><th>Person ID</th><td>p-00820</td></tr></table>
        <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th><th>Note</th></tr></thead>
        <tbody>
          <tr><td>1</td><td>Office</td><td>Stationery Hub</td><td>2025-04-02</td><td>445.00</td><td>-</td></tr>
          <tr><td>2</td><td>Meals</td><td>Corner Cafe</td><td>2025-04-03</td><td>42.50</td><td>-</td></tr>
        </tbody></table>
        <table><tr><th>Total claimed</th><td>USD 487.50</td></tr></table></body></html>`,
    },
    {
      id: "D-RCPT-1",
      filename: "expense_receipt-2001.1.html",
      content: `<!doctype html><html><head><title>Receipt R1001</title></head><body>
        <div class="c"><div class="name">Stationery Hub</div></div>
        <table><tr><td>Receipt No.</td><td>R1001</td></tr><tr><td>Total</td><td>USD 400.00</td></tr></table></body></html>`,
    },
    {
      id: "D-RCPT-2",
      filename: "expense_receipt-2001.2.html",
      content: `<!doctype html><html><head><title>Receipt R1002</title></head><body>
        <div class="c"><div class="name">Corner Cafe</div></div>
        <table><tr><td>Receipt No.</td><td>R1002</td></tr><tr><td>Total</td><td>USD 42.50</td></tr></table></body></html>`,
    },
  ]);

  const overLine = inflated.evidence.find((e) => e.field === "claim_form.line" && e.extracted_value === "445.00")!;
  const okLine = inflated.evidence.find((e) => e.field === "claim_form.line" && e.extracted_value === "42.50")!;
  expect(overLine).toMatchObject({ stance: "supports", person_id: "p-00820" });
  expect(overLine.compared_to?.value).toContain("+45.00 overclaimed");
  // Exact-match line on a partially inflated claim stays neutral (does NOT refute the lead!).
  expect(okLine.stance).toBe("neutral");
  expect(inflated.evidence.some((e) => e.stance === "refutes")).toBe(false);

  // Fully clean claim: all lines match receipts → total refutes overclaim hypothesis.
  const clean = await runSyntheticBundle([
    {
      id: "D-CLM-2",
      filename: "claim_form-2002.html",
      content: `<!doctype html><html><head><title>Expense claim form EC-9002</title></head><body>
        <table><tr><th>Claimant</th><td>Morgan D. Shaw</td></tr><tr><th>Person ID</th><td>p-00821</td></tr></table>
        <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th><th>Note</th></tr></thead>
        <tbody><tr><td>1</td><td>Meals</td><td>Corner Cafe</td><td>2025-05-10</td><td>64.20</td><td>-</td></tr></tbody></table>
        <table><tr><th>Total claimed</th><td>USD 64.20</td></tr></table></body></html>`,
    },
    {
      id: "D-RCPT-3",
      filename: "expense_receipt-2002.1.html",
      content: `<!doctype html><html><head><title>Receipt R1003</title></head><body>
        <div class="c"><div class="name">Corner Cafe</div></div>
        <table><tr><td>Receipt No.</td><td>R1003</td></tr><tr><td>Total</td><td>USD 64.20</td></tr></table></body></html>`,
    },
  ]);
  expect(clean.evidence.find((e) => e.field === "claim_form.claimed")?.stance).toBe("refutes");
});

test("invariant 4: payroll ghost-hire flags record created with no HR action and clears approved HR action", async () => {
  const ghost = await runSyntheticBundle([
    {
      id: "D-CH-GHOST",
      filename: "entry_change_history-3001.csv",
      content: [
        "Record,Change history about a ledger entry",
        'Source,"Example Corp"',
        "Journal entry,GJ-2025-0003001",
        'Records,"GJ-2025-0003001, p-00831"',
        "Further changes,no",
        "",
        "Changed at,Changed by,Record,Record type,Field,Old value,New value",
        "2025-05-07 16:50,Taylor J. Brooks (p-00830),p-00831,people,record,-,created",
        "",
        "HR actions on the employee record",
        "HR action,Effective on,Amount,Approved by,Reference",
        "None recorded,-,-,-,-",
      ].join("\n"),
    },
  ]);

  const created = ghost.evidence.find((e) => e.field === "change_history.record_created")!;
  const noHr = ghost.evidence.find((e) => e.field === "change_history.hr_actions_none")!;
  expect(created).toMatchObject({ stance: "supports", person_id: "p-00830" });
  expect(noHr).toMatchObject({ stance: "supports", person_id: "p-00830", quote: "None recorded" });
  expect(has(ghost.edges, "p-00830", "created_record", "p-00831")?.stance).toBe("supports");

  // Legitimate HR action (e.g. resignation withdrawn approved by HR lead) clears cleanly.
  const legit = await runSyntheticBundle([
    {
      id: "D-CH-LEGIT",
      filename: "entry_change_history-3002.csv",
      content: [
        "Record,Change history about a ledger entry",
        'Source,"Example Corp"',
        "Journal entry,GJ-2025-0003002",
        'Records,"GJ-2025-0003002, p-00832"',
        "Further changes,no",
        "",
        "Changed at,Changed by,Record,Record type,Field,Old value,New value",
        "None recorded,-,-,-,-,-,-",
        "",
        "HR actions on the employee record",
        "HR action,Effective on,Amount,Approved by,Reference",
        "resignation_withdrawn,2025-08-03,0.00,Chris V. Holt (p-00833),HR-97729",
      ].join("\n"),
    },
  ]);
  expect(legit.evidence.find((e) => e.field === "change_history.hr_action")?.stance).toBe("refutes");
  expect(legit.evidence.some((e) => e.stance === "supports")).toBe(false);
});

test("bundle is read in parallel: docling calls overlap, results keep the input order", async () => {
  const pdf = join(FIXTURES, "02-supplier-invoice.pdf");
  const refs: DocRef[] = Array.from({ length: 6 }, (_, i) => ({
    ...fixtureRefs()[1]!,
    filename: `inv-${i}.pdf`,
    zip_path: `inv-${i}.pdf`,
    local_path: pdf,
  }));
  let open = 0;
  let peak = 0;
  const slow = doclingServe(async () => {
    peak = Math.max(peak, ++open);
    await Bun.sleep(20);
    open--;
    return Response.json({ document: { md_content: "", json_content: { texts: [], tables: [] } } });
  });
  const { docs } = await readBundle(refs, {
    doclingUrl: "http://docling:5001",
    http: slow,
    concurrency: 3,
    roots: [FIXTURES],
  });
  expect(peak).toBe(3);
  expect(docs.map((d) => d.ref.zip_path)).toEqual(refs.map((r) => r.zip_path));
});

test("docling answers are cached by file hash: the same file is converted once", async () => {
  const pdf = new Uint8Array(readFileSync(join(FIXTURES, "02-supplier-invoice.pdf")));
  const cacheDir = join(mkdtempSync(join(tmpdir(), "docling-cache-")), "cache");
  let calls = 0;
  const docling = doclingServe(() => {
    calls++;
    return Response.json({
      document: {
        md_content: "",
        json_content: {
          texts: [
            { text: "Remittance account: ACCT-111122223333", prov: [{ page_no: 1, bbox: { l: 1, t: 1, r: 9, b: 9 } }] },
          ],
          tables: [],
        },
      },
    });
  });
  const opts = { doclingUrl: "http://docling:5001", http: docling, doclingCacheDir: cacheDir };
  const first = await parseFile(pdf, "a.pdf", "application/pdf", opts);
  const second = await parseFile(pdf, "renamed.pdf", "application/pdf", opts);
  expect(calls).toBe(1);
  expect(readdirSync(cacheDir)).toHaveLength(1);
  expect(second?.fields).toEqual(first!.fields);
  expect(second?.fields).toContainEqual({ label: "Remittance account", value: "ACCT-111122223333", page: 1 });
});

test("text-native PDFs skip OCR, images get it; servers without the async API get the sync call", async () => {
  const pdf = new Uint8Array(readFileSync(join(FIXTURES, "02-supplier-invoice.pdf")));
  const sent: { url: string; ocr: unknown }[] = [];
  const syncOnly = (async (url: string, init?: RequestInit) => {
    sent.push({ url, ocr: init?.body instanceof FormData ? init.body.get("do_ocr") : null });
    if (url.endsWith("/async")) return new Response("not found", { status: 404 });
    return Response.json({ document: { md_content: "", json_content: { texts: [], tables: [] } } });
  }) as unknown as typeof fetch;
  const opts = { doclingUrl: "http://docling:5001", http: syncOnly };
  expect((await parseFile(pdf, "inv.pdf", "application/pdf", opts))?.format).toBe("docling");
  await parseFile(new Uint8Array([0xff, 0xd8]), "scan.jpg", "image/jpeg", opts);
  expect(sent).toEqual([
    { url: "http://docling:5001/v1/convert/file/async", ocr: "false" },
    { url: "http://docling:5001/v1/convert/file", ocr: "false" },
    { url: "http://docling:5001/v1/convert/file/async", ocr: "true" },
    { url: "http://docling:5001/v1/convert/file", ocr: "true" },
  ]);
});

test("quote gate (#6): verbatim across line breaks keeps confidence, anything else is capped at 0.3", () => {
  const docText = "Payment terms:\n   30 days   |   Total due USD 2,524.28";
  expect(verifyQuote("Payment terms: 30 days", docText, 0.95)).toEqual({ verified: true, confidence: 0.95 });
  expect(verifyQuote("Payment terms: 60 days", docText, 0.95)).toEqual({ verified: false, confidence: 0.3 });
  expect(verifyQuote("", docText, 1).verified).toBe(false);
});

test("a document naming ledger entries links to them; every rule quote passes the gate", async () => {
  const csv = [
    "Record,Change history about a ledger entry",
    'Source,"Exemplar Manufacturing, Inc."',
    "Journal entry,GJ-2025-0008743",
    "",
    "Changed at,Changed by,Record,Field,Old value,New value",
    "2025-02-13 09:00,Zara K. Pemwood (p-00031),supplier-00004,bank,ACCT-111111,ACCT-222222",
  ].join("\n");
  const parsed = await parseFile(new TextEncoder().encode(csv), "history.csv", "text/csv");
  const ref = { ...fixtureRefs()[0]!, filename: "history.csv", zip_path: "history.csv" };
  const facts = readFacts(parsed!, ref);
  expect(facts.facts.filter((f) => f.field.endsWith(".entry_ref")).map((f) => f.value)).toEqual(["GJ-2025-0008743"]);

  const { docs } = await readBundle(fixtureRefs(), { roots: [FIXTURES] });
  const res = buildEvidence(docs, { dataset: "practice", directory: { persons: [], suppliers: [] } });
  // Rule quotes are cut from the document text, so the gate must not cap any of them.
  expect(res.evidence.length).toBeGreaterThan(30);
  expect(res.evidence.filter((e) => e.confidence <= 0.3)).toEqual([]);
});

test("the parallel reader keeps the path guard: files outside the allowed folders are refused", async () => {
  const ref = fixtureRefs()[0]!;
  const refused = await readBundle([ref], { roots: [mkdtempSync(join(tmpdir(), "elsewhere-"))] }).then(
    () => null,
    (err: Error) => err.message,
  );
  expect(refused).toContain("outside the allowed folders");
  const { docs } = await readBundle(fixtureRefs(), { roots: [FIXTURES] });
  expect(docs.length).toBe(fixtureRefs().length);
});

test("invariant 4b + switches: post-termination payroll bank change triggers supports, contrary active employment refutes, and rules toggle independently", async () => {
  const postTermFiles = [
    {
      id: "D-PF-TERM",
      filename: "personnel_file-p-00840.html",
      content: `<!doctype html><html><head><title>Personnel file 840001</title></head><body>
        <table><tr><th>Employee</th><td>Dana Q. Stone</td></tr>
        <tr><th>Person ID</th><td>p-00840</td></tr>
        <tr><th>Leave date</th><td>2025-06-15</td></tr>
        <tr><th>Payroll account</th><td>ACCT-444400001111</td></tr></table></body></html>`,
    },
    {
      id: "D-BCH-POST",
      filename: "bank_change_history-p-00840.csv",
      content: [
        "Record,Payroll bank detail change history",
        'Source,"Example Corp"',
        "Employee number,840001",
        "Name,Dana Q. Stone",
        "Person ID,p-00840",
        "",
        "Changed on,Old account,New account,Request",
        "2025-06-20,ACCT-444400001111,ACCT-999988887777,portal edit",
      ].join("\n"),
    },
  ];

  // Enabled → flags post-termination bank change with exact verbatim quote.
  const on = await runSyntheticBundle(postTermFiles);
  const flagged = on.evidence.find((e) => e.field === "bank_change_history.payroll_bank_change")!;
  expect(flagged).toMatchObject({ stance: "supports", person_id: "p-00840", quote: "ACCT-999988887777" });
  expect(flagged.compared_to?.value).toContain("on/after leave date 2025-06-15");

  // Switched OFF independently → stays neutral while preserving extracted quote.
  const off = await runSyntheticBundle(postTermFiles, undefined, { payrollAuthAndBankChanges: false });
  expect(off.evidence.find((e) => e.field === "bank_change_history.payroll_bank_change")?.stance).toBe("neutral");

  // Pre-leave bank change preserves contrary `refutes` evidence.
  const active = await runSyntheticBundle([
    postTermFiles[0]!,
    {
      id: "D-BCH-PRE",
      filename: "bank_change_history-p-00840.csv",
      content: [
        "Record,Payroll bank detail change history",
        'Source,"Example Corp"',
        "Employee number,840001",
        "Name,Dana Q. Stone",
        "Person ID,p-00840",
        "",
        "Changed on,Old account,New account,Request",
        "2025-04-10,ACCT-444400001111,ACCT-555511112222,signed form",
      ].join("\n"),
    },
  ]);
  expect(active.evidence.find((e) => e.field === "bank_change_history.payroll_bank_change")?.stance).toBe("refutes");
});

test("a payroll administrator updating an employee's bank reference is not tied to that account", async () => {
  const { evidence } = await runSyntheticBundle(
    [
      {
        id: "D-CH-EMP",
        filename: "entry_change_history-2001.csv",
        tx_ids: ["GJ-2025-0002001"],
        content: [
          "Record,Change history about a ledger entry",
          'Source,"Example Corp"',
          "Journal entry,GJ-2025-0002001",
          'Records,"GJ-2025-0002001, p-00901"',
          "Further changes,no",
          "",
          "Changed at,Changed by,Record,Record type,Field,Old value,New value",
          "2025-03-06 14:56,Robin T. Lake (p-00902),p-00901,people,payroll_bank_ref,ACCT-111122223333,ACCT-444455556666",
        ].join("\n"),
      },
    ],
    {
      persons: [
        { person_id: "p-00901", name: "Casey L. Moor" },
        { person_id: "p-00902", name: "Robin T. Lake" },
      ],
      suppliers: [],
    },
  );
  const tied = evidence.filter((e) => /tied to/.test(e.compared_to?.value ?? ""));
  expect(tied).toEqual([]);
});

test("P4/P12 evidence invariants: shared employee-supplier bank/address and change-history onboarding support proof, while disclosed supplier stays neutral", async () => {
  const { evidence } = await runSyntheticBundle(
    [
      {
        id: "D-VM-SHELL",
        filename: "vendor_master-supplier-00960.csv",
        content: [
          "Record,Supplier master data",
          'Source,"Example Corp"',
          "Number,supplier-00960",
          "",
          "Supplier ID,Name,Remittance account,Category,Registry no,Registered address,Onboarded on,Onboarded by,Terms (days)",
          'supplier-00960,"Ghost Services LLC",ACCT-660011223344,services,REG-88001122,"77 Cedar Lane; Redport",2025-01-15,"Morgan R. Cross (p-00960)",30',
        ].join("\n"),
      },
      {
        id: "D-PF-SHELL",
        filename: "personnel_file-p-00960.html",
        content: `<!doctype html><html><head><title>Personnel file 960001</title></head><body>
          <table><tr><th>Employee</th><td>Morgan R. Cross</td></tr>
          <tr><th>Person ID</th><td>p-00960</td></tr>
          <tr><th>Home address</th><td>77 Cedar Lane; Redport</td></tr>
          <tr><th>Payroll account</th><td>ACCT-660011223344</td></tr></table></body></html>`,
      },
      {
        id: "D-DISC-NONE",
        filename: "disclosures-p-00960.csv",
        content: [
          "Record,Disclosures of outside interests",
          'Source,"Example Corp"',
          'Filter,"Morgan R. Cross (p-00960)"',
          "",
          "Filed on,Employee,Supplier,Supplier ID,Nature",
          "None recorded,-,-,-,-",
        ].join("\n"),
      },
      {
        id: "D-CH-ONB",
        filename: "entry_change_history-960.csv",
        content: [
          "Record,Change history about a ledger entry",
          'Source,"Example Corp"',
          "Journal entry,GJ-2025-0001001",
          'Records,"GJ-2025-0001001, supplier-00960"',
          "",
          "Changed at,Changed by,Record,Record type,Field,Old value,New value",
          "2025-01-15 10:00,Morgan R. Cross (p-00960),supplier-00960,vendors,record,-,created",
        ].join("\n"),
      },
      // Counter-decoy: disclosed supplier sharing employee's bank & address must NOT trigger supports!
      {
        id: "D-VM-DECL",
        filename: "vendor_master-supplier-00961.csv",
        content: [
          "Record,Supplier master data",
          'Source,"Example Corp"',
          "Number,supplier-00961",
          "",
          "Supplier ID,Name,Remittance account,Category,Registry no,Registered address,Onboarded on,Onboarded by,Terms (days)",
          'supplier-00961,"Declared Consulting Co",ACCT-770011223344,services,REG-88001123,"99 Oak Avenue; Ashford",2024-06-01,"Casey T. Bloom (p-00961)",30',
        ].join("\n"),
      },
      {
        id: "D-PF-DECL",
        filename: "personnel_file-p-00961.html",
        content: `<!doctype html><html><head><title>Personnel file 961001</title></head><body>
          <table><tr><th>Employee</th><td>Casey T. Bloom</td></tr>
          <tr><th>Person ID</th><td>p-00961</td></tr>
          <tr><th>Home address</th><td>99 Oak Avenue; Ashford</td></tr>
          <tr><th>Payroll account</th><td>ACCT-770011223344</td></tr></table></body></html>`,
      },
      {
        id: "D-DISC-YES",
        filename: "disclosures-p-00961.csv",
        content: [
          "Record,Disclosures of outside interests",
          'Source,"Example Corp"',
          'Filter,"Casey T. Bloom (p-00961)"',
          "",
          "Filed on,Employee,Supplier,Supplier ID,Nature",
          '2024-05-01,"Casey T. Bloom (p-00961)","Declared Consulting Co",supplier-00961,"100% owner"',
        ].join("\n"),
      },
    ],
    {
      persons: [
        { person_id: "p-00960", name: "Morgan R. Cross" },
        { person_id: "p-00961", name: "Casey T. Bloom" },
      ],
      suppliers: [
        { supplier_id: "supplier-00960", name: "Ghost Services LLC" },
        { supplier_id: "supplier-00961", name: "Declared Consulting Co" },
      ],
    },
  );

  // Undisclosed shell supplier links fire across bank, registered address, onboarding, and missing disclosure.
  expect(evidence.find((e) => e.document_id === "D-PF-SHELL" && e.field === "personnel.bank_account")?.stance).toBe(
    "supports",
  );
  expect(evidence.find((e) => e.document_id === "D-VM-SHELL" && e.field === "supplier.address")).toMatchObject({
    stance: "supports",
    person_id: "p-00960",
  });
  expect(evidence.find((e) => e.document_id === "D-VM-SHELL" && e.field === "supplier.onboarded_by")?.stance).toBe(
    "supports",
  );
  expect(evidence.find((e) => e.document_id === "D-CH-ONB" && e.field === "change_history.onboarded_by")?.stance).toBe(
    "supports",
  );
  expect(evidence.find((e) => e.document_id === "D-DISC-NONE" && e.field === "disclosure.none")?.stance).toBe(
    "supports",
  );

  // Disclosed supplier decoy stays strictly neutral (0 false positives).
  expect(evidence.filter((e) => e.person_id === "p-00961" && e.stance === "supports")).toEqual([]);
});

test("P7/P9/P10/P11 evidence invariants: control overrides, unverified stock counts, and collusive bypass directives support proof while clean write-offs stay neutral", async () => {
  const { evidence } = await runSyntheticBundle(
    [
      {
        id: "D-SC-BAD",
        filename: "stock_count_sheet-970.html",
        tx_ids: ["GJ-2025-0009700"],
        content: `<!doctype html><html><head><title>Stock count sheet SC-970</title></head><body>
          <table>
            <tr><th>Counted by</th><td>Alex M. Crane (p-00970)</td></tr>
            <tr><th>Approved by</th><td>Jordan P. Blake (p-00971)</td></tr>
            <tr><th>Verified by</th><td>None recorded</td></tr>
          </table></body></html>`,
      },
      {
        id: "D-CH-CTRL",
        filename: "entry_change_history-970.csv",
        tx_ids: ["GJ-2025-0009700"],
        content: [
          "Record,Change history about a ledger entry",
          'Source,"Example Corp"',
          "Journal entry,GJ-2025-0009700",
          "Records,GJ-2025-0009700",
          "",
          "Changed at,Changed by,Record,Record type,Field,Old value,New value",
          "2025-04-12 16:00,Jordan P. Blake (p-00971),GJ-2025-0009700,inventory,count_verification,required,overridden",
        ].join("\n"),
      },
      {
        id: "D-MAIL-COLL",
        filename: "entry_correspondence-970.html",
        tx_ids: ["GJ-2025-0009700"],
        content: `<!doctype html><html><head><title>Correspondence GJ-2025-0009700</title></head><body>
          <div class="msg"><table>
            <tr><th>From</th><td>Alex M. Crane (p-00970)</td></tr>
            <tr><th>To</th><td>Jordan P. Blake (p-00971)</td></tr>
            <tr><th>Sent</th><td>2025-04-12 15:30</td></tr>
            <tr><th>Subject</th><td>Q2 write-off</td></tr>
          </table><div class="body"><p>Please waive the second count verification so we can post the adjustment today.</p></div></div>
        </body></html>`,
      },
      // Counter-decoy: independently verified obsolescence write-off stays strictly neutral!
      {
        id: "D-SC-CLEAN",
        filename: "stock_count_sheet-971.html",
        tx_ids: ["GJ-2025-0009701"],
        content: `<!doctype html><html><head><title>Stock count sheet SC-971</title></head><body>
          <table>
            <tr><th>Counted by</th><td>Taylor S. Finch (p-00972)</td></tr>
            <tr><th>Verified by</th><td>Riley K. Shaw (p-00973)</td></tr>
            <tr><th>Approved by</th><td>Riley K. Shaw (p-00973)</td></tr>
          </table></body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00970", name: "Alex M. Crane" },
        { person_id: "p-00971", name: "Jordan P. Blake" },
        { person_id: "p-00972", name: "Taylor S. Finch" },
        { person_id: "p-00973", name: "Riley K. Shaw" },
      ],
      suppliers: [],
    },
  );

  expect(
    evidence.find((e) => e.document_id === "D-CH-CTRL" && e.field === "change_history.control_override"),
  ).toMatchObject({
    stance: "supports",
    person_id: "p-00971",
  });
  expect(evidence.find((e) => e.document_id === "D-SC-BAD" && e.field === "document.counted_by")).toMatchObject({
    stance: "supports",
    person_id: "p-00970",
  });
  expect(evidence.find((e) => e.document_id === "D-MAIL-COLL" && e.field === "correspondence.message")).toMatchObject({
    stance: "supports",
    person_id: "p-00970",
  });
  // Clean obsolescence write-off produces zero supporting findings.
  expect(evidence.filter((e) => e.document_id === "D-SC-CLEAN" && e.stance === "supports")).toEqual([]);
});

test("invariant 3 cross-claim duplicate receipt detection flags reused receipts while keeping monthly subscriptions refuted", async () => {
  const { evidence } = await runSyntheticBundle(
    [
      // Duplicate pair: two distinct claim forms reusing identical receipt RCPT-44019
      {
        id: "D-CLM-A",
        filename: "expense_claim-9801.html",
        tx_ids: ["GJ-2025-0009801"],
        content: `<!doctype html><html><head><title>Expense claim EC-9801</title></head><body>
          <table><tr><th>Claim</th><td>EC-9801</td></tr>
          <tr><th>Claimant</th><td>Nora V. Kent (p-00980)</td></tr>
          <tr><th>Total claimed</th><td>USD 164.35</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Travel</td><td>Harbor Rail</td><td>2025-03-04</td><td>USD 164.35</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-A",
        filename: "expense_receipt-9801.1.html",
        tx_ids: ["GJ-2025-0009801"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt no.</th><td>RCPT-44019</td></tr>
          <tr><th>Merchant</th><td>Harbor Rail</td></tr>
          <tr><th>Date</th><td>2025-03-04</td></tr>
          <tr><th>Total</th><td>USD 164.35</td></tr></table></body></html>`,
      },
      {
        id: "D-CLM-B",
        filename: "expense_claim-9802.html",
        tx_ids: ["GJ-2025-0009802"],
        content: `<!doctype html><html><head><title>Expense claim EC-9802</title></head><body>
          <table><tr><th>Claim</th><td>EC-9802</td></tr>
          <tr><th>Claimant</th><td>Nora V. Kent (p-00980)</td></tr>
          <tr><th>Total claimed</th><td>USD 164.35</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Travel</td><td>Harbor Rail</td><td>2025-03-04</td><td>USD 164.35</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-B",
        filename: "expense_receipt-9802.1.html",
        tx_ids: ["GJ-2025-0009802"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt no.</th><td>RCPT-44019</td></tr>
          <tr><th>Merchant</th><td>Harbor Rail</td></tr>
          <tr><th>Date</th><td>2025-03-04</td></tr>
          <tr><th>Total</th><td>USD 164.35</td></tr></table></body></html>`,
      },
      // Counter-decoy: monthly subscription with distinct receipt numbers & dates stays strictly refuted.
      {
        id: "D-CLM-SUB1",
        filename: "expense_claim-9811.html",
        tx_ids: ["GJ-2025-0009811"],
        content: `<!doctype html><html><head><title>Expense claim EC-9811</title></head><body>
          <table><tr><th>Claim</th><td>EC-9811</td></tr>
          <tr><th>Claimant</th><td>Owen R. Hale (p-00981)</td></tr>
          <tr><th>Total claimed</th><td>USD 89.95</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Telecom</td><td>Metro Wireless</td><td>2025-02-01</td><td>USD 89.95</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-SUB1",
        filename: "expense_receipt-9811.1.html",
        tx_ids: ["GJ-2025-0009811"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt no.</th><td>RCPT-90101</td></tr>
          <tr><th>Merchant</th><td>Metro Wireless</td></tr>
          <tr><th>Date</th><td>2025-02-01</td></tr>
          <tr><th>Total</th><td>USD 89.95</td></tr></table></body></html>`,
      },
      {
        id: "D-CLM-SUB2",
        filename: "expense_claim-9812.html",
        tx_ids: ["GJ-2025-0009812"],
        content: `<!doctype html><html><head><title>Expense claim EC-9812</title></head><body>
          <table><tr><th>Claim</th><td>EC-9812</td></tr>
          <tr><th>Claimant</th><td>Owen R. Hale (p-00981)</td></tr>
          <tr><th>Total claimed</th><td>USD 89.95</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Telecom</td><td>Metro Wireless</td><td>2025-03-03</td><td>USD 89.95</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-SUB2",
        filename: "expense_receipt-9812.1.html",
        tx_ids: ["GJ-2025-0009812"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt no.</th><td>RCPT-90202</td></tr>
          <tr><th>Merchant</th><td>Metro Wireless</td></tr>
          <tr><th>Date</th><td>2025-03-03</td></tr>
          <tr><th>Total</th><td>USD 89.95</td></tr></table></body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00980", name: "Nora V. Kent" },
        { person_id: "p-00981", name: "Owen R. Hale" },
      ],
      suppliers: [],
    },
  );

  const dupSupports = evidence.filter(
    (e) => e.person_id === "p-00980" && e.field === "claim_form.line" && e.stance === "supports",
  );
  expect(dupSupports).toHaveLength(2);
  expect(new Set(dupSupports.map((e) => e.document_id))).toEqual(new Set(["D-CLM-A", "D-CLM-B"]));
  expect(dupSupports.every((e) => /duplicate claim/i.test(e.compared_to?.value ?? ""))).toBe(true);
  // Duplicate claims must NOT emit refutes on total claimed.
  expect(evidence.filter((e) => e.person_id === "p-00980" && e.stance === "refutes")).toEqual([]);

  // Monthly subscription decoy: 0 supports, both claims explicitly refuted!
  expect(evidence.filter((e) => e.person_id === "p-00981" && e.stance === "supports")).toEqual([]);
  expect(
    evidence.filter((e) => e.person_id === "p-00981" && e.field === "claim_form.claimed" && e.stance === "refutes"),
  ).toHaveLength(2);
});

test("invariant 4b post-termination bank redirect links change_history perpetrator and protects terminated victim and approved rehire", async () => {
  const { evidence } = await runSyntheticBundle(
    [
      {
        id: "D-PF-VIC",
        filename: "personnel_file-p-00985.html",
        tx_ids: ["GJ-2025-0009850"],
        content: `<!doctype html><html><head><title>Personnel file 985001</title></head><body>
          <table><tr><th>Employee</th><td>Samira L. Ward</td></tr>
          <tr><th>Person ID</th><td>p-00985</td></tr>
          <tr><th>Leave date</th><td>2025-05-31</td></tr>
          <tr><th>Payroll account</th><td>ACCT-555500001111</td></tr></table></body></html>`,
      },
      {
        id: "D-BCH-VIC",
        filename: "bank_change_history-p-00985.csv",
        tx_ids: ["GJ-2025-0009850"],
        content: [
          "Record,Payroll bank detail change history",
          'Source,"Example Corp"',
          "Employee number,985001",
          "Name,Samira L. Ward",
          "Person ID,p-00985",
          "",
          "Changed on,Old account,New account,Request",
          "2025-06-03,ACCT-555500001111,ACCT-888877776666,manual edit",
        ].join("\n"),
      },
      {
        id: "D-CH-PERP",
        filename: "entry_change_history-9850.csv",
        tx_ids: ["GJ-2025-0009850"],
        content: [
          "Record,Change history about a ledger entry",
          'Source,"Example Corp"',
          "Journal entry,GJ-2025-0009850",
          'Records,"GJ-2025-0009850, p-00985"',
          "",
          "Changed at,Changed by,Record,Record type,Field,Old value,New value",
          "2025-06-03 18:10,Victor T. Moss (p-00986),p-00985,people,bank_account,ACCT-555500001111,ACCT-888877776666",
        ].join("\n"),
      },
      {
        id: "D-PS-VIC",
        filename: "payee_setup-ACCT-888877776666.html",
        tx_ids: ["GJ-2025-0009850"],
        content: `<!doctype html><html><head><title>Payee setup ACCT-888877776666</title></head><body>
          <table><tr><th>Payee name as keyed</th><td>Samira L. Ward</td></tr>
          <tr><th>First payment</th><td>GJ-2025-0009850</td></tr></table></body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00985", name: "Samira L. Ward" },
        { person_id: "p-00986", name: "Victor T. Moss" },
      ],
      suppliers: [],
    },
    undefined,
    new Map([
      ["GJ-2025-0009850", { tx_id: "GJ-2025-0009850", person_id: "p-00985", employee_no: "985001", source: "Payroll" }],
    ]),
  );

  // Perpetrator's change_history.bank_change is linked to the post-termination redirect.
  expect(evidence.find((e) => e.document_id === "D-CH-PERP" && e.field === "change_history.bank_change")).toMatchObject(
    {
      stance: "supports",
      person_id: "p-00986",
    },
  );
  // Victim's payee_setup.first_payment is NOT falsely marked supporting on the redirected account.
  expect(
    evidence.find((e) => e.document_id === "D-PS-VIC" && e.field === "payee_setup.first_payment")?.stance,
  ).not.toBe("supports");
});

test("Round 5 evidence: co-resident spouse with different surname (commercial lockbox) links employee while disclosed spouse vendor stays strictly clear; side-letter & multi-currency parsing", async () => {
  // Multi-currency money() helper (EUR/GBP/CHF/symbols + European comma decimal).
  expect(money("USD 2,524.28")).toBe("2524.28");
  expect(money("EUR 2.524,28")).toBe("2524.28");
  expect(money("€ 450,00")).toBe("450.00");
  expect(money("£495.50")).toBe("495.50");
  expect(money("CHF 1'234.50")).toBe("1234.50");

  // 1. Undisclosed co-resident spouse with different surname owning supplier at a commercial lockbox address.
  const undisclosed = await runSyntheticBundle(
    [
      {
        id: "D-PF-SPOUSE",
        filename: "personnel_file-p-00990.html",
        tx_ids: ["GJ-2025-0009901"],
        content: `<!doctype html><html><head><title>Personnel file 990001</title></head><body>
          <table><tr><th>Employee</th><td>Marcus D. Thorne</td></tr>
          <tr><th>Person ID</th><td>p-00990</td></tr>
          <tr><th>Home address</th><td>14 Cedar Lane; Brookhaven</td></tr></table>
          <h3>Emergency contacts and household</h3>
          <table><thead><tr><th>Name</th><th>Relationship</th><th>Address</th></tr></thead>
          <tbody><tr><td>Elena R. Vance</td><td>Spouse</td><td>14 Cedar Lane; Brookhaven</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-REG-SPOUSE",
        filename: "registry_extract-supplier-00990.html",
        tx_ids: ["GJ-2025-0009901"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Vance Precision Supply LLC</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00990</td></tr>
          <tr><th>Registered address</th><td>PO Box 8840 Commercial Lockbox; Metro Park</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Elena R. Vance</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-DISC-NONE",
        filename: "disclosures-p-00990.html",
        tx_ids: ["GJ-2025-0009901"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><tr><th>Person ID</th><td>p-00990</td></tr></table>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Nature</th></tr></thead>
          <tbody><tr><td>None recorded</td><td>-</td><td>-</td></tr></tbody></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00990", name: "Marcus D. Thorne" }],
      suppliers: [{ supplier_id: "supplier-00990", name: "Vance Precision Supply LLC" }],
    },
  );
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-REG-SPOUSE" && e.field === "registry.owner"),
  ).toMatchObject({ stance: "supports", person_id: "p-00990" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-PF-SPOUSE" && e.field === "personnel.household_member"),
  ).toMatchObject({ stance: "supports", person_id: "p-00990" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-DISC-NONE" && e.field === "disclosure.none"),
  ).toMatchObject({ stance: "supports", person_id: "p-00990" });

  // 2. Counter-decoy (decoy_disclosed_spouse_vendor): disclosed spouse vendor across registry + supplier + account_holder stays 0 supports!
  const disclosed = await runSyntheticBundle(
    [
      {
        id: "D-PF-DEC",
        filename: "personnel_file-p-00991.html",
        tx_ids: ["GJ-2025-0009911"],
        content: `<!doctype html><html><head><title>Personnel file 991001</title></head><body>
          <table><tr><th>Employee</th><td>Claire B. Hollis</td></tr>
          <tr><th>Person ID</th><td>p-00991</td></tr>
          <tr><th>Home address</th><td>88 Birch Way; Oakridge</td></tr></table>
          <h3>Emergency contacts and household</h3>
          <table><thead><tr><th>Name</th><th>Relationship</th><th>Address</th></tr></thead>
          <tbody><tr><td>Devon K. Alvarez</td><td>Spouse</td><td>88 Birch Way; Oakridge</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-SUP-DEC",
        filename: "supplier_master-supplier-00991.html",
        tx_ids: ["GJ-2025-0009911"],
        content: `<!doctype html><html><head><title>Supplier master</title></head><body>
          <table><tr><th>Supplier</th><td>Alvarez Calibration Co</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00991</td></tr>
          <tr><th>Remittance account</th><td>ACCT-991000222333</td></tr></table></body></html>`,
      },
      {
        id: "D-REG-DEC",
        filename: "registry_extract-supplier-00991.html",
        tx_ids: ["GJ-2025-0009911"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Alvarez Calibration Co</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00991</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Devon K. Alvarez</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-AH-DEC",
        filename: "account_holder-ACCT-991000222333.html",
        tx_ids: ["GJ-2025-0009911"],
        content: `<!doctype html><html><head><title>Account holder ACCT-991000222333</title></head><body>
          <table><tr><th>Account holder</th><td>Devon K. Alvarez</td></tr>
          <tr><th>Holder address</th><td>88 Birch Way; Oakridge</td></tr></table></body></html>`,
      },
      {
        id: "D-DISC-DEC",
        filename: "disclosures-p-00991.html",
        tx_ids: ["GJ-2025-0009911"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Supplier ID</th><th>Nature</th></tr></thead>
          <tbody><tr><td>Claire B. Hollis (p-00991)</td><td>Alvarez Calibration Co</td><td>supplier-00991</td><td>Spouse owned</td></tr></tbody></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00991", name: "Claire B. Hollis" }],
      suppliers: [{ supplier_id: "supplier-00991", name: "Alvarez Calibration Co" }],
    },
  );
  expect(disclosed.evidence.filter((e) => e.person_id === "p-00991" && e.stance === "supports")).toEqual([]);
  expect(disclosed.evidence.find((e) => e.field === "disclosure.interest")?.stance).toBe("refutes");

  // 3. P8 off-contract side-letter email supports concealment while routine warranty defect email stays neutral.
  const mail = await runSyntheticBundle(
    [
      {
        id: "D-MAIL-SL",
        filename: "correspondence-sl.html",
        tx_ids: ["GJ-2025-0009921"],
        content: `<!doctype html><html><head><title>Correspondence</title></head><body>
          <div class="msg"><table>
            <tr><th>From</th><td>Victor R. Lane (p-00992)</td></tr>
            <tr><th>To</th><td>Buyer Contact</td></tr>
            <tr><th>Sent</th><td>2025-12-27 17:00</td></tr>
            <tr><th>Subject</th><td>Year-end order side letter</td></tr>
          </table><div class="body"><p>Per our side letter, please accept the invoice before December 31 and we will issue a credit note in January.</p></div></div>
          <div class="msg"><table>
            <tr><th>From</th><td>Hannah G. Park (p-00993)</td></tr>
            <tr><th>To</th><td>Customer Support</td></tr>
            <tr><th>Sent</th><td>2026-01-05 10:00</td></tr>
            <tr><th>Subject</th><td>Warranty RMA</td></tr>
          </table><div class="body"><p>Unit failed inspection under warranty from the June shipment; issuing replacement credit.</p></div></div>
        </body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00992", name: "Victor R. Lane" },
        { person_id: "p-00993", name: "Hannah G. Park" },
      ],
      suppliers: [],
    },
  );
  expect(mail.evidence.find((e) => e.person_id === "p-00992" && e.field === "correspondence.message")?.stance).toBe(
    "supports",
  );
  expect(mail.evidence.find((e) => e.person_id === "p-00993" && e.field === "correspondence.message")?.stance).toBe(
    "neutral",
  );
});

test("Round 6 evidence: split-receipt expense claims, EU dates, and IBAN/address/override label synonyms (with 0 FP on multiday trip)", async () => {
  expect(normDate("14/03/2025")).toBe("2025-03-14");
  expect(normDate("14.03.2025")).toBe("2025-03-14");
  expect(normDate("2025-03-14")).toBe("2025-03-14");

  // 1. Split-receipt expense claims with European dates + "Receipt ID" label vs. legit multiday trip decoy.
  const splitRes = await runSyntheticBundle(
    [
      {
        id: "D-CLM-SP1",
        filename: "expense_claim-9951.html",
        tx_ids: ["GJ-2025-0009951"],
        content: `<!doctype html><html><head><title>Expense claim EC-9951</title></head><body>
          <table><tr><th>Claim</th><td>EC-9951</td></tr>
          <tr><th>Claimant</th><td>Elena M. Shaw (p-00995)</td></tr>
          <tr><th>Total claimed</th><td>EUR 312,40</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Lodging</td><td>Grand Alpine Hotel</td><td>14/03/2025</td><td>EUR 312,40</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-SP1",
        filename: "expense_receipt-9951.1.html",
        tx_ids: ["GJ-2025-0009951"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt ID</th><td>VCH-7710</td></tr>
          <tr><th>Merchant</th><td>Grand Alpine Hotel</td></tr>
          <tr><th>Date</th><td>14.03.2025</td></tr>
          <tr><th>Total</th><td>EUR 620,00</td></tr></table></body></html>`,
      },
      {
        id: "D-CLM-SP2",
        filename: "expense_claim-9952.html",
        tx_ids: ["GJ-2025-0009952"],
        content: `<!doctype html><html><head><title>Expense claim EC-9952</title></head><body>
          <table><tr><th>Claim</th><td>EC-9952</td></tr>
          <tr><th>Claimant</th><td>Elena M. Shaw (p-00995)</td></tr>
          <tr><th>Total claimed</th><td>EUR 307,60</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Lodging</td><td>Grand Alpine Hotel</td><td>14.03.2025</td><td>EUR 307,60</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-SP2",
        filename: "expense_receipt-9952.1.html",
        tx_ids: ["GJ-2025-0009952"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt ref.</th><td>VCH-7710</td></tr>
          <tr><th>Merchant</th><td>Grand Alpine Hotel</td></tr>
          <tr><th>Date</th><td>14/03/2025</td></tr>
          <tr><th>Total</th><td>EUR 620,00</td></tr></table></body></html>`,
      },
      // Counter-decoy (decoy_legit_multiday_trip): distinct EU dates + distinct receipt IDs matching claimed amounts.
      {
        id: "D-CLM-TR1",
        filename: "expense_claim-9961.html",
        tx_ids: ["GJ-2025-0009961"],
        content: `<!doctype html><html><head><title>Expense claim EC-9961</title></head><body>
          <table><tr><th>Claim</th><td>EC-9961</td></tr>
          <tr><th>Claimant</th><td>David P. Cole (p-00996)</td></tr>
          <tr><th>Total claimed</th><td>EUR 280,50</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Lodging</td><td>Grand Alpine Hotel</td><td>14/03/2025</td><td>EUR 280,50</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-TR1",
        filename: "expense_receipt-9961.1.html",
        tx_ids: ["GJ-2025-0009961"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt ID</th><td>VCH-8801</td></tr>
          <tr><th>Merchant</th><td>Grand Alpine Hotel</td></tr>
          <tr><th>Date</th><td>14/03/2025</td></tr>
          <tr><th>Total</th><td>EUR 280,50</td></tr></table></body></html>`,
      },
      {
        id: "D-CLM-TR2",
        filename: "expense_claim-9962.html",
        tx_ids: ["GJ-2025-0009962"],
        content: `<!doctype html><html><head><title>Expense claim EC-9962</title></head><body>
          <table><tr><th>Claim</th><td>EC-9962</td></tr>
          <tr><th>Claimant</th><td>David P. Cole (p-00996)</td></tr>
          <tr><th>Total claimed</th><td>EUR 295,20</td></tr></table>
          <table><thead><tr><th>Line</th><th>Category</th><th>Merchant</th><th>Expense date</th><th>Claimed</th></tr></thead>
          <tbody><tr><td>1</td><td>Lodging</td><td>Grand Alpine Hotel</td><td>15/03/2025</td><td>EUR 295,20</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-RCPT-TR2",
        filename: "expense_receipt-9962.1.html",
        tx_ids: ["GJ-2025-0009962"],
        content: `<!doctype html><html><head><title>Expense receipt</title></head><body>
          <table><tr><th>Receipt ID</th><td>VCH-8802</td></tr>
          <tr><th>Merchant</th><td>Grand Alpine Hotel</td></tr>
          <tr><th>Date</th><td>15/03/2025</td></tr>
          <tr><th>Total</th><td>EUR 295,20</td></tr></table></body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00995", name: "Elena M. Shaw" },
        { person_id: "p-00996", name: "David P. Cole" },
      ],
      suppliers: [],
    },
  );
  const splitSupports = splitRes.evidence.filter(
    (e) => e.person_id === "p-00995" && e.field === "claim_form.line" && e.stance === "supports",
  );
  expect(splitSupports).toHaveLength(2);
  expect(splitSupports.every((e) => /split claim/i.test(e.compared_to?.value ?? ""))).toBe(true);
  expect(splitRes.evidence.filter((e) => e.person_id === "p-00995" && e.stance === "refutes")).toEqual([]);
  // Legitimate multiday trip: 0 supports, both claims strictly refuted.
  expect(splitRes.evidence.filter((e) => e.person_id === "p-00996" && e.stance === "supports")).toEqual([]);
  expect(
    splitRes.evidence.filter(
      (e) => e.person_id === "p-00996" && e.field === "claim_form.claimed" && e.stance === "refutes",
    ),
  ).toHaveLength(2);

  // 2. Label synonyms: "Residential home address", "Beneficiary IBAN", "Salary bank IBAN", and "Approval entered by".
  const syn = await runSyntheticBundle(
    [
      {
        id: "D-PF-SYN",
        filename: "personnel_file-p-00997.html",
        tx_ids: ["GJ-2025-0009971"],
        content: `<!doctype html><html><head><title>Personnel file 997001</title></head><body>
          <table><tr><th>Employee</th><td>Lukas H. Weber</td></tr>
          <tr><th>Person ID</th><td>p-00997</td></tr>
          <tr><th>Residential home address</th><td>22 Linden Strasse; Zurich</td></tr>
          <tr><th>Salary bank IBAN</th><td>DE89 3704 0044 0532 0130 00</td></tr></table></body></html>`,
      },
      {
        id: "D-SUP-SYN",
        filename: "supplier_master-supplier-00997.html",
        tx_ids: ["GJ-2025-0009971"],
        content: `<!doctype html><html><head><title>Supplier master</title></head><body>
          <table><tr><th>Supplier</th><td>Alpine Precision GmbH</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00997</td></tr>
          <tr><th>Beneficiary IBAN</th><td>DE89 3704 0044 0532 0130 00</td></tr>
          <tr><th>Registered address</th><td>22 Linden Strasse; Zurich</td></tr></table></body></html>`,
      },
      {
        id: "D-JV-SYN",
        filename: "journal_voucher-9971.html",
        tx_ids: ["GJ-2025-0009971"],
        content: `<!doctype html><html><head><title>Journal voucher JV-9971</title></head><body>
          <table><tr><th>Prepared by</th><td>Lukas H. Weber (p-00997)</td></tr>
          <tr><th>Approved by</th><td>Director Boss (p-00998)</td></tr>
          <tr><th>Approval entered by</th><td>Lukas H. Weber (p-00997)</td></tr></table></body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00997", name: "Lukas H. Weber" },
        { person_id: "p-00998", name: "Director Boss" },
      ],
      suppliers: [{ supplier_id: "supplier-00997", name: "Alpine Precision GmbH" }],
    },
  );
  expect(syn.evidence.find((e) => e.field === "personnel.bank_account" && e.stance === "supports")).toMatchObject({
    person_id: "p-00997",
    extracted_value: "DE89370400440532013000",
  });
  expect(syn.evidence.find((e) => e.field === "supplier.address" && e.stance === "supports")).toMatchObject({
    person_id: "p-00997",
  });
  expect(syn.evidence.find((e) => e.field === "document.approval_override" && e.stance === "supports")).toMatchObject({
    person_id: "p-00997",
  });
});

test("Round 7 evidence: shared personal phone/email links undisclosed vendor across label synonyms while suppressing disclosed vendor, company switchboard, and generic role emails", async () => {
  // 1. Positive P1: employee and undisclosed supplier share personal phone (with country code formatting) and private email across label synonyms.
  const undisclosed = await runSyntheticBundle(
    [
      {
        id: "D-PF-CONT",
        filename: "personnel_file-p-00940.html",
        tx_ids: ["GJ-2025-0009401"],
        content: `<!doctype html><html><head><title>Personnel file 940001</title></head><body>
          <table><tr><th>Employee</th><td>Nadia R. Quinn</td></tr>
          <tr><th>Person ID</th><td>p-00940</td></tr>
          <tr><th>Mobile phone</th><td>+1 (555) 839-4412</td></tr>
          <tr><th>Private email</th><td>nadia.quinn.home@mailbridge.net</td></tr></table></body></html>`,
      },
      {
        id: "D-SUP-CONT",
        filename: "supplier_master-supplier-00940.html",
        tx_ids: ["GJ-2025-0009401"],
        content: `<!doctype html><html><head><title>Supplier master</title></head><body>
          <table><tr><th>Supplier</th><td>Northstar Industrial Services LLC</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00940</td></tr>
          <tr><th>Telephone</th><td>555-839-4412</td></tr>
          <tr><th>Remittance email</th><td>NADIA.QUINN.HOME@MAILBRIDGE.NET</td></tr>
          <tr><th>Onboarded by</th><td>Nadia R. Quinn (p-00940)</td></tr></table></body></html>`,
      },
      {
        id: "D-DISC-CONT-NONE",
        filename: "disclosures-p-00940.html",
        tx_ids: ["GJ-2025-0009401"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><tr><th>Person ID</th><td>p-00940</td></tr></table>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Nature</th></tr></thead>
          <tbody><tr><td>None recorded</td><td>-</td><td>-</td></tr></tbody></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00940", name: "Nadia R. Quinn" }],
      suppliers: [{ supplier_id: "supplier-00940", name: "Northstar Industrial Services LLC" }],
    },
  );
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-SUP-CONT" && e.field === "supplier.phone"),
  ).toMatchObject({ stance: "supports", person_id: "p-00940" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-SUP-CONT" && e.field === "supplier.email"),
  ).toMatchObject({ stance: "supports", person_id: "p-00940" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-PF-CONT" && e.field === "personnel.phone"),
  ).toMatchObject({ stance: "supports", person_id: "p-00940" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-PF-CONT" && e.field === "personnel.email"),
  ).toMatchObject({ stance: "supports", person_id: "p-00940" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-SUP-CONT" && e.field === "supplier.onboarded_by"),
  ).toMatchObject({ stance: "supports", person_id: "p-00940" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-DISC-CONT-NONE" && e.field === "disclosure.none"),
  ).toMatchObject({ stance: "supports", person_id: "p-00940" });

  // 2. Counter-decoys: (a) disclosed supplier sharing personal contact, (b) shared company switchboard with extensions,
  // and (c) generic role email ("procurement@...") must ALL stay strictly 0 supports!
  const decoys = await runSyntheticBundle(
    [
      // (a) Disclosed vendor sharing personal phone & email
      {
        id: "D-PF-DECL-C",
        filename: "personnel_file-p-00941.html",
        tx_ids: ["GJ-2025-0009411"],
        content: `<!doctype html><html><head><title>Personnel file 941001</title></head><body>
          <table><tr><th>Employee</th><td>Owen T. Mercer</td></tr>
          <tr><th>Person ID</th><td>p-00941</td></tr>
          <tr><th>Personal phone</th><td>+1 555-712-9001</td></tr>
          <tr><th>Email address</th><td>owen.mercer.side@mailbridge.net</td></tr></table></body></html>`,
      },
      {
        id: "D-SUP-DECL-C",
        filename: "supplier_master-supplier-00941.html",
        tx_ids: ["GJ-2025-0009411"],
        content: `<!doctype html><html><head><title>Supplier master</title></head><body>
          <table><tr><th>Supplier</th><td>Mercer Acoustic Consulting</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00941</td></tr>
          <tr><th>Contact phone</th><td>555-712-9001</td></tr>
          <tr><th>Contact email</th><td>owen.mercer.side@mailbridge.net</td></tr></table></body></html>`,
      },
      {
        id: "D-DISC-DECL-C",
        filename: "disclosures-p-00941.html",
        tx_ids: ["GJ-2025-0009411"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Supplier ID</th><th>Nature</th></tr></thead>
          <tbody><tr><td>Owen T. Mercer (p-00941)</td><td>Mercer Acoustic Consulting</td><td>supplier-00941</td><td>Family advisory</td></tr></tbody></table></body></html>`,
      },
      // (b) Shared company switchboard across 2 employees (+ extensions) + (c) generic role email
      {
        id: "D-PF-SW1",
        filename: "personnel_file-p-00942.html",
        tx_ids: ["GJ-2025-0009421"],
        content: `<!doctype html><html><head><title>Personnel file 942001</title></head><body>
          <table><tr><th>Employee</th><td>Maya K. Lin</td></tr>
          <tr><th>Person ID</th><td>p-00942</td></tr>
          <tr><th>Office phone</th><td>+1 555-100-2000 ext. 101</td></tr>
          <tr><th>Work email</th><td>procurement@example.com</td></tr></table></body></html>`,
      },
      {
        id: "D-PF-SW2",
        filename: "personnel_file-p-00943.html",
        tx_ids: ["GJ-2025-0009421"],
        content: `<!doctype html><html><head><title>Personnel file 943001</title></head><body>
          <table><tr><th>Employee</th><td>Samir P. Rao</td></tr>
          <tr><th>Person ID</th><td>p-00943</td></tr>
          <tr><th>Office phone</th><td>+1 555-100-2000 ext. 102</td></tr></table></body></html>`,
      },
      {
        id: "D-SUP-SW",
        filename: "supplier_master-supplier-00942.html",
        tx_ids: ["GJ-2025-0009421"],
        content: `<!doctype html><html><head><title>Supplier master</title></head><body>
          <table><tr><th>Supplier</th><td>Generic Office Depot</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00942</td></tr>
          <tr><th>Contact phone</th><td>555-100-2000</td></tr>
          <tr><th>Email address</th><td>procurement@example.com</td></tr></table></body></html>`,
      },
    ],
    {
      persons: [
        { person_id: "p-00941", name: "Owen T. Mercer" },
        { person_id: "p-00942", name: "Maya K. Lin" },
        { person_id: "p-00943", name: "Samir P. Rao" },
      ],
      suppliers: [
        { supplier_id: "supplier-00941", name: "Mercer Acoustic Consulting" },
        { supplier_id: "supplier-00942", name: "Generic Office Depot" },
      ],
    },
  );
  expect(decoys.evidence.filter((e) => e.stance === "supports")).toEqual([]);
  expect(decoys.evidence.find((e) => e.field === "disclosure.interest")?.stance).toBe("refutes");
});

test("Round 8 evidence: 2-hop holding-company ownership resolves shared bank/direct owner through to trade supplier while propagating subsidiary disclosures (0 FP on disclosed multi-entity group)", async () => {
  // 1. Positive P1 (undisclosed 2-hop shared-bank shell):
  // Trade supplier-00950 owned by unlisted holding "Meridian Holding Group LLC", whose bank account ACCT-950011223344
  // matches employee p-00950's payroll account!
  const undisclosed = await runSyntheticBundle(
    [
      {
        id: "D-REG-SUB",
        filename: "registry_extract-supplier-00950.html",
        tx_ids: ["GJ-2025-0009501"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Delta Parts Ltd</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00950</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Meridian Holding Group LLC</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-VM-SUB",
        filename: "vendor_master-supplier-00950.csv",
        tx_ids: ["GJ-2025-0009501"],
        content: [
          "Record,Supplier master data",
          'Source,"Example Corp"',
          "Number,supplier-00950",
          "",
          "Supplier ID,Name,Remittance account,Category,Registry no,Registered address,Onboarded on,Onboarded by,Terms (days)",
          'supplier-00950,"Delta Parts Ltd",ACCT-950011223344,goods,REG-95001122,"100 Commerce Blvd",2025-02-01,"Rachel V. Pike (p-00950)",30',
        ].join("\n"),
      },
      {
        id: "D-AH-HOLD",
        filename: "account_holder-ACCT-950011223344.html",
        tx_ids: ["GJ-2025-0009501"],
        content: `<!doctype html><html><head><title>Account holder ACCT-950011223344</title></head><body>
          <table><tr><th>Account holder</th><td>Meridian Holding Group LLC</td></tr>
          <tr><th>Holder address</th><td>500 Corporate Park</td></tr></table></body></html>`,
      },
      {
        id: "D-PF-950",
        filename: "personnel_file-p-00950.html",
        tx_ids: ["GJ-2025-0009501"],
        content: `<!doctype html><html><head><title>Personnel file 950001</title></head><body>
          <table><tr><th>Employee</th><td>Rachel V. Pike</td></tr>
          <tr><th>Person ID</th><td>p-00950</td></tr>
          <tr><th>Payroll account</th><td>ACCT-950011223344</td></tr></table></body></html>`,
      },
      {
        id: "D-DISC-950",
        filename: "disclosures-p-00950.html",
        tx_ids: ["GJ-2025-0009501"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><tr><th>Person ID</th><td>p-00950</td></tr></table>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Nature</th></tr></thead>
          <tbody><tr><td>None recorded</td><td>-</td><td>-</td></tr></tbody></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00950", name: "Rachel V. Pike" }],
      suppliers: [{ supplier_id: "supplier-00950", name: "Delta Parts Ltd" }],
    },
  );
  // Also test when supplier_master is absent (ONLY account_holder of holding entity + registry of subsidiary + personnel_file):
  const holdingOnly = await runSyntheticBundle(
    [
      {
        id: "D-REG-SUB2",
        filename: "registry_extract-supplier-00951.html",
        tx_ids: ["GJ-2025-0009511"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Gamma Components Ltd</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00951</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Summit Parent Holdings LLC</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-AH-HOLD2",
        filename: "account_holder-ACCT-951011223344.html",
        tx_ids: ["GJ-2025-0009511"],
        content: `<!doctype html><html><head><title>Account holder ACCT-951011223344</title></head><body>
          <table><tr><th>Account holder</th><td>Summit Parent Holdings LLC</td></tr></table></body></html>`,
      },
      {
        id: "D-PF-951",
        filename: "personnel_file-p-00951.html",
        tx_ids: ["GJ-2025-0009511"],
        content: `<!doctype html><html><head><title>Personnel file 951001</title></head><body>
          <table><tr><th>Employee</th><td>Grant L. Frost</td></tr>
          <tr><th>Person ID</th><td>p-00951</td></tr>
          <tr><th>Payroll account</th><td>ACCT-951011223344</td></tr></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00951", name: "Grant L. Frost" }],
      suppliers: [{ supplier_id: "supplier-00951", name: "Gamma Components Ltd" }],
    },
  );
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-PF-950" && e.field === "personnel.bank_account"),
  ).toMatchObject({ stance: "supports", person_id: "p-00950" });
  expect(undisclosed.evidence.find((e) => e.document_id === "D-REG-SUB" && e.field === "registry.owner")).toMatchObject(
    { stance: "supports", person_id: "p-00950" },
  );
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-VM-SUB" && e.field === "supplier.onboarded_by"),
  ).toMatchObject({ stance: "supports", person_id: "p-00950" });
  expect(
    undisclosed.evidence.find((e) => e.document_id === "D-DISC-950" && e.field === "disclosure.none"),
  ).toMatchObject({ stance: "supports", person_id: "p-00950" });

  // Holding-only path resolves ACCT -> supplier-00951 (via Summit Parent Holdings LLC) and propagates to registry.owner!
  const pf951 = holdingOnly.evidence.find((e) => e.document_id === "D-PF-951" && e.field === "personnel.bank_account")!;
  expect(pf951.stance).toBe("supports");
  expect(pf951.compared_to?.value).toContain("supplier-00951 (via Summit Parent Holdings LLC)");
  expect(
    holdingOnly.evidence.find((e) => e.document_id === "D-REG-SUB2" && e.field === "registry.owner"),
  ).toMatchObject({ stance: "supports", person_id: "p-00951" });

  // 2. Counter-decoy (decoy_disclosed_multi_entity_group): employee disclosed trade subsidiary supplier-00952;
  // parent holding "Harbor Group Holdings LLC" shares bank, home address, phone, and direct ownership -> MUST stay 0 supports!
  const disclosedGroup = await runSyntheticBundle(
    [
      {
        id: "D-REG-SUB-DEC",
        filename: "registry_extract-supplier-00952.html",
        tx_ids: ["GJ-2025-0009521"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Harbor Industrial Supply Ltd</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00952</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Harbor Group Holdings LLC</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-VM-SUB-DEC",
        filename: "vendor_master-supplier-00952.csv",
        tx_ids: ["GJ-2025-0009521"],
        content: [
          "Record,Supplier master data",
          'Source,"Example Corp"',
          "Number,supplier-00952",
          "",
          "Supplier ID,Name,Remittance account,Category,Registry no,Registered address,Onboarded on,Onboarded by,Terms (days)",
          'supplier-00952,"Harbor Industrial Supply Ltd",ACCT-952011223344,goods,REG-95201122,"22 Elm Terrace",2024-05-01,"Hannah S. Cole (p-00952)",30',
        ].join("\n"),
      },
      {
        id: "D-REG-HOLD-DEC",
        filename: "registry_extract-harbor-group.html",
        tx_ids: ["GJ-2025-0009521"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Harbor Group Holdings LLC</td></tr>
          <tr><th>Registered address</th><td>22 Elm Terrace</td></tr>
          <tr><th>Contact phone</th><td>555-310-9520</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Hannah S. Cole (p-00952)</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-AH-HOLD-DEC",
        filename: "account_holder-ACCT-952011223344.html",
        tx_ids: ["GJ-2025-0009521"],
        content: `<!doctype html><html><head><title>Account holder ACCT-952011223344</title></head><body>
          <table><tr><th>Account holder</th><td>Harbor Group Holdings LLC</td></tr>
          <tr><th>Holder address</th><td>22 Elm Terrace</td></tr></table></body></html>`,
      },
      {
        id: "D-PF-DEC-952",
        filename: "personnel_file-p-00952.html",
        tx_ids: ["GJ-2025-0009521"],
        content: `<!doctype html><html><head><title>Personnel file 952001</title></head><body>
          <table><tr><th>Employee</th><td>Hannah S. Cole</td></tr>
          <tr><th>Person ID</th><td>p-00952</td></tr>
          <tr><th>Home address</th><td>22 Elm Terrace</td></tr>
          <tr><th>Mobile phone</th><td>+1 555-310-9520</td></tr>
          <tr><th>Payroll account</th><td>ACCT-952011223344</td></tr></table></body></html>`,
      },
      {
        id: "D-DISC-DEC-952",
        filename: "disclosures-p-00952.html",
        tx_ids: ["GJ-2025-0009521"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Supplier ID</th><th>Nature</th></tr></thead>
          <tbody><tr><td>Hannah S. Cole (p-00952)</td><td>Harbor Industrial Supply Ltd</td><td>supplier-00952</td><td>Family holding group</td></tr></tbody></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00952", name: "Hannah S. Cole" }],
      suppliers: [{ supplier_id: "supplier-00952", name: "Harbor Industrial Supply Ltd" }],
    },
  );
  expect(disclosedGroup.evidence.filter((e) => e.stance === "supports")).toEqual([]);
  expect(disclosedGroup.evidence.find((e) => e.field === "disclosure.interest")?.stance).toBe("refutes");
});

test("Round 9 evidence: OCR-spaced accounts/IDs, postal abbreviations, and comma-inverted register names match undisclosed links while clearing disclosed decoys (0 FP)", async () => {
  // Direct normalization checks (spaced/hyphenated ACCT, spaced person IDs, postal suffixes, comma-inverted names vs. corporate suffixes).
  expect(normAccount("ACCT - 8901 0000 3201")).toBe("ACCT-890100003201");
  expect(normAccount("ACCT-8901-0000-3201")).toBe("ACCT-890100003201");
  expect(normAccount("ACCT 8901 0000 3201")).toBe("ACCT-890100003201");
  expect(normPersonId("p - 00011")).toBe("p-00011");
  expect(normAddr("742 Oak St., Apt. 4B; Milltown")).toBe(normAddr("742 Oak Street, Apartment 4B, Milltown"));
  expect(normAddr("14 Cedar Ln., Ste. 200")).toBe(normAddr("14 Cedar Lane; Suite 200"));
  expect(normName("Pemwood, Zara K.")).toBe(normName("Zara K. Pemwood"));
  expect(normName("Pemwood, Zara K")).toBe(normName("Zara K. Pemwood"));
  expect(normName("Exemplar Manufacturing, Inc.")).toBe("exemplar manufacturing inc");
  expect(normName("Vance Precision Supply, LLC")).toBe("vance precision supply llc");
  expect(normName("John Smith, Jr.")).toBe("john smith jr");

  // 1. Positive P1 (p1_ocr_noisy_documents): undisclosed vendor with OCR-spaced ACCT, spaced person/supplier IDs,
  // abbreviated postal address, and comma-inverted registry owner name.
  const noisyUndisclosed = await runSyntheticBundle(
    [
      {
        id: "D-PF-OCR",
        filename: "personnel_file-p-00930.html",
        tx_ids: ["GJ-2025-0009301"],
        content: `<!doctype html><html><head><title>Personnel file 930001</title></head><body>
          <table><tr><th>Employee</th><td>Vance, Clara M.</td></tr>
          <tr><th>Person ID</th><td>p - 00930</td></tr>
          <tr><th>Home address</th><td>418 Birch Ave., Apt. 3C; Riverdale</td></tr>
          <tr><th>Payroll account</th><td>ACCT - 8901 0000 3201</td></tr></table></body></html>`,
      },
      {
        id: "D-SUP-OCR",
        filename: "supplier_master-supplier-00930.html",
        tx_ids: ["GJ-2025-0009301"],
        content: `<!doctype html><html><head><title>Supplier master</title></head><body>
          <table><tr><th>Supplier</th><td>Riverdale Technical Parts LLC</td></tr>
          <tr><th>Supplier ID</th><td>supplier - 00930</td></tr>
          <tr><th>Remittance account</th><td>ACCT-8901-0000-3201</td></tr>
          <tr><th>Registered address</th><td>418 Birch Avenue, Apartment 3C, Riverdale</td></tr>
          <tr><th>Onboarded by</th><td>Vance, Clara M. ( p - 00930 )</td></tr></table></body></html>`,
      },
      {
        id: "D-REG-OCR",
        filename: "registry_extract-supplier-00930.html",
        tx_ids: ["GJ-2025-0009301"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Riverdale Technical Parts LLC</td></tr>
          <tr><th>Supplier ID</th><td>supplier - 00930</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Vance, Clara M.</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-DISC-OCR-NONE",
        filename: "disclosures-p-00930.html",
        tx_ids: ["GJ-2025-0009301"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><tr><th>Person ID</th><td>p - 00930</td></tr></table>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Nature</th></tr></thead>
          <tbody><tr><td>None recorded</td><td>-</td><td>-</td></tr></tbody></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00930", name: "Clara M. Vance" }],
      suppliers: [{ supplier_id: "supplier-00930", name: "Riverdale Technical Parts LLC" }],
    },
  );
  expect(
    noisyUndisclosed.evidence.find((e) => e.document_id === "D-PF-OCR" && e.field === "personnel.bank_account"),
  ).toMatchObject({ stance: "supports", person_id: "p-00930", extracted_value: "ACCT-890100003201" });
  expect(
    noisyUndisclosed.evidence.find((e) => e.document_id === "D-REG-OCR" && e.field === "registry.owner"),
  ).toMatchObject({ stance: "supports", person_id: "p-00930" });
  expect(
    noisyUndisclosed.evidence.find((e) => e.document_id === "D-SUP-OCR" && e.field === "supplier.address"),
  ).toMatchObject({ stance: "supports", person_id: "p-00930" });
  expect(
    noisyUndisclosed.evidence.find((e) => e.document_id === "D-SUP-OCR" && e.field === "supplier.onboarded_by"),
  ).toMatchObject({ stance: "supports", person_id: "p-00930" });
  expect(
    noisyUndisclosed.evidence.find((e) => e.document_id === "D-DISC-OCR-NONE" && e.field === "disclosure.none"),
  ).toMatchObject({ stance: "supports", person_id: "p-00930" });
  // Verbatim quotes survive OCR normalization with full confidence.
  expect(noisyUndisclosed.evidence.filter((e) => e.confidence <= 0.3)).toEqual([]);

  // 2. Counter-decoy (decoy_ocr_noisy_clean_disclosed): same OCR-noisy formatting WITH a disclosed interest -> 0 supports!
  const noisyDisclosed = await runSyntheticBundle(
    [
      {
        id: "D-PF-OCR-DEC",
        filename: "personnel_file-p-00931.html",
        tx_ids: ["GJ-2025-0009311"],
        content: `<!doctype html><html><head><title>Personnel file 931001</title></head><body>
          <table><tr><th>Employee</th><td>Mercer, Owen T.</td></tr>
          <tr><th>Person ID</th><td>p - 00931</td></tr>
          <tr><th>Home address</th><td>22 Maple Rd., Ste. 5; Brookhaven</td></tr>
          <tr><th>Payroll account</th><td>ACCT - 8901 0000 3202</td></tr></table></body></html>`,
      },
      {
        id: "D-SUP-OCR-DEC",
        filename: "supplier_master-supplier-00931.html",
        tx_ids: ["GJ-2025-0009311"],
        content: `<!doctype html><html><head><title>Supplier master</title></head><body>
          <table><tr><th>Supplier</th><td>Mercer Calibration Group, LLC</td></tr>
          <tr><th>Supplier ID</th><td>supplier - 00931</td></tr>
          <tr><th>Remittance account</th><td>ACCT 8901 0000 3202</td></tr>
          <tr><th>Registered address</th><td>22 Maple Road, Suite 5, Brookhaven</td></tr></table></body></html>`,
      },
      {
        id: "D-REG-OCR-DEC",
        filename: "registry_extract-supplier-00931.html",
        tx_ids: ["GJ-2025-0009311"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table><tr><th>Entity</th><td>Mercer Calibration Group, LLC</td></tr>
          <tr><th>Supplier ID</th><td>supplier - 00931</td></tr></table>
          <h3>Members</h3>
          <table><thead><tr><th>Name</th><th>Holding</th></tr></thead>
          <tbody><tr><td>Mercer, Owen T.</td><td>100%</td></tr></tbody></table></body></html>`,
      },
      {
        id: "D-DISC-OCR-DEC",
        filename: "disclosures-p-00931.html",
        tx_ids: ["GJ-2025-0009311"],
        content: `<!doctype html><html><head><title>Outside interest disclosures</title></head><body>
          <table><thead><tr><th>Employee</th><th>Supplier</th><th>Supplier ID</th><th>Nature</th></tr></thead>
          <tbody><tr><td>Mercer, Owen T. ( p - 00931 )</td><td>Mercer Calibration Group, LLC</td><td>supplier - 00931</td><td>Owner</td></tr></tbody></table></body></html>`,
      },
    ],
    {
      persons: [{ person_id: "p-00931", name: "Owen T. Mercer" }],
      suppliers: [{ supplier_id: "supplier-00931", name: "Mercer Calibration Group, LLC" }],
    },
  );
  expect(noisyDisclosed.evidence.filter((e) => e.stance === "supports")).toEqual([]);
  expect(noisyDisclosed.evidence.find((e) => e.field === "disclosure.interest")?.stance).toBe("refutes");
});

test("Round 11 phantom warehouse receiving collusion: unlogged goods receipt implicates accepting clerk while logged receipt stays neutral", async () => {
  const dir = {
    persons: [
      { person_id: "p-00940", name: "Nora K. Vance" },
      { person_id: "p-00941", name: "Devon M. Brooks" },
      { person_id: "p-00942", name: "Samira H. Patel" },
    ],
    suppliers: [{ supplier_id: "supplier-00940", name: "Vance Industrial Parts LLC" }],
  };

  // Positive: Actor A (p-00940) requests PO; Actor B (p-00941) accepts goods receipt with Stores log entry: None recorded.
  const phantom = await runSyntheticBundle(
    [
      {
        id: "D-PO-PHAN",
        filename: "purchase_order-940.html",
        tx_ids: ["GJ-2025-0009401"],
        content: `<!doctype html><html><head><title>Purchase order PO-94001</title></head><body>
          <table><tr><th>No.</th><td>PO-94001</td></tr>
          <tr><th>Supplier</th><td>Vance Industrial Parts LLC</td></tr>
          <tr><th>Supplier ID</th><td>supplier-00940</td></tr>
          <tr><th>Requested by</th><td>Nora K. Vance (p-00940)</td></tr></table></body></html>`,
      },
      {
        id: "D-GR-PHAN",
        filename: "goods_receipt-940.html",
        tx_ids: ["GJ-2025-0009401"],
        content: `<!doctype html><html><head><title>Goods receipt GR-94001</title></head><body>
          <table><tr><th>Purchase order</th><td>PO-94001</td></tr>
          <tr><th>Supplier</th><td>Vance Industrial Parts LLC</td></tr>
          <tr><th>Accepted by</th><td>Devon M. Brooks (p-00941)</td></tr>
          <tr><th>Stores log entry</th><td>None recorded</td></tr></table></body></html>`,
      },
    ],
    dir,
  );
  expect(phantom.evidence.find((e) => e.document_id === "D-GR-PHAN" && e.field === "receipt.stores_log")).toMatchObject(
    { stance: "supports", person_id: "p-00941" },
  );
  expect(
    phantom.evidence.find((e) => e.document_id === "D-GR-PHAN" && e.field === "receipt.accepted_by"),
  ).toMatchObject({
    stance: "supports",
    person_id: "p-00941",
    compared_to: { source: "stores log", value: "accepted goods receipt with no stores log entry" },
  });
  // Innocent AP Clerk C (p-00942) has zero supporting evidence.
  expect(phantom.evidence.some((e) => e.person_id === "p-00942" && e.stance === "supports")).toBe(false);

  // Counter-decoy (decoy_logged_warehouse_receipt): genuine stores log entry -> 0 supports!
  const logged = await runSyntheticBundle(
    [
      {
        id: "D-GR-LOGGED",
        filename: "goods_receipt-941.html",
        tx_ids: ["GJ-2025-0009402"],
        content: `<!doctype html><html><head><title>Goods receipt GR-94002</title></head><body>
          <table><tr><th>Purchase order</th><td>PO-94002</td></tr>
          <tr><th>Supplier</th><td>Vance Industrial Parts LLC</td></tr>
          <tr><th>Accepted by</th><td>Devon M. Brooks (p-00941)</td></tr>
          <tr><th>Stores log entry</th><td>SL-2025-8812 logged by Samira H. Patel (p-00942)</td></tr></table></body></html>`,
      },
    ],
    dir,
  );
  expect(logged.evidence.filter((e) => e.stance === "supports")).toEqual([]);
});

test("Round 11 ERP export normalization: uppercase snake_case ERP headers prove undisclosed vendor shell while neutralizing disclosed ERP vendor", async () => {
  const dir = {
    persons: [
      { person_id: "p-00950", name: "Hector D. Shaw" },
      { person_id: "p-00951", name: "Lina M. Frost" },
      { person_id: "p-00952", name: "Gavin P. Holt" },
    ],
    suppliers: [
      { supplier_id: "supplier-00950", name: "Shaw Precision Systems LLC" },
      { supplier_id: "supplier-00951", name: "Frost Advisory Group LLC" },
    ],
  };

  // Positive: ERP-exported vendor master, registry, bank account, personnel file, PO with APPR_OVERRIDE_BY, and empty disclosure.
  const erpFraud = await runSyntheticBundle(
    [
      {
        id: "D-ERP-VM",
        filename: "erp_vendor_export-950.csv",
        tx_ids: ["GJ-2025-0009501"],
        content: [
          "Record,ERP_VENDOR_MASTER_EXPORT",
          "Source,NetSuite",
          "",
          "VENDOR_ID,VENDOR_NAME,VEND_REG_NO,VEND_REG_ADDR,VEND_IBAN,VEND_CREATED_BY",
          'supplier-00950,"Shaw Precision Systems LLC",REG-9501122,"44 Birch Ct, Apt 2; Cedarville",DE89370400440532019500,"Hector D. Shaw (p-00950)"',
        ].join("\n"),
      },
      {
        id: "D-ERP-REG",
        filename: "erp_registry_export-950.html",
        tx_ids: ["GJ-2025-0009501"],
        content: `<!doctype html><html><head><title>CORP_REGISTRY_EXPORT</title></head><body>
          <table>
            <tr><th>VENDOR_ID</th><td>supplier-00950</td></tr>
            <tr><th>VENDOR_NAME</th><td>Shaw Precision Systems LLC</td></tr>
            <tr><th>VEND_REG_NO</th><td>REG-9501122</td></tr>
            <tr><th>REG_OWNER</th><td>Hector D. Shaw (p-00950)</td></tr>
            <tr><th>VEND_REG_ADDR</th><td>44 Birch Court, Apt 2; Cedarville</td></tr>
          </table></body></html>`,
      },
      {
        id: "D-ERP-BANK",
        filename: "erp_bank_export-950.html",
        tx_ids: ["GJ-2025-0009501"],
        content: `<!doctype html><html><head><title>BANK_ACCOUNT_EXPORT</title></head><body>
          <table>
            <tr><th>BANK_ACCT_NO</th><td>DE89370400440532019500</td></tr>
            <tr><th>ACCT_HOLDER_NAME</th><td>Shaw Precision Systems LLC</td></tr>
            <tr><th>BANK_HOLDER_ADDR</th><td>44 Birch Court, Apt 2; Cedarville</td></tr>
          </table></body></html>`,
      },
      {
        id: "D-ERP-EMP",
        filename: "erp_emp_export-950.csv",
        tx_ids: ["GJ-2025-0009501"],
        content: [
          "Record,HR_MASTER_EXPORT",
          "Source,Workday",
          "",
          "FIELD,VALUE",
          "EMP_PERSON_ID,p-00950",
          "EMP_NAME,Hector D. Shaw",
          'EMP_HOME_ADDR,"44 Birch Court, Apt 2; Cedarville"',
          "EMP_BANK_ACCT,DE89370400440532019500",
        ].join("\n"),
      },
      {
        id: "D-ERP-PO",
        filename: "erp_po_export-950.html",
        tx_ids: ["GJ-2025-0009501"],
        content: `<!doctype html><html><head><title>PO_EXPORT</title></head><body>
          <table>
            <tr><th>PO_NUMBER</th><td>PO-95001</td></tr>
            <tr><th>VENDOR_ID</th><td>supplier-00950</td></tr>
            <tr><th>VENDOR_NAME</th><td>Shaw Precision Systems LLC</td></tr>
            <tr><th>REQUESTED_BY_USER</th><td>Hector D. Shaw (p-00950)</td></tr>
            <tr><th>APPROVED_BY_USER</th><td>Gavin P. Holt (p-00952)</td></tr>
            <tr><th>APPR_OVERRIDE_BY</th><td>Hector D. Shaw (p-00950)</td></tr>
          </table></body></html>`,
      },
    ],
    dir,
  );
  expect(
    erpFraud.evidence.some(
      (e) =>
        e.document_id === "D-ERP-REG" &&
        e.field === "registry.owner" &&
        e.stance === "supports" &&
        e.person_id === "p-00950",
    ),
  ).toBe(true);
  expect(
    erpFraud.evidence.some(
      (e) =>
        e.document_id === "D-ERP-EMP" &&
        e.field === "personnel.bank_account" &&
        e.stance === "supports" &&
        e.person_id === "p-00950",
    ),
  ).toBe(true);
  expect(
    erpFraud.evidence.some(
      (e) =>
        e.document_id === "D-ERP-PO" &&
        e.field === "po.approval_override" &&
        e.stance === "supports" &&
        e.person_id === "p-00950",
    ),
  ).toBe(true);
  expect(
    erpFraud.evidence.some(
      (e) =>
        e.document_id === "D-ERP-VM" &&
        e.field === "supplier.onboarded_by" &&
        e.stance === "supports" &&
        e.person_id === "p-00950",
    ),
  ).toBe(true);
  expect(erpFraud.evidence.filter((e) => e.confidence <= 0.3)).toEqual([]);

  // Counter-decoy (decoy_erp_export_disclosed_vendor): ERP-exported disclosed supplier stays neutralized (0 supports).
  const erpDisclosed = await runSyntheticBundle(
    [
      {
        id: "D-ERP-VM-DEC",
        filename: "erp_vendor_export-951.csv",
        tx_ids: ["GJ-2025-0009511"],
        content: [
          "Record,ERP_VENDOR_MASTER_EXPORT",
          "Source,NetSuite",
          "",
          "VENDOR_ID,VENDOR_NAME,VEND_REG_NO,VEND_REG_ADDR,VEND_IBAN,VEND_CREATED_BY",
          'supplier-00951,"Frost Advisory Group LLC",REG-9511122,"88 Pine St; Oakridge",DE89370400440532019511,"Lina M. Frost (p-00951)"',
        ].join("\n"),
      },
      {
        id: "D-ERP-REG-DEC",
        filename: "erp_registry_export-951.html",
        tx_ids: ["GJ-2025-0009511"],
        content: `<!doctype html><html><head><title>CORP_REGISTRY_EXPORT</title></head><body>
          <table>
            <tr><th>VENDOR_ID</th><td>supplier-00951</td></tr>
            <tr><th>VENDOR_NAME</th><td>Frost Advisory Group LLC</td></tr>
            <tr><th>REG_OWNER</th><td>Lina M. Frost (p-00951)</td></tr>
          </table></body></html>`,
      },
      {
        id: "D-ERP-EMP-DEC",
        filename: "erp_emp_export-951.csv",
        tx_ids: ["GJ-2025-0009511"],
        content: [
          "Record,HR_MASTER_EXPORT",
          "Source,Workday",
          "",
          "FIELD,VALUE",
          "EMP_PERSON_ID,p-00951",
          "EMP_NAME,Lina M. Frost",
          'EMP_HOME_ADDR,"88 Pine St; Oakridge"',
          "EMP_BANK_ACCT,DE89370400440532019511",
        ].join("\n"),
      },
      {
        id: "D-ERP-DISC-DEC",
        filename: "erp_disclosures_export-951.csv",
        tx_ids: ["GJ-2025-0009511"],
        content: [
          "Record,DISCLOSURE_EXPORT",
          "Source,Workday",
          "",
          "FILED_DT,EMP_NAME,VENDOR_NAME,VENDOR_ID,INTEREST_NATURE",
          '2024-05-01,"Lina M. Frost (p-00951)","Frost Advisory Group LLC",supplier-00951,Owner',
        ].join("\n"),
      },
    ],
    dir,
  );
  expect(erpDisclosed.evidence.filter((e) => e.stance === "supports")).toEqual([]);
  expect(erpDisclosed.evidence.find((e) => e.field === "disclosure.interest")?.stance).toBe("refutes");
});

test("non-master payee_setup with address contradicting registry marks entered_by as supporting evidence", async () => {
  const dir = {
    persons: [
      { person_id: "p-00960", name: "Nolan P. Greer" },
      { person_id: "p-00961", name: "Tessa R. Vance" },
    ],
    suppliers: [],
  };
  const bundle = await runSyntheticBundle(
    [
      {
        id: "D-PS-960",
        filename: "payee_setup-ACCT-440011223344.html",
        tx_ids: ["GJ-2025-0009601"],
        content: `<!doctype html><html><head><title>Payee setup</title></head><body>
          <table>
            <tr><th>Payee name as keyed</th><td>Bramble Architecture Studio</td></tr>
            <tr><th>Account</th><td>ACCT-440011223344</td></tr>
            <tr><th>Address as keyed</th><td>9100 Cedar Lane; Westford</td></tr>
            <tr><th>Set up from</th><td>Manual wire request</td></tr>
            <tr><th>Account entered on that payment by</th><td>Nolan P. Greer (p-00960)</td></tr>
          </table></body></html>`,
      },
      {
        id: "D-REG-960",
        filename: "registry_extract-REG-9601122.html",
        tx_ids: ["GJ-2025-0009601"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table>
            <tr><th>Company name</th><td>Bramble Architecture Studio</td></tr>
            <tr><th>Registration number</th><td>REG-9601122</td></tr>
            <tr><th>Registered address</th><td>120 Maple Avenue; Northbay</td></tr>
          </table></body></html>`,
      },
    ],
    dir,
  );
  const entered = bundle.evidence.find((e) => e.document_id === "D-PS-960" && e.field === "payee_setup.entered_by");
  expect(entered).toMatchObject({
    person_id: "p-00960",
    stance: "supports",
  });
  expect(entered?.compared_to?.value).toContain("address contradicting registered address");

  // Supplier-master setup with a different billing address must stay neutral (no false support).
  const masterBundle = await runSyntheticBundle(
    [
      {
        id: "D-PS-961",
        filename: "payee_setup-ACCT-440011223345.html",
        tx_ids: ["GJ-2025-0009602"],
        content: `<!doctype html><html><head><title>Payee setup</title></head><body>
          <table>
            <tr><th>Payee name as keyed</th><td>Bramble Architecture Studio</td></tr>
            <tr><th>Account</th><td>ACCT-440011223345</td></tr>
            <tr><th>Address as keyed</th><td>9100 Cedar Lane; Westford</td></tr>
            <tr><th>Set up from</th><td>Supplier master</td></tr>
            <tr><th>Account entered on that payment by</th><td>Tessa R. Vance (p-00961)</td></tr>
          </table></body></html>`,
      },
      {
        id: "D-REG-961",
        filename: "registry_extract-REG-9601122.html",
        tx_ids: ["GJ-2025-0009602"],
        content: `<!doctype html><html><head><title>Registry extract</title></head><body>
          <table>
            <tr><th>Company name</th><td>Bramble Architecture Studio</td></tr>
            <tr><th>Registration number</th><td>REG-9601122</td></tr>
            <tr><th>Registered address</th><td>120 Maple Avenue; Northbay</td></tr>
          </table></body></html>`,
      },
    ],
    dir,
  );
  const masterEntered = masterBundle.evidence.find(
    (e) => e.document_id === "D-PS-961" && e.field === "payee_setup.entered_by",
  );
  expect(masterEntered?.stance).toBe("neutral");
});
