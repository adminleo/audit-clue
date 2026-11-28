/** Document attribution and the replay dataset builder (generic fixtures, no API, no units). */
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvidenceItem, Lead } from "@audit-clue/contracts";
import { entryOfFile, placeDocuments } from "../evidence/replay-dataset.ts";
import { loadConfig } from "../config.ts";
import { attributeLeads } from "./attribution.ts";
import { receivedDocs, storedEvidence } from "./run.ts";

const lead = Lead.parse({
  lead_id: "v1-duplicate_ap_altered-supplier-00001-GJ-2025-0000101",
  dataset: "practice",
  person_id: "",
  subject: { kind: "supplier", id: "supplier-00001", label: "Acme Bolts Ltd" },
  pattern_id: "P2",
  hypothesis: "duplicate invoices",
  signals: [
    {
      detector_id: "duplicate_ap_altered",
      pattern_id: "P2",
      summary: "pairs",
      tx_ids: ["GJ-2025-0000101"],
      weight: 0.9,
      base_rate: 0.1,
    },
  ],
  suspicion_score: 0.8,
  candidate_tx: [{ tx_id: "GJ-2025-0000101", reason: "payment", expected_value: 0.95 }],
  neighbours: [{ person_id: "p-00010", relation: "processor", why_not_to_blame: "AP clerk" }],
});
const item = (id: string, person: string, field: string, doc: string, stance = "supports") =>
  EvidenceItem.parse({
    evidence_id: id,
    dataset: "practice",
    person_id: person,
    source: "pbc",
    document_id: doc,
    field,
    stance,
    quote: field,
    extractor: "rule",
    confidence: 1,
  });

test("a scheme-first lead takes the person its own documents show acting; processors stay neighbours", () => {
  const evidence = [
    item("e1", "p-00020", "change_history.bank_change", "doc-a"),
    item("e2", "p-00010", "change_history.approved_by", "doc-a"),
    item("e3", "p-00030", "change_history.bank_change", "doc-elsewhere"),
  ];
  const docs = [
    { document_id: "doc-a", tx_ids: ["GJ-2025-0000101"], text: "The clerk acted on instruction of the manager." },
    { document_id: "doc-elsewhere", tx_ids: ["GJ-2025-0000999"], text: "" },
  ];
  const [out] = attributeLeads([lead], evidence, docs);
  expect(out!.person_id).toBe("p-00020");
  expect(out!.signals.at(-1)?.detector_id).toBe("document_attribution");
  expect(out!.neighbours[0]).toMatchObject({ person_id: "p-00010", relation: "processor" });
  expect(out!.neighbours[0]!.why_not_to_blame).toContain("acted on instruction");
});

test("no attribution from documents of other entries, from the subject itself, or from refuting findings", () => {
  const ghost = { ...lead, subject: { kind: "employee_record" as const, id: "p-00040", label: "ghost" } };
  const evidence = [
    item("e1", "p-00040", "change_history.first_payment", "doc-a"),
    item("e2", "p-00050", "change_history.record_created", "doc-a", "refutes"),
    item("e3", "p-00060", "change_history.record_created", "doc-b"),
  ];
  const docs = [
    { document_id: "doc-a", tx_ids: ["GJ-2025-0000101"], text: "" },
    { document_id: "doc-b", tx_ids: ["GJ-2025-0000777"], text: "" },
  ];
  expect(attributeLeads([ghost], evidence, docs)[0]!.person_id).toBe("");
});

test("replay placement: documents go to the entry in their file name, shared records to their accusation's entry", () => {
  const entries = ["GJ-2025-0000884", "GJ-2025-0012345"];
  expect(entryOfFile("entry_change_history-884.csv", entries)).toBe("GJ-2025-0000884");
  expect(entryOfFile("bank_statement-2025-01-01..2026-01-31_entry_12345.csv", entries)).toBe("GJ-2025-0012345");
  expect(entryOfFile("expense_receipt-12345.1.html", entries)).toBe("GJ-2025-0012345");
  expect(entryOfFile("payee_setup-ACCT-123456789012.html", entries)).toBeNull();
  const placed = placeDocuments(
    [{ transaction_ids: ["GJ-2025-0000777", "GJ-2025-0000884"], document_ids: ["doc-1", "doc-2"] }],
    ["doc-1__journal_voucher-884.csv", "doc-2__personnel_file-p-00001.html"],
  );
  expect(placed.get("doc-1")?.tx).toBe("GJ-2025-0000884");
  expect(placed.get("doc-2")?.tx).toBe("GJ-2025-0000884");
});

test("a document naming the actor raises the lead's score and the leads come back in score order", () => {
  const low = { ...lead, lead_id: "low", suspicion_score: 0.3 };
  const other = { ...lead, lead_id: "other", person_id: "p-00099", subject: null, suspicion_score: 0.6 };
  const out = attributeLeads(
    [other, low],
    [item("e1", "p-00020", "change_history.bank_change", "doc-a")],
    [{ document_id: "doc-a", tx_ids: ["GJ-2025-0000101"], text: "" }],
  );
  expect(out[0]!.lead_id).toBe("low");
  expect(out[0]!.suspicion_score).toBeGreaterThan(0.6);
});

test("a rescan keeps the names: stored evidence and the PBC cache are read back", () => {
  const root = mkdtempSync(join(tmpdir(), "attr-"));
  const cfg = loadConfig("practice", {}, root);
  mkdirSync(cfg.stateDir, { recursive: true });
  mkdirSync(join(cfg.cacheDir, "pbc"), { recursive: true });
  writeFileSync(
    join(cfg.stateDir, "evidence.jsonl"),
    JSON.stringify(item("e1", "p-00020", "change_history.bank_change", "doc-a")) + "\nnot json\n",
  );
  writeFileSync(
    join(cfg.cacheDir, "pbc", "GJ-2025-0000101.json"),
    JSON.stringify({ documents: [{ document_id: "doc-a" }], _requested_ids: ["GJ-2025-0000101"] }),
  );
  const out = attributeLeads([lead], storedEvidence(cfg), receivedDocs(cfg));
  expect(out[0]!.person_id).toBe("p-00020");
});
