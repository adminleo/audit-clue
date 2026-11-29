import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lead } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import type { Model } from "../llm/model.ts";
import {
  draftEntries,
  plainReasoning,
  prepareDrafts,
  reasoningFacts,
  withRequired,
  wordReasoning,
  type PreparedCase,
} from "./prepare.ts";

const lead = Lead.parse({
  lead_id: "v1-x-p-7",
  dataset: "final",
  person_id: "p-7",
  pattern_id: "P3",
  hypothesis: "Expense claims cluster just below the 500 second-approval limit.",
  signals: [
    {
      detector_id: "expense_near_limit",
      pattern_id: "P3",
      summary: "78 of 128 claims between 450 and 500.",
      tx_ids: ["GJ-2025-0000002", "GJ-2025-0000003"],
      zip_paths: ["company/policy-exp.pdf"],
      weight: 0.9,
      base_rate: 0.1,
    },
  ],
  suspicion_score: 0.97,
  candidate_tx: [{ tx_id: "GJ-2025-0000004", reason: "claim", expected_value: 0.5 }],
});
const c: PreparedCase = { lead_id: "v1-x-p-7", pattern: "P3", who: "p-7", first: "GJ-2025-0000001" };
const records = ["company/policy-exp.pdf", "company/staff-directory.csv"];
const facts = reasoningFacts(c, lead, records);
const scripted =
  (sentences: { text: string; fact_ids: string[] }[]): Model =>
  async () => ({ parts: [{ text: JSON.stringify({ sentences }) }], inputTokens: 0, outputTokens: 0 });

test("plain reasoning: the lead's findings, the records files and the open request, 50–4000 characters", () => {
  const text = plainReasoning(facts);
  expect(text).toContain("78 of 128 claims");
  expect(text).toContain("company/policy-exp.pdf, company/staff-directory.csv");
  expect(text).toContain("GJ-2025-0000001");
  expect(text.length).toBeGreaterThanOrEqual(50);
  expect(plainReasoning([{ id: "f1", text: "x".repeat(5000) }]).length).toBe(4000);
});

test("model wording: sentences with an invented number, a judging word or no fact are dropped", async () => {
  const text = await wordReasoning(
    scripted([
      { text: "Most of the claims, 78 of 128, sit between 450 and 500.", fact_ids: ["f2"] },
      { text: "She claimed 9,999 in total.", fact_ids: ["f2"] },
      { text: "This is clearly fraud.", fact_ids: ["f1"] },
      { text: "Unsourced sentence about the limit.", fact_ids: [] },
    ]),
    "m",
    facts,
  );
  expect(text).toContain("78 of 128");
  expect(text).not.toContain("9,999");
  expect(text).not.toContain("fraud");
  expect(text).not.toContain("Unsourced");
  // The model left out the files and the planned entry: both are appended as facts.
  expect(text).toContain("company/staff-directory.csv");
  expect(text).toContain("GJ-2025-0000001");
});

test("required parts are not appended twice when the wording already has them", () => {
  const worded =
    "Claims sit under the limit per company/policy-exp.pdf and company/staff-directory.csv; entry GJ-2025-0000001 is still needed.";
  expect(withRequired(worded, facts)).toBe(worded);
});

test("entries: the planned entry first, then candidates and signals, no duplicates", () => {
  expect(draftEntries(c, lead)).toEqual(["GJ-2025-0000001", "GJ-2025-0000004", "GJ-2025-0000002", "GJ-2025-0000003"]);
});

test("drafts: staff name and number for a person, none for a subject, no documents, the planned request in needs", async () => {
  const root = mkdtempSync(join(tmpdir(), "prepare-"));
  const cfg = loadConfig("final", {}, root);
  mkdirSync(cfg.stateDir, { recursive: true });
  const subjectLead = { ...lead, lead_id: "v1-ghost-p-9", person_id: "", pattern_id: "P5" };
  const stockLead = {
    ...lead,
    lead_id: "v1-stock-site-05",
    person_id: "",
    pattern_id: "P10",
    signals: [{ ...lead.signals[0]!, zip_paths: [] }],
  };
  writeFileSync(join(cfg.stateDir, "leads.json"), JSON.stringify([lead, subjectLead, stockLead]));
  const { drafts, worded, missingLeads } = await prepareDrafts(
    cfg,
    [
      c,
      { lead_id: "v1-ghost-p-9", pattern: "P5", who: "employee_record:p-9", first: "GJ-2025-0000009" },
      { lead_id: "v1-stock-site-05", pattern: "P10", who: "account:stock:site-05", first: "GJ-2025-0000010" },
      { ...c, lead_id: "gone" },
    ],
    {
      llm: null,
      staff: new Map([["p-7", { name: "Ada Fenwick", employee_no: "100200" }]]),
      records: new Set([...records, "access_rights/all.csv", "company/policy-proc.pdf"]),
    },
  );
  expect(worded).toBe(0);
  expect(missingLeads).toEqual(["gone"]);
  expect(drafts.map((d) => [d.person_id, d.name, d.employee_id, d.document_ids.length])).toEqual([
    ["p-7", "Ada Fenwick", "100200", 0],
    ["", "", "", 0],
    ["", "", "", 0],
  ]);
  expect(drafts[0]!.needs.map((n) => n.tx_id)).toEqual(["GJ-2025-0000001"]);
  expect(drafts[0]!.zip_paths).toEqual(["company/policy-exp.pdf", "company/staff-directory.csv"]);
  // The subject lead carries the same signal: its file first, then the P5 master file.
  expect(drafts[1]!.zip_paths).toEqual(["company/policy-exp.pdf", "company/staff-directory.csv"]);
  // P10 stock-count leads cite access rights, staff directory and procurement policy.
  expect(drafts[2]!.zip_paths).toEqual([
    "access_rights/all.csv",
    "company/staff-directory.csv",
    "company/policy-proc.pdf",
  ]);
  expect(drafts.every((d) => d.status === "draft" && d.reasoning.length >= 50)).toBe(true);
});

test("--team-of shares the drafts with that person's team (fake ClickHouse), refused outside a team", async () => {
  const { fakeCloud } = await import("../teams/fake-cloud.ts");
  const { createTeam } = await import("../teams/teams.ts");
  const { listTeamDrafts } = await import("../teams/drafts.ts");
  const { shareWithTeam } = await import("./prepare.ts");
  const fake = fakeCloud();
  const made = await createTeam(fake.cloud, { email: "leo@team.test", name: "Leo" }, "Audit team");
  const teamId = "team" in made ? made.team.team_id : "";
  const root = mkdtempSync(join(tmpdir(), "prepare-team-"));
  const cfg = loadConfig("final", {}, root);
  mkdirSync(cfg.stateDir, { recursive: true });
  writeFileSync(join(cfg.stateDir, "leads.json"), JSON.stringify([lead]));
  const { drafts } = await prepareDrafts(cfg, [c], {
    llm: null,
    staff: new Map([["p-7", { name: "Ada Fenwick", employee_no: "100200" }]]),
    records: new Set(records),
  });
  expect(await shareWithTeam(fake.cloud, "leo@team.test", drafts, "local")).toEqual({ team: "Audit team", count: 1 });
  const onProd = await listTeamDrafts(fake.connect(), teamId, "final");
  expect(onProd.map((t) => [t.draft.name, t.draft.needs[0]!.tx_id, t.accuse_status])).toEqual([
    ["Ada Fenwick", "GJ-2025-0000001", "open"],
  ]);
  expect(await shareWithTeam(fake.cloud, "stranger@x.test", drafts, "local").catch((e: Error) => e.message)).toContain(
    "is in no team",
  );
});
