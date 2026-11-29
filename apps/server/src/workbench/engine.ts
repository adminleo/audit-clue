/**
 * The workbench for one dataset: computes the analysis once, keeps auditor decisions in their log, and answers
 * every /api/wb/* question. Nothing here calls /pbc except `send`, which goes through the cached client.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  TX_PATTERN,
  type WbAround,
  type WbCaseFile,
  type WbDecision,
  type WbDecisionBody,
  type WbIntake,
  type WbIntakeDoc,
  type WbProgress,
  type WbReport,
  type WbRequests,
  type WbReturned,
  type WbRulebook,
  type WbSearchHit,
  type WbSent,
  type WbSendBody,
  type WbSourceView,
  type WbTest,
  type WbStep,
  type JobBaseline,
  type WbSecondOpinion,
  type WbNarrative,
} from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { parseFile } from "../evidence/parse/index.ts";
import { readReceived } from "../evidence/index.ts";
import type { PbcClient } from "../pbc/client.ts";
import { settledTargetsFromStore } from "../planner/index.ts";
import type { Store } from "../store.ts";
import { ensureDetectorLeads } from "../detectors/run.ts";
import { computeProof, latestVerdicts } from "../review/proof.ts";
import { analyse, type Analysis } from "./analysis.ts";
import { type CaseContext, caseCards, caseFile, caseRequestsUsed } from "./cases.ts";
import { decided, Decisions } from "./decisions.ts";
import { money, n, of, usd } from "./format.ts";
import { type IntakeRead, LEDGER_FILE, readAll, toDoc, toFile } from "./intake.ts";
import { personPage, peopleRows } from "./people.ts";
import { conclusionText, decisionLogCsv, severity, workpaper } from "./report.ts";
import { actAlone, RULES, rulebook } from "./rules.ts";
import { originalKind, resolveSource, SourceNotFound } from "./sources.ts";
import { buildSuggestions, type SuggestionModel } from "./suggestions.ts";
import { buildPacket, type Packet } from "./packet.ts";
import type { OpinionRunner } from "../llm/second_opinion.ts";
import { LlmError } from "../llm/model.ts";
import { caseFacts, type Fact, factsHash, type NarrativeRunner, plainNarrative } from "../llm/narrative.ts";

/** How often the team's shared request log is read (pbc/shared.ts). */
const TEAM_SYNC_MS = 30_000;

/** Gemini briefs per dataset and day; the rest show their facts as they are. */
const NARRATIVE_DAILY_CAP = Number(Bun.env.NARRATIVE_DAILY_CAP ?? 60);
type NarrativeStore = { cases: Record<string, WbNarrative>; calls: { day: string; count: number } };

export class WbError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Actor = { user_id: string; name: string };
export type ProposedFlag = {
  flag_id: string;
  title: string;
  description: string;
  by: string;
  at: string;
  status: "waiting for a detector";
};

/** What each target kind accepts, and which actions need a reason or a value. */
const ACTIONS: Record<string, { actions: string[]; reason?: string[]; value?: string[] }> = {
  case: {
    actions: ["lead", "investigate", "support", "dismiss", "clear", "conclude", "confirm_strength"],
    reason: ["dismiss", "clear", "conclude"],
    value: ["conclude"],
  },
  rule: { actions: ["accept", "edit", "reject"], reason: ["reject"], value: ["edit"] },
  test: { actions: ["pursue", "dismiss", "reopen", "note"], reason: ["dismiss"], value: ["note"] },
  file: { actions: ["confirm_reading"] },
  explanation: { actions: ["unlikely", "open", "explains"], reason: ["explains"] },
  suggestion: { actions: ["skip"], reason: ["skip"] },
  report: { actions: ["export"] },
};
const CONCLUSIONS = new Set(["fraud", "error", "no_issue"]);
const STEP_LABEL: Record<WbStep, string> = {
  intake: "Intake",
  rules: "How it should work",
  tests: "Tests",
  cases: "Cases",
  requests: "Requests",
  report: "Report",
};

export class Workbench {
  readonly decisions: Decisions;
  private analysisP: Promise<Analysis> | null = null;
  private intakeP: Promise<IntakeRead[]> | null = null;
  private suggestionsOf = new WeakMap<Analysis, SuggestionModel[]>();

  constructor(
    private readonly cfg: Config,
    private readonly db: Db,
    private readonly pbc: PbcClient,
    private readonly store: Store,
  ) {
    this.decisions = new Decisions(join(cfg.stateDir, "decisions.jsonl"));
  }

  // ---- proposed red flags --------------------------------------------------------------------

  private get proposedPath() {
    return join(this.cfg.stateDir, "proposed_flags.json");
  }

  /** Red flags an auditor asked for in plain words; a detector (or the policy-to-rule compiler) turns them into runs. */
  proposedFlags(): ProposedFlag[] {
    if (!existsSync(this.proposedPath)) return [];
    return JSON.parse(readFileSync(this.proposedPath, "utf8")) as ProposedFlag[];
  }

