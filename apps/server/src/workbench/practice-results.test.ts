import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import type { Db } from "../db.ts";
import { readPracticeResults } from "./practice-results.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "checker-results-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const staff = [
  { person_id: "p-alpha", employee_no: "111", name: "Alex Example", title: "Planner" },
  { person_id: "p-beta", employee_no: "222", name: "Sam Example", title: "Manager" },
  { person_id: "p-decoy", employee_no: "333", name: "Lee Example", title: "Planner" },
];
const entry = { tx_id: "GJ-2099-0000001", source: "Payroll" };
const accepted = {
  person_id: "p-beta",
  status: "sent",
  dataset: "practice",
  response: { accusation_id: "accepted-example", correct: true, raw: {} },
  reasoning: "The team cites the payroll entry in this archived submission.",
  transaction_ids: [entry.tx_id],
} as const;
const submissions = () => [
  { ...accepted, transaction_ids: [...accepted.transaction_ids] },
  {
    ...accepted,
    person_id: "p-alpha",
    transaction_ids: [entry.tx_id],
    response: { ...accepted.response, correct: false },
  },
];
const db: Pick<Db, "rows"> = {
  rows<T>(sql: string): Promise<T[]> {
    return Promise.resolve((sql.includes("FROM persons") ? staff : [entry]) as T[]);
  },
};

function fixture() {
  const cfg = loadConfig("practice", {}, root);
  const raw = join(cfg.dataDir, "raw");
  const labels = join(cfg.stateDir, "labels");
  mkdirSync(raw, { recursive: true });
  mkdirSync(labels, { recursive: true });
  writeFileSync(join(raw, "ledger.csv.gz"), "ledger");
  writeFileSync(join(raw, "records.zip"), "records");
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const result = {
    dataset: cfg.dataset,
    source: "Cortea Practice checker GET /api/practice/team (2/2 verified, 2/2 matched entries)",
    ledgerSha256: hash("ledger"),
    recordsSha256: hash("records"),
    culprits: staff
      .slice(0, 2)
      .map((p) => ({
        personId: p.person_id,
        employeeNo: p.employee_no,
        guiltyTxIds: [entry.tx_id],
        explanationTags: ["Payroll diversion"],
      })),
  };
  return { cfg, raw, result, path: join(labels, "verified-results.json") };
}

test("the checker supplies identities, while citations and reasons come only from accepted submissions", async () => {
  const { cfg, result, path } = fixture();
  expect(await readPracticeResults(cfg, db, submissions)).toEqual({ people: [] });
  writeFileSync(path, JSON.stringify(result));
  const confirmed = await readPracticeResults(cfg, db, submissions);
  expect(confirmed?.people.map((p) => p.name)).toEqual(["Alex Example", "Sam Example"]);
  expect(confirmed?.people[1]?.entries).toEqual([entry]);
  expect(confirmed?.people[1]?.submitted_reasoning).toEqual([accepted.reasoning]);
  expect(confirmed?.people[1]?.explanation_tags).toEqual(["Payroll diversion"]);
  expect(confirmed?.people[0]?.explanation_tags).toEqual([]);
  expect(confirmed?.people[0]?.entries).toEqual([]);
  result.culprits[0]!.employeeNo = "incorrect";
  writeFileSync(path, JSON.stringify(result));
  const error = await readPracticeResults(cfg, db, submissions).catch((err: Error) => err.message);
  expect(error).toBe("The Practice results do not match the loaded staff directory.");
});

test("a snapshot cannot identify people in Final, a local dataset or a different Practice ledger", async () => {
  const { cfg, raw, result, path } = fixture();
  writeFileSync(path, JSON.stringify(result));
  expect(await readPracticeResults({ ...cfg, dataset: "final" }, db, submissions)).toBeNull();
  expect(await readPracticeResults({ ...cfg, dataset: "local-sample" }, db, submissions)).toBeNull();
  writeFileSync(join(raw, "ledger.csv.gz"), "synthetic");
  expect(await readPracticeResults(cfg, db, submissions)).toBeNull();
});
