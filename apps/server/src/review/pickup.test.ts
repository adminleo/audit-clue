import { expect, test } from "bun:test";
import { type AccusationDraft, EvidenceItem } from "@audit-clue/contracts";
import { listTeamDrafts, pushTeamDrafts, recordTeamDraft } from "../teams/drafts.ts";
import { fakeCloud } from "../teams/fake-cloud.ts";
import { namedPerson, plannedDocuments } from "./pickup.ts";

const draft = (over: Partial<AccusationDraft> = {}): AccusationDraft => ({
  draft_id: "prep-1",
  dataset: "final",
  lead_id: "lead-1",
  name: "",
  employee_id: "",
  person_id: "",
  transaction_ids: ["GJ-2025-0000001", "GJ-2025-0000002"],
  document_ids: [],
  needs: [{ tx_id: "GJ-2025-0000001", reason: "payee setup names who acted" }],
  zip_paths: [],
  evidence_ids: [],
  neighbours_cleared: [],
  reasoning: "x".repeat(80),
  status: "draft",
  approval: null,
  response: null,
  created_at: "2026-11-29T10:00:00.000Z",
  ...over,
});
const pbc = (cache: Record<string, { documents: { document_id: string }[] }>) => ({
  cached: (tx: string) => (cache[tx] ?? null) as never,
});

test("a draft takes the documents of its planned entry once the response is in the cache", () => {
  expect(plannedDocuments(draft(), pbc({}))).toBeNull();
  expect(plannedDocuments(draft(), pbc({ "GJ-2025-0000001": { documents: [] } }))).toBeNull();
  const docs = {
    "GJ-2025-0000001": { documents: [{ document_id: "d-1" }, { document_id: "d-2" }, { document_id: "d-1" }] },
  };
  expect(plannedDocuments(draft(), pbc(docs))).toEqual(["d-1", "d-2"]);
  // Another entry's response does not count, and a draft that cites documents is left alone.
  expect(plannedDocuments(draft(), pbc({ "GJ-2025-0000002": { documents: [{ document_id: "d-9" }] } }))).toBeNull();
  expect(plannedDocuments(draft({ document_ids: ["d-0"] }), pbc(docs))).toBeNull();
});

test("a subject case takes the person the supporting findings name most often", () => {
  const item = (person: string | null, stance: "supports" | "neutral" | "refutes") =>
    EvidenceItem.parse({
      evidence_id: `e-${Math.random()}`,
      dataset: "final",
      person_id: person,
      source: "pbc",
      document_id: "d-1",
      field: "payee_setup.entered_by",
      extracted_value: "x",
      stance,
      quote: "x",
      extractor: "rule",
      confidence: 1,
    });
  expect(
    namedPerson([item("p-2", "supports"), item("p-1", "supports"), item("p-1", "supports"), item("p-3", "refutes")]),
  ).toBe("p-1");
  expect(namedPerson([item("p-2", "supports"), item("p-1", "supports")])).toBe("p-1");
  expect(namedPerson([item("p-1", "neutral"), item(null, "supports")])).toBeNull();
});

test("the picked-up draft and its verdict go back to the team table; status fields stay", async () => {
  const fake = fakeCloud();
  const who = { email: "a@team.test", env: "production" };
  await pushTeamDrafts(fake.cloud, "t-1", [draft()], { email: "leo@team.test", env: "local" });
  const picked = draft({ document_ids: ["d-1", "d-2"], person_id: "p-1", name: "Ada Fenwick", employee_id: "100200" });
  await recordTeamDraft(fake.cloud, "t-1", "final", "prep-1", { draft: picked, verdict: "proven" }, who);
  const [now] = await listTeamDrafts(fake.connect(), "t-1", "final");
  expect(now).toMatchObject({ verdict: "proven", accuse_status: "open" });
  expect(now!.draft).toMatchObject({ document_ids: ["d-1", "d-2"], person_id: "p-1", employee_id: "100200" });
});
