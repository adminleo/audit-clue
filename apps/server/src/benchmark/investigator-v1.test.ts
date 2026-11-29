/** Regression guard for answer-key-v1 on the seeded synthetic companies (no network, no live units). */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lead } from "@audit-clue/contracts";
import { altMemo, DEFAULT_PROFILES, generateSyntheticCompany, HARDENED_PROFILES } from "./generator.ts";
import { answerKeyV1Proven, makeInvestigator, planFinalRound, planRequests } from "./investigator-v1.ts";
import { evaluateSynthetic } from "./oracle.ts";
import type { BenchmarkOracle } from "./types.ts";

test("answer-key-v1 with the proof gate: most culprits, no innocent and no look-alike accused", async () => {
  for (const profile of DEFAULT_PROFILES) {
    const world = generateSyntheticCompany(profile);
    try {
      const res = await answerKeyV1Proven.run(world.freeRecords, world.oracle, 25);
      const r = evaluateSynthetic(profile, world.answerKey, res, world.oracle);
      expect(r.unitsUsed).toBeLessThanOrEqual(25);
      expect(r.falseAccusations).toBe(0);
      expect(r.decoyAccusations).toBe(0);
      expect(r.culpritsFound).toBeGreaterThanOrEqual(7);
      expect(r.soloCulpritsFound).toBe(r.soloCulpritsTotal);
      expect(r.entryPrecision).toBeGreaterThanOrEqual(0.9);
    } finally {
      world.oracle.cleanup();
    }
  }
}, 60_000);

test("the planner takes one entry per lead from each family before any second entry", () => {
  const lead = (id: string, score: number, txs: string[]) => ({
    leadId: id,
    personId: "p-1",
    patternId: "P3" as const,
    score,
    reason: id,
    candidateTxIds: txs,
  });
  const plan = planRequests([[lead("a", 0.9, ["A1", "A2"]), lead("b", 0.5, ["B1"])], [lead("c", 0.7, ["C1", "C2"])]]);
  expect(plan.map((p) => p.txId)).toEqual(["A1", "C1", "B1"]);
});

test("hardened companies (reworded memos, split purchases, window dressing, framework call-offs): still no wrong accusation", async () => {
  for (const profile of HARDENED_PROFILES) {
    const world = generateSyntheticCompany(profile);
    try {
      const res = await answerKeyV1Proven.run(world.freeRecords, world.oracle, 25);
      const r = evaluateSynthetic(profile, world.answerKey, res, world.oracle);
      expect(r.totalCulprits).toBe(11);
      expect(r.falseAccusations).toBe(0);
      expect(r.decoyAccusations).toBe(0);
      expect(r.culpritsFound).toBeGreaterThanOrEqual(9);
      expect(
        r.missedCulpritIds.some((p) =>
          world.answerKey.schemes.find((s) => s.schemeId === "hard_p6_split")!.culpritIds.includes(p),
        ),
      ).toBe(false);
      expect(
        r.missedCulpritIds.some((p) =>
          world.answerKey.schemes.find((s) => s.schemeId === "hard_p13_capitalise")!.culpritIds.includes(p),
        ),
      ).toBe(false);
    } finally {
      world.oracle.cleanup();
    }
  }
}, 60_000);

test("alt memo wording changes every Practice-shaped memo but keeps the numbers", () => {
  expect(altMemo("Acme Bolts Ltd inv INV-123", "Accounts Payable")).toBe("Invoice INV-123 – Acme Bolts Ltd");
  expect(altMemo("AP pymt - Acme Bolts Ltd inv INV-123", "Cash Disbursements")).toBe(
    "Payment: Acme Bolts Ltd / INV-123",
  );
  expect(altMemo("Expense claim EC-12 employee 100501", "Expense Claims")).toBe("Claim EC-12 · emp #100501");
  expect(altMemo("Wire payment - Quiet Counsel per agreement", "General")).toBe(
    "Transfer: Quiet Counsel per agreement",
  );
});

