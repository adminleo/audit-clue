/**
 * `bun run refine [--dataset practice|final] [--iterations 3] [--target 20] [--focus "..."] [--persist-leads] [--watch] [--interval 30] [--fake]`
 *
 * Runs the Gemini Iterative Investigation & Refinement Loop over the current analysis results and
 * local ClickHouse ledger / company records / cached PBC documents. Strictly read-only: spends 0 PBC
 * units and never calls `/accuse`. Saves report to `state/{dataset}/refinement.json`.
 * With `--watch`, polls local state/cache fingerprints and re-refines automatically whenever new
 * PBC documents or detector leads arrive.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Config, loadConfig } from "../config.ts";
import { type Db, openDb } from "../db.ts";
import { ensureDetectorLeads } from "../detectors/run.ts";
import { readReceived } from "../evidence/index.ts";
import { ingest } from "../ingest/index.ts";
import { PbcClient } from "../pbc/client.ts";
import { Store } from "../store.ts";
import { chdbLog, loggedModel } from "./log.ts";
import { geminiModel, loadLlmConfig, type Model } from "./model.ts";
import { buildLiveRefineDeps, runRefinementCycle, saveRefinementReport } from "./refine.ts";
import { toolDeps } from "./routes.ts";

/** Deterministic stand-in for `--fake` dry runs without network/API calls. */
const fakeRefineModel: Model = async (req) => {
  if (req.responseJsonSchema) {
    return {
      parts: [
        {
          text: JSON.stringify({
            summary: "Dry-run refinement check complete over current deterministic analysis digest.",
            pattern_gaps: [],
            sql_discoveries: [],
            priority_requests: [],
            case_reviews: [],
            converged: true,
          }),
        },
      ],
      inputTokens: 0,
      outputTokens: 0,
    };
  }
  return { parts: [{ text: "Reviewed analysis digest." }], inputTokens: 0, outputTokens: 0 };
};

function stateFingerprint(cfg: Config): string {
  const parts: string[] = [];
  for (const p of [join(cfg.stateDir, "leads.json"), join(cfg.stateDir, "evidence.jsonl")]) {
    if (existsSync(p)) {
      const s = statSync(p);
      parts.push(`${p}:${s.size}:${Math.trunc(s.mtimeMs)}`);
    }
  }
  const pbcDir = join(cfg.cacheDir, "pbc");
  if (existsSync(pbcDir)) {
    const files = readdirSync(pbcDir).sort();
    parts.push(`pbc:${files.length}:${files.at(-1) ?? ""}`);
  }
  return parts.join("|");
}

