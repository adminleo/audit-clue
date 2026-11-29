import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EvidenceItem, Lead, type ProofVerdict } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { Store } from "../store.ts";
import type { GenerateRequest, Model, Part } from "./model.ts";
import { type RefineDeps, runRefinementCycle } from "./refine.ts";
import { llmRoutes, type LlmCtx } from "./routes.ts";
import { buildTools } from "./tools.ts";

const TX_PROVEN = "GJ-2025-0001001";
const TX_OPEN_BIG = "GJ-2025-0002002";
const TX_UNAVAIL = "GJ-2025-0003003";
const TX_SQL_HIT = "GJ-2025-0004004";

function scripted(...turns: Part[][]) {
  const requests: GenerateRequest[] = [];
  const model: Model = async (req) => {
    requests.push(req);
    const parts = turns.shift();
    if (!parts) throw new Error("unexpected extra model turn");
    return { parts, inputTokens: 150, outputTokens: 80 };
  };
  return { model, requests };
}

function makeDeps(overrides: Partial<RefineDeps> = {}): RefineDeps {
  const staff = Array.from({ length: 20 }, (_, i) => ({
    person_id: `p-${String(i + 1).padStart(5, "0")}`,
    employee_no: String(1000 + i + 1),
    name: `Employee ${i + 1}`,
    title: i < 12 ? "Accountant" : "Manager",
    department: "Finance",
  }));
  const existingLead = Lead.parse({
    lead_id: "L-OPEN",
    dataset: "practice",
    person_id: "p-00002",
    pattern_id: "P13",
    hypothesis: "Large year-end reclassification",
    suspicion_score: 0.85,
    candidate_tx: [{ tx_id: TX_OPEN_BIG, reason: "Check journal voucher", expected_value: 0.85 }],
  });
  const ev: EvidenceItem[] = [
    {
      evidence_id: "EV-1",
      dataset: "practice",
      lead_id: "L-PROVEN",
      person_id: "p-00001",
      source: "pbc",
      document_id: "DOC-101",
      zip_path: null,
      tx_id: TX_PROVEN,
      field: "registry.owner",
      extracted_value: "p-00001",
      compared_to: null,
      stance: "supports",
      quote: "Sole member: Employee 1 (p-00001)",
      extractor: "rule",
      confidence: 1,
      page: 1,
    },
  ];
  const baseTools = buildTools({
    leads: () => [existingLead],
    person: async () => null,
    entry: async () => null,
    evidence: () => ev,
    plannerNext: () => null,
  });
  return {
    dataset: "practice",
    leads: () => [existingLead],
    evidence: () => ev,
    staff: async () => staff,
    querySql: async (sql) => {
      if (sql.includes("HIGH_PREV")) {
        return staff.slice(0, 10).map((s) => ({ person_id: s.person_id, tx_id: TX_SQL_HIT }));
      }
      return [{ person_id: "p-00005", tx_id: TX_SQL_HIT }];
    },
    listRecords: () => ["policy/POL-DOA.html", "board_resolution/BR-01.html"],
    readRecord: (p) => (p === "policy/POL-DOA.html" ? "Approval limit for Managers is USD 10,000." : null),
    readReceivedDoc: async (id) =>
      id === "DOC-101"
        ? {
            document_id: "DOC-101",
            filename: "registry.html",
            tx_ids: [TX_PROVEN],
            text: "Sole member: Employee 1 (p-00001)",
          }
        : null,
    receivedDocIds: () => ["DOC-101"],
    requestedTxIds: () => new Set([TX_PROVEN]),
    unavailableTxIds: () => new Set([TX_UNAVAIL]),
    budget: { limit: 40, used: 1, remaining: 39 },
    proofVerdictOf: async (pid): Promise<ProofVerdict | null> =>
      pid === "p-00001"
        ? { person_id: pid, verdict: "proven", checks: [], missing: [] }
        : { person_id: pid, verdict: "insufficient", checks: [], missing: ["No document proof yet."] },
    entryExposure: async (txs) =>
      new Map(txs.map((t) => [t, t === TX_OPEN_BIG ? 240_000 : t === TX_SQL_HIT ? 95_000 : 42_000])),
    baseTools,
    ...overrides,
  };
}

