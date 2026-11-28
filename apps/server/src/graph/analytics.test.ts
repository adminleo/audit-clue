import { expect, test } from "bun:test";
import type { GraphEdge, GraphNode } from "@audit-clue/contracts";
import {
  computePairPMI,
  normalizeAccount,
  normalizeAddress,
  normalizeName,
  personalizedPageRank,
  type WorkflowPair,
} from "./analytics.ts";

test("entity normalizers canonicalize addresses, names, and accounts while retaining original raw strings", () => {
  const a1 = normalizeAddress("2613 Station St., Brightwater");
  const a2 = normalizeAddress("2613 Station Street; Brightwater");
  expect(a1.normalized).toBe(a2.normalized);
  expect(a1.raw).toBe("2613 Station St., Brightwater");
  expect(a2.raw).toBe("2613 Station Street; Brightwater");

  const n1 = normalizeName("Nora S. Keston");
  const n2 = normalizeName("nora keston");
  expect(n1.normalized).toBe(n2.normalized);
  expect(n1.raw).toBe("Nora S. Keston");

  const acc1 = normalizeAccount("ACCT 6064-1981-5288");
  const acc2 = normalizeAccount("acct-606419815288");
  expect(acc1.normalized).toBe("ACCT-606419815288");
  expect(acc1.normalized).toBe(acc2.normalized);
  expect(acc1.raw).toBe("ACCT 6064-1981-5288");
});

test("bipartite PMI ranks colluding high-risk pairs above routine workflow pairs", () => {
  const pairs: WorkflowPair[] = [];
  // Routine background: 4 preparers paired evenly across 4 approvers (normal workflow).
  for (let i = 0; i < 40; i++) {
    pairs.push({
      leftId: `p-0000${(i % 4) + 1}`,
      rightId: `p-0001${(Math.floor(i / 4) % 4) + 1}`,
      highRisk: false,
      txId: `GJ-2025-0000${String(i).padStart(3, "0")}`,
    });
  }
  // Colluding pair (p-00099, p-00098) rarely in normal workflow, dominates high-risk overrides!
  for (let k = 0; k < 6; k++) {
    pairs.push({
      leftId: "p-00099",
      rightId: "p-00098",
      highRisk: true,
      txId: `GJ-2025-009000${k}`,
    });
  }
  // Routine pair appearing twice in high-risk slice.
  pairs.push(
    { leftId: "p-00001", rightId: "p-00011", highRisk: true, txId: "GJ-2025-0080001" },
    { leftId: "p-00001", rightId: "p-00011", highRisk: true, txId: "GJ-2025-0080002" },
  );

  const ranked = computePairPMI(pairs, "preparer_approver", { minHighRiskCount: 2 });
  expect(ranked[0]?.leftId).toBe("p-00099");
  expect(ranked[0]?.rightId).toBe("p-00098");
  expect(ranked[0]!.pmi).toBeGreaterThan(ranked[1]!.pmi);
  expect(ranked[0]!.lift).toBeGreaterThan(10);
});

test("hub-suppressed Personalized PageRank suppresses busy hubs and attaches 2- or 3-hop paths to referrals", () => {
  const nodes: GraphNode[] = [
    { id: "p-00001", type: "person", label: "Seed Suspect" },
    { id: "p-00002", type: "person", label: "Accomplice Two-Hop" },
    { id: "p-00003", type: "person", label: "Accomplice Three-Hop" },
    { id: "p-00099", type: "person", label: "Busy AP Hub" },
    { id: "p-00050", type: "person", label: "Innocent Via Hub" },
    { id: "supplier-00001", type: "supplier", label: "Shell Parts LLC" },
    { id: "addr-1", type: "address", label: "412 Harbor St., Redport" },
    { id: "addr-2", type: "address", label: "412 Harbor Street; Redport" },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `supplier-001${String(i).padStart(2, "0")}`,
      type: "supplier" as const,
      label: `Routine Vendor ${i}`,
    })),
  ];

  const edges: GraphEdge[] = [
    // Seed -> Shell Parts -> Accomplice Two-Hop (2 hops via document evidence)
    {
      source: "p-00001",
      target: "supplier-00001",
      relation: "accepted",
      evidence_id: "ev-1",
      tx_id: "GJ-2025-0000001",
      origin: "document",
      stance: "supports",
      quote: "accepted by p-00001",
    },
    {
      source: "p-00002",
      target: "supplier-00001",
      relation: "onboarded",
      evidence_id: "ev-2",
      tx_id: "GJ-2025-0000001",
      origin: "document",
      stance: "supports",
      quote: "onboarded by p-00002",
    },
    // Shell Parts -> addr-1 == addr-2 -> Accomplice Three-Hop (3 hops via normalized shared address!)
    {
      source: "supplier-00001",
      target: "addr-1",
      relation: "registered_at",
      evidence_id: "ev-3",
      tx_id: "GJ-2025-0000001",
      origin: "document",
      stance: "supports",
      quote: "412 Harbor St., Redport",
    },
    {
      source: "p-00003",
      target: "addr-2",
      relation: "registered_at",
      evidence_id: "ev-4",
      tx_id: "GJ-2025-0000002",
      origin: "document",
      quote: "412 Harbor Street; Redport",
    },
    // Busy AP Hub connects Seed and Innocent Via Hub AND 12 routine vendors → must be suppressed!
    { source: "p-00099", target: "p-00001", relation: "wrote_to", evidence_id: "ev-5", tx_id: null, origin: "ledger" },
    { source: "p-00099", target: "p-00050", relation: "wrote_to", evidence_id: "ev-6", tx_id: null, origin: "ledger" },
    ...Array.from({ length: 12 }, (_, i) => ({
      source: "p-00099",
      target: `supplier-001${String(i).padStart(2, "0")}`,
      relation: "keyed",
      evidence_id: null,
      tx_id: null,
      origin: "ledger" as const,
    })),
  ];

  const report = personalizedPageRank(nodes, edges, ["p-00001"], { hubDegreeThreshold: 8 });
  expect(report.suppressedHubs).toContain("p-00099");

  // Innocent person connected ONLY through the suppressed hub is NOT referred!
  expect(report.referrals.some((r) => r.personId === "p-00050")).toBe(false);

  // Two-hop and three-hop accomplices ARE referred with exact explanatory paths attached.
  const ref2 = report.referrals.find((r) => r.personId === "p-00002")!;
  const ref3 = report.referrals.find((r) => r.personId === "p-00003")!;
  expect(ref2).toBeTruthy();
  expect(ref2.hops).toBe(2);
  expect(ref2.pathEdges).toHaveLength(2);
  expect(ref3).toBeTruthy();
  expect(ref3.hops).toBe(3);
  expect(ref3.pathEdges).toHaveLength(3);
});
