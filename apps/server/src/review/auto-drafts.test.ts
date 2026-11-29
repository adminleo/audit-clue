import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lead } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import type { Db } from "../db.ts";
import type { PbcClient } from "../pbc/client.ts";
import { Store } from "../store.ts";
import { autoCases, ensureAutoDrafts, plannedEntry } from "./auto-drafts.ts";
import { draftIdFor } from "./prepare.ts";

const lead = (id: string, person: string, score: number, tx: string[], signal: string[] = []) =>
  Lead.parse({
    lead_id: id,
    dataset: "final",
    person_id: person,
    pattern_id: "P3",
    hypothesis: `Expense claims of ${person} cluster just below the 500 limit.`,
    signals: [
      {
        detector_id: "expense_near_limit",
        pattern_id: "P3",
        summary: "13 of 22 claims just under the limit.",
        tx_ids: signal,
        zip_paths: ["company/policy-exp.pdf"],
        weight: 0.9,
        base_rate: 0.1,
      },
    ],
    suspicion_score: score,
    candidate_tx: tx.map((t) => ({ tx_id: t, reason: "claim", expected_value: 0.5 })),
  });
const none = { draftIds: new Set<string>(), leadIds: new Set<string>(), people: new Set<string>() };
const leads = [
  lead("weak-p-1", "p-1", 0.4, ["GJ-2025-0000009"]),
  lead("strong-p-1", "p-1", 0.9, ["GJ-2025-0000001", "GJ-2025-0000002"], ["GJ-2025-0000003"]),
  lead("p-2", "p-2", 0.8, ["GJ-2025-0000004"]),
  lead("subject", "", 1, ["GJ-2025-0000005"]),
];

test("one case per person in list order, from their strongest lead; people without a lead are skipped", () => {
  const cases = autoCases("final", ["p-2", "p-1", "p-9", "p-2"], leads, new Set(), none);
  expect(cases.map((c) => [c.who, c.lead_id, c.first])).toEqual([
    ["p-2", "p-2", "GJ-2025-0000004"],
    ["p-1", "strong-p-1", "GJ-2025-0000001"],
  ]);
});

test("the planned entry prefers one already requested, so its documents are picked up at once", () => {
  expect(plannedEntry(leads[1]!, new Set(["GJ-2025-0000003"]))).toBe("GJ-2025-0000003");
  expect(plannedEntry(leads[1]!, new Set(["GJ-2025-0000002", "GJ-2025-0000003"]))).toBe("GJ-2025-0000002");
  expect(plannedEntry(leads[1]!, new Set())).toBe("GJ-2025-0000001");
});

test("a person, lead or draft ID already drafted (here or by the team) is skipped", () => {
  const people = ["p-1", "p-2"];
  expect(autoCases("final", people, leads, new Set(), { ...none, people: new Set(["p-1"]) }).map((c) => c.who)).toEqual(
    ["p-2"],
  );
  expect(
    autoCases("final", people, leads, new Set(), { ...none, leadIds: new Set(["p-2"]) }).map((c) => c.who),
  ).toEqual(["p-1"]);
  const id = draftIdFor("final", "strong-p-1");
  expect(autoCases("final", people, leads, new Set(), { ...none, draftIds: new Set([id]) }).map((c) => c.who)).toEqual([
    "p-2",
  ]);
});

test("drafts are written once, as plain facts, with no documents and the planned entry in needs", async () => {
  const root = mkdtempSync(join(tmpdir(), "auto-drafts-"));
  const cfg = loadConfig("final", {}, root);
  mkdirSync(cfg.stateDir, { recursive: true });
  writeFileSync(join(cfg.stateDir, "leads.json"), JSON.stringify(leads));
  const db = {
    rows: async () => [{ person_id: "p-1", name: "Ada Fenwick", employee_no: "100200" }],
  } as unknown as Db;
  const pbc = { requestedIds: () => new Set(["GJ-2025-0000002"]), cachedIds: () => [] } as unknown as PbcClient;
  const store = new Store(cfg);
  const ctx = { cfg, db, pbc, store };
  const [a, b] = await Promise.all([
    ensureAutoDrafts(ctx, ["p-1", "p-2"], [], null),
    ensureAutoDrafts(ctx, ["p-1"], [], null),
  ]);
  expect(a.map((d) => d.person_id)).toEqual(["p-1", "p-2"]);
  expect(b).toEqual([]);
  const stored = store.drafts();
  expect(stored).toHaveLength(2);
  const ada = stored.find((d) => d.person_id === "p-1")!;
  expect(ada).toMatchObject({ name: "Ada Fenwick", employee_id: "100200", document_ids: [], status: "draft" });
  expect(ada.needs.map((n) => n.tx_id)).toEqual(["GJ-2025-0000002"]);
  expect(ada.reasoning.length).toBeGreaterThanOrEqual(50);
  // Loading again adds nothing: every person on the list has a draft now.
  expect(await ensureAutoDrafts(ctx, ["p-1", "p-2"], stored, null)).toEqual([]);
  expect(store.drafts()).toHaveLength(2);
});
