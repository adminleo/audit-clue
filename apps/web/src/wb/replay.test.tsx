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

function requestsWith(
  status: "suggested" | "sent" | "skipped",
  opts: { dryRun?: boolean; withDocs?: boolean } = {},
): WbRequests {
  const dryRun = opts.dryRun ?? false;
  const withDocs = opts.withDocs ?? !dryRun;
  return {
    dataset: "practice",
    used: status === "sent" && !dryRun ? 1 : 0,
    budget: 25,
    dry_run: dryRun,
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
        decided:
          status === "sent"
            ? {
                decision_id: "d-send-1",
                action: "send",
                by: "Clara Lead",
                at: "2026-11-29T10:15:00Z",
                reason: "Confirm split orders",
              }
            : status === "skipped"
              ? {
                  decision_id: "d-rej-1",
                  action: "reject",
                  by: "Clara Lead",
                  at: "2026-11-29T10:16:00Z",
                  reason: "Not needed yet",
                }
              : null,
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
              mode: dryRun ? "dry_run" : "live",
              units: dryRun ? 0 : 1,
              documents: withDocs
                ? [
                    { document_id: "DOC-401-A", filename: "purchase_order-401.pdf" },
                    { document_id: "DOC-401-B", filename: "registry_extract-401.html" },
                  ]
                : [],
              error: null,
            },
          ]
        : [],
  };
}

test("an open document request sits on the step it settles, then the trail records approval or rejection", () => {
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

  // 2. Approver approved -> documents returned and case file updated with proof -> trail records approver & docs!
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
  const afterApprove = buildAuditTrailSteps({ file: updatedCase, tests: TESTS, requests: requestsWith("sent") });
  const docStep = afterApprove.steps.find((s) => s.kind === "document_request");
  expect(docStep?.title).toBe("Additional documents received (2)");
  expect(docStep?.text).toContain("Approved by Clara Lead");
  expect(docStep?.items?.map((i) => i.source?.source_id)).toEqual(["doc:DOC-401-A", "doc:DOC-401-B"]);
  const standsIdx = afterApprove.steps.findIndex((s) => s.kind === "stands");
  expect(afterApprove.lanes[standsIdx]).toBe("off");
  expect(afterApprove.steps[standsIdx]?.text).toContain("proven");

  // 2b. Approved dry run (0 docs returned) -> trail still records approval & 0 units spent.
  const afterDryRun = buildAuditTrailSteps({
    file: BASE_CASE,
    tests: TESTS,
    requests: requestsWith("sent", { dryRun: true, withDocs: false }),
  });
  const dryStep = afterDryRun.steps.find((s) => s.kind === "document_request");
  expect(dryStep?.title).toBe("Document request approved");
  expect(dryStep?.text).toContain("Approved by Clara Lead");
  expect(dryStep?.text).toContain("0 units spent");

  // 3. Approver rejected -> 0 units spent -> trail records who rejected, why, and Undo for approvers only.
  const afterReject = buildAuditTrailSteps({
    file: BASE_CASE,
    tests: TESTS,
    requests: requestsWith("skipped"),
    canApprove: true,
    onUndoRejection: () => {},
  });
  const rejectedStep = afterReject.steps.find((s) => s.kind === "document_request");
  expect(rejectedStep?.title).toBe("Document request rejected");
  expect(rejectedStep?.text).toContain("Clara Lead");
  expect(rejectedStep?.text).toContain("Not needed yet");
  expect(rejectedStep?.text).toContain("0 units spent");
  expect(rejectedStep?.extra).toBeDefined();

  const viewerReject = buildAuditTrailSteps({
    file: BASE_CASE,
    tests: TESTS,
    requests: requestsWith("skipped"),
    canApprove: false,
    onUndoRejection: () => {},
  });
  expect(viewerReject.steps.find((s) => s.kind === "document_request")?.extra).toBeUndefined();
});
