import { expect, test } from "bun:test";
import type { AccusationDraft } from "@audit-clue/contracts";
import { listTeamDrafts, pushTeamDrafts, recordTeamDraft } from "./drafts.ts";
import { fakeCloud, labels } from "./fake-cloud.ts";
import { TABLE } from "./schema.ts";

const draft = (id: string, over: Partial<AccusationDraft> = {}): AccusationDraft => ({
  draft_id: id,
  dataset: "final",
  lead_id: `lead-${id}`,
  name: "Ada Fenwick",
  employee_id: "100200",
  person_id: "p-1",
  transaction_ids: ["GJ-2025-0000001"],
  document_ids: [],
  needs: [{ tx_id: "GJ-2025-0000001", reason: "claims under the limit" }],
  zip_paths: ["company/policy-exp.pdf"],
  evidence_ids: [],
  neighbours_cleared: [],
  reasoning: "x".repeat(80),
  status: "draft",
  approval: null,
  response: null,
  created_at: "2026-11-29T10:00:00.000Z",
  ...over,
});
const laptop = { email: "leo@team.test", env: "local" };
const prod = { email: "auditor@team.test", env: "production" };

test("a laptop writes the team's drafts, production reads the same drafts with another client", async () => {
  const fake = fakeCloud();
  expect(await pushTeamDrafts(fake.cloud, "t-1", [draft("a"), draft("b", { person_id: "" })], laptop)).toBe(2);
  const onProd = await listTeamDrafts(fake.connect(), "t-1", "final");
  expect(onProd.map((d) => [d.draft.draft_id, d.accuse_status, d.verdict, d.env])).toEqual([
    ["a", "open", null, "local"],
    ["b", "open", null, "local"],
  ]);
  expect(onProd[0]!.draft.needs).toEqual([{ tx_id: "GJ-2025-0000001", reason: "claims under the limit" }]);
  // Other teams and datasets see nothing.
  expect(await listTeamDrafts(fake.connect(), "t-2", "final")).toEqual([]);
  expect(await listTeamDrafts(fake.connect(), "t-1", "practice")).toEqual([]);
});

test("production writes back the verdict and the accusation; preparing again never reopens it", async () => {
  const fake = fakeCloud();
  await pushTeamDrafts(fake.cloud, "t-1", [draft("a")], laptop);
  const server = fake.connect();
  await recordTeamDraft(server, "t-1", "final", "a", { verdict: "proven" }, prod);
  const sent = await recordTeamDraft(
    server,
    "t-1",
    "final",
    "a",
    { accuse_status: "sent", accusation_id: "acc-7" },
    prod,
  );
  expect(sent).toMatchObject({ verdict: "proven", accuse_status: "sent", accusation_id: "acc-7" });
  // The laptop prepares again (new wording): the text changes, the accusation stays sent.
  await pushTeamDrafts(fake.cloud, "t-1", [draft("a", { reasoning: "y".repeat(90) })], laptop);
  const [now] = await listTeamDrafts(server, "t-1", "final");
  expect(now).toMatchObject({ accuse_status: "sent", accusation_id: "acc-7", verdict: "proven" });
  expect(now!.draft.reasoning).toBe("y".repeat(90));
  expect(await recordTeamDraft(server, "t-1", "final", "missing", { verdict: "strong" }, prod)).toBeNull();
});

test("rows hold IDs and text only; every value is bound, never in the SQL", async () => {
  const fake = fakeCloud();
  await pushTeamDrafts(fake.cloud, "t-1", [draft("a", { document_ids: ["doc-1"] })], laptop);
  await listTeamDrafts(fake.cloud, "t-1", "final");
  const [stored] = fake.tables[TABLE.drafts]!;
  expect(Object.keys(stored!).sort()).toEqual(
    [
      "accuse_status",
      "accusation_id",
      "dataset",
      "draft",
      "draft_id",
      "env",
      "team_id",
      "updated_at",
      "updated_by",
      "verdict",
      "version",
    ].sort(),
  );
  expect(JSON.parse(String(stored!.draft)).document_ids).toEqual(["doc-1"]);
  expect(labels(fake.calls)).toContain(`INSERT ${TABLE.drafts}`);
  for (const c of fake.calls.filter((c) => c.sql.startsWith("SELECT"))) {
    expect(c.sql).not.toContain("t-1");
    expect(c.params.team_id).toBe("t-1");
  }
});

test("a ClickHouse failure reaches the caller as 502 with ClickHouse's reason", async () => {
  const fake = fakeCloud({
    fail: (c) => (c.sql.includes("team_drafts") && c.sql.startsWith("SELECT") ? "Code: 60. table gone" : null),
  });
  const err: unknown = await listTeamDrafts(fake.cloud, "t-1", "final").catch((e: unknown) => e);
  expect(err).toMatchObject({ status: 502 });
  expect(String((err as Error).message)).toContain("table gone");
});
