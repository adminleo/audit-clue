import { expect, test } from "bun:test";
import { DEFAULT_PROFILES, generateSyntheticCompany } from "../benchmark/generator.ts";
import {
  compileReadOnlySql,
  createFixturePolicyModel,
  extractPolicyRules,
  runPolicyToSqlPipeline,
  type SqlExecutor,
} from "./policy_sql.ts";

test("read-only SQL compiler rejects mutations/chaining/comments and bounds LIMIT <= 200", () => {
  expect(compileReadOnlySql("DROP TABLE ledger").ok).toBe(false);
  expect(compileReadOnlySql("INSERT INTO ledger VALUES (1)").ok).toBe(false);
  expect(compileReadOnlySql("SELECT * FROM ledger; DROP TABLE ledger").ok).toBe(false);
  expect(compileReadOnlySql("SELECT * FROM ledger -- comment").ok).toBe(false);
  expect(compileReadOnlySql("SELECT * FROM url('http://evil')").ok).toBe(false);

  const unbounded = compileReadOnlySql("SELECT preparer_id AS person_id, tx_id FROM ledger");
  expect(unbounded.ok).toBe(true);
  if (unbounded.ok) expect(unbounded.sql).toEndWith("LIMIT 200");

  const huge = compileReadOnlySql("SELECT preparer_id AS person_id, tx_id FROM ledger LIMIT 50000");
  expect(huge.ok).toBe(true);
  if (huge.ok) expect(huge.sql).toEndWith("LIMIT 200");
});

test("Policy-to-SQL pipeline extracts verbatim policy rules, validates 3 gates, repairs once, and retains rejected proposals", async () => {
  const world = generateSyntheticCompany(DEFAULT_PROFILES[1]!); // Boreal Avionics ($750 POL-EXP, FY 2025-06-30)
  try {
    const rules = extractPolicyRules(world.freeRecords.policies);
    expect(rules.length).toBeGreaterThanOrEqual(5);
    expect(
      rules.some((r) => r.policyCode === "POL-EXP" && r.numericThreshold === 750 && r.sourceQuote.includes("750")),
    ).toBe(true);

    const titleByPerson = new Map(world.freeRecords.staff.map((p) => [p.personId, p.title]));
    const fixtureModel = createFixturePolicyModel(rules);

    // Deterministic mock SQL executor matching the fixture model's 3 queries.
    const executeSql: SqlExecutor = async (sql) => {
      if (sql.includes("WIRE-")) {
        return [{ person_id: "p-00006", tx_id: "GJ-2025-0000501" }];
      }
      if (sql.includes("Expense Claims")) {
        // Initial query omitted tx_id → triggers attribution gate failure; repaired query includes tx_id!
        if (!sql.includes("tx_id")) return [{ person_id: "p-00025" }];
        return [{ person_id: "p-00025", tx_id: "GJ-2025-0000601" }];
      }
      if (sql.includes("source = 'Sales'")) {
        // Flags 5 of 6 Account Executives (83% prevalence > 10% gate!)
        return world.freeRecords.staff
          .filter((p) => p.title === "Account executive")
          .slice(0, 5)
          .map((p, i) => ({ person_id: p.personId, tx_id: `GJ-2025-000070${i}` }));
      }
      return [];
    };

    const result = await runPolicyToSqlPipeline({
      policies: world.freeRecords.policies,
      model: fixtureModel,
      executeSql,
      titleByPerson,
    });

    // 1. PX-SELF-WIRE accepted on attempt 1.
    const wire = result.accepted.find((p) => p.spec.proposal_id === "PX-SELF-WIRE")!;
    expect(wire).toBeTruthy();
    expect(wire.attempts).toHaveLength(1);
    expect(wire.maxPeerPrevalence).toBeLessThanOrEqual(0.1);

    // 2. PX-REPAIRABLE failed attribution on attempt 1, repaired and accepted on attempt 2.
    const repaired = result.accepted.find((p) => p.spec.proposal_id === "PX-REPAIRABLE")!;
    expect(repaired).toBeTruthy();
    expect(repaired.attempts).toHaveLength(2);
    expect(repaired.attempts[0]?.failure?.gate).toBe("attribution");
    expect(repaired.attempts[1]?.failure).toBeNull();

    // 3. PX-TOO-BROAD failed 10% peer-prevalence gate on both attempts and is retained in `rejected`.
    const rej = result.rejected.find((p) => p.spec.proposal_id === "PX-TOO-BROAD")!;
    expect(rej).toBeTruthy();
    expect(rej.attempts).toHaveLength(2);
    expect(rej.attempts[0]?.failure?.gate).toBe("peer_prevalence");
    expect(rej.rejectionReason).toContain("peer_prevalence");
    expect(rej.maxPeerPrevalence).toBeGreaterThan(0.1);
  } finally {
    world.oracle.cleanup();
  }
});
