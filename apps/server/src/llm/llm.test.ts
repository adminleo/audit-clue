import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EvidenceItem, Lead, type LlmCall, type PlannerNext } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { explainNextStep } from "./guide.ts";
import { type GenerateRequest, geminiModel, loadLlmConfig, type Model, type Part } from "./model.ts";
import { llmRoutes, nextStepDeps, type LlmCtx } from "./routes.ts";

const TX = "GJ-2025-0000001";
const TX2 = "GJ-2025-0000002";

const lead = Lead.parse({
  lead_id: "L-1",
  dataset: "practice",
  person_id: "p-00001",
  pattern_id: "P1",
  hypothesis: "Keys invoices for a supplier that shares her bank account.",
  suspicion_score: 0.8,
  candidate_tx: [{ tx_id: TX, reason: "invoice to the shared-account supplier", expected_value: 0.9 }],
});

const evidence: EvidenceItem = {
  evidence_id: "E-1",
  dataset: "practice",
  lead_id: "L-1",
  person_id: "p-00001",
  source: "pbc",
  document_id: "D-1",
  zip_path: null,
  tx_id: TX,
  field: "invoice.bank_account",
  extracted_value: "DE00 1234",
  compared_to: null,
  stance: "supports",
  quote: "Please pay to IBAN DE00 1234 5678 by 30 June",
  extractor: "rule",
  confidence: 1,
  page: 1,
};

const planned: PlannerNext = {
  tx_ids: [TX],
  lead_id: "L-1",
  reason: "invoice to the shared-account supplier",
  expected_value: 0.9,
  units: 1,
};

/** A scripted fake model: returns the next canned parts per call and records requests. */
function scripted(...turns: Part[][]) {
  const requests: GenerateRequest[] = [];
  const model: Model = async (req) => {
    requests.push(req);
    const parts = turns.shift();
    if (!parts) throw new Error("no more turns");
    return { parts, inputTokens: 10, outputTokens: 5 };
  };
  return { model, requests };
}

const json = (v: unknown): Part[] => [{ text: JSON.stringify(v) }];

test("next step: planner fields pass through unchanged, Gemini only words it", async () => {
  const { model } = scripted(json({ title: "Request the invoice", why: "It shows who gets paid.", cost_units: 99 }));
  const step = await explainNextStep(model, "m", planned, lead);
  expect(step).toEqual({
    title: "Request the invoice",
    why: "It shows who gets paid.",
    cost_units: 1,
    primary_action: { kind: "request_documents", tx_ids: [TX], lead_id: "L-1", reason: planned.reason },
  });
});

test("a failed call is logged and returns a clear error; the key never reaches the log", async () => {
  const root = mkdtempSync(join(tmpdir(), "llm-"));
  const cfg = loadConfig("practice", {}, root);
  const db = await openDb(cfg);
  const key = "test-key-123";
  const http = (async () =>
    Response.json({ error: { message: `quota exceeded for ${key}` } }, { status: 429 })) as unknown as typeof fetch;
  const llm = loadLlmConfig({ GEMINI_API_KEY: key });
  const ctx: LlmCtx = {
    cfg,
    db,
    store: { leads: () => [lead], evidence: () => [] } as unknown as LlmCtx["store"],
    pbc: { requestedIds: () => new Set<string>(), cached: () => null },
  };
  const routes = llmRoutes(async () => ctx, { model: geminiModel(llm, http), llm });
  const res = await routes["/api/llm/next-step"].POST(
    new Request("http://t/api/llm/next-step", { method: "POST", body: JSON.stringify({ lead_id: "L-1" }) }),
  );
  expect(res.status).toBe(502);
  const body = (await res.json()) as { error: string };
  expect(body.error).toContain("HTTP 429");
  expect(body.error).not.toContain(key);
  const rows = await db.rows<LlmCall>("SELECT * FROM llm_calls");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ ok: false, purpose: "reasoning", lead_id: "L-1", input_tokens: 0 });
  expect(JSON.stringify(rows)).not.toContain(key);
  db.close();
});

test("without a key the endpoints answer 503 and status says disabled", async () => {
  const routes = llmRoutes(
    async () => {
      throw new Error("context must not be opened");
    },
    { llm: loadLlmConfig({}) },
  );
  expect(await routes["/api/llm/status"]().json()).toEqual({ enabled: false, model: null });
  const res = await routes["/api/llm/next-step"].POST(
    new Request("http://t/api/llm/next-step", { method: "POST", body: JSON.stringify({ lead_id: "L-1" }) }),
  );
  expect(res.status).toBe(503);
});

test("nextStepDeps stops deterministically on settled targets in plannerNext", () => {
  const provenLead = Lead.parse({
    lead_id: "L-proven",
    dataset: "practice",
    person_id: "p-00001",
    pattern_id: "P1",
    hypothesis: "Already proven person.",
    suspicion_score: 0.95,
    candidate_tx: [
      { tx_id: TX, reason: "first", expected_value: 0.9 },
      { tx_id: TX2, reason: "second", expected_value: 0.9 },
    ],
  });
  const evidenceItems: EvidenceItem[] = [
    evidence,
    { ...evidence, evidence_id: "E-2", document_id: "D-2", field: "registry.owner" },
  ];
  const wired = nextStepDeps({
    store: { leads: () => [provenLead], evidence: () => evidenceItems } as unknown as LlmCtx["store"],
    pbc: {
      requestedIds: () => new Set([TX]),
      cached: (id) =>
        id === TX
          ? {
              documents: [
                {
                  document_id: "D-1",
                  filename: "a.html",
                  content_type: "text/html",
                  download_path: "/api/practice/documents/D-1",
                },
              ],
            }
          : null,
      cachedResponses: () => [
        {
          _requested_ids: [TX],
          documents: [
            {
              document_id: "D-1",
              filename: "a.html",
              content_type: "text/html",
              download_path: "/api/practice/documents/D-1",
            },
            {
              document_id: "D-2",
              filename: "b.html",
              content_type: "text/html",
              download_path: "/api/practice/documents/D-2",
            },
          ],
        },
      ],
    },
  });
  // Proven person's second candidate TX2 is skipped automatically.
  expect(wired.plannerNext()).toBeNull();
});
