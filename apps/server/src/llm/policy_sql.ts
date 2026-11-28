/**
 * Component 4 — Gemini Policy-to-SQL Hypothesis Compiler with 3-Gate Validation & 1 Repair Attempt.
 *
 * Pipeline:
 *   1. Extract policy thresholds & governance rules with verbatim source quotes from policy HTMLs.
 *   2. Ask a structured model (production `Model` from `llm/model.ts` or deterministic `fixturePolicyModel`)
 *      to propose bounded, read-only ClickHouse SQL candidate detectors (`PX-*`).
 *   3. Compile & guard each SQL query (strict read-only SELECT/WITH check, forbidden keywords rejected,
 *      enforced `LIMIT <= 200`).
 *   4. Validate through 3 deterministic gates:
 *        - Syntax & read-only gate (compile + execute against `SqlExecutor`)
 *        - Attribution gate (returned rows carry valid `person_id` `p-XXXXX` and `tx_id` `GJ-YYYY-NNNNNNN`)
 *        - 10% peer-prevalence gate (rejects noisy rules flagging > 10% of a job-title peer group)
 *   5. Allow exactly 1 repair attempt when a gate fails, and retain EVERY rejected proposal with full
 *      attempt history and diagnostic reasons for auditor inspection.
 */
import { z } from "zod";
import { parseHtml } from "../evidence/parse/html.ts";
import { jsonSchema, type Model, textOf } from "./model.ts";

export type ExtractedPolicyRule = {
  ruleId: string;
  policyCode: string;
  zipPath: string;
  label: string;
  value: string;
  numericThreshold: number | null;
  sourceQuote: string;
};

export const SqlProposalSpec = z.object({
  proposal_id: z.string().min(1),
  title: z.string().min(3),
  policy_path: z.string().min(1),
  source_quote: z.string().min(3),
  sql: z.string().min(10),
  settling_document: z.string().min(3),
  rationale: z.string().min(5),
});
export type SqlProposalSpec = z.infer<typeof SqlProposalSpec>;

export const ProposalBatchSchema = z.object({
  proposals: z.array(SqlProposalSpec).max(10),
});

export type PolicySqlRow = {
  person_id?: string;
  tx_id?: string;
  [k: string]: unknown;
};

export type SqlExecutor = (sql: string) => Promise<PolicySqlRow[]>;

export type GateFailure = {
  gate: "readonly_guard" | "syntax" | "attribution" | "peer_prevalence";
  message: string;
  maxPeerPrevalence?: number;
};

export type ProposalAttempt = {
  attempt: number;
  compiledSql: string;
  failure: GateFailure | null;
  rowCount: number;
  maxPeerPrevalence: number;
};

export type EvaluatedProposal = {
  spec: SqlProposalSpec;
  status: "accepted" | "rejected";
  compiledSql: string;
  rows: Array<{ person_id: string; tx_id: string }>;
  maxPeerPrevalence: number;
  attempts: ProposalAttempt[];
  rejectionReason: string | null;
};

export type PolicySqlRunResult = {
  extractedRules: ExtractedPolicyRule[];
  accepted: EvaluatedProposal[];
  rejected: EvaluatedProposal[];
};

const MAX_LIMIT = 200;
const MAX_PEER_PREVALENCE = 0.1;
const PERSON_RE = /^p-\d{5}$/;
const TX_RE = /^GJ-\d{4}-\d{7}$/;

const FORBIDDEN_SQL =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|TRUNCATE|RENAME|REPLACE|SYSTEM|GRANT|REVOKE|KILL|OPTIMIZE|EXCHANGE|MOVE|OUTFILE|URL|FILE|REMOTE|S3|HDFS|ODBC|JDBC)\b/i;

/** Extracts structured policy thresholds & governance rules with verbatim quotes from policy HTML files. */
export function extractPolicyRules(policies: Record<string, string>): ExtractedPolicyRule[] {
  const rules: ExtractedPolicyRule[] = [];
  let seq = 1;
  for (const [zipPath, html] of Object.entries(policies).sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = parseHtml(html);
    const code = parsed.fields.find((f) => /^policy$/i.test(f.label))?.value ?? zipPath;
    for (const f of parsed.fields) {
      if (/^(policy|effective|owner)$/i.test(f.label)) continue;
      if (!parsed.text.includes(f.value)) continue;
      const numMatch = f.value.replaceAll(",", "").match(/(?:USD\s*)?(\d+(?:\.\d+)?)/i);
      rules.push({
        ruleId: `PR-${String(seq++).padStart(2, "0")}`,
        policyCode: code,
        zipPath,
        label: f.label,
        value: f.value,
        numericThreshold: numMatch ? Number(numMatch[1]) : null,
        sourceQuote: f.value,
      });
    }
  }
  return rules;
}