  proposeFlag(body: { title: string; description: string }, actor: Actor): ProposedFlag {
    const title = body.title.trim().slice(0, 120);
    const description = body.description.trim().slice(0, 1000);
    if (title.length < 3 || description.length < 10)
      throw new WbError(400, "Give the red flag a short name and say in a sentence who it should catch.");
    const flag: ProposedFlag = {
      flag_id: `pf-${Date.now().toString(36)}`,
      title,
      description,
      by: actor.name,
      at: new Date().toISOString(),
      status: "waiting for a detector",
    };
    mkdirSync(this.cfg.stateDir, { recursive: true });
    writeFileSync(this.proposedPath, JSON.stringify([...this.proposedFlags(), flag], null, 2) + "\n");
    return flag;
  }

  /**
   * Rescan (an evaluation with `rescan`): re-reads the documents already received (local files), runs every detector over the free data
   * (0 units), rewrites state/{dataset}/leads.json and recomputes red flags and cases. Auditor decisions stay.
   */
  async scan(): Promise<{ leads: number; people: number; red_flags: number }> {
    // Documents already received are read again first (local files, 0 units), so the rescan keeps the people
    // they name; then the team's shared detect entry (every detector) writes leads.json atomically.
    await readReceived(this.cfg, this.db, this.pbc, { download: false }).catch((err) =>
      console.warn(`[wb] reading received documents failed: ${err instanceof Error ? err.message : err}`),
    );
    const leads = (await ensureDetectorLeads(this.cfg, this.db, true)) ?? [];
    this.analysisP = null;
    const a = await this.analysis();
    return {
      leads: leads.length,
      people: new Set(leads.flatMap((l) => (l.person_id ? [l.person_id] : []))).size,
      red_flags: a.runs.filter((r) => r.hits.some((h) => !h.explained)).length,
    };
  }

  private teamSyncAt = 0;
  private teamSync: Promise<void> | null = null;

  /**
   * Reads the team's requests from ClickHouse Cloud (pbc/shared.ts), at most every 30 s and never twice at once.
   * When teammates' answers came in, their documents are read like this app's own and the cases are weighed again.
   */
  syncTeam(): Promise<void> {
    if (this.teamSync || Date.now() - this.teamSyncAt < TEAM_SYNC_MS) return this.teamSync ?? Promise.resolve();
    this.teamSyncAt = Date.now();
    this.teamSync = (async () => {
      const added = await this.pbc.syncShared();
      if (!added.responses && !added.entries) return;
      if (added.responses)
        await readReceived(this.cfg, this.db, this.pbc, { download: true }).catch((err) =>
          console.warn(`[wb] reading the team's documents failed: ${err instanceof Error ? err.message : err}`),
        );
      this.analysisP = null;
    })()
      .catch((err: Error) => console.warn(`[wb] team requests not read: ${err.message}`))
      .finally(() => (this.teamSync = null));
    return this.teamSync;
  }

  analysis(): Promise<Analysis> {
    this.analysisP ??= analyse(this.cfg, this.db, this.store.leads()).catch((err) => {
      this.analysisP = null;
      throw err;
    });
    return this.analysisP;
  }

  /** Currently stored extracted evidence items (read-only view for live evaluation). */
  evidenceItems() {
    return this.store.evidence();
  }

  private suggestions(a: Analysis): SuggestionModel[] {
    let s = this.suggestionsOf.get(a);
    if (!s) this.suggestionsOf.set(a, (s = buildSuggestions(a)));
    return s;
  }

  /** Suggestions excluding unsent requests whose every target is already proven/settled by received evidence. */
  private activeSuggestions(a: Analysis, sent: Set<string>): SuggestionModel[] {
    const settled = settledTargetsFromStore(a.leads, this.store.evidence(), this.pbc.cachedResponses());
    const provenCases = new Set([...settled].filter((id) => id.startsWith("p-")).map((id) => `c-${id}`));
    return this.suggestions(a).filter((s) => {
      if (s.tx_ids.every((t) => sent.has(t))) return true;
      if (s.settles.length > 0 && s.settles.every((c) => provenCases.has(c))) return false;
      if (s.settles.length === 0 && s.lead_id && settled.has(s.lead_id)) return false;
      return true;
    });
  }

  /** Entries already asked for (live or dry run): a request for them is not suggested again. */
  private sentTx(): Set<string> {
    return new Set(this.pbc.log().flatMap((e) => (e.mode === "live" || e.mode === "dry_run" ? e.tx_ids : [])));
  }

  /** Latest pursue/dismiss/reopen per test; a rejected rule dismisses its test. */
  private testCalls(live = this.decisions.live()): Map<string, WbDecision> {
    const calls = new Map<string, WbDecision>();
    for (const r of RULES) {
      if (!r.test_id) continue;
      const rule = this.decisions.latest({ kind: "rule", id: r.rule_id }, ["accept", "edit", "reject"], live);
      const test = this.decisions.latest({ kind: "test", id: r.test_id }, ["pursue", "dismiss", "reopen"], live);
      const latest = [rule?.action === "reject" ? { ...rule, action: "dismiss" } : null, test]
        .filter((d): d is WbDecision => !!d)
        .sort((x, y) => x.at.localeCompare(y.at))
        .at(-1);
      if (latest && latest.action !== "reopen") calls.set(r.test_id, latest);
    }
    return calls;
  }

