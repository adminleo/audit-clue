/** The combined `bun run detect` pipeline: format-free memos, the three folded rules, merged leads (offline). */
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lead } from "@audit-clue/contracts";
import { generateSyntheticCompany, HARDENED_PROFILES } from "../benchmark/generator.ts";
import { evaluateSynthetic } from "../benchmark/oracle.ts";
import { answerKeyV1Proven, detectPipelineProven, pipelineFamilies } from "../benchmark/investigator-v1.ts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { ingestLocalFiles } from "../ingest/index.ts";
import { writeSampleCase } from "../preview/sample.ts";
import { canonicalMemo } from "./memo.ts";
import { anomalyLeads, mergeLeads, PMI_MAX_WEIGHT, runAllDetectors } from "./run.ts";
import type { SchemeFinding } from "./scheme-first.ts";
import { runDetectorsV1OnFree } from "./v1.ts";

const dir = { empNos: new Set(["140401"]), suppliers: ["Apex Fasteners Ltd"], customers: ["Apex Mining Corp"] };

test("memos in another wording read like the v1 wording; v1-worded memos stay as they are", () => {
  const m = (memo: string, source: string, documentNumber = "") => canonicalMemo({ memo, source, documentNumber }, dir);
  expect(m("Salary 2024-10 · emp #140401", "Payroll")).toBe("Salary 2024-10 · emp #140401 employee 140401");
  expect(m("Invoice INV-100000 – Apex Fasteners Ltd", "Accounts Payable", "INV-100000")).toBe(
    "Apex Fasteners Ltd inv INV-100000",
  );
  expect(m("Invoice INV-4001 – Apex Fasteners Ltd · 50x SKU-04 @ 180.00", "Accounts Payable", "INV-4001")).toBe(
    "Apex Fasteners Ltd inv INV-4001 — Invoice INV-4001 – Apex Fasteners Ltd · 50x SKU-04 @ 180.00",
  );
  expect(m("Reversal of duplicate - Apex Fasteners Ltd / INV-100007", "Accounts Payable")).toBe(
    "Void duplicate entry - Apex Fasteners Ltd inv INV-100007",
  );
  expect(m("Payment: Apex Fasteners Ltd / INV-100000", "Cash Disbursements")).toBe(
    "AP pymt - Apex Fasteners Ltd inv INV-100000",
  );
  expect(m("Invoice INV-30000 to Apex Mining Corp (rep #140401)", "Sales")).toBe(
    "Apex Mining Corp inv INV-30000 SR 140401",
  );
  expect(m("COGS DN-10000 / INV-30000", "Inventory")).toBe(
    "Cost of goods sold relief on shipment DN-10000 for INV-30000",
  );
  expect(m("Transfer: Vesper Counsel LLC retainer", "General")).toBe("Wire payment - Vesper Counsel LLC retainer");
  for (const [memo, source] of [
    ["Payroll 2025-01 employee 140401", "Payroll"],
    ["Apex Fasteners Ltd inv INV-100000", "Accounts Payable"],
    ["AP pymt - Apex Fasteners Ltd inv INV-100000", "Cash Disbursements"],
    ["Period-end close accrual 1", "General"],
  ] as const)
    expect(m(memo, source)).toBe(memo);
});

