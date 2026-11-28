import { expect, test } from "bun:test";
import { z } from "zod";
import * as c from "./index.ts";
import mock from "../../../contracts/examples/mock.json";

test("mock.json matches the contracts", () => {
  c.ConfigResponse.parse(mock.config);
  z.array(c.Lead).parse(mock.leads);
  z.array(c.Person).parse(mock.persons);
  z.array(c.LedgerEntry).parse(mock.entries);
  z.array(c.Document).parse(mock.documents);
  z.array(c.EvidenceItem).parse(mock.evidence);
  z.array(c.AccusationDraft).parse(mock.drafts);
  c.PlannerNext.parse(mock.planner_next);
  c.LogResponse.parse(mock.log);
});

test("lead rejects more than three candidate transactions", () => {
  const tx = { tx_id: "GJ-2025-0000001", reason: "r", expected_value: 0.5 };
  const lead = { ...mock.leads[0], candidate_tx: [tx, tx, tx, tx] };
  expect(() => c.Lead.parse(lead)).toThrow();
});
