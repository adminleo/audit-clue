import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvidenceItem, GraphEdge } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import type { Db } from "../db.ts";
import { PbcClient } from "../pbc/client.ts";
import { buildEvidence, type InvoicePayment, normName } from "./build.ts";
import { readBundle, readReceived } from "./index.ts";
import { readFacts } from "./facts.ts";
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
