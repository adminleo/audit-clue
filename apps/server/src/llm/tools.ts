/**
 * Function-calling tools for Gemini: read-only wrappers over our own server functions.
 * The guardrail is in code: only names on READ_ONLY_TOOLS can be built, and no dependency
 * passed in here can request documents, approve or accuse.
 */
import { z } from "zod";
import {
  type EvidenceItem,
  type Graph,
  type Lead,
  type LedgerEntry,
  LeadStatus,
  type PersonCase,
  type PlannerNext,
} from "@audit-clue/contracts";
import { type FunctionDeclaration, jsonSchema } from "./model.ts";

/** Everything the tools may read. Graph queries are optional until the graph workstream lands them. */
export type ToolDeps = {
  leads: () => Lead[];
  person: (personId: string) => Promise<PersonCase | null>;
  entry: (txId: string) => Promise<LedgerEntry | null>;
  evidence: () => EvidenceItem[];
  plannerNext: (leadId?: string) => PlannerNext | null;
  graphPath?: (from: string, to: string) => Promise<Graph | null>;
  sharedNodes?: (personIds: string[]) => Promise<Graph>;
};

export const READ_ONLY_TOOLS = [
  "list_leads",
  "get_person",
  "get_entry",
  "get_evidence",
  "planner_next",
  "get_graph_path",
  "get_shared_nodes",
] as const;

export type ToolName = (typeof READ_ONLY_TOOLS)[number];

export type Tool = {
  name: ToolName;
  description: string;
  parameters: z.ZodObject;
  run(args: unknown): Promise<unknown>;
};

const PersonId = z.string().regex(/^p-\d+$/);
const MAX_ITEMS = 40;

const leadSummary = (l: Lead) => ({
  lead_id: l.lead_id,
  person_id: l.person_id,
  subject: l.subject,
  pattern_id: l.pattern_id,
  hypothesis: l.hypothesis,
  suspicion_score: l.suspicion_score,
  status: l.status,
  signals: l.signals.map((s) => ({
    summary: s.summary,
    base_rate: s.base_rate,
    tx_ids: s.tx_ids.slice(0, 10),
    zip_paths: s.zip_paths.slice(0, 10),
  })),
  candidate_tx: l.candidate_tx,
  neighbours: l.neighbours,
});

const graphSummary = (g: Graph) => ({
  nodes: g.nodes.slice(0, MAX_ITEMS).map((n) => ({ id: n.id, type: n.type, label: n.label })),
  edges: g.edges.slice(0, MAX_ITEMS).map((e) => ({
    source: e.source,
    target: e.target,
    relation: e.relation,
    detail: e.detail,
    stance: e.stance,
    tx_ids: e.tx_ids?.slice(0, 5) ?? (e.tx_id ? [e.tx_id] : []),
    zip_path: e.zip_path ?? null,
    evidence_id: e.evidence_id,
  })),
  truncated: g.nodes.length > MAX_ITEMS || g.edges.length > MAX_ITEMS,
});

function tool<P extends z.ZodObject>(
  name: ToolName,
  description: string,
  parameters: P,
  run: (args: z.infer<P>) => unknown,
): Tool {
  return { name, description, parameters, run: async (args) => run(parameters.parse(args ?? {})) };
}

export function buildTools(deps: ToolDeps): Tool[] {
  const tools: Tool[] = [
    tool(
      "list_leads",
      "List suspicion leads (strongest first) with their signals, peer base rates and candidate transactions.",
      z.object({ status: LeadStatus.optional(), person_id: PersonId.optional() }),
      ({ status, person_id }) =>
        deps
          .leads()
          .filter((l) => (!status || l.status === status) && (!person_id || l.person_id === person_id))
          .slice(0, MAX_ITEMS)
          .map(leadSummary),
    ),
    tool(
      "get_person",
      "Case file of one employee: master data, leads, ledger entries they touched and their evidence graph.",
      z.object({ person_id: PersonId }),
      async ({ person_id }) => {
        const found = await deps.person(person_id);
        if (!found) return { error: `person ${person_id} not found` };
        return {
          person: found.person,
          leads: found.leads.map(leadSummary),
          entries_total: found.entries.length,
          entries: found.entries.slice(0, MAX_ITEMS).map((e) => ({
            tx_id: e.tx_id,
            posting_date: e.posting_date,
            memo: e.memo,
            preparer_id: e.preparer_id,
            approver_id: e.approver_id,
            lines: e.lines,
            document_ids: e.document_ids,
          })),
          graph: graphSummary(found.graph),
        };
      },
    ),
    tool(
      "get_entry",
      "One ledger entry by transaction ID (GJ-YYYY-NNNNNNN): lines, preparer, approver, linked people and documents.",
      z.object({ tx_id: z.string() }),
      async ({ tx_id }) => (await deps.entry(tx_id)) ?? { error: `entry ${tx_id} not found` },
    ),
    tool(
      "get_evidence",
      "Evidence items already extracted from received documents or the records zip, each with a verbatim quote.",
      z.object({
        lead_id: z.string().optional(),
        person_id: PersonId.optional(),
        tx_id: z.string().optional(),
        document_id: z.string().optional(),
      }),
      (f) =>
        deps
          .evidence()
          .filter(
            (e) =>
              (!f.lead_id || e.lead_id === f.lead_id) &&
              (!f.person_id || e.person_id === f.person_id) &&
              (!f.tx_id || e.tx_id === f.tx_id) &&
              (!f.document_id || e.document_id === f.document_id),
          )
          .slice(0, MAX_ITEMS),
    ),
    tool(
      "planner_next",
      "The document request the deterministic planner would make next (read-only: it does not request anything).",
      z.object({ lead_id: z.string().optional() }),
      ({ lead_id }) => deps.plannerNext(lead_id) ?? { next: null },
    ),
  ];
  const { graphPath, sharedNodes } = deps;
  if (graphPath) {
    tools.push(
      tool(
        "get_graph_path",
        "Shortest path in the evidence graph between two nodes (people, suppliers, bank accounts, addresses).",
        z.object({ from: z.string(), to: z.string() }),
        async ({ from, to }) => {
          const g = await graphPath(from, to);
          return g ? graphSummary(g) : { path: null };
        },
      ),
    );
  }
  if (sharedNodes) {
    tools.push(
      tool(
        "get_shared_nodes",
        "Nodes (bank accounts, addresses, suppliers) that two or more people are connected to.",
        z.object({ person_ids: z.array(PersonId).min(2).max(5) }),
        async ({ person_ids }) => graphSummary(await sharedNodes(person_ids)),
      ),
    );
  }
  for (const t of tools) {
    if (!(READ_ONLY_TOOLS as readonly string[]).includes(t.name)) throw new Error(`tool ${t.name} is not read-only`);
  }
  return tools;
}

export const declarations = (tools: Tool[]): FunctionDeclaration[] =>
  tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: jsonSchema(t.parameters) }));