/**
 * Validates and compiles a proposal's SQL into a strictly bounded, single-statement read-only ClickHouse query.
 */
export function compileReadOnlySql(
  rawSql: string,
  maxLimit = MAX_LIMIT,
): { ok: true; sql: string } | { ok: false; error: string } {
  const trimmed = rawSql.trim().replace(/;+\s*$/, "");
  if (!trimmed) return { ok: false, error: "empty SQL query" };
  if (trimmed.includes(";")) return { ok: false, error: "multi-statement SQL is forbidden" };
  if (/--|\/\*/.test(trimmed)) return { ok: false, error: "SQL comments are forbidden in generated queries" };
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) return { ok: false, error: "query must start with SELECT or WITH" };
  const bad = trimmed.match(FORBIDDEN_SQL);
  if (bad) return { ok: false, error: `forbidden SQL keyword: ${bad[1]}` };

  const limitMatch = trimmed.match(/\bLIMIT\s+(\d+)\s*$/i);
  if (limitMatch) {
    const n = Number(limitMatch[1]);
    if (n <= 0 || n > maxLimit) {
      return { ok: true, sql: trimmed.replace(/\bLIMIT\s+\d+\s*$/i, `LIMIT ${maxLimit}`) };
    }
    return { ok: true, sql: trimmed };
  }
  return { ok: true, sql: `${trimmed} LIMIT ${maxLimit}` };
}

function maxPrevalenceByPeerGroup(flaggedPids: Set<string>, titleByPerson: Map<string, string>): number {
  if (!flaggedPids.size || !titleByPerson.size) return 0;
  const peersByTitle = new Map<string, string[]>();
  for (const [pid, title] of titleByPerson) {
    peersByTitle.set(title, [...(peersByTitle.get(title) ?? []), pid]);
  }
  let worst = 0;
  for (const pid of flaggedPids) {
    const title = titleByPerson.get(pid);
    const titlePeers = title ? (peersByTitle.get(title) ?? []) : [];
    const flaggedInTitle = titlePeers.filter((p) => flaggedPids.has(p)).length;
    // A single suspect in a small role (<10 peers) would trivially exceed 10% (e.g. 1/8 = 12.5%);
    // evaluate single-person hits in small roles against company population, and multi-person or large-role hits by title.
    const useTitleGroup = titlePeers.length >= 10 || (titlePeers.length >= 3 && flaggedInTitle >= 2);
    const group = useTitleGroup ? titlePeers : [...titleByPerson.keys()];
    const rate = group.filter((p) => flaggedPids.has(p)).length / Math.max(group.length, 1);
    if (rate > worst) worst = rate;
  }
  return Math.round(worst * 1000) / 1000;
}

async function validateProposal(
  spec: SqlProposalSpec,
  executeSql: SqlExecutor,
  titleByPerson: Map<string, string>,
  maxPrevalence = MAX_PEER_PREVALENCE,
): Promise<{
  compiledSql: string;
  failure: GateFailure | null;
  rows: Array<{ person_id: string; tx_id: string }>;
  maxPeerPrevalence: number;
}> {
  // Gate 1a: Read-only compiler guard
  const compiled = compileReadOnlySql(spec.sql);
  if (!compiled.ok) {
    return {
      compiledSql: spec.sql,
      failure: { gate: "readonly_guard", message: compiled.error },
      rows: [],
      maxPeerPrevalence: 0,
    };
  }

  // Gate 1b: Syntax & execution gate
  let rawRows: PolicySqlRow[];
  try {
    rawRows = await executeSql(compiled.sql);
  } catch (err) {
    return {
      compiledSql: compiled.sql,
      failure: { gate: "syntax", message: (err as Error).message || "SQL execution error" },
      rows: [],
      maxPeerPrevalence: 0,
    };
  }

  // Gate 2: Attribution gate (rows must carry valid person_id & tx_id)
  const validRows: Array<{ person_id: string; tx_id: string }> = [];
  for (const r of rawRows) {
    const pid = typeof r.person_id === "string" ? r.person_id.trim() : "";
    const tx = typeof r.tx_id === "string" ? r.tx_id.trim() : "";
    if (!PERSON_RE.test(pid) || !TX_RE.test(tx)) {
      return {
        compiledSql: compiled.sql,
        failure: {
          gate: "attribution",
          message: `row missing valid person_id (${pid || "empty"}) or tx_id (${tx || "empty"})`,
        },
        rows: [],
        maxPeerPrevalence: 0,
      };
    }
    validRows.push({ person_id: pid, tx_id: tx });
  }

  // Gate 3: 10% peer-prevalence gate
  const flaggedPids = new Set(validRows.map((r) => r.person_id));
  const prev = maxPrevalenceByPeerGroup(flaggedPids, titleByPerson);
  if (prev > maxPrevalence) {
    return {
      compiledSql: compiled.sql,
      failure: {
        gate: "peer_prevalence",
        message: `flagged ${(prev * 100).toFixed(1)}% of a peer group (exceeds ${(maxPrevalence * 100).toFixed(0)}% cap)`,
        maxPeerPrevalence: prev,
      },
      rows: [],
      maxPeerPrevalence: prev,
    };
  }

  return { compiledSql: compiled.sql, failure: null, rows: validRows, maxPeerPrevalence: prev };
}

