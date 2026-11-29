/**
 * Everything the workbench computes from the free data, built once per dataset and reused by cases, requests,
 * sources and the report: facts, test runs, and the few aggregates the innocent-explanation checks need.
 */
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { type Facts, loadFacts } from "./facts.ts";
import type { Lead } from "@audit-clue/contracts";
import { detectorRuns } from "./detectors.ts";
import { type Hit, runTests, type TestRun } from "./tests.ts";

export type RepStats = { emp: string; person_id: string | null; revenue: number; invoices: number; shipped: number };

export type Analysis = {
  facts: Facts;
  runs: TestRun[];
  run: (testId: string) => TestRun;
  /** Sales booked per sales-rep employee number. */
  reps: Map<string, RepStats>;
  /** Months each employee was paid, and how many payroll months the ledger holds. */
  payMonths: Map<string, number>;
  payrollMonths: number;
  /** "Anron Manufacturing · FY2025": the company on the ledger and the year its postings start. */
  engagement: string;
  firstDay: string;
  lastDay: string;
  /** Unexplained hits where the person is an actor, by person. */
  byActor: Map<string, { run: TestRun; hit: Hit }[]>;
  /** Every detector's leads, scheme-first ones (a supplier or employee record, no person yet) included. */
  leads: Lead[];
};

const REPS_SQL = `WITH inv AS (
  SELECT extract(memo, ' SR ([0-9]+)') AS emp, document_number AS doc, sumIf(toFloat64(ifNull(credit, 0)), account ILIKE '%revenue%') AS amt
  FROM ledger WHERE source = 'Sales' GROUP BY emp, doc HAVING amt > 0),
shipped AS (SELECT DISTINCT extract(memo, '(INV-[0-9]+)') AS doc FROM ledger WHERE source = 'Inventory')
SELECT emp, sum(amt) AS revenue, toUInt32(count()) AS invoices, toUInt32(countIf(doc IN (SELECT doc FROM shipped))) AS shipped
FROM inv WHERE emp != '' GROUP BY emp`;

/** `leads`: every detector's findings (state/{dataset}/leads.json); each detector becomes a red flag next to the tests. */
export async function analyse(cfg: Config, db: Db, leads: Lead[] = []): Promise<Analysis> {
  const facts = await loadFacts(cfg, db);
  const runs = [...(await runTests(facts)), ...(await detectorRuns(facts, leads))];
  const reps = new Map(
    (await db.rows<Omit<RepStats, "person_id">>(REPS_SQL)).map((r) => [
      r.emp,
      { ...r, person_id: facts.byEmployeeNo.get(r.emp) ?? null },
    ]),
  );
  const pay = await db.rows<{ emp: string; months: number }>(
    "SELECT extract(memo, 'employee ([0-9]+)') AS emp, toUInt32(uniqExact(toStartOfMonth(posting_date))) AS months FROM ledger WHERE source = 'Payroll' GROUP BY emp",
  );
  const [span] = await db.rows<{ first: string; last: string; months: number; company: string }>(
    `SELECT toString(min(posting_date)) AS first, toString(max(posting_date)) AS last,
       toUInt32(uniqExactIf(toStartOfMonth(posting_date), source = 'Payroll')) AS months, any(company) AS company FROM ledger`,
  );
  const company = (span?.company ?? "").replace(/,?\s+(inc|llc|ltd|gmbh|corp|co)\.?$/i, "");
  const byActor = new Map<string, { run: TestRun; hit: Hit }[]>();
  for (const run of runs)
    for (const hit of run.hits)
      if (!hit.explained)
        for (const p of hit.actors) {
          const list = byActor.get(p);
          if (list) list.push({ run, hit });
          else byActor.set(p, [{ run, hit }]);
        }
  return {
    facts,
    runs,
    run: (id) => {
      const r = runs.find((x) => x.test_id === id);
      if (!r) throw new Error(`no test ${id}`);
      return r;
    },
    reps,
    payMonths: new Map(pay.map((p) => [p.emp, p.months])),
    payrollMonths: span?.months ?? 0,
    engagement: `${company} · FY${span?.first.slice(0, 4) ?? ""}`,
    firstDay: span?.first ?? "",
    lastDay: span?.last ?? "",
    byActor,
    leads,
  };
}