test("on a company with other memo wording, v1 still finds the planted schemes, including the three folded rules", () => {
  const profile = HARDENED_PROFILES.find((p) => p.memoStyle === "alt")!;
  const world = generateSyntheticCompany(profile);
  try {
    const byId = new Map(runDetectorsV1OnFree(world.freeRecords).map((r) => [r.detectorId, r]));
    const culprits = (scheme: string) =>
      new Set(world.answerKey.schemes.find((s) => s.schemeId === scheme)!.culpritIds);
    const names = (id: string, scheme: string) =>
      byId.get(id as never)!.findings.some((f) => culprits(scheme).has(f.personId));
    // The ghost scheme is found on the employee record it runs through; the person comes from its documents.
    const ghost = world.answerKey.schemes.find((s) => s.schemeId === "solo_p5_ghost")!;
    const ghostFinding = byId.get("ghost_payroll")!.findings.find((f) => ghost.guiltyTxIds.includes(f.txId)) as
      | SchemeFinding
      | undefined;
    expect(ghostFinding?.subject?.kind).toBe("employee_record");
    expect(ghostFinding?.personId).toBe("");
    expect(names("revenue_cutoff_cn", "collusion_rev_cutoff")).toBe(true);
    expect(names("split_po", "hard_p6_split")).toBe(true);
    expect(names("expense_near_limit", "solo_p3_expense")).toBe(true);
    expect(names("year_end_reclass", "hard_p13_capitalise")).toBe(true);
    expect(byId.get("payroll_peer_outlier")!.available).toBe(true);
  } finally {
    world.oracle.cleanup();
  }
});

test("merged leads: one per person and pattern, every signal keeps its detector, shared entries rank first", () => {
  const lead = (id: string, person: string, pattern: Lead["pattern_id"], score: number, txs: string[]) =>
    ({
      lead_id: id,
      dataset: "practice",
      person_id: person,
      subject: null,
      pattern_id: pattern,
      hypothesis: id,
      signals: [
        { detector_id: id, pattern_id: pattern, summary: id, tx_ids: txs, zip_paths: [], weight: score, base_rate: 0 },
      ],
      suspicion_score: score,
      status: "open",
      candidate_tx: txs.map((tx_id) => ({ tx_id, reason: id, expected_value: score, names_actor: false })),
      evidence_ids: [],
      neighbours: [],
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }) as Lead;
  const merged = mergeLeads([
    lead("v0-self", "p-1", "P13", 0.5, ["GJ-2025-0000001"]),
    lead("manual_wires", "p-1", "P13", 0.6, ["GJ-2025-0000002", "GJ-2025-0000003"]),
    lead("peer_anomaly", "p-1", "PX", 0.4, ["GJ-2025-0000004"]),
    lead("split_po", "p-2", "P6", 0.5, ["GJ-2025-0000003"]),
  ]);
  expect(merged).toHaveLength(2);
  const p1 = merged.find((l) => l.person_id === "p-1")!;
  expect(p1.signals.map((s) => s.detector_id).sort()).toEqual(["manual_wires", "peer_anomaly", "v0-self"]);
  expect(p1.suspicion_score).toBeCloseTo(1 - 0.5 * 0.4 * 0.6, 3);
  expect(p1.candidate_tx[0]!.tx_id).toBe("GJ-2025-0000003");
  expect(p1.candidate_tx).toHaveLength(3);
});

test("the detect-pipeline investigator finds as many culprits as answer-key-v1 with fewer units, accusing nobody innocent", async () => {
  let units = [0, 0];
  for (const profile of HARDENED_PROFILES) {
    const found = [0, 0];
    for (const [i, inv] of [answerKeyV1Proven, detectPipelineProven].entries()) {
      const world = generateSyntheticCompany(profile);
      try {
        const r = evaluateSynthetic(
          profile,
          world.answerKey,
          await inv.run(world.freeRecords, world.oracle, 25),
          world.oracle,
        );
        expect(r.falseAccusations).toBe(0);
        expect(r.decoyAccusations).toBe(0);
        found[i] = r.culpritsFound;
        units[i]! += r.unitsUsed;
      } finally {
        world.oracle.cleanup();
      }
    }
    expect(found[1]).toBeGreaterThanOrEqual(found[0]!);
  }
  expect(units[1]).toBeLessThan(units[0]!);
}, 120_000);

