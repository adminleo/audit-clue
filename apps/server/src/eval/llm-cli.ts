/**
 * `bun run eval:llm [--dataset practice] [--leads 10] [--max-calls 40] [--fake]`: the Gemini review layer
 * (eval/llm-review.ts) over the golden accusations and the top leads. Report only: it never changes a verdict,
 * a lead or a case, and it is not part of the CI gate. `--fake` uses a deterministic stand-in model (no network).
 * Without GEMINI_API_KEY it says so and exits 0. Writes state/eval/llm-review.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Lead } from "@audit-clue/contracts";
import { loadConfig, ROOT } from "../config.ts";
import { openDb } from "../db.ts";
import { ensureDetectorLeads } from "../detectors/run.ts";
import { replayGolden } from "../evidence/golden.ts";
import { ingest } from "../ingest/index.ts";
import { geminiModel, loadLlmConfig, type Model } from "../llm/model.ts";
import { parseHtml } from "../evidence/parse/html.ts";
import { confinedPath, inside } from "../safe-path.ts";
import { type EntryLine, entryText, Reviewer, reviewAccusation, reviewLead } from "./llm-review.ts";

/** Stand-in for CI and smoke runs: supported when documents are cited, settles on the first candidate entry. */
export const fakeModel: Model = async (req) => {
  const text = req.contents.map((c) => c.parts.map((p) => ("text" in p ? p.text : "")).join("")).join("");
  const answer = text.startsWith("Accusation:")
    ? {
        core_supported: text.includes("--- Document "),
        supported: text.includes("--- Document "),
        uncovered_claims: [],
        innocent_explanation: "",
        settling_document: "",
      }
    : {
        innocent_explanation: "a legitimate business reason",
        settling_entry: text.match(/Candidate entries \(request one\):\n- (\S+):/)?.[1] ?? "",
        explanation_faithful: true,
        unsupported_statements: [],
      };
  return { parts: [{ text: JSON.stringify(answer) }], inputTokens: 0, outputTokens: 0 };
};

type AccRow = {
  proof: string;
  correct: boolean | null;
  supported: boolean;
  core_supported: boolean;
  uncovered: number;
  innocent_explanation: string;
};
type LeadRow = {
  lead_id: string;
  plan_first: string;
  settling_entry: string;
  plan_matches: boolean;
  settling_is_candidate: boolean;
  explanation_faithful: boolean;
  unsupported_statements: string[];
};

const { values } = parseArgs({
  options: {
    dataset: { type: "string" },
    leads: { type: "string" },
    "max-calls": { type: "string" },
    fake: { type: "boolean" },
  },
});
const cfg = loadConfig(values.dataset ?? "practice");
// Review prompts carry whole documents: allow longer answers than the app's interactive calls.
const llm = loadLlmConfig({ ...Bun.env, GEMINI_TIMEOUT_MS: Bun.env.GEMINI_TIMEOUT_MS ?? "90000" });
if (!values.fake && !llm.apiKey) {
  console.log("eval:llm: GEMINI_API_KEY is not set; nothing reviewed (use --fake for a dry run).");
  process.exit(0);
}
const model = values.fake ? fakeModel : geminiModel(llm);
const modelName = values.fake ? "fake" : llm.modelReason;
const cacheDir = join(ROOT, "state", "eval", "llm-cache");
const reviewer = new Reviewer(model, modelName, cacheDir, Number(values["max-calls"] ?? 40));

const db = await openDb(cfg);
await ingest(cfg, db);

const ENTRY_SQL = `SELECT tx_id, toString(min(posting_date)) AS day, any(toString(source)) AS source, any(memo) AS memo,
    sum(toFloat64(ifNull(debit, 0))) AS amount, any(preparer) AS preparer, any(approver) AS approver
  FROM ledger WHERE tx_id IN {t:Array(String)} GROUP BY tx_id ORDER BY tx_id`;
const entryLines = (txs: string[]) => (txs.length ? db.rows<EntryLine>(ENTRY_SQL, { t: txs.slice(0, 30) }) : []);
const recordsDir = join(cfg.dataDir, "records");
const MAX_RECORD_CHARS = 8000;

/** Free records a text cites by path (policy/…, disclosures/all.csv, company/…): read locally, never requested. */
function citedRecords(text: string): string[] {
  const paths = [
    ...new Set(
      text.match(
        /\b(?:policy|company|disclosures|delegations|authority_matrix|access_rights)\/[\w.-]+\.(?:html|csv)\b/g,
      ) ?? [],
    ),
  ];
  return paths.flatMap((rel) => {
    try {
      const raw = readFileSync(confinedPath([recordsDir], join(recordsDir, rel)), "utf8");
      const body = rel.endsWith(".html") ? parseHtml(raw).text : raw;
      return [`--- ${rel} ---\n${body.slice(0, MAX_RECORD_CHARS)}`];
    } catch {
      return [];
    }
  });
}

