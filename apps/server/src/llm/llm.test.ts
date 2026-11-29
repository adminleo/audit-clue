import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EvidenceItem, Lead, type LlmCall, type WbSuggestion } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { addEdges, addNodes } from "../graph/store.ts";
import { ask, explainNextStep } from "./guide.ts";
import { type GenerateRequest, geminiModel, loadLlmConfig, type Model, type Part } from "./model.ts";
import { requestReasonCache } from "./request-reason.ts";
import { llmRoutes, toolDeps, type LlmCtx } from "./routes.ts";
import { buildTools, READ_ONLY_TOOLS, type ToolDeps } from "./tools.ts";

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

const deps: ToolDeps = {
  leads: () => [lead],
  person: async () => null,
  entry: async () => null,
  evidence: () => [evidence],
  plannerNext: () => ({
    tx_ids: [TX],
    lead_id: "L-1",
    reason: "invoice to the shared-account supplier",
    expected_value: 0.9,
    units: 1,
  }),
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

test("request review describes the selected suggestion or manual entries and cannot send documents", async () => {
  const cfg = loadConfig("practice", {}, mkdtempSync(join(tmpdir(), "llm-review-")));
  const db = await openDb(cfg);
  try {
    await db.exec(
      "CREATE TABLE ledger (tx_id String, posting_date Date, source String, document_number String, memo String, preparer_id String, approver_id String, line UInt32, account String, debit Nullable(Decimal(18,2)), credit Nullable(Decimal(18,2))) ENGINE=Memory",
    );
    await db.exec("CREATE TABLE persons (employee_no String, person_id String) ENGINE=Memory");
    await db.exec(
      `INSERT INTO ledger VALUES ('${TX}', '2025-05-01', 'AP', 'INV-100', 'Supplier invoice', 'p-1', 'p-2', 1, '100', 1, NULL)`,
    );
    const suggestion = (id: string, tx: string, purpose: string): WbSuggestion => ({
      suggestion_id: id,
      tx_ids: [tx],
      label: "Payment records",
      purpose,
      rank: 1,
      units: 1,
      settles: [],
      outcomes: [],
      status: "suggested",
      decided: null,
      source: { source_id: "tx:" + tx, label: "Entry" },
    });
    const second = suggestion("second", TX2, "Establish who released the wire.");
    const ctx: LlmCtx = {
      cfg,
      db,
      store: { leads: () => [lead] } as unknown as LlmCtx["store"],
      pbc: { requestedIds: () => new Set(), cached: () => null },
      docIds: () => [],
      suggestions: async () => [suggestion("first", TX, "Identify who purchased the goods."), second],
    };
    const why = "The payment records could identify who released the wire.";
    const { model, requests } = scripted(
      json({ sentences: [why] }),
      json({ sentences: ["One sentence. A second sentence. A third sentence."] }),
      json({ sentences: ["The invoice may identify who received the payment."] }),
    );
    const routes = llmRoutes(async () => ctx, { model, llm: loadLlmConfig({}) });
    const review = (body: object) =>
      routes["/api/llm/request-reason"].POST(
        new Request("http://t/api/llm/request-reason", {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
    const replies = await Promise.all([review({ suggestion_id: "second" }), review({ suggestion_id: "second" })]);
    for (const reply of replies) expect(await reply.json()).toEqual({ why });
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests[0]?.contents)).toContain(second.purpose);
    expect(JSON.stringify(requests[0]?.contents)).not.toContain(TX);
    expect(requests[0]?.tools).toBeUndefined();
    expect((await review({ suggestion_id: "unknown" })).status).toBe(404);
    expect((await review({ suggestion_id: "second", tx_ids: [TX] })).status).toBe(409);
    second.status = "skipped";
    expect((await review({ suggestion_id: "second" })).status).toBe(409);
    const manual = { tx_ids: [TX], reason: "Verify the recipient of the payment.", lead_id: null };
    expect((await review({ ...manual, tx_ids: [TX2] })).status).toBe(404);
    expect(await (await review(manual)).json()).toEqual({ why: "The invoice may identify who received the payment." });
    expect((await review(manual)).status).toBe(200);
    expect(JSON.stringify(requests.at(-1)?.contents)).toContain("INV-100");
    expect(requests.at(-1)?.system).toContain("Shorten the explanation");
    expect(requests).toHaveLength(3);
  } finally {
    db.close();
  }
});

test("the two-sentence check preserves supplied initials, titles and a numbered invoice", async () => {
  const facts = { tx_ids: [TX], reason: "Identify who authorized invoice No. 35.", affected_cases: ["Jane Q. Miller"] };
  const sentences = [
    "The file could show whether Dr. Jane Q. Miller authorized invoice No. 35.",
    "The signature may identify the approver.",
  ];
  const { model, requests } = scripted(json({ sentences }));
  const answer = await requestReasonCache()(model, "m", "practice", facts);
  expect(answer.why).toBe(sentences.join(" "));
  expect(requests).toHaveLength(1);
});

test("invalid wording gets one rewrite but invented IDs and accusations cannot pass or fill the cache", async () => {
  const facts = { tx_ids: [TX], reason: "Check who released the payment." };
  const explain = requestReasonCache();
  const { model, requests } = scripted(
    json({ sentences: [`Check the payment in ${TX2}.`] }),
    json({ sentences: ["The preparer is guilty."] }),
    [{ text: "broken JSON" }],
    json({ sentences: ["The payment release may identify who authorized the transfer."] }),
  );
  const error = await explain(model, "m", "practice", facts).catch((err: Error) => err.message);
  expect(error).toBe("Gemini returned an unsuitable request explanation.");
  expect(requests).toHaveLength(2);
  expect(requests[1]?.system).toContain("Omit entry IDs");
  expect((await explain(model, "m", "practice", facts)).why).toContain("authorized the transfer");
  expect(requests[3]?.system).toContain("Return the requested JSON");
});

test("provider failures propagate immediately without a wording retry", async () => {
  let calls = 0;
  const model: Model = () => {
    calls++;
    return Promise.reject(new Error("HTTP 429"));
  };
  const result = await requestReasonCache()(model, "m", "practice", {
    tx_ids: [TX],
    reason: "Check who released the payment.",
  }).catch((err: Error) => err.message);
  expect(result).toBe("HTTP 429");
  expect(calls).toBe(1);
});

test("tool list is read-only: no write, request or accuse tools", () => {
  const all = buildTools({ ...deps, graphPath: async () => null, sharedNodes: async () => ({ nodes: [], edges: [] }) });
  const names = all.map((t) => t.name);
  expect(names.every((n) => (READ_ONLY_TOOLS as readonly string[]).includes(n))).toBe(true);
  for (const n of names) expect(n).not.toMatch(/pbc|accuse|approve|send|write|create|update|delete|request_doc/i);
  expect(buildTools(deps).map((t) => t.name)).not.toContain("get_graph_path");
});

test("ask drops unsourced sentences and sources not seen in tool results", async () => {
  const { model, requests } = scripted(
    [{ functionCall: { name: "get_evidence", args: { lead_id: "L-1" } } }],
    [{ text: "done" }],
    json({
      sentences: [
        {
          text: "The invoice names IBAN DE00 1234.",
          sources: [{ document_id: "D-1", quote: "pay to IBAN DE00 1234" }],
        },
        { text: "The entry is in the ledger.", sources: [{ tx_id: TX }] },
        { text: "She is clearly guilty.", sources: [] },
        { text: "Another entry exists.", sources: [{ tx_id: TX2 }] },
        { text: "Invented quote.", sources: [{ document_id: "D-1", quote: "transfer to Cayman islands" }] },
      ],
    }),
  );
  const answer = await ask(model, "m", buildTools(deps), "Which bank account is on the invoice?");
  expect(answer.sentences.map((s) => s.text)).toEqual([
    "The invoice names IBAN DE00 1234.",
    "The entry is in the ledger.",
  ]);
  expect(answer.dropped).toBe(3);
  expect(answer.tools_used).toEqual(["get_evidence"]);
  expect(requests[0]?.tools?.map((t) => t.name)).toEqual(buildTools(deps).map((t) => t.name));
  // The final formatting call has no tools, only the structured-output schema.
  expect(requests.at(-1)?.tools).toBeUndefined();
  expect(requests.at(-1)?.responseJsonSchema).toBeDefined();
});

test("next step: planner fields pass through unchanged, Gemini only words it", async () => {
  const { model } = scripted(json({ title: "Request the invoice", why: "It shows who gets paid.", cost_units: 99 }));
  const next = deps.plannerNext();
  if (!next) throw new Error("planner");
  const step = await explainNextStep(model, "m", next, lead);
  expect(step).toEqual({
    title: "Request the invoice",
    why: "It shows who gets paid.",
    cost_units: 1,
    primary_action: { kind: "request_documents", tx_ids: [TX], lead_id: "L-1", reason: next.reason },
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
    docIds: () => [],
    suggestions: async () => [],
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
  const res = await routes["/api/llm/ask"].POST(
    new Request("http://t/api/llm/ask", { method: "POST", body: JSON.stringify({ question: "Who keyed TX?" }) }),
  );
  expect(res.status).toBe(503);
});

test("toolDeps wires read-only graph tools and deterministic settled-target stopping in plannerNext", async () => {
  const root = mkdtempSync(join(tmpdir(), "llm-graph-"));
  const cfg = loadConfig("practice", {}, root);
  const db = await openDb(cfg);
  try {
    await addNodes(db, [
      { id: "p-00001", type: "person", label: "Alice" },
      { id: "p-00002", type: "person", label: "Bob" },
      { id: "ACCT-1", type: "bank_account", label: "ACCT-1" },
    ]);
    await addEdges(db, [
      { source: "p-00001", target: "ACCT-1", relation: "holds_account", origin: "document", document_id: "D-1" },
      { source: "p-00002", target: "ACCT-1", relation: "holds_account", origin: "document", document_id: "D-2" },
    ]);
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
    const ctx: LlmCtx = {
      cfg,
      db,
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
      docIds: () => [],
      suggestions: async () => [],
    };
    const wired = toolDeps(ctx);
    const toolNames = buildTools(wired).map((t) => t.name);
    expect(toolNames).toContain("get_graph_path");
    expect(toolNames).toContain("get_shared_nodes");
    const pathGraph = await wired.graphPath!("p-00001", "p-00002");
    expect(pathGraph?.nodes.map((n) => n.id)).toEqual(["p-00001", "ACCT-1", "p-00002"]);
    const sharedGraph = await wired.sharedNodes!(["p-00001", "p-00002"]);
    expect(sharedGraph.nodes.some((n) => n.id === "ACCT-1")).toBe(true);
    // Proven person's second candidate TX2 is skipped automatically.
    expect(wired.plannerNext()).toBeNull();
  } finally {
    db.close();
  }
});
