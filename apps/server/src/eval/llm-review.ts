/**
 * Second test layer: Gemini as an independent reader. Report only. The deterministic proof check stays the only
 * thing that decides, and nothing here accuses, clears or reorders.
 *
 * 1. Accusation review: does the cited evidence support each claim; which claim is not covered; the most plausible
 *    innocent explanation. Compared with the proof check's verdict.
 * 2. Devil's advocate on the top leads: argue the person's innocence and pick the one candidate entry whose
 *    documents would settle it. Compared with the entry our plan requests first.
 * 3. Explanation check: does the lead's plain-language text say anything its data does not show.
 *
 * Answers are cached by prompt (state/eval/llm-cache), so a re-run costs nothing, and at most `maxCalls` new calls
 * are made per run. Only documents already received and free data are sent; never the answer key.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { Lead } from "@audit-clue/contracts";
import { type Model, jsonSchema, textOf } from "../llm/model.ts";
import { inside } from "../safe-path.ts";

export const AccusationReview = z.object({
  core_supported: z
    .boolean()
    .describe(
      "true when the material given shows the core allegation: who acted, what they did, and the gain or the concealment",
    ),
  supported: z.boolean().describe("true when the cited evidence supports every factual claim of the accusation"),
  uncovered_claims: z.array(z.string()).describe("claims in the accusation that no cited document shows"),
  innocent_explanation: z.string().describe("the most plausible innocent explanation, or empty when none fits"),
  settling_document: z.string().describe("the document that would settle the remaining doubt, or empty"),
});
export type AccusationReview = z.infer<typeof AccusationReview>;

export const LeadReview = z.object({
  innocent_explanation: z.string().describe("the most plausible innocent explanation for this lead"),
  settling_entry: z.string().describe("the candidate entry (tx_id from the list) whose documents would settle it"),
  explanation_faithful: z.boolean().describe("true when the lead text states nothing its data does not show"),
  unsupported_statements: z.array(z.string()).describe("statements in the lead text its data does not show"),
});
export type LeadReview = z.infer<typeof LeadReview>;

const ACCUSATION_SYSTEM = `You are a forensic audit reviewer checking another auditor's accusation.
Judge only from what is given: the received documents, the free company records the accusation cites and the
ledger lines of its entries. Do not use outside knowledge and do not guess.
An accusation is supported only when the documents show each factual claim it makes.
Answer in the requested JSON.`;

const LEAD_SYSTEM = `You are a sceptical forensic audit reviewer. A detector flagged a person from ledger data only.
You see the ledger lines behind its signals and the person's staff record, not the whole ledger: a statistic over
many entries (a median, a count, a share) counts as unsupported only when the lines shown contradict it.
Argue the most plausible innocent explanation, then pick from the candidate entries the one whose supporting
documents would best confirm or refute the suspicion. Also check whether the lead text states anything the data
shown does not support. Answer in the requested JSON.`;

/** Asks the model for structured JSON; answers are cached by prompt and new calls are capped. */
export class Reviewer {
  calls = 0;
  cached = 0;
  skipped = 0;
  failed = 0;
  inputTokens = 0;
  outputTokens = 0;

  constructor(
    private readonly model: Model,
    private readonly modelName: string,
    private readonly cacheDir: string,
    private readonly maxCalls: number,
  ) {
    mkdirSync(cacheDir, { recursive: true });
  }

  async ask<T>(schema: z.ZodType<T>, system: string, user: string): Promise<T | null> {
    const key = createHash("sha256").update(`${this.modelName}\n${system}\n${user}`).digest("hex");
    const path = inside(this.cacheDir, `${key}.json`);
    if (existsSync(path)) {
      const hit = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
      if (hit.success) {
        this.cached++;
        return hit.data;
      }
    }
    if (this.calls >= this.maxCalls) {
      this.skipped++;
      return null;
    }
    this.calls++;
    let res: Awaited<ReturnType<Model>>;
    try {
      res = await this.model({
        model: this.modelName,
        system,
        contents: [{ role: "user", parts: [{ text: user }] }],
        responseJsonSchema: jsonSchema(schema),
      });
    } catch {
      // A timeout or HTTP error costs this one review, not the run.
      this.failed++;
      return null;
    }
    this.inputTokens += res.inputTokens;
    this.outputTokens += res.outputTokens;
    const parsed = schema.safeParse(JSON.parse(textOf(res.parts) || "null"));
    if (!parsed.success) return null;
    writeFileSync(path, JSON.stringify(parsed.data, null, 2) + "\n");
    return parsed.data;
  }
}

const MAX_DOC_CHARS = 6000;

export function accusationPrompt(a: {
  reasoning: string;
  transaction_ids: string[];
  documents: { document_id: string; filename: string; text: string }[];
  /** Free records the accusation cites (staff rows, policies, registers) and its ledger lines: 0 requests. */
  context?: string;
}): string {
  return [
    `Accusation:\n${a.reasoning}`,
    `Cited ledger entries: ${a.transaction_ids.join(", ")}`,
    ...(a.context ? [`Free records and ledger lines:\n${a.context}`] : []),
    ...a.documents.map((d) => `--- Document ${d.document_id} (${d.filename}) ---\n${d.text.slice(0, MAX_DOC_CHARS)}`),
  ].join("\n\n");
}

export type EntryLine = {
  tx_id: string;
  day: string;
  source: string;
  memo: string;
  amount: number;
  preparer: string;
  approver: string;
};

export const entryText = (e: EntryLine) =>
  `- ${e.tx_id} ${e.day} ${e.source} "${e.memo}" ${e.amount.toFixed(2)} prepared by ${e.preparer}, approved by ${e.approver || "-"}`;

/** `entries`: the ledger lines behind the lead's signals and candidates; `context`: the person's staff record. */
export function leadPrompt(lead: Lead, who: string, entries: EntryLine[], context = ""): string {
  const candidates = new Set(lead.candidate_tx.map((c) => c.tx_id));
  return [
    `Flagged: ${who}`,
    ...(context ? [`Staff record: ${context}`] : []),
    `Lead text: ${lead.hypothesis}`,
    `Signals:\n${lead.signals.map((s) => `- ${s.detector_id}: ${s.summary}`).join("\n")}`,
    `Candidate entries (request one):\n${lead.candidate_tx.map((c) => `- ${c.tx_id}: ${c.reason}`).join("\n")}`,
    `Ledger data for the candidate entries:\n${entries
      .filter((e) => candidates.has(e.tx_id))
      .map(entryText)
      .join("\n")}`,
    `Other ledger lines behind the signals:\n${
      entries
        .filter((e) => !candidates.has(e.tx_id))
        .map(entryText)
        .join("\n") || "-"
    }`,
  ].join("\n\n");
}

export async function reviewAccusation(r: Reviewer, a: Parameters<typeof accusationPrompt>[0]) {
  return r.ask(AccusationReview, ACCUSATION_SYSTEM, accusationPrompt(a));
}

export async function reviewLead(r: Reviewer, lead: Lead, who: string, entries: EntryLine[], context = "") {
  return r.ask(LeadReview, LEAD_SYSTEM, leadPrompt(lead, who, entries, context));
}