  private async caseCtx(): Promise<CaseContext> {
    const a = await this.analysis();
    const sent = this.sentTx();
    return {
      a,
      decisions: this.decisions,
      evidence: this.store.evidence(),
      suggestions: this.activeSuggestions(a, sent),
      sentTx: sent,
      testCalls: this.testCalls(),
    };
  }

  // ---- shell ---------------------------------------------------------------------------------

  async progress(): Promise<WbProgress> {
    const a = await this.analysis();
    const [intake, rules, tests, cases, requests] = await Promise.all([
      this.intake(),
      this.rulebook(),
      this.tests(),
      this.cases(),
      this.requests(),
    ]);
    const decidedRules = rules.rules.filter((r) => r.status !== "proposed").length;
    const openTests = tests.filter((t) => t.unexplained > 0);
    const decidedTests = openTests.filter((t) => t.status !== "open").length;
    const settled = cases.filter((c) => c.decided && ["supported", "concluded", "cleared"].includes(c.state)).length;
    const concluded = cases.filter((c) => c.state === "concluded" || c.state === "cleared").length;
    const exported = this.decisions.latest({ kind: "report", id: "workpaper" }, ["export"]);
    const steps: WbProgress["steps"] = [
      {
        step: "intake",
        label: STEP_LABEL.intake,
        done: intake.read === intake.total,
        summary: `${of(intake.read, intake.total)} files read`,
      },
      {
        step: "rules",
        label: STEP_LABEL.rules,
        done: decidedRules === rules.rules.length,
        summary: `${of(decidedRules, rules.rules.length)} rules decided`,
      },
      {
        step: "tests",
        label: STEP_LABEL.tests,
        done: decidedTests === openTests.length,
        summary: `${of(decidedTests, openTests.length)} exception groups decided`,
      },
      {
        step: "cases",
        label: STEP_LABEL.cases,
        done: cases.length > 0 && settled === cases.length,
        summary: `${of(settled, cases.length)} cases decided`,
      },
      {
        step: "requests",
        label: STEP_LABEL.requests,
        done: requests.sent.length > 0 && !requests.suggestions.some((s) => s.status === "suggested"),
        summary: `${n(requests.sent.length)} sent · ${n(requests.used)} of ${n(requests.budget)} units used`,
      },
      {
        step: "report",
        label: STEP_LABEL.report,
        done: !!exported && cases.length > 0 && concluded === cases.length,
        summary: exported ? `exported ${exported.at.slice(0, 16).replace("T", " ")}` : "not exported yet",
      },
    ];
    const verdicts = latestVerdicts(this.cfg);
    const proof = this.store
      .drafts()
      .filter((d) => d.dataset === this.cfg.dataset)
      .map((d) => ({
        draft_id: d.draft_id,
        case_id: `c-${d.person_id}`,
        person_id: d.person_id,
        verdict: verdicts.get(d.draft_id)?.verdict ?? null,
      }));
    return {
      engagement: a.engagement,
      ledger_lines: a.facts.ledgerLines,
      record_files: a.facts.recordFiles.length + 1,
      requests_used: this.pbc.unitsUsed(),
      request_budget: this.cfg.budget,
      dry_run: this.cfg.dryRun,
      proof,
      proven_people: new Set(proof.filter((p) => p.verdict === "proven").map((p) => p.person_id)).size,
      steps,
    };
  }

  async search(q: string): Promise<WbSearchHit[]> {
    const needle = q.trim().toLowerCase();
    if (needle.length < 2) return [];
    const a = await this.analysis();
    const cards = await this.cases();
    const hits: WbSearchHit[] = [];
    for (const c of cards)
      if (c.name.toLowerCase().includes(needle) || c.reason.toLowerCase().includes(needle))
        hits.push({ kind: "case", label: c.name, detail: c.reason, to: `/app/cases/${c.case_id}`, source_id: null });
    for (const p of a.facts.people.values())
      if (
        [p.name, p.person_id, p.employee_no, p.title].some((v) => v.toLowerCase().includes(needle)) &&
        !cards.some((c) => c.person_id === p.person_id)
      )
        hits.push({
          kind: "person",
          label: p.name,
          detail: `${p.title} · ${p.person_id}`,
          to: `/app/rules/people/${p.person_id}`,
          source_id: null,
        });
    if (/^gj-\d{4}-\d{7}$/i.test(needle))
      hits.push({
        kind: "entry",
        label: needle.toUpperCase(),
        detail: "ledger entry",
        to: null,
        source_id: `tx:${needle.toUpperCase()}`,
      });
    for (const r of RULES)
      if (`${r.title} ${r.test}`.toLowerCase().includes(needle))
        hits.push({ kind: "rule", label: r.title, detail: r.test, to: "/app/rules", source_id: null });
    for (const t of a.runs)
      if (t.title.toLowerCase().includes(needle))
        hits.push({
          kind: "test",
          label: t.title,
          detail: `${n(t.hits.length)} hits`,
          to: "/app/tests",
          source_id: `test:${t.test_id}`,
        });
    for (const f of a.facts.recordFiles)
      if (f.toLowerCase().includes(needle))
        hits.push({
          kind: "file",
          label: f,
          detail: "records file",
          to: `/app/intake/${encodeURIComponent(f)}`,
          source_id: null,
        });
    return hits.slice(0, 20);
  }