test("refuting one lead for (personId, patternId) settles only that lead_id and still probes separate leads for the same person/pattern", async () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[0]!);
  const root = mkdtempSync(join(tmpdir(), "inv-lead-settle-"));
  try {
    const culprit = world.freeRecords.staff[4]!;
    const execAppr = world.freeRecords.staff[0]!;
    const txClean1 = "GJ-2025-0099901";
    const txClean2 = "GJ-2025-0099902";
    const txFraud1 = "GJ-2025-0099903";
    const free = structuredClone(world.freeRecords);
    for (const tx of [txClean1, txClean2, txFraud1]) {
      free.ledger.push(
        {
          entryNumber: tx,
          line: 1,
          lineId: `${tx}-1`,
          parentLineId: `${tx}-1`,
          postingDate: "2025-12-28",
          source: "General",
          documentNumber: `JV-${tx.slice(-4)}`,
          memo: "Year-end entry",
          account: "2400 Deferred revenue",
          debit: 30_000,
          credit: 0,
          preparer: culprit.name,
          approver: execAppr.name,
          preparerId: culprit.personId,
          approverId: execAppr.personId,
        },
        {
          entryNumber: tx,
          line: 2,
          lineId: `${tx}-2`,
          parentLineId: `${tx}-1`,
          postingDate: "2025-12-28",
          source: "General",
          documentNumber: `JV-${tx.slice(-4)}`,
          memo: "Year-end entry",
          account: "4000 Subscription revenue",
          debit: 0,
          credit: 30_000,
          preparer: culprit.name,
          approver: execAppr.name,
          preparerId: culprit.personId,
          approverId: execAppr.personId,
        },
      );
    }

    // Clean/refuted bundle on txClean1 (active advance_billing contract covering release_hold -> 0 supports, 1 refutes).
    const cleanChPath = join(root, "entry_change_history-clean.csv");
    writeFileSync(
      cleanChPath,
      [
        "Record,Change history about a ledger entry",
        'Source,"Example Corp"',
        `Journal entry,${txClean1}`,
        `Records,"${txClean1}, customer-000101"`,
        "",
        "Changed at,Changed by,Record,Record type,Field,Old value,New value",
        `2025-12-28 11:00,${culprit.name} (${culprit.personId}),${txClean1},sales,release_hold,held,released`,
      ].join("\n"),
    );
    const cleanContractPath = join(root, "contract_file-customer-000101.html");
    writeFileSync(
      cleanContractPath,
      `<!doctype html><html><head><title>Customer contract file customer-000101</title></head><body>
        <table><tr><th>Party ID</th><td>customer-000101</td></tr></table>
        <table><thead><tr><th>Reference</th><th>Contract type</th><th>Signed on</th><th>Term start</th><th>Term end</th><th>Contract value</th></tr></thead>
        <tbody><tr><td>CT-101</td><td>advance_billing</td><td>2025-01-01</td><td>2025-01-01</td><td>2026-12-31</td><td>200,000.00</td></tr></tbody></table>
      </body></html>`,
    );

    // Fraud concealment bundle on txFraud1 (forged executive approval recorded by culprit).
    const fraudJvPath = join(root, "journal_voucher-fraud.html");
    writeFileSync(
      fraudJvPath,
      `<!doctype html><html><head><title>Journal voucher JV-9903</title></head><body>
        <table>
          <tr><th>Prepared by</th><td>${culprit.name} (${culprit.personId})</td></tr>
          <tr><th>Approved by</th><td>${execAppr.name} (${execAppr.personId})</td></tr>
          <tr><th>Approval recorded by</th><td>${culprit.name} (${culprit.personId})</td></tr>
        </table></body></html>`,
    );

    let units = 0;
    const requested = new Set<string>();
    const fakeOracle: BenchmarkOracle = {
      documentRoot: root,
      request(txId) {
        const cached = requested.has(txId);
        requested.add(txId);
        const unitCharged = !cached;
        if (unitCharged) units += 1;
        if (txId === txClean1) {
          return {
            txId,
            cached,
            unitCharged,
            docs: [
              {
                source: "pbc",
                document_id: "D-CLEAN-CH",
                zip_path: null,
                filename: "entry_change_history-clean.csv",
                content_type: "text/csv",
                local_path: cleanChPath,
                tx_ids: [txClean1],
                lead_id: "lead-p8-clean",
              },
              {
                source: "pbc",
                document_id: "D-CLEAN-CT",
                zip_path: null,
                filename: "contract_file-customer-000101.html",
                content_type: "text/html",
                local_path: cleanContractPath,
                tx_ids: [txClean1],
                lead_id: "lead-p8-clean",
              },
            ],
          };
        }
        if (txId === txFraud1) {
          return {
            txId,
            cached,
            unitCharged,
            docs: [
              {
                source: "pbc",
                document_id: "D-FRAUD-JV",
                zip_path: null,
                filename: "journal_voucher-fraud.html",
                content_type: "text/html",
                local_path: fraudJvPath,
                tx_ids: [txFraud1],
                lead_id: "lead-p8-fraud",
              },
            ],
          };
        }
        return { txId, cached, unitCharged, docs: [] };
      },
      unitsUsed: () => units,
      requestedTxIds: () => [...requested],
      history: () => [],
    };

    const mkLead = (leadId: string, detectorId: string, score: number, txs: string[]) =>
      Lead.parse({
        lead_id: leadId,
        dataset: "practice",
        person_id: culprit.personId,
        pattern_id: "P8",
        hypothesis: `${detectorId} on ${culprit.personId}`,
        signals: [
          {
            detector_id: detectorId,
            pattern_id: "P8",
            summary: detectorId,
            tx_ids: txs,
            zip_paths: [],
            weight: score,
            base_rate: 0.05,
          },
        ],
        suspicion_score: score,
        candidate_tx: txs.map((tx_id) => ({ tx_id, reason: detectorId, expected_value: score })),
      });

    // Higher-scored Lead A (revenue_cutoff_cn, P8) is refuted on txClean1; lower-scored Lead B (deferred_revenue_release, SAME person + SAME P8!) MUST still be probed!
    const leads = [
      mkLead("lead-p8-clean", "revenue_cutoff_cn", 0.95, [txClean1, txClean2]),
      mkLead("lead-p8-fraud", "deferred_revenue_release", 0.85, [txFraud1]),
    ];
    const inv = makeInvestigator("proven", { leads });
    const res = await inv.run(free, fakeOracle, 10);

    // Lead A's 2nd candidate (txClean2) was skipped once Lead A was refuted, while Lead B (txFraud1) WAS probed and accused culprit!
    expect(res.proposedTxIds).toEqual([txClean1, txFraud1]);
    expect(res.accusations.map((a) => a.personId)).toEqual([culprit.personId]);
  } finally {
    world.oracle.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Final order: first round takes at most 2 leads per scheme, each person once, then every other entry", () => {
  const lead = (leadId: string, personId: string, patternId: string, score: number, tx: string[]) =>
    ({ leadId, personId, patternId, score, reason: "", candidateTxIds: tx }) as Parameters<
      typeof planFinalRound
    >[0][number][number];
  const families = [
    [
      lead("a1", "p1", "P2", 0.9, ["t1", "t2"]),
      lead("a2", "p2", "P2", 0.8, ["t3"]),
      lead("a3", "p3", "P2", 0.7, ["t4"]),
    ],
    [lead("b1", "p1", "P6", 0.95, ["t5"]), lead("b2", "", "P6", 0.4, ["t6"])],
  ];
  const { plan, firstRound } = planFinalRound(families);
  const first = plan.slice(0, firstRound).map((p) => p.lead.leadId);
  expect(first).toEqual(["a1", "a2", "b2"]);
  expect(new Set(plan.map((p) => p.txId))).toEqual(new Set(["t1", "t2", "t3", "t4", "t5", "t6"]));
  expect(plan.length).toBe(6);
});