test("runRefinementCycle verifies read-only SQL gates, filters unavailable/requested txs, and hard-downgrades unproven accusations", async () => {
  const persisted: Lead[] = [];
  const deps = makeDeps({
    persistLeads: (ls) => {
      persisted.push(...ls);
      return ls.length;
    },
  });
  const { model } = scripted(
    // Iteration 1 tool call: inspect digest & run a read-only SQL probe + attempt forbidden DROP query
    [
      { functionCall: { name: "get_analysis_digest", args: {} } },
      { functionCall: { name: "query_ledger", args: { sql: "DROP TABLE ledger" } } },
    ],
    [{ text: "Ready to synthesize iteration 1." }],
    // Iteration 1 synthesis
    [
      {
        text: JSON.stringify({
          summary: "Found 1 new high-materiality scheme via SQL, prioritized $240k reclass, and audited 2 cases.",
          pattern_gaps: ["P7", "P12"],
          sql_discoveries: [
            {
              discovery_id: "disc-valid",
              title: "Off-hours manual wire to shell",
              pattern_id: "P13",
              sql: "SELECT preparer_id AS person_id, tx_id FROM ledger WHERE source = 'General'",
              settling_document: "Wire instruction and bank holder record",
              rationale: "Single accountant prepared large unapproved wire",
              source_record: "policy/POL-DOA.html",
            },
            {
              discovery_id: "disc-noisy",
              title: "Too broad peer query",
              pattern_id: "PX",
              sql: "SELECT preparer_id AS person_id, tx_id FROM ledger WHERE memo != 'HIGH_PREV'",
              settling_document: "Invoices",
              rationale: "Noisy check hitting half the title",
              source_record: "",
            },
            {
              discovery_id: "disc-ddl",
              title: "Forbidden mutation",
              pattern_id: "PX",
              sql: "DELETE FROM ledger WHERE tx_id = 'GJ-2025-0000001'",
              settling_document: "None",
              rationale: "Should be blocked by readonly_guard",
              source_record: "",
            },
          ],
          priority_requests: [
            {
              tx_id: TX_OPEN_BIG,
              lead_id: "L-OPEN",
              seriousness_rank: 1,
              why_efficient: "High $240k materiality year-end reclassification",
              expected_outcome: "Journal voucher confirms or clears override",
            },
            {
              tx_id: TX_PROVEN,
              lead_id: "L-PROVEN",
              seriousness_rank: 2,
              why_efficient: "Already requested — must be filtered out",
              expected_outcome: "N/A",
            },
            {
              tx_id: TX_UNAVAIL,
              lead_id: "L-UNAVAIL",
              seriousness_rank: 3,
              why_efficient: "Unavailable entry — must be filtered out",
              expected_outcome: "N/A",
            },
          ],
          case_reviews: [
            {
              person_id: "p-00001",
              readiness: "ready_for_human_review",
              seriousness: "high",
              innocent_risk_notes: "No disclosure on file; sole owner in registry.",
              missing_proof: "",
              cited_tx_ids: [TX_PROVEN],
              cited_document_ids: ["DOC-101", "DOC-INVENTED"],
              cited_zip_paths: ["policy/POL-DOA.html", "fake/path.csv"],
              draft_reasoning: "Employee 1 (p-00001) owns supplier per DOC-101 on GJ-2025-0001001.",
            },
            {
              person_id: "p-00002",
              readiness: "ready_for_human_review",
              seriousness: "high",
              innocent_risk_notes: "Suspected override, but no PBC documents received yet.",
              missing_proof: "Need journal voucher",
              cited_tx_ids: [TX_OPEN_BIG],
              cited_document_ids: [],
              cited_zip_paths: [],
              draft_reasoning: "Premature draft without documents.",
            },
          ],
          converged: true,
        }),
      },
    ],
  );

  const report = await runRefinementCycle(model, "gemini-flash-latest", deps, {
    max_iterations: 3,
    target_culprits: 20,
    persist_leads: true,
  });

  expect(report.converged).toBe(true);
  expect(report.iterations_run).toBe(1);
  // SQL verification: 1 accepted, 2 rejected (peer prevalence + readonly_guard)
  expect(report.totals.accepted_sql_discoveries).toBe(1);
  expect(report.totals.rejected_sql_discoveries).toBe(2);
  expect(report.totals.new_leads_generated).toBe(1);
  expect(report.totals.leads_persisted).toBe(1);
  expect(persisted[0]?.lead_id).toBe("gemref-disc-valid-p-00005");

  // Priority requests: already-requested and unavailable entries filtered out, real ledger amount attached
  expect(report.priority_requests).toHaveLength(1);
  expect(report.priority_requests[0]?.tx_id).toBe(TX_OPEN_BIG);
  expect(report.priority_requests[0]?.ledger_amount).toBe(240_000);

  // Case reviews: p-00001 stays ready_for_human_review with invented doc/zip stripped; p-00002 hard-downgraded!
  const c1 = report.case_reviews.find((c) => c.person_id === "p-00001")!;
  expect(c1.readiness).toBe("ready_for_human_review");
  expect(c1.cited_document_ids).toEqual(["DOC-101"]);
  expect(c1.cited_zip_paths).toEqual(["policy/POL-DOA.html"]);
  expect(c1.guards.length).toBe(1);

  const c2 = report.case_reviews.find((c) => c.person_id === "p-00002")!;
  expect(c2.readiness).toBe("needs_documents");
  expect(c2.guards[0]).toContain("Downgraded from ready_for_human_review");
});