  async source(id: string): Promise<WbSourceView> {
    if (id.startsWith("doc:")) return this.documentSource(id.slice(4), id);
    try {
      const v = await resolveSource(await this.analysis(), id);
      // A ledger entry also lists the documents already received for it. Reading the cache spends nothing.
      if (id.startsWith("tx:")) {
        const tx = id.slice(3);
        v.originals = (this.pbc.cached(tx)?.documents ?? []).map((d) => ({
          source_id: `doc:${d.document_id}`,
          name: d.filename,
          kind: originalKind(d.filename, d.content_type),
        }));
        v.started_by = await this.startedBy(tx);
      }
      return v;
    } catch (err) {
      if (err instanceof SourceNotFound) throw new WbError(404, err.message);
      throw err;
    }
  }

  /**
   * The red flags whose hits include this entry, each once, with the one-line why of the hit (tests and detector
   * leads alike: detectors run as red flags here). The path back from an entry to what started the case.
   */
  private async startedBy(tx: string): Promise<WbSourceView["started_by"]> {
    const a = await this.analysis();
    return a.runs.flatMap((r) => {
      const hit = r.hits.find((h) => h.tx_ids.includes(tx));
      return hit ? [{ title: r.title, why: hit.detail ?? r.rule, source_id: `test:${r.test_id}` }] : [];
    });
  }

  /** The people around a case and the documents' own words on who requested or approved (see WbAround). */
  async around(personId: string): Promise<WbAround> {
    const leads = this.store.leads().filter((l) => l.person_id === personId);
    const seen = new Map<string, { relation: string; why: string | null }>();
    for (const l of leads)
      for (const n of l.neighbours)
        if (n.person_id !== personId && !seen.has(n.person_id))
          seen.set(n.person_id, { relation: n.relation, why: n.why_not_to_blame });
    const ids = [...seen.keys()];
    const people = ids.length
      ? await this.db.rows<{ person_id: string; name: string; title: string | null }>(
          "SELECT person_id, name, title FROM persons WHERE person_id IN {ids:Array(String)}",
          { ids },
        )
      : [];
    const byId = new Map(people.map((p) => [p.person_id, p]));
    const LABEL: Record<string, string> = {
      requested_by: "Requested by",
      approved_by: "Approved by",
      approval_route: "Approval route",
      instructed_by: "Instructed by",
    };
    const instructions = this.store
      .evidence()
      .filter((e) => e.person_id === personId && e.document_id && LABEL[e.field.split(".").pop() ?? ""])
      .map((e) => ({ label: LABEL[e.field.split(".").pop()!]!, quote: e.quote, document_id: e.document_id! }));
    return {
      neighbours: ids.map((id) => ({
        person_id: id,
        name: byId.get(id)?.name ?? id,
        title: byId.get(id)?.title ?? null,
        relation: seen.get(id)!.relation,
        why: seen.get(id)!.why,
      })),
      instructions: [...new Map(instructions.map((i) => [`${i.label}|${i.document_id}`, i])).values()],
    };
  }

  /** A received PBC document as a passage, highlighting the evidence quotes read from it. */
  private async documentSource(documentId: string, id: string): Promise<WbSourceView> {
    const found = this.pbc
      .cachedResponses()
      .flatMap((r) => r.documents ?? [])
      .find((d) => d.document_id === documentId);
    if (!found) throw new WbError(404, `document ${documentId} was not received`);
    // A received document is fetched on first view, like /api/documents/:id/raw: downloads are not metered (F10).
    const path = await this.pbc.download(found).catch((err: Error) => {
      throw new WbError(404, `document ${documentId} could not be opened: ${err.message}`);
    });
    const text = (await parseFile(new Uint8Array(readFileSync(path)), found.filename, found.content_type))?.text ?? "";
    const quotes = this.store.evidence().filter((e) => e.document_id === documentId);
    const foundQuotes = [...new Set(quotes.map((q) => q.quote).filter((q) => q && text.includes(q)))];
    return {
      source_id: id,
      title: "Source · Document",
      scope: `${found.filename} · ${documentId}`,
      chart: null,
      rows: null,
      passage: {
        text,
        highlights: quotes.flatMap((q) => {
          const at = text.indexOf(q.quote);
          return at >= 0 ? [{ start: at, end: at + q.quote.length }] : [];
        }),
        open_url: `/api/documents/${documentId}/raw`,
        pdf_url:
          found.content_type.includes("pdf") || found.filename.toLowerCase().endsWith(".pdf")
            ? `/api/documents/${documentId}/raw`
            : null,
      },
      original: {
        url: `/api/documents/${documentId}/raw`,
        kind: originalKind(found.filename, found.content_type),
        name: found.filename,
        quotes: foundQuotes,
      },
      originals: [],
      // The entries the document cites, and the entry it was received for: the way back to the ledger.
      entries: [
        ...new Set([
          ...this.pbc
            .cachedIds()
            .filter((t) => (this.pbc.cached(t)?.documents ?? []).some((d) => d.document_id === documentId)),
          ...quotes
            .filter((q) => q.field.endsWith(".entry_ref") && q.extracted_value && TX_PATTERN.test(q.extracted_value))
            .map((q) => q.extracted_value!),
        ]),
      ].filter((t) => TX_PATTERN.test(t)),
      started_by: [],
      more: null,
      computed: {
        rule: "Fields read by the document reader; each highlighted quote is verbatim text of the file.",
        query: `evidence WHERE document_id = '${documentId}'`,
      },
    };
  }

