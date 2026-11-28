/**
 * Proof check on synthetic bundles (invented names, generic record formats): no Practice data, no network, no units.
 * The real-case replay lives in golden.test.ts and runs only where state/{dataset}/golden exists.
 */
import { expect, test } from "bun:test";
import { buildEvidence, type EntryOwner } from "./build.ts";
import { readFacts } from "./facts.ts";
import { parseFile } from "./parse/index.ts";
import { checkProof, type ProofContext, quotesIn } from "./proof.ts";
import type { DocFacts, DocRef } from "./types.ts";

const directory = {
  persons: [
    { person_id: "p-00010", name: "Ada Q. Testwell", title: "General ledger accountant" },
    { person_id: "p-00020", name: "Bo R. Sample", title: "Finance manager" },
    { person_id: "p-00030", name: "Cy T. Ghost", title: "Machine operator" },
  ],
  suppliers: [{ supplier_id: "supplier-00099", name: "Acme Bolts Ltd" }],
};

const csv = (...lines: string[]) => lines.join("\n");
const html = (title: string, rows: [string, string][]) =>
  `<html><head><title>${title}</title></head><body><h1>${title}</h1><table>${rows
    .map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`)
    .join("")}</table></body></html>`;

async function bundle(files: Record<string, string>): Promise<DocFacts[]> {
  const out: DocFacts[] = [];
  for (const [id, body] of Object.entries(files)) {
    const filename = id.split("__")[1]!;
    const parsed = await parseFile(new TextEncoder().encode(body), filename, "");
    const ref: DocRef = {
      source: "pbc",
      document_id: id.split("__")[0]!,
      zip_path: null,
      filename,
      content_type: "",
      local_path: "",
      tx_ids: [],
      lead_id: null,
    };
    out.push(readFacts(parsed!, ref));
  }
  return out;
}

const ctxFor = (
  docs: DocFacts[],
  dates: Record<string, string>,
  delegations: [string, string][] = [],
): ProofContext => ({
  received: new Set(docs.map((d) => d.ref.document_id!)),
  docText: new Map(docs.map((d) => [d.ref.document_id!, d.text])),
  entryDate: new Map(Object.entries(dates)),
  delegations: new Map([["p-00010", delegations]]),
});

const OWNER: EntryOwner = { tx_id: "GJ-2025-0000100", person_id: "p-00010", employee_no: "100010", source: "Payroll" };

async function payeeCase() {
  const docs = await bundle({
    "doc-a__payee_setup-ACCT-111111111111.html": html("Payee setup record ACCT-111111111111", [
      ["Payee name as keyed", "Quiet Counsel"],
      ["First payment", "GJ-2025-0000100"],
    ]),
    "doc-b__account_holder-ACCT-111111111111.html": html("Bank details on file ACCT-111111111111", [
      ["Account holder", "Quiet Counsel"],
    ]),
    "doc-c__entry_change_history-500.csv": csv(
      "Record,Change history about a ledger entry",
      "Journal entry,GJ-2025-0000500",
      "",
      "Changed at,Changed by,Record,Record type,Field,Old value,New value",
      "2025-02-03 09:47,Ada Q. Testwell (p-00010),GJ-2025-0000500,manual_journals,approval,pending,approved as p-00010",
    ),
  });
  const built = buildEvidence(docs, {
    dataset: "practice",
    directory,
    entryOwners: new Map([[OWNER.tx_id, OWNER]]),
  });
  return { docs, built };
}

test("hidden payee account + self-approval outside a delegation = proven", async () => {
  const { docs, built } = await payeeCase();
  const v = checkProof(
    {
      person_id: "p-00010",
      transaction_ids: ["GJ-2025-0000500"],
      document_ids: ["doc-a", "doc-b", "doc-c"],
      reasoning: 'Paid to "Quiet Counsel"; the account was first paid via her payroll.',
    },
    built,
    ctxFor(docs, { "GJ-2025-0000500": "2025-02-03" }),
  );
  expect(v.verdict).toBe("proven");
  expect(v.checks.find((c) => c.id === "benefit")!.detail).toContain("belongs to p-00010");
});

test("the same self-approval inside a delegation window is no bypass: at most strong, never proven", async () => {
  const { docs } = await payeeCase();
  const noMoney = docs.filter((d) => d.ref.document_id === "doc-c");
  const built = buildEvidence(noMoney, { dataset: "practice", directory });
  const v = checkProof(
    { person_id: "p-00010", transaction_ids: ["GJ-2025-0000500"], document_ids: ["doc-c"], reasoning: "x".repeat(60) },
    built,
    ctxFor(noMoney, { "GJ-2025-0000500": "2025-02-03" }, [["2025-02-01", "2025-02-05"]]),
  );
  expect(v.verdict).toBe("insufficient");
  expect(v.missing.join(" ")).toContain("inside a delegation window");
});

test("approval recorded under someone else's ID is concealment", async () => {
  const docs = await bundle({
    "doc-d__entry_change_history-600.csv": csv(
      "Record,Change history about a ledger entry",
      "",
      "Changed at,Changed by,Record,Record type,Field,Old value,New value",
      "2025-01-14 14:08,Ada Q. Testwell (p-00010),GJ-2025-0000600,manual_journals,approval,pending,approved as p-00020",
    ),
  });
  const built = buildEvidence(docs, { dataset: "practice", directory });
  const v = checkProof(
    { person_id: "p-00010", transaction_ids: ["GJ-2025-0000600"], document_ids: ["doc-d"], reasoning: "x".repeat(60) },
    built,
    ctxFor(docs, { "GJ-2025-0000600": "2025-01-14" }),
  );
  expect(v.verdict).toBe("strong");
  expect(v.checks.find((c) => c.id === "concealment")!.detail).toContain("someone else's ID");
  expect(v.missing[0]).toContain("tying a paid account");
});

test("bank change to an account the supplier does not hold, and inflated claims, are proven benefit", async () => {
  const docs = await bundle({
    "doc-e__entry_change_history-700.csv": csv(
      "Record,Change history about a ledger entry",
      "",
      "Changed at,Changed by,Record,Record type,Field,Old value,New value",
      "2025-02-04 09:55,Bo R. Sample (p-00020),supplier-00099,vendors,bank_notice,-,ACCT-222222222222",
    ),
    "doc-f__account_holder-ACCT-222222222222.html": html("Bank details on file ACCT-222222222222", [
      ["Account holder", "Private P. Person"],
    ]),
  });
  const built = buildEvidence(docs, { dataset: "practice", directory });
  const v = checkProof(
    {
      person_id: "p-00020",
      transaction_ids: ["GJ-2025-0000700"],
      document_ids: ["doc-e", "doc-f"],
      reasoning: "x".repeat(60),
    },
    built,
    { ...ctxFor(docs, { "GJ-2025-0000700": "2025-02-04" }) },
  );
  expect(v.verdict).toBe("proven");

  const claim = await bundle({
    "doc-g__claim_form-800.html": html("Expense claim EC-1", [
      ["Person ID", "p-00030"],
      ["Total claimed", "USD 499.20"],
    ]),
    "doc-h__expense_receipt-800.html": html("Receipt R1", [
      ["Receipt No.", "R1"],
      ["Total", "USD 395.63"],
    ]),
  });
  const v2 = checkProof(
    {
      person_id: "p-00030",
      transaction_ids: ["GJ-2025-0000800"],
      document_ids: ["doc-g", "doc-h"],
      reasoning: "x".repeat(60),
    },
    buildEvidence(claim, { dataset: "practice", directory }),
    ctxFor(claim, { "GJ-2025-0000800": "2025-04-02" }),
  );
  expect(v2.checks.find((c) => c.id === "benefit")!.detail).toBe("claimed 499.20, receipts total 395.63");
});

test("citations must exist and quotes must be in the documents (apostrophes are not quotes)", async () => {
  const { docs, built } = await payeeCase();
  expect(quotesIn(`Ada's account "Quiet Counsel" and “approved as p-00010”`)).toEqual([
    "Quiet Counsel",
    "approved as p-00010",
  ]);
  const v = checkProof(
    {
      person_id: "p-00010",
      transaction_ids: ["GJ-2099-9999999"],
      document_ids: ["doc-a", "doc-zzz"],
      reasoning: 'She wrote "a sentence that is in no document".',
    },
    built,
    ctxFor(docs, {}),
  );
  expect(v.verdict).toBe("insufficient");
  expect(v.checks.find((c) => c.id === "citations")!.ok).toBe(false);
  expect(v.checks.find((c) => c.id === "quotes_verbatim")!.ok).toBe(false);
});