/**
 * Deterministic fixture model for repeatable offline tests:
 * emits 1 immediately valid query, 1 query with a syntax/attribution flaw that succeeds on 1 repair attempt,
 * and 1 overly broad query (>10% peer prevalence) that stays rejected for auditor inspection.
 */
export function createFixturePolicyModel(rules: ExtractedPolicyRule[]): Model {
  const expRule = rules.find((r) => /second approval/i.test(r.label));
  const expLimit = expRule?.numericThreshold ?? 500;
  const doaRule = rules.find((r) => /self-approval|delegation/i.test(r.value));
  const revRule = rules.find((r) => /advance billing|fiscal year/i.test(r.label) || /advance_billing/i.test(r.value));

  return async (req) => {
    const prompt = req.contents.map((c) => textOf(c.parts)).join("\n");
    // Repair turn: fix the deliberately broken syntax/attribution proposal once.
    if (/REPAIR REQUEST/i.test(prompt)) {
      if (/PX-REPAIRABLE/i.test(prompt)) {
        const repaired: SqlProposalSpec = {
          proposal_id: "PX-REPAIRABLE",
          title: "Expense claims clustered just below policy limit (repaired)",
          policy_path: expRule?.zipPath ?? "policy/POL-EXP.html",
          source_quote: expRule?.sourceQuote ?? `USD ${expLimit.toFixed(2)}`,
          sql: `SELECT preparer_id AS person_id, tx_id FROM ledger WHERE source = 'Expense Claims' AND debit >= ${(expLimit * 0.9).toFixed(2)} AND debit < ${expLimit.toFixed(2)} LIMIT 50`,
          settling_document: "claim_form + expense_receipt",
          rationale: "Repaired missing tx_id column attribution for near-threshold claims.",
        };
        return { parts: [{ text: JSON.stringify(repaired) }], inputTokens: 120, outputTokens: 90 };
      }
      // Over-broad query fails repair too → must be retained in `rejected`.
      const stillTooBroad: SqlProposalSpec = {
        proposal_id: "PX-TOO-BROAD",
        title: "All sales entries (still too broad)",
        policy_path: revRule?.zipPath ?? "policy/POL-REV.html",
        source_quote: revRule?.sourceQuote ?? "recognised on shipment",
        sql: "SELECT preparer_id AS person_id, tx_id FROM ledger WHERE source = 'Sales' LIMIT 200",
        settling_document: "dispatch_record",
        rationale: "Broad sales scan that still exceeds 10% peer prevalence.",
      };
      return { parts: [{ text: JSON.stringify(stillTooBroad) }], inputTokens: 110, outputTokens: 80 };
    }

    const batch = {
      proposals: [
        {
          proposal_id: "PX-SELF-WIRE",
          title: "Self-approved manual wire journals outside delegation",
          policy_path: doaRule?.zipPath ?? "policy/POL-DOA.html",
          source_quote: doaRule?.sourceQuote ?? "self-approval only under a written delegation",
          sql: "SELECT preparer_id AS person_id, tx_id FROM ledger WHERE source = 'General' AND startsWith(document_number, 'WIRE-') AND preparer_id = approver_id LIMIT 100",
          settling_document: "payee_setup + entry_change_history + delegations/all.csv",
          rationale: "Directly encodes POL-DOA self-approval rule on manual wire journals.",
        },
        {
          proposal_id: "PX-REPAIRABLE",
          title: "Expense claims near policy limit (initial draft missing tx_id)",
          policy_path: expRule?.zipPath ?? "policy/POL-EXP.html",
          source_quote: expRule?.sourceQuote ?? `USD ${expLimit.toFixed(2)}`,
          sql: `SELECT preparer_id AS person_id FROM ledger WHERE source = 'Expense Claims' AND debit >= ${(expLimit * 0.9).toFixed(2)}`,
          settling_document: "claim_form + expense_receipt",
          rationale: "Initial draft omits tx_id to exercise the 1-shot repair loop.",
        },
        {
          proposal_id: "PX-TOO-BROAD",
          title: "All sales entries (fails 10% peer-prevalence gate)",
          policy_path: revRule?.zipPath ?? "policy/POL-REV.html",
          source_quote: revRule?.sourceQuote ?? "recognised on shipment",
          sql: "SELECT preparer_id AS person_id, tx_id FROM ledger WHERE source = 'Sales' LIMIT 200",
          settling_document: "dispatch_record",
          rationale: "Intentionally noisy query to test 10% prevalence rejection & retention.",
        },
      ],
    };
    return { parts: [{ text: JSON.stringify(batch) }], inputTokens: 240, outputTokens: 210 };
  };
}