  // ---- intake ---------------------------------------------------------------------------------

  private async reads(): Promise<IntakeRead[]> {
    this.intakeP ??= this.analysis().then((a) => readAll(a.facts, join(this.cfg.dataDir, "raw", "ledger.csv.gz")));
    return this.intakeP;
  }

  private readingDecided(fileId: string) {
    return decided(this.decisions.latest({ kind: "file", id: fileId }, ["confirm_reading"]));
  }

  async intake(): Promise<WbIntake> {
    const files = (await this.reads()).map((r) => toFile(r, this.readingDecided(r.file_id)));
    return { files, read: files.filter((f) => f.status === "read").length, total: files.length };
  }

  async intakeDoc(fileId: string): Promise<WbIntakeDoc> {
    const r = (await this.reads()).find((x) => x.file_id === fileId);
    if (!r) throw new WbError(404, `no file ${fileId}`);
    return toDoc(r, this.readingDecided(fileId));
  }

  // ---- how it should work ---------------------------------------------------------------------

  async rulebook(): Promise<WbRulebook> {
    const a = await this.analysis();
    return { rules: rulebook(a.facts, this.decisions), act_alone: actAlone(a.facts) };
  }

  async people(q: string) {
    const a = await this.analysis();
    const cases = new Set((await this.cases()).map((c) => c.case_id));
    const needle = q.trim().toLowerCase();
    return peopleRows(a.facts, actAlone(a.facts), cases).filter(
      (p) =>
        !needle ||
        [p.name, p.title, p.department, p.person_id, p.employee_no].some((v) => v.toLowerCase().includes(needle)),
    );
  }

  async person(personId: string) {
    const a = await this.analysis();
    const cases = (await this.cases())
      .filter((c) => c.person_id === personId)
      .map((c) => ({ case_id: c.case_id, state: c.state }));
    const page = personPage(a.facts, personId, actAlone(a.facts), cases);
    if (!page) throw new WbError(404, `no person ${personId}`);
    return page;
  }

  // ---- tests ----------------------------------------------------------------------------------

  async tests(): Promise<WbTest[]> {
    const a = await this.analysis();
    const live = this.decisions.live();
    const calls = this.testCalls(live);
    return a.runs.map((run) => {
      const lines = (hs: typeof run.hits) => hs.reduce((s, h) => s + h.lines, 0);
      const open = run.hits.filter((h) => !h.explained);
      const call = this.decisions.latest({ kind: "test", id: run.test_id }, ["pursue", "dismiss", "reopen"], live);
      const effective = calls.get(run.test_id);
      const ids = [...new Set(open.flatMap((h) => [...h.actors, ...h.keyed]))];
      const actors = new Set(open.flatMap((h) => h.actors));
      const reasons = [
        ...new Set(run.hits.flatMap((h) => (h.explained ? [h.explained.replace(/\s*\(.*\)$/, "")] : []))),
      ];
      return {
        test_id: run.test_id,
        rule_id: run.rule_id,
        title: run.title,
        population: { total: run.population, unit: run.unit },
        exceptions: lines(run.hits),
        explained: lines(run.hits.filter((h) => h.explained)),
        unexplained: lines(open),
        explanation: reasons.length ? reasons.slice(0, 3).join("; ") : null,
        amount: money(open.reduce((s, h) => s + h.amount, 0)),
        people: ids.map((p) => ({
          person_id: p,
          name: a.facts.people.get(p)?.name ?? p,
          role: actors.has(p) ? ("actor" as const) : ("keyed" as const),
        })),
        status: effective?.action === "pursue" ? "pursued" : effective?.action === "dismiss" ? "dismissed" : "open",
        decided: decided(effective ?? call),
        notes: live
          .filter((d) => d.target.kind === "test" && d.target.id === run.test_id && d.action === "note")
          .map((d) => ({ text: d.value ?? "", by: d.by.name, at: d.at })),
        source: { source_id: `test:${run.test_id}`, label: "ledger" },
      };
    });
  }

  // ---- cases ----------------------------------------------------------------------------------

  async cases() {
    return caseCards(await this.caseCtx());
  }

  async caseFile(caseId: string): Promise<WbCaseFile> {
    const file = caseFile(await this.caseCtx(), caseId);
    if (!file) throw new WbError(404, `no case ${caseId}`);
    return file;
  }

