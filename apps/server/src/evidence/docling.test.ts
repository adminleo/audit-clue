import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertWithinRoot,
  DoclingClient,
  extractCsvText,
  extractHtmlText,
  type FetchLike,
  verifyQuote,
} from "./docling.ts";

test("extractCsvText parses metadata preamble, markdown table and entity IDs", () => {
  const csv = [
    "Record,Change history about a ledger entry",
    'Source,"Exemplar Manufacturing, Inc."',
    "Journal entry,GJ-2025-0008743",
    "",
    "Changed at,Changed by,Record,Field,Old value,New value",
    "2025-02-13 09:00,Zara K. Pemwood (p-00031),supplier-00004,bank,ACCT-111,ACCT-222",
  ].join("\n");

  const doc = extractCsvText(csv);
  expect(doc.engine).toBe("ts_csv_native");
  expect(doc.tables_detected).toBe(1);
  expect(doc.metadata["Journal entry"]).toBe("GJ-2025-0008743");
  expect(doc.person_ids).toEqual(["p-00031"]);
  expect(doc.account_ids).toEqual(["ACCT-111", "ACCT-222"]);
  expect(doc.tx_ids).toEqual(["GJ-2025-0008743"]);
  expect(doc.markdown).toContain("| changed_at | changed_by |");
});

test("extractHtmlText strips styles/svg and preserves text and IDs", () => {
  const html = `<!doctype html><html><head><style>body{color:red}</style></head>
  <body><svg><text>LOGO</text></svg><h1>Purchase order</h1>
  <table><tr><td>Requested by</td><td>Zara K. Pemwood (p-00031)</td></tr>
  <tr><td>Entry</td><td>GJ-2025-0008743</td></tr></table></body></html>`;

  const doc = extractHtmlText(html);
  expect(doc.engine).toBe("ts_html_native");
  expect(doc.tables_detected).toBe(1);
  expect(doc.text).not.toContain("color:red");
  expect(doc.text).not.toContain("LOGO");
  expect(doc.person_ids).toEqual(["p-00031"]);
  expect(doc.tx_ids).toEqual(["GJ-2025-0008743"]);
});

test("DoclingClient routes PDF files to sidecar and keeps CSV/HTML in-process", async () => {
  const dir = mkdtempSync(join(tmpdir(), "docling-test-"));
  const csvFile = join(dir, "sample.csv");
  const pdfFile = join(dir, "invoice.pdf");
  writeFileSync(csvFile, "Record,Test\n\nColA,ColB\n1,2\n");
  writeFileSync(pdfFile, "%PDF-1.4 mock");

  const sidecarCalls: Array<{ path: string; mode: string }> = [];
  const mockFetch: FetchLike = async (_url, init) => {
    if (typeof init?.body !== "string") throw new Error("Expected a JSON request body");
    const body = JSON.parse(init.body) as { path: string; mode: string };
    sidecarCalls.push(body);
    return Response.json({
      text: "Invoice INV-194077 Payment terms 30 days USD 2,524.28",
      markdown: "| ITEM | AMOUNT |\n| --- | --- |\n| S00004-01 | 2,524.28 |",
      tables_detected: 1,
      pages: 1,
      engine: "docling_pdf_fast",
      elapsed_ms: 4200,
      metadata: { text_native: "true" },
      person_ids: [],
      account_ids: [],
      tx_ids: [],
    });
  };

  const client = new DoclingClient({ baseUrl: "http://127.0.0.1:8788", http: mockFetch });

  const csvResult = await client.extract(csvFile, "text/csv", { allowedRoot: dir });
  expect(csvResult.engine).toBe("ts_csv_native");
  expect(sidecarCalls).toHaveLength(0);

  const pdfResult = await client.extract(pdfFile, "application/pdf", { allowedRoot: dir });
  expect(pdfResult.engine).toBe("docling_pdf_fast");
  expect(pdfResult.tables_detected).toBe(1);
  expect(sidecarCalls).toHaveLength(1);
  expect(sidecarCalls[0]?.mode).toBe("auto");
});

test("assertWithinRoot blocks path traversal", () => {
  const dir = mkdtempSync(join(tmpdir(), "docling-root-"));
  expect(() => assertWithinRoot("../outside.pdf", dir)).toThrow("escapes allowed root");
});

test("verifyQuote keeps high confidence on verbatim match and caps unverified quotes at 0.3", () => {
  const docText = "Payment terms:\n   30 days   |   Total due USD 2,524.28";
  expect(verifyQuote("Payment terms: 30 days", docText, 0.95)).toEqual({ verified: true, confidence: 0.95 });
  expect(verifyQuote("Payment terms: 60 days", docText, 0.95)).toEqual({ verified: false, confidence: 0.3 });
});