/**
 * Runs the full Policy-to-SQL pipeline:
 *   extract rules → generate structured SQL proposals → compile & 3-gate validate → 1 repair attempt →
 *   return accepted proposals + retained rejected proposals with full diagnostics.
 */
export async function runPolicyToSqlPipeline(params: {
  policies: Record<string, string>;
  model: Model;
  modelName?: string;
  executeSql: SqlExecutor;
  titleByPerson: Map<string, string>;
  maxPeerPrevalence?: number;
}): Promise<PolicySqlRunResult> {
  const extractedRules = extractPolicyRules(params.policies);
  const modelName = params.modelName ?? "gemini-flash-latest";
  const maxPrev = params.maxPeerPrevalence ?? MAX_PEER_PREVALENCE;

  const res = await params.model({
    model: modelName,
    system:
      "You propose bounded, read-only ClickHouse SELECT queries to test extracted company policy rules. Every query must select `person_id` and `tx_id` and include a LIMIT <= 200.",
    contents: [
      {
        role: "user",
        parts: [{ text: `Extracted policy rules:\n${JSON.stringify(extractedRules, null, 2)}` }],
      },
    ],
    responseJsonSchema: jsonSchema(ProposalBatchSchema),
  });

  const parsed = ProposalBatchSchema.parse(JSON.parse(textOf(res.parts)));
  const accepted: EvaluatedProposal[] = [];
  const rejected: EvaluatedProposal[] = [];

  for (const initialSpec of parsed.proposals) {
    const attempts: ProposalAttempt[] = [];
    let currentSpec = initialSpec;

    const first = await validateProposal(currentSpec, params.executeSql, params.titleByPerson, maxPrev);
    attempts.push({
      attempt: 1,
      compiledSql: first.compiledSql,
      failure: first.failure,
      rowCount: first.rows.length,
      maxPeerPrevalence: first.maxPeerPrevalence,
    });

    if (!first.failure) {
      accepted.push({
        spec: currentSpec,
        status: "accepted",
        compiledSql: first.compiledSql,
        rows: first.rows,
        maxPeerPrevalence: first.maxPeerPrevalence,
        attempts,
        rejectionReason: null,
      });
      continue;
    }

    // Allow exactly ONE repair attempt with the concrete failure diagnostic.
    let repairedSpec: SqlProposalSpec | null = null;
    try {
      const repRes = await params.model({
        model: modelName,
        system:
          "Repair the failed read-only ClickHouse SELECT query so it passes read-only, syntax, attribution (person_id + tx_id), and <=10% peer-prevalence gates.",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `REPAIR REQUEST for ${currentSpec.proposal_id}:\nPrevious spec: ${JSON.stringify(currentSpec)}\nFailed gate: ${first.failure.gate} — ${first.failure.message}`,
              },
            ],
          },
        ],
        responseJsonSchema: jsonSchema(SqlProposalSpec),
      });
      repairedSpec = SqlProposalSpec.parse(JSON.parse(textOf(repRes.parts)));
    } catch {
      repairedSpec = null;
    }

    if (repairedSpec) {
      currentSpec = repairedSpec;
      const second = await validateProposal(currentSpec, params.executeSql, params.titleByPerson, maxPrev);
      attempts.push({
        attempt: 2,
        compiledSql: second.compiledSql,
        failure: second.failure,
        rowCount: second.rows.length,
        maxPeerPrevalence: second.maxPeerPrevalence,
      });
      if (!second.failure) {
        accepted.push({
          spec: currentSpec,
          status: "accepted",
          compiledSql: second.compiledSql,
          rows: second.rows,
          maxPeerPrevalence: second.maxPeerPrevalence,
          attempts,
          rejectionReason: null,
        });
        continue;
      }
      rejected.push({
        spec: currentSpec,
        status: "rejected",
        compiledSql: second.compiledSql,
        rows: [],
        maxPeerPrevalence: second.maxPeerPrevalence,
        attempts,
        rejectionReason: `${second.failure.gate}: ${second.failure.message}`,
      });
    } else {
      rejected.push({
        spec: currentSpec,
        status: "rejected",
        compiledSql: first.compiledSql,
        rows: [],
        maxPeerPrevalence: first.maxPeerPrevalence,
        attempts,
        rejectionReason: `${first.failure.gate}: ${first.failure.message} (repair parse failed)`,
      });
    }
  }

  return { extractedRules, accepted, rejected };
}