  // ---- second opinion (advisory: never changes a case) ---------------------------------------

  private get opinionsPath() {
    return join(this.cfg.stateDir, "second_opinions.json");
  }

  private savedOpinions(): Record<string, { hash: string; opinion: WbSecondOpinion }> {
    if (!existsSync(this.opinionsPath)) return {};
    return JSON.parse(readFileSync(this.opinionsPath, "utf8")) as Record<
      string,
      { hash: string; opinion: WbSecondOpinion }
    >;
  }

  /** Everything the workbench knows about the case, each item with the source the drawer opens. */
  async packet(caseId: string): Promise<Packet> {
    const ctx = await this.caseCtx();
    const file = caseFile(ctx, caseId);
    if (!file) throw new WbError(404, `no case ${caseId}`);
    return buildPacket(ctx, file);
  }

  /** The job baseline, and the last second opinion (stale when the packet changed since; null before the first). */
  async secondOpinion(caseId: string): Promise<{ baseline: JobBaseline[]; opinion: WbSecondOpinion | null }> {
    const packet = await this.packet(caseId);
    const saved = this.savedOpinions()[caseId];
    return {
      baseline: packet.baseline,
      opinion: saved ? { ...saved.opinion, stale: saved.hash !== packet.hash } : null,
    };
  }

  async askSecondOpinion(caseId: string, run: OpinionRunner): Promise<WbSecondOpinion> {
    const packet = await this.packet(caseId);
    const opinion = await run(packet, { db: this.db, dataset: this.cfg.dataset });
    mkdirSync(this.cfg.stateDir, { recursive: true });
    const all = { ...this.savedOpinions(), [caseId]: { hash: packet.hash, opinion } };
    writeFileSync(this.opinionsPath, JSON.stringify(all, null, 2) + "\n");
    return opinion;
  }

  // ---- the case in brief (Gemini words facts decided here; it never decides) ----------------------

  private get narrativesPath() {
    return join(this.cfg.stateDir, "narratives.json");
  }

  private savedNarratives(): NarrativeStore {
    if (!existsSync(this.narrativesPath)) return { cases: {}, calls: { day: "", count: 0 } };
    return JSON.parse(readFileSync(this.narrativesPath, "utf8")) as NarrativeStore;
  }

  /** The facts the narrative rests on, each with its sources; the proof check is read back, not recorded. */
  private async narrativeFacts(caseId: string): Promise<Fact[]> {
    const packet = await this.packet(caseId);
    const file = await this.caseFile(caseId);
    const personId = file.card.person_id;
    type Flag = {
      role: string;
      tag: string;
      rows_source_id: string;
      open_hits: number;
      hits: { day: string; explained: unknown }[];
    };
    const flags = ((packet.data.red_flags ?? []) as Flag[]).filter((f) => f.role === "actor" && f.open_hits > 0);
    const days = flags.flatMap((f) => f.hits.filter((h) => !h.explained).map((h) => h.day)).sort();
    const top = [...flags].sort((a, b) => b.open_hits - a.open_hits)[0];
    const docNames = new Map(
      this.pbc
        .cachedResponses()
        .flatMap((r) => r.documents ?? [])
        .map((d) => [d.document_id, d.filename] as const),
    );
    const draft = [...this.store.drafts(), ...this.store.reviews().map((r) => r.draft)].findLast(
      (d) => d.person_id === personId && d.dataset === this.cfg.dataset,
    );
    const proof = draft
      ? await computeProof(this.cfg, this.db, this.pbc, draft, {
          name: draft.name,
          employee_id: draft.employee_id,
          transaction_ids: draft.transaction_ids,
          document_ids: draft.document_ids,
          reasoning: draft.reasoning,
        }).catch(() => null)
      : null;
    return caseFacts({
      file,
      amount: usd(Number(file.card.amount)),
      span:
        top && days.length
          ? {
              first: days[0]!,
              last: days.at(-1)!,
              entries: flags.reduce((s, f) => s + f.open_hits, 0),
              source: { source_id: top.rows_source_id, label: `${top.tag} rows` },
            }
          : null,
      baseline: packet.baseline,
      around: await this.around(personId),
      proof,
      docNames,
    });
  }

  /** The case in brief: Gemini's wording when one is saved for these facts, else the facts as they are. */
  async narrative(caseId: string, geminiOn: boolean): Promise<WbNarrative> {
    const facts = await this.narrativeFacts(caseId);
    const saved = this.savedNarratives().cases[caseId];
    if (saved && saved.hash === factsHash(facts)) return { ...saved, gemini: { enabled: geminiOn, note: null } };
    return plainNarrative(
      caseId,
      facts,
      geminiOn ? null : "Gemini is off: the facts as the audit found them.",
      geminiOn,
    );
  }