test("HTTP /api/llm/refine returns 503 without GEMINI_API_KEY and persists report when enabled", async () => {
  const root = mkdtempSync(join(tmpdir(), "audit-clue-refine-route-"));
  const cfg = loadConfig("practice", {}, root);
  const db = await openDb(cfg);
  try {
    const store = new Store(cfg);
    const ctx: LlmCtx = {
      cfg,
      db,
      store,
      pbc: {
        requestedIds: () => new Set(),
        cached: () => null,
        cachedResponses: () => [],
        localPath: () => "",
        docDir: cfg.cacheDir,
      },
      docIds: () => [],
      suggestions: async () => [],
    };
    const disabled = llmRoutes(async () => ctx, {
      llm: {
        provider: "gemini",
        enabled: false,
        apiKey: null,
        modelReason: "m",
        modelExtract: "m",
        modelTrail: "m",
        timeoutMs: 5000,
        baseUrl: "",
      },
    });
    const r503 = await disabled["/api/llm/refine"].POST(
      new Request("http://localhost/api/llm/refine", { method: "POST" }),
    );
    expect(r503.status).toBe(503);

    const { model } = scripted(
      [{ text: "done" }],
      [
        {
          text: JSON.stringify({
            summary: "Clean run with 0 leads.",
            pattern_gaps: ["P1"],
            sql_discoveries: [],
            priority_requests: [],
            case_reviews: [],
            converged: true,
          }),
        },
      ],
    );
    const enabled = llmRoutes(async () => ctx, { model, log: () => async () => undefined });
    const postRes = await enabled["/api/llm/refine"].POST(
      new Request("http://localhost/api/llm/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ max_iterations: 2, target_culprits: 20 }),
      }),
    );
    expect(postRes.status).toBe(200);
    const body = (await postRes.json()) as { iterations_run: number; converged: boolean };
    expect(body.iterations_run).toBe(1);
    expect(body.converged).toBe(true);

    const getRes = await enabled["/api/llm/refine"].GET(new Request("http://localhost/api/llm/refine"));
    expect(getRes.status).toBe(200);
    const latest = (await getRes.json()) as { enabled: boolean; latest: { converged: boolean } | null };
    expect(latest.enabled).toBe(true);
    expect(latest.latest?.converged).toBe(true);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