test("an entry whose documents name who acted stays first, even against a higher-scored shared entry", () => {
  const make = (id: string, txs: { tx: string; ev: number; names?: boolean }[]) =>
    Lead.parse({
      lead_id: id,
      dataset: "practice",
      person_id: "",
      subject: { kind: "supplier", id: "supplier-00009", label: "Acme Bolts Ltd" },
      pattern_id: "P2",
      hypothesis: id,
      signals: [
        { detector_id: id, pattern_id: "P2", summary: id, tx_ids: txs.map((t) => t.tx), weight: 0.9, base_rate: 0.1 },
      ],
      suspicion_score: 0.9,
      candidate_tx: txs.map((t) => ({ tx_id: t.tx, reason: id, expected_value: t.ev, names_actor: !!t.names })),
    });
  const [merged] = mergeLeads([
    make("duplicate_ap_altered", [
      { tx: "GJ-2025-0000001", ev: 1 },
      { tx: "GJ-2025-0000002", ev: 1 },
    ]),
    make("duplicate_net_payment", [{ tx: "GJ-2025-0000003", ev: 0.95, names: true }]),
  ]);
  expect(merged!.candidate_tx[0]).toMatchObject({ tx_id: "GJ-2025-0000003", names_actor: true });
});

test("graph PMI only corroborates: no PMI lead of its own, and it never beats a person's primary signal", () => {
  const world = generateSyntheticCompany(HARDENED_PROFILES[0]!);
  try {
    const standalone = pipelineFamilies(world.freeRecords, "standalone").families.flat();
    const corroborate = pipelineFamilies(world.freeRecords, "corroborate").families.flat();
    expect(corroborate.some((l) => l.leadId.startsWith("pmi-"))).toBe(false);
    const primary = new Set(corroborate.filter((l) => l.patternId !== "PX").map((l) => l.personId));
    expect(standalone.filter((l) => l.leadId.startsWith("pmi-")).every((l) => l.score >= 0.5)).toBe(true);
    // Corroborating weight stays under the cap, so it can lift a lead but never carry one alone.
    const off = new Map(
      pipelineFamilies(world.freeRecords, "off")
        .families.flat()
        .map((l) => [l.leadId, l.score]),
    );
    for (const l of corroborate) {
      const before = off.get(l.leadId) ?? 0;
      expect(l.score).toBeLessThanOrEqual(1 - (1 - before) * (1 - PMI_MAX_WEIGHT) + 1e-9);
      if (l.score > before + 1e-9) expect(primary.has(l.personId)).toBe(true);
    }
  } finally {
    world.oracle.cleanup();
  }
});

test("policySql fixture mode executes gated read-only ClickHouse queries and skips noisy proposals cleanly", async () => {
  const root = mkdtempSync(join(tmpdir(), "detect-polsql-"));
  const cfg = loadConfig("practice", {}, root);
  writeSampleCase(cfg.dataDir);
  const db = await openDb(cfg);
  try {
    await ingestLocalFiles(cfg, db);
    const leads = await runAllDetectors("practice", db, join(cfg.dataDir, "records"), {
      v0: false,
      v1: false,
      anomaly: false,
      graphPmi: false,
      policySql: "fixture",
    });
    // Every accepted policy_sql lead must carry valid contract fields and detector_id "policy_sql".
    for (const l of leads) {
      expect(l.signals[0]?.detector_id).toBe("policy_sql");
      expect(l.person_id).toMatch(/^p-\d{5}$/);
      expect(l.candidate_tx.length).toBeGreaterThan(0);
    }
  } finally {
    db.close();
  }
});

test("peer_anomaly leads enforce BH-FDR q <= 0.15 so high-q statistical noise never wastes PBC units", () => {
  const world = generateSyntheticCompany(HARDENED_PROFILES[0]!);
  try {
    for (const l of anomalyLeads("practice", world.freeRecords)) {
      const q = Number(l.hypothesis.match(/q=([0-9.]+)/)?.[1] ?? "1");
      expect(q).toBeLessThanOrEqual(0.15);
    }
    const pipeAnom = pipelineFamilies(world.freeRecords)
      .families.flat()
      .filter((l) => l.leadId.startsWith("anom-"));
    for (const l of pipeAnom) {
      const q = Number(l.reason.match(/q=([0-9.]+)/)?.[1] ?? "1");
      expect(q).toBeLessThanOrEqual(0.15);
    }
  } finally {
    world.oracle.cleanup();
  }
});
