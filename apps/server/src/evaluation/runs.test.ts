import { describe, expect, test } from "bun:test";
import type { Evaluation } from "@audit-clue/contracts";
import { Cloud, type CloudHttp } from "../cloud.ts";
import { recordRun, RUNS_TABLE } from "./runs.ts";

// A fake HTTP layer: tests never write to the shared ClickHouse Cloud service.
function fakeCloud() {
  const calls: { query: string | null; body: string }[] = [];
  const http: CloudHttp = async (url, init) => {
    calls.push({ query: url.searchParams.get("query"), body: typeof init.body === "string" ? init.body : "" });
    return new Response("");
  };
  return { cloud: new Cloud({ url: "https://example.invalid:8443", user: "u", password: "p" }, http), calls };
}

const evaluation = (dataset: string): Omit<Evaluation, "run"> => ({
  dataset,
  team: "Testers",
  released: true,
  fetched_at: "2026-11-28T18:00:00.000Z",
  score: {
    culprits: 2,
    detected_culprits: 1,
    detected: 3,
    precision: 1 / 3,
    recall: 0.5,
    top_hits: 1,
    accusations_correct: 1,
    accusations_wrong: 0,
    units: 4,
  },
  free_data: null,
  live: null,
  culprits: [
    {
      name: "Ada Q. Fenwick",
      title: null,
      what: null,
      person_id: "p-1",
      status: "detected",
      rank: 1,
      case_id: "c-p-1",
      strength: "supported",
      state: "lead",
      flags: [],
      explained: [],
      accusation: null,
    },
    {
      name: "Bo Lindqvist",
      title: null,
      what: null,
      person_id: "p-2",
      status: "not_flagged",
      rank: null,
      case_id: null,
      strength: null,
      state: null,
      flags: [],
      explained: [],
      accusation: null,
    },
  ],
  missed: 0,
  detected: [],
  other_cases: 0,
  schemes: [],
  accusations: [],
  units: { metered: 4, transaction: 4, question_documents: 0 },
  cloud: { host: "example.invalid:8443", ok: true, error: null },
});

const git = { commit: "abc1234def", branch: "main", dirty: false };

describe("recordRun", () => {
  test("writes one row of scores and status counts, never names", async () => {
    const { cloud, calls } = fakeCloud();
    const run = await recordRun(cloud, evaluation("ds-a"), "Admin", git);
    expect(run).toMatchObject({ recorded: true, error: null, commit: "abc1234def" });
    const insert = calls.find((c) => c.query === `INSERT INTO ${RUNS_TABLE} FORMAT JSONEachRow`)!;
    const row = JSON.parse(insert.body);
    expect(row).toMatchObject({
      dataset: "ds-a",
      commit: "abc1234def",
      opened_by: "Admin",
      detected_culprits: 1,
      recall: 0.5,
      statuses: { detected: 1, not_flagged: 1 },
    });
    // DateTime64 reads "YYYY-MM-DD hh:mm:ss.sss" by default, not ISO with T and Z.
    expect(row.at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/);
    expect(insert.body).not.toContain("Fenwick");
    expect(insert.body).not.toContain("Lindqvist");
  });

  test("a page that loads twice records one run", async () => {
    const { cloud, calls } = fakeCloud();
    const first = await recordRun(cloud, evaluation("ds-b"), "Admin", git);
    const again = await recordRun(cloud, evaluation("ds-b"), "Admin", git);
    expect(again.run_id).toBe(first.run_id);
    expect(calls.filter((c) => c.query?.startsWith("INSERT"))).toHaveLength(1);
  });

  test("a failed write is reported, not thrown", async () => {
    const http: CloudHttp = async () => new Response("Code: 516. Authentication failed", { status: 401 });
    const cloud = new Cloud({ url: "https://example.invalid:8443", user: "u", password: "bad" }, http);
    const run = await recordRun(cloud, evaluation("ds-c"), "Admin", git);
    expect(run.recorded).toBe(false);
    expect(run.error).toContain("Authentication failed");
  });
});