  /**
   * Gemini words the facts, once per case and facts hash, within a daily cap of calls. Over the cap, or when Gemini
   * fails, the facts show as they are with the reason; nothing about the case changes either way.
   */
  async wordNarrative(caseId: string, run: NarrativeRunner): Promise<WbNarrative> {
    const facts = await this.narrativeFacts(caseId);
    const hash = factsHash(facts);
    const store = this.savedNarratives();
    const saved = store.cases[caseId];
    if (saved && saved.hash === hash) return saved;
    const today = new Date().toISOString().slice(0, 10);
    const calls = store.calls.day === today ? store.calls.count : 0;
    if (calls >= NARRATIVE_DAILY_CAP)
      return plainNarrative(caseId, facts, `Daily limit of ${NARRATIVE_DAILY_CAP} Gemini briefs reached.`, true);
    store.calls = { day: today, count: calls + 1 };
    mkdirSync(this.cfg.stateDir, { recursive: true });
    let worded: WbNarrative;
    try {
      worded = await run(caseId, facts, { db: this.db, dataset: this.cfg.dataset });
    } catch (err) {
      writeFileSync(this.narrativesPath, JSON.stringify(store, null, 2) + "\n");
      if (!(err instanceof LlmError)) throw err;
      return plainNarrative(caseId, facts, `Gemini could not word it (${err.message}).`, true);
    }
    if (worded.worded_by) store.cases[caseId] = worded;
    writeFileSync(this.narrativesPath, JSON.stringify(store, null, 2) + "\n");
    return worded;
  }

  // ---- requests -------------------------------------------------------------------------------

  private sentList(includeCacheHits = false): WbSent[] {
    const filenames = new Map(
      this.pbc.cachedResponses().flatMap((r) => (r.documents ?? []).map((d) => [d.document_id, d.filename] as const)),
    );
    return this.pbc
      .log()
      .map((e, i) => ({ e, i }))
      .filter(({ e }) => includeCacheHits || e.mode !== "cache_hit")
      .map(({ e, i }) => ({
        request_key: String(i),
        ts: e.ts,
        tx_ids: e.tx_ids,
        reason: e.reason,
        mode: e.mode,
        units: e.units_charged,
        documents: e.document_ids.map((id) => ({ document_id: id, filename: filenames.get(id) ?? id })),
        error: e.error,
      }))
      .reverse();
  }

  async requests(): Promise<WbRequests> {
    const a = await this.analysis();
    const sent = this.sentTx();
    const live = this.decisions.live();
    const cards = new Map((await this.cases()).map((c) => [c.case_id, c]));
    const suggestions = this.activeSuggestions(a, sent)
      .filter((s) => !s.settles.length || s.settles.some((c) => cards.has(c)))
      .map((s, i) => {
        const skip = this.decisions.latest({ kind: "suggestion", id: s.suggestion_id }, ["skip"], live);
        const done = s.tx_ids.every((t) => sent.has(t));
        return {
          suggestion_id: s.suggestion_id,
          rank: i + 1,
          label: s.label,
          purpose: s.purpose,
          tx_ids: s.tx_ids,
          units: s.tx_ids.length,
          settles: s.settles.flatMap((c) => (cards.has(c) ? [{ case_id: c, name: cards.get(c)!.name }] : [])),
          outcomes: s.outcomes,
          status: done ? ("sent" as const) : skip ? ("skipped" as const) : ("suggested" as const),
          decided: decided(skip),
          source: { source_id: `tx:${s.tx_ids[0]}`, label: "ledger" },
          test_id: s.test_id || null,
        };
      });
    return {
      dataset: this.cfg.dataset,
      used: this.pbc.unitsUsed(),
      budget: this.cfg.budget,
      dry_run: this.cfg.dryRun,
      suggestions,
      sent: this.sentList(),
    };
  }

  async send(suggestionId: string, actor: Actor, approval: WbSendBody): Promise<WbSent> {
    const current = (await this.requests()).suggestions.find((x) => x.suggestion_id === suggestionId);
    if (current?.status !== "suggested")
      throw new WbError(409, "This suggestion is no longer open. Review the current requests.");
    const s = this.suggestions(await this.analysis()).find((x) => x.suggestion_id === suggestionId);
    if (!s) throw new WbError(404, `no suggestion ${suggestionId}`);
    const entry = await this.pbc.request(s.tx_ids, s.purpose, s.lead_id ?? s.settles[0] ?? null, approval);
    this.decisions.add(
      { target: { kind: "suggestion", id: suggestionId }, action: "send", reason: s.purpose, value: entry.mode },
      actor,
    );
    // Read what came back so the returned view shows its checks; the units are spent either way.
    if (entry.mode === "live") {
      await readReceived(this.cfg, this.db, this.pbc, { download: true }).catch((err) =>
        console.warn(`[wb] reading returned documents failed: ${err instanceof Error ? err.message : err}`),
      );
      // The documents may name who acted on a scheme (leads.json) or prove a case: weigh the cases again.
      this.analysisP = null;
    }
    return this.sentList(true).find(
      (r) =>
        r.ts === entry.ts &&
        r.mode === entry.mode &&
        r.tx_ids.length === entry.tx_ids.length &&
        r.tx_ids.every((id, i) => id === entry.tx_ids[i]),
    )!;
  }

