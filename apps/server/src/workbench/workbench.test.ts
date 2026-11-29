/**
 * The workbench on a small invented company: tests find the planted patterns, the data's own explanations
 * clear the look-alikes, and auditor decisions (pursue, dismiss, undo) change the cases. No network, no units.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { type Db, openDb } from "../db.ts";
import { ingestLocalFiles } from "../ingest/index.ts";
import { PbcClient } from "../pbc/client.ts";
import { Store } from "../store.ts";
import { type EvidenceItem, Lead, type WbDecision } from "@audit-clue/contracts";
import { writeSampleCase } from "../preview/sample.ts";
import { Workbench } from "./engine.ts";

const AUDITOR = { user_id: "u-test", name: "Test Auditor" };
let db: Db;
let wb: Workbench;
let dataDir: string;

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-"));
  const cfg = loadConfig(undefined, { AUDIT_CLUE_BUDGET_PRACTICE: "10" }, root);
  dataDir = cfg.dataDir;
  writeSampleCase(cfg.dataDir);
  db = await openDb(cfg);
  await ingestLocalFiles(cfg, db);
  wb = new Workbench(cfg, db, new PbcClient(cfg), new Store(cfg));
});

afterAll(() => db?.close());

test("an unusual pay month makes a case; the top seller's plain January rules out commission", async () => {
  const file = await wb.caseFile("c-p-00001");
  expect(file.card.reason).toBe("Account exec · Pay spike · Jan pay 12×");
  expect(file.gain.finding).toBe("Paid $55,000 above their usual month");
  const commission = file.explanations.find((e) => e.question === "Annual commission?");
  expect(commission).toMatchObject({ status: "unlikely", reason: "top seller ($54,000) got none" });
  expect(file.your_call).toMatchObject({
    kind: "request",
    label: "Request commission calc",
    consequence: "settles 1 case · 1 request",
  });
  expect((await wb.cases()).some((c) => c.person_id === "p-00002")).toBe(false);
});

test("a tax payee is explained by the data; an unlisted payee approved by its preparer is not", async () => {
  const tests = await wb.tests();
  const payee = tests.find((t) => t.test_id === "payee_not_in_master")!;
  expect(payee).toMatchObject({ explained: 2, unexplained: 2, explanation: "tax authority" });
  const self = tests.find((t) => t.test_id === "self_approval")!;
  expect(self.unexplained).toBe(2);
  const file = await wb.caseFile("c-p-00003");
  expect(file.tests.sort()).toEqual(["payee_not_in_master", "self_approval"]);
  expect(file.card.strength).toBe("supported");
});

test("pursuing a test moves its cases to Investigating; dismissing every test of a case removes it; undo restores it", async () => {
  await wb.decide({ target: { kind: "test", id: "pay_spike" }, action: "pursue", reason: null, value: null }, AUDITOR);
  const pursued = (await wb.cases()).find((c) => c.case_id === "c-p-00001")!;
  expect(pursued.state).toBe("investigating");
  expect(pursued.decided?.by).toBe("Test Auditor");

  const dismissals: WbDecision[] = [];
  for (const id of ["payee_not_in_master", "self_approval"])
    dismissals.push(
      await wb.decide(
        { target: { kind: "test", id }, action: "dismiss", reason: "agreed with the controller", value: null },
        AUDITOR,
      ),
    );
  expect((await wb.cases()).some((c) => c.case_id === "c-p-00003")).toBe(false);

  wb.undo(dismissals[1]!.decision_id, AUDITOR, "dismissed by mistake");
  expect((await wb.cases()).some((c) => c.case_id === "c-p-00003")).toBe(true);
  expect(wb.decisions.all().find((d) => d.decision_id === dismissals[1]!.decision_id)?.undone?.reason).toBe(
    "dismissed by mistake",
  );
});

test("actions are checked: a dismissal needs a reason and fraud is a valid conclusion only with one", async () => {
  const noReason = await wb
    .decide({ target: { kind: "case", id: "c-p-00001" }, action: "dismiss", reason: null, value: null }, AUDITOR)
    .catch((e: Error) => e);
  expect((noReason as Error).message).toContain("needs a reason");
  const badConclusion = await wb
    .decide({ target: { kind: "case", id: "c-p-00001" }, action: "conclude", reason: "x", value: "guilty" }, AUDITOR)
    .catch((e: Error) => e);
  expect((badConclusion as Error).message).toContain("fraud, error or no_issue");
  const d = await wb.decide(
    {
      target: { kind: "case", id: "c-p-00001" },
      action: "conclude",
      reason: "payslip shows a manual override",
      value: "fraud",
    },
    AUDITOR,
  );
  const card = (await wb.cases()).find((c) => c.case_id === "c-p-00001")!;
  expect(card).toMatchObject({ state: "concluded", conclusion: "fraud" });
  wb.undo(d.decision_id, AUDITOR, null);
  expect((await wb.cases()).find((c) => c.case_id === "c-p-00001")!.state).toBe("investigating");
});

test("rejecting a suggested request blocks sending until undone; approving records the approver", async () => {
  const plan = await wb.requests();
  const suggestion = plan.suggestions.find((s) => s.suggestion_id === "s-pay_spike")!;
  const approval = {
    confirm: true as const,
    dataset: plan.dataset!,
    tx_ids: suggestion.tx_ids,
    max_units: 0,
    dry_run: true,
  };
  // Rejecting requires a written reason.
  const noReason = await wb
    .decide(
      { target: { kind: "suggestion", id: suggestion.suggestion_id }, action: "reject", reason: null, value: null },
      AUDITOR,
    )
    .catch((err: Error) => err.message);
  expect(noReason).toContain("needs a reason");

  // Rejecting marks the suggestion skipped with who rejected it, spends 0 units, and blocks sending.
  const rejected = await wb.decide(
    {
      target: { kind: "suggestion", id: suggestion.suggestion_id },
      action: "reject",
      reason: "Already covered by another request",
      value: null,
    },
    AUDITOR,
  );
  const afterReject = (await wb.requests()).suggestions.find((s) => s.suggestion_id === "s-pay_spike")!;
  expect(afterReject.status).toBe("skipped");
  expect(afterReject.decided).toMatchObject({
    decision_id: rejected.decision_id,
    action: "reject",
    by: "Test Auditor",
    reason: "Already covered by another request",
  });
  const blockedSend = await wb.send(suggestion.suggestion_id, AUDITOR, approval).catch((err: Error) => err.message);
  expect(blockedSend).toContain("no longer open");

  // Undoing the rejection re-opens it; stale review params are rejected before sending.
  wb.undo(rejected.decision_id, AUDITOR, "Reopened to verify");
  const stale = await wb
    .send(suggestion.suggestion_id, AUDITOR, { ...approval, tx_ids: ["GJ-2025-0999999"] })
    .catch((err: Error) => err.message);
  expect(stale).toContain("Review the entries");

  // Approving in dry run logs it, attributes the approver on the suggestion, and cannot be undone.
  const sent = await wb.send(suggestion.suggestion_id, AUDITOR, approval);
  expect(sent).toMatchObject({ mode: "dry_run", units: 0 });
  const decision = wb.decisions.all().find((d) => d.action === "send")!;
  expect(() => wb.undo(decision.decision_id, AUDITOR, null)).toThrow("cannot be undone");
  const afterSend = (await wb.requests()).suggestions.find((s) => s.suggestion_id === "s-pay_spike")!;
  expect(afterSend.status).toBe("sent");
  expect(afterSend.decided).toMatchObject({ action: "send", by: "Test Auditor" });
});

test("extra person-attributed detector leads produce request suggestions and stop once the person is proven", async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-det-"));
  const cfg = { ...loadConfig(undefined, { AUDIT_CLUE_BUDGET_PRACTICE: "10" }, root), dataDir };
  const [tx] = await db.rows<{ tx_id: string }>("SELECT tx_id FROM ledger LIMIT 1");
  mkdirSync(cfg.stateDir, { recursive: true });
  const detLead = Lead.parse({
    lead_id: "v1-split_po-p-00002",
    dataset: cfg.dataset,
    person_id: "p-00002",
    pattern_id: "P6",
    hypothesis: "Split purchase orders clustered just below the approval limit.",
    signals: [
      {
        detector_id: "split_po",
        pattern_id: "P6",
        summary: "3 invoices within 7 days below approval limit",
        tx_ids: [tx!.tx_id],
        zip_paths: [],
        weight: 0.85,
        base_rate: 0.05,
      },
    ],
    suspicion_score: 0.81,
    candidate_tx: [
      {
        tx_id: tx!.tx_id,
        reason: "Check purchase orders and approval trail for split invoices below limit",
        expected_value: 0.85,
        names_actor: false,
      },
    ],
  });
  writeFileSync(join(cfg.stateDir, "leads.json"), JSON.stringify([detLead], null, 2));
  const localWb = new Workbench(cfg, db, new PbcClient(cfg), new Store(cfg));
  const before = await localWb.requests();
  const sug = before.suggestions.find((s) => s.suggestion_id === "s-det-v1-split_po-p-00002");
  expect(sug).toBeDefined();
  expect(sug!.tx_ids).toEqual([tx!.tx_id]);
  expect(sug!.settles.map((c) => c.case_id)).toEqual(["c-p-00002"]);

  // Once two distinct supporting PBC documents prove p-00002, unsent suggestions for p-00002 are suppressed.
  const ev: EvidenceItem[] = [
    {
      evidence_id: "E-1",
      dataset: cfg.dataset,
      lead_id: detLead.lead_id,
      person_id: "p-00002",
      source: "pbc",
      document_id: "D-1",
      zip_path: null,
      tx_id: tx!.tx_id,
      field: "registry.owner",
      extracted_value: "p-00002",
      compared_to: { source: "company/staff-directory.csv", value: "employee p-00002" },
      stance: "supports",
      quote: "Owner p-00002",
      extractor: "rule",
      confidence: 1,
      page: 1,
    },
    {
      evidence_id: "E-2",
      dataset: cfg.dataset,
      lead_id: detLead.lead_id,
      person_id: "p-00002",
      source: "pbc",
      document_id: "D-2",
      zip_path: null,
      tx_id: tx!.tx_id,
      field: "change_history.forged_approval",
      extracted_value: "p-00002",
      compared_to: null,
      stance: "supports",
      quote: "Approved under override",
      extractor: "rule",
      confidence: 1,
      page: 1,
    },
  ];
  writeFileSync(join(cfg.stateDir, "evidence.jsonl"), ev.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const after = await localWb.requests();
  expect(after.suggestions.find((s) => s.suggestion_id === "s-det-v1-split_po-p-00002")).toBeUndefined();
});
