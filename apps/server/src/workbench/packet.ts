/**
 * The evidence packet behind a second opinion: everything the workbench knows about one case, built in code,
 * each item carrying the `source_id` the evidence drawer opens. The model may cite only these sources.
 *
 * Its centre is the job baseline: for every red flag, how many people with the same job title trip it too. A
 * pattern most of a job title shares is the job; one only this person shows is not.
 */
import { createHash } from "node:crypto";
import { criterionOf, type JobBaseline, jobReading, type WbCaseFile, type WbSourceRef } from "@audit-clue/contracts";
import type { CaseContext } from "./cases.ts";
import { personPage } from "./people.ts";
import { rightsOf, actAlone } from "./rules.ts";
import type { Hit } from "./tests.ts";
import { personActivity } from "./sources.ts";

const HITS_PER_FLAG = 15;
const DOCUMENTS = 40;

export type Packet = {
  case_id: string;
  person_id: string;
  /** What the model reads. */
  data: Record<string, unknown>;
  /** Every source the model may cite, by source_id. */
  sources: Map<string, WbSourceRef>;
  baseline: JobBaseline[];
  /** Requests from the plan that would settle the case. */
  plan: { suggestion_id: string; label: string; units: number }[];
  entries: number;
  documents: number;
  /** Changes when anything in `data` changes: a cached opinion on another hash is stale. */
  hash: string;
};

export async function buildPacket(ctx: CaseContext, file: WbCaseFile): Promise<Packet> {
  const { a } = ctx;
  const personId = file.card.person_id;
  const person = a.facts.people.get(personId)!;
  const sources = new Map<string, WbSourceRef>();
  const cite = (source_id: string, label: string) => {
    if (!sources.has(source_id)) sources.set(source_id, { source_id, label });
    return source_id;
  };
  const ref = (s: WbSourceRef | null) => (s ? cite(s.source_id, s.label) : null);

  const page = personPage(a.facts, personId, actAlone(a.facts), [
    { case_id: file.card.case_id, state: file.card.state },
  ]);
  const { rights, limit } = rightsOf(a.facts, personId);

  // Red flags the person appears on, as the one who acted or as the one who only keyed or approved.
  const peers = [...a.facts.people.values()].filter((p) => p.title === person.title);
  const entries = new Set<string>();
  const baseline: JobBaseline[] = [];
  const flags = a.runs.flatMap((run) => {
    const mine = run.hits.filter((h) => h.actors.includes(personId) || h.keyed.includes(personId));
    if (!mine.length) return [];
    const { tag, counts } = criterionOf(run);
    const acted = mine.some((h) => !h.explained && h.actors.includes(personId));
    const role = acted ? ("actor" as const) : ("keyed" as const);
    const flaggedPeers = new Set(
      run.hits
        .flatMap((h) => (h.explained ? [] : h.actors))
        .filter((p) => a.facts.people.get(p)?.title === person.title),
    );
    const testSource = cite(`test:${run.test_id}`, `${tag}: everyone`);
    const line: JobBaseline = {
      test_id: run.test_id,
      tag,
      title: person.title,
      peers: peers.length,
      peers_flagged: flaggedPeers.size,
      role,
      source: { source_id: testSource, label: `${tag}: everyone` },
    };
    // Two red flags on one criterion (a test and a detector) are one baseline row: the one where the person acted.
    const same = baseline.findIndex((b) => b.tag === tag);
    if (same < 0) baseline.push(line);
    else if (
      line.role === "actor" &&
      (baseline[same]!.role === "keyed" || line.peers_flagged > baseline[same]!.peers_flagged)
    )
      baseline[same] = line;
    const ordered = [...mine].sort((x, y) => Number(!!x.explained) - Number(!!y.explained) || y.amount - x.amount);
    const open = mine.filter((h) => !h.explained);
    const hit = (h: Hit) => {
      for (const t of h.tx_ids) entries.add(t);
      return {
        source_id: h.tx_ids[0] ? cite(`tx:${h.tx_ids[0]}`, h.tx_ids[0]) : null,
        day: h.day,
        amount: Math.round(h.amount * 100) / 100,
        detail: h.detail,
        this_person: h.actors.includes(personId) ? "acted" : "keyed or approved only",
        explained: h.explained,
      };
    };
    return [
      {
        red_flag: run.title,
        tag,
        counts_as_independent_signal: counts,
        role,
        rule: run.rule,
        rows_source_id: cite(`hits:${run.test_id}:${personId}`, `${tag} rows`),
        open_hits: open.length,
        explained_hits: mine.length - open.length,
        open_amount: Math.round(open.reduce((s, h) => s + h.amount, 0)),
        hits: ordered.slice(0, HITS_PER_FLAG).map(hit),
        job_baseline: `${flaggedPeers.size} of ${peers.length} people titled ${person.title} acted on an open hit of this red flag: ${jobReading(line)}`,
        job_baseline_source_id: testSource,
      },
    ];
  });

  const activity = await personActivity(a, personId);
  const documents = ctx.evidence
    .filter((e) => e.document_id && (e.person_id === personId || (e.tx_id && entries.has(e.tx_id))))
    .slice(0, DOCUMENTS)
    .map((e) => ({
      source_id: cite(`doc:${e.document_id}`, `document ${e.document_id}`),
      entry: e.tx_id,
      field: e.field,
      value: e.extracted_value,
      stance: e.stance,
      quote: e.quote,
    }));

  const plan = ctx.suggestions
    .filter(
      (s) =>
        s.settles.includes(file.card.case_id) &&
        !s.tx_ids.every((t) => ctx.sentTx.has(t)) &&
        !ctx.decisions.latest({ kind: "suggestion", id: s.suggestion_id }, ["skip"]),
    )
    .map((s) => ({
      suggestion_id: s.suggestion_id,
      label: s.label,
      units: s.tx_ids.length,
      purpose: s.purpose,
      outcomes: s.outcomes,
    }));

  const q = (x: WbCaseFile["could"]) => ({ finding: x.finding, source_id: ref(x.source) });
  const data = {
    question: "Knowing involvement, or an employee doing their job?",
    company: a.engagement,
    person: {
      name: person.name,
      title: person.title,
      department: person.department,
      manager: file.manager,
      approval_limit: limit === null ? null : Number.isFinite(limit) ? limit : "unlimited",
      access_rights: rights,
      people_with_this_title: peers.length,
      source_id: cite(`person:${personId}`, "staff directory"),
    },
    records: (page?.sections ?? []).map((s) => ({
      record: s.title,
      facts: s.facts.map((f) => `${f.label}: ${f.value}`),
      empty: s.empty,
      source_id: ref(s.source),
    })),
    case: {
      reason: file.card.reason,
      evidence_strength: file.card.strength,
      state: file.card.state,
      could_they: q(file.could),
      did_they: q(file.did),
      did_they_gain: q(file.gain),
      innocent_explanations_checked: file.explanations.map((e) => ({
        question: e.question,
        status: e.status,
        reason: e.reason,
        source_id: ref(e.source),
      })),
    },
    red_flags: flags,
    everyday_work: {
      note: "All entries this person prepared or approved, by ledger source: the job they do every day.",
      by_source: activity,
      source_id: cite(`activity:${personId}`, "everyday work"),
    },
    documents_read: documents,
    request_plan: plan,
  };
  return {
    case_id: file.card.case_id,
    person_id: personId,
    data,
    sources,
    baseline,
    plan: plan.map(({ suggestion_id, label, units }) => ({ suggestion_id, label, units })),
    entries: entries.size,
    documents: new Set(documents.map((d) => d.source_id)).size,
    hash: createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16),
  };
}