  async returned(key: string): Promise<WbReturned> {
    const request = this.sentList(true).find((r) => r.request_key === key);
    if (!request) throw new WbError(404, `no request ${key}`);
    const docs = this.pbc
      .cachedResponses()
      .flatMap((r) => r.documents ?? [])
      .filter((d) => request.documents.some((x) => x.document_id === d.document_id));
    const view = await this.source(`tx:${request.tx_ids[0]}`).catch(() => null);
    const extra = await Promise.all(request.tx_ids.slice(1).map((t) => this.source(`tx:${t}`).catch(() => null)));
    const rows = [view, ...extra].flatMap((v) => v?.rows?.rows ?? []);
    const evidence = this.store.evidence().filter((e) => docs.some((d) => d.document_id === e.document_id));
    return {
      request,
      documents: docs.map((d) => ({
        document_id: d.document_id,
        filename: d.filename,
        content_type: d.content_type,
        raw_url: `/api/documents/${d.document_id}/raw`,
      })),
      ledger: {
        columns: view?.rows?.columns ?? [],
        rows,
        total: rows.length,
        shown: rows.length,
      },
      checks: evidence.map((e) => ({
        label: e.field.replaceAll("_", " ").replaceAll(".", " · "),
        status: e.stance === "supports" ? "match" : e.stance === "refutes" ? "contradiction" : "open",
        detail: e.compared_to
          ? `${e.extracted_value ?? "—"} vs ${e.compared_to.value} (${e.compared_to.source})`
          : `“${e.quote}”`,
        source: e.document_id ? { source_id: `doc:${e.document_id}`, label: "document" } : null,
        quote: e.quote || null,
        document_id: e.document_id ?? null,
      })),
    };
  }

  // ---- report ---------------------------------------------------------------------------------

  async report(): Promise<WbReport> {
    const ctx = await this.caseCtx();
    const liveTx = new Map<string, number>();
    for (const e of this.pbc.log())
      if (e.mode === "live") for (const t of e.tx_ids) liveTx.set(t, (liveTx.get(t) ?? 0) + 1);
    const rows = caseCards(ctx)
      .sort((x, y) => Number(y.amount) - Number(x.amount))
      .map((c) => ({
        case_id: c.case_id,
        person: c.name,
        conclusion: conclusionText({ card: c }),
        state: c.state,
        severity: severity(Number(c.amount)),
        amount: c.amount,
        strength: c.strength,
        requests_used: caseRequestsUsed(ctx, c.case_id, liveTx),
        decided: c.decided,
      }));
    return { rows, requests_used: this.pbc.unitsUsed(), decisions: this.decisions.live().length };
  }

  async workpaper(actor: Actor): Promise<string> {
    const report = await this.report();
    const ctx = await this.caseCtx();
    const files = report.rows.flatMap((r) => caseFile(ctx, r.case_id) ?? []);
    this.decisions.add(
      { target: { kind: "report", id: "workpaper" }, action: "export", reason: null, value: null },
      actor,
    );
    return workpaper({
      engagement: ctx.a.engagement,
      dataset: this.cfg.dataset,
      files,
      rows: report.rows,
      decisions: this.decisions.live(),
      requestsUsed: report.requests_used,
    });
  }

  decisionLog(actor: Actor): string {
    this.decisions.add(
      { target: { kind: "report", id: "decision-log" }, action: "export", reason: null, value: null },
      actor,
    );
    return decisionLogCsv(this.decisions.all());
  }

  // ---- decisions ------------------------------------------------------------------------------

  async decide(body: WbDecisionBody, actor: Actor): Promise<WbDecision> {
    const spec = ACTIONS[body.target.kind];
    if (!spec || !spec.actions.includes(body.action))
      throw new WbError(400, `"${body.action}" is not an action on a ${body.target.kind}`);
    if (spec.reason?.includes(body.action) && !body.reason) throw new WbError(400, `"${body.action}" needs a reason`);
    if (spec.value?.includes(body.action) && !body.value) throw new WbError(400, `"${body.action}" needs a value`);
    if (body.action === "conclude" && !CONCLUSIONS.has(body.value ?? ""))
      throw new WbError(400, "a conclusion is fraud, error or no_issue");
    await this.assertTarget(body.target.kind, body.target.id);
    return this.decisions.add(body, actor);
  }

  undo(decisionId: string, actor: Actor, reason: string | null): WbDecision {
    try {
      return this.decisions.undo(decisionId, actor, reason);
    } catch (err) {
      throw new WbError(409, (err as Error).message);
    }
  }

  private async assertTarget(kind: string, id: string) {
    const a = await this.analysis();
    const ok =
      kind === "case"
        ? (await this.cases()).some((c) => c.case_id === id)
        : kind === "rule"
          ? RULES.some((r) => r.rule_id === id)
          : kind === "test"
            ? a.runs.some((t) => t.test_id === id)
            : kind === "file"
              ? id === LEDGER_FILE || id === "index.csv" || a.facts.recordFiles.includes(id)
              : kind === "suggestion"
                ? this.suggestions(a).some((s) => s.suggestion_id === id)
                : kind === "explanation"
                  ? id.startsWith("p-")
                  : kind === "report";
    if (!ok) throw new WbError(404, `no ${kind} ${id}`);
  }
}