async function runOnce(
  cfg: Config,
  db: Db,
  model: Model,
  modelName: string,
  opts: { maxIterations: number; targetCulprits: number; focus?: string; persistLeads: boolean },
) {
  const pbc = new PbcClient(cfg);
  await readReceived(cfg, db, pbc, { download: false }).catch(() => undefined);
  await ensureDetectorLeads(cfg, db);
  const store = new Store(cfg);

  const docIdsMap = new Map<string, string[]>();
  for (const res of pbc.cachedResponses()) {
    for (const tx of res._requested_ids ?? []) {
      const cur = docIdsMap.get(tx) ?? [];
      for (const d of res.documents ?? []) if (!cur.includes(d.document_id)) cur.push(d.document_id);
      docIdsMap.set(tx, cur);
    }
  }
  const baseDeps = toolDeps({
    cfg,
    db,
    store,
    pbc,
    docIds: (tx) => docIdsMap.get(tx) ?? [],
    suggestions: async () => [],
  });
  const refineDeps = buildLiveRefineDeps(cfg, db, store, pbc, baseDeps);

  const report = await runRefinementCycle(model, modelName, refineDeps, {
    max_iterations: opts.maxIterations,
    target_culprits: opts.targetCulprits,
    focus: opts.focus,
    persist_leads: opts.persistLeads,
  });

  const outPath = saveRefinementReport(cfg, report);
  const t = report.totals;
  console.log(`\n=== Gemini Refinement Report (${cfg.dataset} · ${report.model}) ===`);
  console.log(
    `Iterations: ${report.iterations_run} (converged=${report.converged}) | Tokens: ${t.input_tokens} in / ${t.output_tokens} out`,
  );
  console.log(
    `Cases: ${t.proven_deterministic} deterministically proven | ${t.ready_for_human_review} ready for human review | ${t.needs_documents} need docs | ${t.hold_innocent_risk} held (innocent risk)`,
  );
  console.log(
    `SQL discoveries: ${t.accepted_sql_discoveries} accepted (${t.new_leads_generated} new leads, ${t.leads_persisted} persisted) | ${t.rejected_sql_discoveries} rejected`,
  );
  if (report.priority_requests.length) {
    console.log("\nTop Priority PBC Requests (seriousness & efficiency):");
    for (const r of report.priority_requests.slice(0, 8)) {
      console.log(
        `  #${r.seriousness_rank} ${r.tx_id} ($${r.ledger_amount.toLocaleString("en-US")}) — ${r.why_efficient}`,
      );
    }
  }
  if (report.case_reviews.length) {
    console.log("\nCase Reviews (innocent-protection & readiness):");
    for (const c of report.case_reviews.slice(0, 12)) {
      const guardTag = c.guards.length ? ` [GUARD: ${c.guards.join("; ")}]` : "";
      console.log(
        `  ${c.person_id} | ${c.readiness} (proof=${c.deterministic_verdict}) | severity=${c.seriousness} ($${c.ledger_exposure.toLocaleString("en-US")}) | docs=${c.cited_document_ids.length}${guardTag}`,
      );
    }
  }
  console.log(`\nSaved full report: ${outPath}`);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      dataset: { type: "string" },
      iterations: { type: "string" },
      target: { type: "string" },
      focus: { type: "string" },
      "persist-leads": { type: "boolean" },
      watch: { type: "boolean" },
      interval: { type: "string" },
      fake: { type: "boolean" },
    },
  });

  const cfg = loadConfig(values.dataset);
  const llm = loadLlmConfig({ ...Bun.env, GEMINI_TIMEOUT_MS: Bun.env.GEMINI_TIMEOUT_MS ?? "90000" });
  if (!values.fake && !llm.apiKey) {
    console.error("refine: GEMINI_API_KEY is not set in .env (use --fake for an offline dry run).");
    process.exit(1);
  }

  const db = await openDb(cfg);
  try {
    await ingest(cfg, db);
    const baseModel = values.fake ? fakeRefineModel : geminiModel(llm);
    const modelName = values.fake ? "fake" : llm.modelReason;
    const model = values.fake
      ? baseModel
      : loggedModel(baseModel, chdbLog(db), { dataset: cfg.dataset, purpose: "reasoning" }, llm.apiKey);

    const runOpts = {
      maxIterations: Number(values.iterations ?? 3),
      targetCulprits: Number(values.target ?? (cfg.dataset === "practice" ? 6 : 20)),
      focus: values.focus,
      persistLeads: Boolean(values["persist-leads"]),
    };

    let lastFp = stateFingerprint(cfg);
    await runOnce(cfg, db, model, modelName, runOpts);

    if (values.watch) {
      const intervalSec = Math.max(10, Number(values.interval ?? 30));
      console.log(
        `\n[refine] Watching ${cfg.dataset} every ${intervalSec}s for new PBC documents or leads (Ctrl+C to stop)...`,
      );
      while (true) {
        await Bun.sleep(intervalSec * 1000);
        const fp = stateFingerprint(cfg);
        if (fp === lastFp) continue;
        lastFp = fp;
        console.log(
          `\n[refine] Detected updated cache/state at ${new Date().toISOString()} — running next refinement cycle...`,
        );
        await runOnce(cfg, db, model, modelName, runOpts);
      }
    }
  } finally {
    db.close();
  }
}