try {
  const people = new Map(
    (
      await db.rows<{ person_id: string; name: string; title: string }>("SELECT person_id, name, title FROM persons")
    ).map((p) => [p.person_id, `${p.name}, ${p.title}`]),
  );

  // 1. Accusations: the golden set (our real accusations), when this machine has it.
  const golden = await replayGolden(cfg, db);
  const accusations: AccRow[] = [];
  for (const row of golden) {
    // Context the accusation relies on besides the documents: staff rows of the people it names, the free records
    // it cites, and the ledger lines of its entries.
    const named = [...people].filter(
      ([id, label]) => row.reasoning.includes(id) || row.reasoning.includes(label.split(",")[0]!),
    );
    const context = [
      ...named.map(([id, label]) => `Staff record: ${id} ${label}`),
      ...citedRecords(row.reasoning).filter((r) => !r.startsWith("--- company/staff-directory")),
      `Ledger lines:\n${(await entryLines(row.transaction_ids)).map(entryText).join("\n")}`,
    ].join("\n\n");
    const review = await reviewAccusation(reviewer, { ...row, context });
    if (!review) continue;
    accusations.push({
      proof: row.verdict.verdict,
      correct: row.correct,
      supported: review.supported,
      core_supported: review.core_supported,
      uncovered: review.uncovered_claims.length,
      innocent_explanation: review.innocent_explanation,
    });
  }

  // 2 + 3. The top leads: devil's advocate and explanation check.
  const leadsPath = inside(cfg.stateDir, "leads.json");
  if (!existsSync(leadsPath)) await ensureDetectorLeads(cfg, db);
  const leads = existsSync(leadsPath) ? Lead.array().parse(JSON.parse(readFileSync(leadsPath, "utf8"))) : [];
  const top = leads.filter((l) => l.candidate_tx.length).slice(0, Number(values.leads ?? 10));
  const leadReviews: LeadRow[] = [];
  for (const lead of top) {
    const txs = lead.candidate_tx.map((c) => c.tx_id);
    // The ledger lines behind every signal, not just the candidates, so statistics can be checked against them.
    const entries = await entryLines([...new Set([...txs, ...lead.signals.flatMap((s) => s.tx_ids)])]);
    const who = lead.person_id ? (people.get(lead.person_id) ?? lead.person_id) : (lead.subject?.label ?? lead.lead_id);
    const review = await reviewLead(
      reviewer,
      lead,
      who,
      entries,
      lead.person_id ? (people.get(lead.person_id) ?? "") : "",
    );
    if (!review) continue;
    leadReviews.push({
      lead_id: lead.lead_id,
      plan_first: txs[0]!,
      settling_entry: review.settling_entry,
      plan_matches: review.settling_entry === txs[0],
      settling_is_candidate: txs.includes(review.settling_entry),
      explanation_faithful: review.explanation_faithful,
      unsupported_statements: review.unsupported_statements,
    });
  }

  const proven = accusations.filter((a) => a.proof === "proven");
  const report = {
    at: new Date().toISOString(),
    model: modelName,
    calls: { new: reviewer.calls, cached: reviewer.cached, skipped_by_cap: reviewer.skipped, failed: reviewer.failed },
    tokens: { input: reviewer.inputTokens, output: reviewer.outputTokens },
    accusations: {
      reviewed: accusations.length,
      proof_proven_and_reader_agrees: proven.filter((a) => a.core_supported).length,
      proof_proven_every_claim_covered: proven.filter((a) => a.supported).length,
      uncovered_claims: accusations.reduce((n, a) => n + a.uncovered, 0),
      proof_proven: proven.length,
      reader_supports_but_proof_does_not: accusations.filter((a) => a.core_supported && a.proof !== "proven").length,
      // Local only: the organizer's verdicts, never sent to the model.
      reader_supported_correct: accusations.filter((a) => a.core_supported && a.correct === true).length,
      reader_supported_wrong: accusations.filter((a) => a.core_supported && a.correct === false).length,
    },
    leads: {
      reviewed: leadReviews.length,
      plan_first_entry_matches: leadReviews.filter((l) => l.plan_matches).length,
      reader_picks_a_candidate: leadReviews.filter((l) => l.settling_is_candidate).length,
      explanation_faithful: leadReviews.filter((l) => l.explanation_faithful).length,
      disagreements: leadReviews.filter((l) => !l.plan_matches || !l.explanation_faithful),
    },
  };
  mkdirSync(join(ROOT, "state", "eval"), { recursive: true });
  writeFileSync(join(ROOT, "state", "eval", "llm-review.json"), JSON.stringify(report, null, 2) + "\n");

  const a = report.accusations;
  const l = report.leads;
  console.log(
    `Gemini review (${modelName}), report only: ${reviewer.calls} new calls, ${reviewer.cached} cached, ${reviewer.skipped} over the cap, ${reviewer.failed} failed`,
  );
  console.log(
    `Accusations: ${a.reviewed} reviewed; core allegation backed for ${a.proof_proven_and_reader_agrees} of ${a.proof_proven} proven (every claim covered: ${a.proof_proven_every_claim_covered}, ${a.uncovered_claims} uncovered claims in all); ` +
      `supports ${a.reader_supports_but_proof_does_not} the proof check does not; supports ${a.reader_supported_correct} correct and ${a.reader_supported_wrong} wrong (organizer)`,
  );
  console.log(
    `Leads: ${l.reviewed} reviewed; the reader's settling entry is our first request for ${l.plan_first_entry_matches}, one of our candidates for ${l.reader_picks_a_candidate}; ` +
      `explanation faithful for ${l.explanation_faithful}`,
  );
  console.log(`Details: state/eval/llm-review.json`);
} finally {
  db.close();
}
