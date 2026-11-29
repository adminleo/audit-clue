/// <reference types="bun" />
import { expect, test } from "bun:test";
import type { WbCaseFile, WbRequests, WbTest } from "@audit-clue/contracts";
import { buildAuditTrailSteps, caseRequestState } from "./replay.tsx";

const BASE_CASE: WbCaseFile = {
  card: {
    case_id: "c-p-00010",
    person_id: "p-00010",
    name: "Mina Lind",
    state: "investigating",
    conclusion: null,
    strength: "indication",
    amount: "42000.00",
    reason: "Split purchases just under approval limit",
    decided: null,
  },
  role: "AP Supervisor",
  department: "Finance",
  manager: "Director Finance",
  strength_decided: null,
  could: {
    finding: "Can approve AP up to $10,000",
    number: "$10,000",
    source: { source_id: "rule:doa", label: "authority" },
  },
  did: { finding: null, number: null, source: null },
  gain: { finding: null, number: null, source: null },
  explanations: [
    {
      explanation_id: "exp-1",
      question: "Was there a signed framework contract?",
      status: "open",
      reason: "Contract file not yet received",
      source: null,
    },
  ],
  suggest_clear: false,
  done: [{ text: "Checked authority matrix and delegations", source: null }],
  your_call: {
    label: "Request PO & supplier registry",
    consequence: "Settles whether the supplier is controlled by Mina Lind.",
    kind: "request",
    suggestion_id: "s-split-p-00010",
  },
  default_source: "person:p-00010",
  tests: [],
};

const TESTS: WbTest[] = [];
const SIGN = {
  test_id: "split",
  title: "Purchases split under the approval limit",
  unexplained: 3,
  status: "open",
  people: [{ person_id: "p-00010", name: "Mina Lind", role: "actor" }],
  source: { source_id: "test:split", label: "ledger" },
} as unknown as WbTest;

function requestsWith(status: "suggested" | "sent" | "skipped"): WbRequests {
  return {
    dataset: "practice",
    used: status === "sent" ? 1 : 0,
    budget: 25,
    dry_run: false,
    suggestions: [
      {
        suggestion_id: "s-split-p-00010",
        rank: 1,
        label: "Request PO & supplier registry",
        purpose: "Confirm whether orders were split to avoid review and who owns the supplier.",
        tx_ids: ["GJ-2025-0000401"],
        units: 1,
        settles: [{ case_id: "c-p-00010", name: "Mina Lind" }],
        outcomes: [
          { if: "signed framework contract covers it", then: "case cleared" },
          { if: "supplier owned by Mina Lind", then: "case proven" },
        ],
        status,
        decided: null,
        source: { source_id: "tx:GJ-2025-0000401", label: "ledger" },
        test_id: "split",
      },
    ],
    sent:
      status === "sent"
        ? [
            {
              request_key: "0",
              ts: "2026-11-29T10:15:00Z",
              tx_ids: ["GJ-2025-0000401"],
              reason: "Confirm split orders",
              mode: "live",
              units: 1,
              documents: [
                { document_id: "DOC-401-A", filename: "purchase_order-401.pdf" },
                { document_id: "DOC-401-B", filename: "registry_extract-401.html" },
              ],
              error: null,
            },
          ]
        : [],
  };
}

test("an open document request sits on the step it settles, then the trail updates after it is sent or skipped", () => {
  // 1. Open suggestion -> on the warning sign it asks about; without that sign shown, on "Did they do it?"
  const openPlan = requestsWith("suggested");
  expect(caseRequestState("c-p-00010", openPlan).openSuggestion?.suggestion_id).toBe("s-split-p-00010");
  const onSign = buildAuditTrailSteps({ file: BASE_CASE, tests: [SIGN], requests: openPlan });
  const signs = onSign.steps.find((s) => s.kind === "signs");
  expect(signs?.items?.[0]?.requests?.map((r) => r.suggestion_id)).toEqual(["s-split-p-00010"]);
  expect(onSign.steps.find((s) => s.kind === "did")?.requests).toEqual([]);
  const before = buildAuditTrailSteps({ file: BASE_CASE, tests: TESTS, requests: openPlan });
  expect(before.steps.find((s) => s.kind === "did")?.requests?.map((r) => r.suggestion_id)).toEqual([
    "s-split-p-00010",
  ]);
  expect(before.steps.some((s) => s.kind === "document_request")).toBe(false);

  // 2. Auditor clicked Yes -> documents returned and case file updated with proof -> trail updates dynamically!
  const updatedCase: WbCaseFile = {
    ...BASE_CASE,
    card: { ...BASE_CASE.card, state: "supported", strength: "proven" },
    did: {
      finding: "Approved 3 split invoices under limit",
      number: "3",
      source: { source_id: "doc:DOC-401-A", label: "PO" },
    },
    gain: {
      finding: "Sole member on supplier registry",
      number: null,
      source: { source_id: "doc:DOC-401-B", label: "registry" },
    },
    explanations: [{ ...BASE_CASE.explanations[0]!, status: "unlikely", reason: "No framework contract exists" }],
  };
  const afterYes = buildAuditTrailSteps({ file: updatedCase, tests: TESTS, requests: requestsWith("sent") });
  const docStep = afterYes.steps.find((s) => s.kind === "document_request");
  expect(docStep?.title).toBe("Additional documents received (2)");
  expect(docStep?.items?.map((i) => i.source?.source_id)).toEqual(["doc:DOC-401-A", "doc:DOC-401-B"]);
  const standsIdx = afterYes.steps.findIndex((s) => s.kind === "stands");
  expect(afterYes.lanes[standsIdx]).toBe("off");
  expect(afterYes.steps[standsIdx]?.text).toContain("proven");

  // 3. Auditor clicked No -> skipped at 0 units -> trail records declined step cleanly
  const afterNo = buildAuditTrailSteps({ file: BASE_CASE, tests: TESTS, requests: requestsWith("skipped") });
  const skippedStep = afterNo.steps.find((s) => s.kind === "document_request");
  expect(skippedStep?.title).toBe("Additional document request declined");
  expect(skippedStep?.text).toContain("0 units spent");
});
