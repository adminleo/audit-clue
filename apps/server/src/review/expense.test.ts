import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { PbcClient } from "../pbc/client.ts";
import { Store } from "../store.ts";
import { compareExpense, readReviews } from "./expense.ts";
import { importCache } from "./import.ts";
import { validatePayload } from "./validate.ts";

const cfg = loadConfig();
const tx = "GJ-2025-0000001";
const cells = (rows: string[][], tag: "th" | "td") =>
  "<table>" + rows.map(([key, value]) => `<tr><${tag}>${key}</${tag}><td>${value}</td></tr>`).join("") + "</table>";
const claim =
  "<body>" +
  cells(
    [
      ["Claim", "EC-42"],
      ["Claimant", "Test Claimant"],
      ["Approved by", "Test Approver (p-2)"],
      ["Person ID", "p-1"],
      ["Total claimed", "USD 25.00"],
      ["Later adjustments", "None recorded"],
    ],
    "th",
  ) +
  "<table><thead><tr><th>Merchant</th><th>Expense date</th></tr></thead><tbody><tr><td>Paper Inc</td><td>2025-01-02</td></tr></tbody></table></body>";
const receipt =
  "<body class='t-expense_receipt'><div class='name'>Paper Inc</div>" +
  cells(
    [
      ["Receipt No.", "R1"],
      ["Date", "2025-01-02"],
      ["Total", "USD 20.75"],
    ],
    "td",
  ) +
  "</body>";
const now = new Date().toISOString();
function grant(ids: string[], docs: string[]) {
  return {
    _requested_ids: ids,
    documents: docs.map((id) => ({
      document_id: id,
      filename: id + ".html",
      content_type: "text/html",
      download_path: "/documents/" + id,
    })),
  };
}

test("comparison requires one line and reconciles merchant, date, currency and adjustments", () => {
  const result = compareExpense(cfg, tx, "one", claim, "two", receipt, now);
  expect(result?.difference).toBe(4.25);
  expect(result?.draft.status).toBe("draft");
  expect(result?.approver.person_id).toBe("p-2");
  for (const other of [
    receipt.replace("USD", "EUR"),
    receipt.replace("Paper Inc", "Other Inc"),
    receipt.replace("01-02", "01-03"),
    receipt.replace("20.75", "25.00"),
  ]) {
    expect(compareExpense(cfg, tx, "one", claim, "two", other, now)).toBeNull();
  }
  expect(compareExpense(cfg, tx, "one", claim.replace("None recorded", "Corrected"), "two", receipt, now)).toBeNull();
});

test("validation rejects incorrect attribution, orphaned ledger entries and missing documentary support", () => {
  const draft = compareExpense(cfg, tx, "one", claim, "two", receipt, now)!.draft;
  const { name, employee_id, transaction_ids, document_ids, reasoning } = draft;
  const payload = { name, employee_id, transaction_ids, document_ids, reasoning };
  const person = { name, person_id: "p-1", employee_no: "123" };
  const grants = [grant([tx], document_ids)];
  const validate = (p: unknown) => validatePayload(draft, p, person, new Set([tx]), grants, document_ids);
  expect(validate(payload).payload).toEqual(payload);
  expect(validate({ ...payload, employee_id: "p-2" }).valid).toBeFalse();
  expect(validate({ ...payload, document_ids: ["one"] }).valid).toBeFalse();
  expect(validate({ ...payload, document_ids: ["one", "fake"] }).valid).toBeFalse();
  expect(validatePayload(draft, payload, person, new Set(), grants).valid).toBeFalse();
});

test("a general draft can cite a subset of supporting records but keeps each grant tied to the selected entries", () => {
  const other = "GJ-2025-0000002";
  const unrelated = "GJ-2025-0000003";
  const draft = {
    ...compareExpense(cfg, tx, "one", claim, "two", receipt, now)!.draft,
    draft_id: "generic-42",
    transaction_ids: [tx, other],
    document_ids: ["optional", "single", "batch", "unrelated"],
  };
  const person = { name: draft.name, person_id: draft.person_id, employee_no: "123" };
  const grants = [
    grant([tx], ["single", "optional"]),
    grant([tx, other], ["batch"]),
    grant([unrelated], ["unrelated"]),
  ];
  const check = (transactions: string[], docs: string[]) =>
    validatePayload(
      draft,
      {
        name: draft.name,
        employee_id: "123",
        transaction_ids: transactions,
        document_ids: docs,
        reasoning: draft.reasoning,
      },
      person,
      new Set(draft.transaction_ids),
      grants,
    ).valid;
  expect(check([tx], ["single"])).toBeTrue();
  expect(check([tx], ["batch"])).toBeTrue();
  expect(check([tx, other], ["batch"])).toBeTrue();
  expect(check([other], ["single"])).toBeFalse();
  expect(check([tx, other], ["unrelated"])).toBeFalse();
});

test("offline import populates standard leads, evidence and drafts and replays for zero units", async () => {
  const dir = mkdtempSync(join(tmpdir(), "audit-review-"));
  try {
    const config = loadConfig(undefined, {}, dir);
    const offlineFetch = Object.assign(
      async () => {
        throw new Error("unexpected request");
      },
      { preconnect: fetch.preconnect },
    );
    const pbc = new PbcClient(config, offlineFetch);
    const source = join(dir, "source");
    mkdirSync(join(source, "tx"), { recursive: true });
    mkdirSync(join(source, "docs"));
    const docs = [
      { document_id: "doc-a", filename: "claim_form-1.html", data: claim },
      { document_id: "doc-b", filename: "expense_receipt-1.1.html", data: receipt },
    ];
    for (const d of docs) writeFileSync(join(source, "docs", d.document_id + "__" + d.filename), d.data);
    const raw = {
      dataset: config.dataset,
      dataset_version: "v1",
      request_id: "request-a",
      resolved_scope: { transaction_ids: [tx] },
      documents: docs.map((d) => ({
        document_id: d.document_id,
        filename: d.filename,
        content_type: "text/html",
        download_path: `/api/${config.dataset}/documents/${d.document_id}`,
      })),
    };
    writeFileSync(join(source, "tx", tx + ".json"), JSON.stringify(raw));
    await importCache(source, pbc);
    await importCache(source, pbc);
    expect(readReviews(config)).toHaveLength(1);
    const state = new Store(config);
    expect(state.leads()[0]?.person_id).toBe("p-1");
    expect(state.evidence().map((e) => e.quote)).toEqual(["USD 25.00", "USD 20.75"]);
    expect(state.drafts()[0]?.transaction_ids).toEqual([tx]);
    expect((await pbc.request([tx], "Review the sourced receipt.", null)).mode).toBe("cache_hit");
    expect(pbc.unitsUsed()).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
