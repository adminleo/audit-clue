/**
 * The workbench on a small invented company: tests find the planted patterns, the data's own explanations
 * clear the look-alikes, and auditor decisions (pursue, dismiss, undo) change the cases. No network, no units.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { type Db, openDb } from "../db.ts";
import { ingestLocalFiles } from "../ingest/index.ts";
import { PbcClient } from "../pbc/client.ts";
import { Store } from "../store.ts";
import type { WbDecision } from "@audit-clue/contracts";
import { writeSampleCase } from "../preview/sample.ts";
import { Workbench } from "./engine.ts";

const AUDITOR = { user_id: "u-test", name: "Test Auditor" };
let db: Db;
let wb: Workbench;

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), "wb-"));
  const cfg = loadConfig(undefined, { AUDIT_CLUE_BUDGET_PRACTICE: "10" }, root);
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

test("sending a suggested request in dry run logs it and spends nothing; sending can't be undone", async () => {
  const sent = await wb.send("s-pay_spike", AUDITOR);
  expect(sent).toMatchObject({ mode: "dry_run", units: 0 });
  const decision = wb.decisions.all().find((d) => d.action === "send")!;
  expect(() => wb.undo(decision.decision_id, AUDITOR, null)).toThrow("cannot be undone");
  expect((await wb.requests()).suggestions.find((s) => s.suggestion_id === "s-pay_spike")?.status).toBe("sent");
});
