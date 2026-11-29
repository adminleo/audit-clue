/**
 * The auditor workbench (PAGES.md): steps Intake → How it should work → Tests → Cases → Requests → Report.
 * Everything the AI places is a draft (`decided: null`, drawn dashed); an auditor decision makes it solid
 * and carries who decided and when. Money is a decimal string; counts always come with their total.
 */
import { z } from "zod";
import { criterionOf } from "./criteria.ts";

const timestamp = () => z.iso.datetime({ offset: true });
const money = () => z.string().regex(/^-?\d+(\.\d+)?$/);

// ---- decisions (every auditor action, undoable, logged with its reason) ----------------------

export const WbTargetKind = z.enum(["case", "rule", "test", "file", "explanation", "suggestion", "report"]);
export const WbTarget = z.object({ kind: WbTargetKind, id: z.string().min(1) });

export const WbActor = z.object({ user_id: z.string(), name: z.string() });

export const WbDecision = z.object({
  decision_id: z.string(),
  target: WbTarget,
  /** e.g. investigate, support, dismiss, clear, conclude, accept, edit, reject, pursue, note, confirm_reading, skip */
  action: z.string(),
  reason: z.string().nullable(),
  /** Action payload: the edited rule text, a note, a conclusion kind. */
  value: z.string().nullable(),
  by: WbActor,
  at: timestamp(),
  undone: z.object({ by: WbActor, at: timestamp(), reason: z.string().nullable() }).nullable(),
});

export const WbDecisionBody = z.object({
  target: WbTarget,
  action: z.string().min(1).max(40),
  reason: z.string().trim().max(2000).nullable().default(null),
  value: z.string().max(4000).nullable().default(null),
});

export const WbUndoBody = z.object({ reason: z.string().trim().max(2000).nullable().default(null) });

/** Set on anything an auditor decided (drawn solid; hover shows who and when). Null = AI draft (dashed). */
export const WbDecided = z.object({
  decision_id: z.string(),
  action: z.string(),
  by: z.string(),
  at: timestamp(),
  reason: z.string().nullable(),
});

// ---- sources (the evidence drawer) ------------------------------------------------------------

/** A source chip or a clickable number: opens the drawer on `source_id`. */
export const WbSourceRef = z.object({ source_id: z.string(), label: z.string() });

export const WbColumn = z.object({ label: z.string(), numeric: z.boolean(), mono: z.boolean() });
export const WbRows = z.object({
  columns: z.array(WbColumn),
  rows: z.array(z.object({ cells: z.array(z.string()), highlight: z.boolean(), note: z.string().nullable() })),
  /** Rows behind the view; `shown` may be fewer. */
  total: z.int(),
  shown: z.int(),
});

export const WbChart = z.object({
  title: z.string(),
  unit: z.string().nullable(),
  bars: z.array(
    z.object({ label: z.string(), value: z.number(), highlight: z.boolean(), value_label: z.string().nullable() }),
  ),
});

export const WbPassage = z.object({
  text: z.string(),
  highlights: z.array(z.object({ start: z.int(), end: z.int() })),
  open_url: z.string().nullable(),
  /** The original is a PDF: show the page itself (same highlights, found by text search). */
  pdf_url: z.string().nullable(),
});

/** The original file behind a source, shown as itself: the PDF page, the HTML document, the CSV sheet, the image. */
export const WbOriginal = z.object({
  url: z.string(),
  kind: z.enum(["pdf", "html", "csv", "image", "text"]),
  /** File name as received or as it sits in the records zip. */
  name: z.string(),
  /** Verbatim quotes the evidence relies on; marked on the original where they appear. */
  quotes: z.array(z.string()),
});

/**
 * The people around a case: whoever the leads keep as neighbours (who only processed the entries, or could have
 * acted but did not), never accusation targets; and the documents' own words on who requested or approved.
 */
export const WbAround = z.object({
  neighbours: z.array(
    z.object({
      person_id: z.string(),
      name: z.string(),
      title: z.string().nullable(),
      relation: z.string(),
      why: z.string().nullable(),
    }),
  ),
  instructions: z.array(
    z.object({
      /** "Requested by", "Approved by", … from the document field. */
      label: z.string(),
      quote: z.string(),
      document_id: z.string(),
    }),
  ),
});

/**
 * The case in brief: a short narrative a reader takes in at a glance. Every sentence rests on facts the workbench
 * decided in code and carries their sources; Gemini only words them (`worded_by`), never decides, and without it the
 * facts read as they are.
 */
export const WbNarrativeSection = z.enum(["happened", "not_mistake", "proof", "others"]);
export const WbNarrative = z.object({
  case_id: z.string(),
  /** Of the facts the narrative rests on: a narrative on another hash is stale. */
  hash: z.string(),
  /** The Gemini model that worded it; null when the facts are shown as they are. */
  worded_by: z.string().nullable(),
  at: z.string().nullable(),
  sections: z.array(
    z.object({
      id: WbNarrativeSection,
      title: z.string(),
      sentences: z.array(z.object({ text: z.string(), sources: z.array(WbSourceRef) })),
    }),
  ),
  gemini: z.object({
    enabled: z.boolean(),
    /** Why the facts show unworded (no key, daily cap reached, Gemini failed); null otherwise. */
    note: z.string().nullable(),
  }),
});

export const WbSourceView = z.object({
  source_id: z.string(),
  /** "Source · Payroll" */
  title: z.string(),
  /** "Employee 428802 · Jan 2025 – Jan 2026" */
  scope: z.string(),
  /** Only where the shape tells the story. */
  chart: WbChart.nullable(),
  rows: WbRows.nullable(),
  passage: WbPassage.nullable(),
  /** The source's own original file, when it has one. */
  original: WbOriginal.nullable().default(null),
  /** For a ledger entry: the documents already received for it (opened as `doc:` sources). Never a new request. */
  originals: z.array(z.object({ source_id: z.string(), name: z.string(), kind: WbOriginal.shape.kind })).default([]),
  /** For a document: the ledger entries it cites (its entry references) and the entry it was received for. */
  entries: z.array(z.string()).default([]),
  /** For a ledger entry: the red flags (tests and detectors) whose hits include it, with the one-line why. */
  started_by: z.array(z.object({ title: z.string(), why: z.string(), source_id: z.string().nullable() })).default([]),
  more: z.object({ label: z.string(), source_id: z.string() }).nullable(),
  /** "How this was computed": the rule in words and the query. */
  computed: z.object({ rule: z.string(), query: z.string() }),
});

// ---- shell -----------------------------------------------------------------------------------

export const WbStep = z.enum(["intake", "rules", "tests", "cases", "requests", "report"]);
export const WbProgress = z.object({
  engagement: z.string(),
  ledger_lines: z.int(),
  record_files: z.int(),
  requests_used: z.int(),
  request_budget: z.int(),
  dry_run: z.boolean(),
  /** The last proof check (#26) of each accusation draft; null when the draft was never checked. */
  proof: z.array(
    z.object({
      draft_id: z.string(),
      case_id: z.string(),
      person_id: z.string(),
      verdict: z.enum(["proven", "strong", "insufficient"]).nullable(),
    }),
  ),
  /** People with at least one draft whose last proof check says "proven". */
  proven_people: z.int(),
  steps: z.array(z.object({ step: WbStep, label: z.string(), done: z.boolean(), summary: z.string() })),
});

export const WbSearchHit = z.object({
  kind: z.enum(["case", "person", "entry", "file", "rule", "test"]),
  label: z.string(),
  detail: z.string(),
  to: z.string().nullable(),
  source_id: z.string().nullable(),
});

// ---- intake ----------------------------------------------------------------------------------

export const WbIntakeFile = z.object({
  file_id: z.string(),
  path: z.string(),
  kind: z.enum(["ledger", "csv", "html", "pdf"]),
  title: z.string(),
  status: z.enum(["read", "check"]),
  /** Why the reading needs a look ("no text layer", "3 of 12 fields found"). */
  why: z.string().nullable(),
  fields: z.int(),
  rows: z.int().nullable(),
  decided: WbDecided.nullable(),
});

export const WbIntake = z.object({ files: z.array(WbIntakeFile), read: z.int(), total: z.int() });

export const WbField = z.object({
  name: z.string(),
  value: z.string(),
  /** Text originals: character span in `original.text`. */
  start: z.int().nullable(),
  end: z.int().nullable(),
  /** Table originals: [row, column] in `original.table.rows`. */
  cell: z.tuple([z.int(), z.int()]).nullable(),
  confidence: z.number().min(0).max(1),
});

export const WbIntakeDoc = z.object({
  file: WbIntakeFile,
  original: z.object({
    text: z.string().nullable(),
    table: z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())) }).nullable(),
    /** The file itself, when it can be served (records files); null for the ledger. */
    raw_url: z.string().nullable(),
  }),
  fields: z.array(WbField),
});

// ---- how it should work: people, rulebook, act alone -------------------------------------------

export const WbPersonRow = z.object({
  person_id: z.string(),
  employee_no: z.string(),
  name: z.string(),
  title: z.string(),
  department: z.string(),
  /** Short markers: "acts alone", "declared interest", "delegate". */
  flags: z.array(z.string()),
});

export const WbPersonPage = z.object({
  person: WbPersonRow.extend({
    site: z.string(),
    manager: z.object({ person_id: z.string(), name: z.string() }).nullable(),
  }),
  sections: z.array(
    z.object({
      title: z.enum(["Staff directory", "Authority matrix", "Access rights", "Delegations", "Disclosures"]),
      source: WbSourceRef,
      facts: z.array(z.object({ label: z.string(), value: z.string() })),
      /** What an empty section means ("No interests declared"). */
      empty: z.string().nullable(),
    }),
  ),
  cases: z.array(z.object({ case_id: z.string(), state: z.string() })),
});

export const WbRuleStatus = z.enum(["proposed", "accepted", "edited", "rejected"]);
export const WbRule = z.object({
  rule_id: z.string(),
  title: z.string(),
  /** Plain-language test, after any auditor edit. */
  test: z.string(),
  original_test: z.string(),
  policy: z.object({ doc: z.string(), label: z.string(), quote: z.string(), source: WbSourceRef }).nullable(),
  /** Whether free data can test it, or only requested documents. */
  tested_on: z.enum(["ledger", "documents"]),
  test_id: z.string().nullable(),
  status: WbRuleStatus,
  decided: WbDecided.nullable(),
});

export const WbActAlone = z.object({
  role: z.string(),
  title: z.string(),
  people: z.array(z.object({ person_id: z.string(), name: z.string() })),
  rights: z.array(z.string()),
  why: z.string(),
  source: WbSourceRef,
});

export const WbRulebook = z.object({ rules: z.array(WbRule), act_alone: z.array(WbActAlone) });

// ---- tests -----------------------------------------------------------------------------------

export const WbTestStatus = z.enum(["open", "pursued", "dismissed"]);
export const WbTest = z.object({
  test_id: z.string(),
  rule_id: z.string(),
  title: z.string(),
  population: z.object({ total: z.int(), unit: z.string() }),
  /** Exception lines; explained + unexplained = exceptions. */
  exceptions: z.int(),
  explained: z.int(),
  unexplained: z.int(),
  explanation: z.string().nullable(),
  amount: money(),
  /** `keyed`: only keyed or approved someone else's flagged entry; it is never that person's red flag. */
  people: z.array(z.object({ person_id: z.string(), name: z.string(), role: z.enum(["actor", "keyed"]).optional() })),
  status: WbTestStatus,
  decided: WbDecided.nullable(),
  notes: z.array(z.object({ text: z.string(), by: z.string(), at: timestamp() })),
  source: WbSourceRef,
});

// ---- cases -----------------------------------------------------------------------------------

export const WbCaseState = z.enum(["lead", "investigating", "supported", "concluded", "cleared"]);
export const WbStrength = z.enum(["indication", "supported", "proven"]);
export const WbConclusion = z.enum(["fraud", "error", "no_issue"]);

export const WbCaseCard = z.object({
  case_id: z.string(),
  person_id: z.string(),
  name: z.string(),
  /** "Account exec · Jan pay 24×" */
  reason: z.string(),
  strength: WbStrength,
  state: WbCaseState,
  /** Money at stake (sort key within a group). */
  amount: money(),
  conclusion: WbConclusion.nullable(),
  /** The auditor's last decision on the case; null while the AI placed it. */
  decided: WbDecided.nullable(),
});

/** One criterion a person trips (its short tag) and the red flags behind it (test titles). */
export type PersonFlag = {
  criterion: string;
  tag: string;
  counts: boolean;
  /** Specific fraud-pattern signal: lists the person on the Analyst page without needing a second sign. */
  standalone?: boolean;
  titles: string[];
};

/**
 * Open red flags per person, one per criterion: tests with unexplained lines the auditor has not dismissed, on the
 * people who acted. Whoever only keyed or approved someone else's entry is not flagged by it.
 */
export function flagsByPerson(tests: readonly WbTest[]): Map<string, PersonFlag[]> {
  const m = new Map<string, PersonFlag[]>();
  for (const t of tests) {
    if (t.unexplained === 0 || t.status === "dismissed") continue;
    const c = criterionOf(t);
    for (const p of t.people) {
      if (p.role === "keyed") continue;
      const flags = m.get(p.person_id) ?? [];
      const same = flags.find((f) => f.criterion === c.id);
      if (!same)
        flags.push({ criterion: c.id, tag: c.tag, counts: c.counts, standalone: c.standalone, titles: [t.title] });
      else {
        if (c.standalone) same.standalone = true;
        if (!same.titles.includes(t.title)) same.titles.push(t.title);
      }
      m.set(p.person_id, flags);
    }
  }
  return m;
}

/** How many independent warning signs a person has: context criteria are shown, never counted. */
export const countedFlags = (flags: readonly PersonFlag[] | undefined): number =>
  (flags ?? []).filter((f) => f.counts).length;

/** Whether any open flag is a specific fraud-pattern hit that lists on its own without a second sign. */
export const hasStandaloneFlag = (flags: readonly PersonFlag[] | undefined): boolean =>
  (flags ?? []).some((f) => f.counts && f.standalone === true);

/**
 * A person counts as detected when free data shows a specific fraud pattern or two or more independent red flags,
 * when documents prove the case, or by the auditor's own call (supported, or concluded as fraud).
 */
export function isDetected(c: WbCaseCard, flags: number | readonly PersonFlag[] | undefined): boolean {
  if (c.state === "cleared" || (c.state === "concluded" && c.conclusion !== "fraud")) return false;
  const flagCount = typeof flags === "number" ? flags : countedFlags(flags);
  const standalone = typeof flags === "number" ? false : hasStandaloneFlag(flags);
  return flagCount >= 2 || standalone || c.strength === "proven" || c.state === "supported" || c.state === "concluded";
}

const STATE_ORDER: Record<WbCaseCard["state"], number> = {
  concluded: 0,
  supported: 1,
  investigating: 2,
  lead: 3,
  cleared: 4,
};

/** Cards in list order: auditor-decided first, then by state, money at stake first. */
export function orderedCases(cards: readonly WbCaseCard[]): WbCaseCard[] {
  return [...cards].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || Number(b.amount) - Number(a.amount));
}

/**
 * The Detected page in its order: most independent warning signs first, then documentary proof / auditor decision,
 * then specific fraud-pattern hits ahead of bare single flags, then money at stake.
 */
export function detectedCases(cards: readonly WbCaseCard[], flags: Map<string, PersonFlag[]>): WbCaseCard[] {
  const list = (c: WbCaseCard) => flags.get(c.person_id);
  const count = (c: WbCaseCard) => countedFlags(list(c));
  const standalone = (c: WbCaseCard) => Number(hasStandaloneFlag(list(c)));
  return orderedCases(cards)
    .filter((c) => isDetected(c, list(c)))
    .sort(
      (a, b) =>
        count(b) - count(a) ||
        Number(b.strength === "proven") - Number(a.strength === "proven") ||
        STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
        standalone(b) - standalone(a) ||
        Number(b.amount) - Number(a.amount),
    );
}

export const WbQuestion = z.object({
  /** null → "Nothing found". */
  finding: z.string().nullable(),
  number: z.string().nullable(),
  source: WbSourceRef.nullable(),
});

export const WbExplanation = z.object({
  explanation_id: z.string(),
  question: z.string(),
  status: z.enum(["unlikely", "open", "explains"]),
  reason: z.string(),
  source: WbSourceRef.nullable(),
});

export const WbCaseFile = z.object({
  card: WbCaseCard,
  role: z.string(),
  department: z.string(),
  manager: z.string().nullable(),
  /** The auditor confirmed the evidence strength (status chip turns solid). */
  strength_decided: WbDecided.nullable(),
  could: WbQuestion,
  did: WbQuestion,
  gain: WbQuestion,
  explanations: z.array(WbExplanation),
  /** An explanation explains it: the case is suggested for clearing. */
  suggest_clear: z.boolean(),
  done: z.array(z.object({ text: z.string(), source: WbSourceRef.nullable() })),
  your_call: z.object({
    label: z.string(),
    consequence: z.string(),
    kind: z.enum(["request", "clear", "support", "conclude"]),
    suggestion_id: z.string().nullable(),
  }),
  /** Opened in the drawer when the case is selected. */
  default_source: z.string(),
  tests: z.array(z.string()),
});

// ---- requests --------------------------------------------------------------------------------

export const WbSuggestion = z.object({
  suggestion_id: z.string(),
  rank: z.int(),
  /** Button text: "Request commission calc" */
  label: z.string(),
  purpose: z.string(),
  tx_ids: z.array(z.string()),
  units: z.int(),
  settles: z.array(z.object({ case_id: z.string(), name: z.string() })),
  outcomes: z.array(z.object({ if: z.string(), then: z.string() })),
  status: z.enum(["suggested", "sent", "skipped"]),
  decided: WbDecided.nullable(),
  source: WbSourceRef,
  /** The red flag the request asks about: the case trail shows the request on that warning sign. */
  test_id: z.string().nullable().optional(),
});

export const WbSent = z.object({
  request_key: z.string(),
  ts: timestamp(),
  tx_ids: z.array(z.string()),
  reason: z.string(),
  mode: z.string(),
  units: z.int(),
  documents: z.array(z.object({ document_id: z.string(), filename: z.string() })),
  error: z.string().nullable(),
});

export const WbRequests = z.object({
  dataset: z.string().optional(),
  used: z.int(),
  budget: z.int(),
  dry_run: z.boolean(),
  suggestions: z.array(WbSuggestion),
  sent: z.array(WbSent),
});

/** Scope displayed to the auditor before approving a document request. */
export const WbSendBody = z.object({
  confirm: z.literal(true),
  dataset: z.string().min(1),
  tx_ids: z.array(z.string().min(1)).min(1),
  dry_run: z.boolean(),
  max_units: z.int().nonnegative(),
});
export type WbSendBody = z.infer<typeof WbSendBody>;

export const WbReturned = z.object({
  request: WbSent,
  documents: z.array(
    z.object({ document_id: z.string(), filename: z.string(), content_type: z.string(), raw_url: z.string() }),
  ),
  ledger: WbRows,
  checks: z.array(
    z.object({
      label: z.string(),
      status: z.enum(["match", "contradiction", "open"]),
      detail: z.string(),
      source: WbSourceRef.nullable(),
      /** Verbatim text the check read, and from which document: marked on that document's page. */
      quote: z.string().nullable(),
      document_id: z.string().nullable(),
    }),
  ),
});

// ---- report ----------------------------------------------------------------------------------

export const WbReportRow = z.object({
  case_id: z.string(),
  person: z.string(),
  conclusion: z.string(),
  state: WbCaseState,
  severity: z.enum(["high", "medium", "low"]),
  amount: money(),
  strength: WbStrength,
  requests_used: z.int(),
  decided: WbDecided.nullable(),
});

export const WbReport = z.object({ rows: z.array(WbReportRow), requests_used: z.int(), decisions: z.int() });

export type WbTarget = z.infer<typeof WbTarget>;
export type WbDecision = z.infer<typeof WbDecision>;
export type WbDecisionBody = z.infer<typeof WbDecisionBody>;
export type WbDecided = z.infer<typeof WbDecided>;
export type WbSourceRef = z.infer<typeof WbSourceRef>;
export type WbRows = z.infer<typeof WbRows>;
export type WbChart = z.infer<typeof WbChart>;
export type WbPassage = z.infer<typeof WbPassage>;
export type WbSourceView = z.infer<typeof WbSourceView>;
export type WbAround = z.infer<typeof WbAround>;
export type WbNarrative = z.infer<typeof WbNarrative>;
export type WbOriginal = z.infer<typeof WbOriginal>;
export type WbStep = z.infer<typeof WbStep>;
export type WbProgress = z.infer<typeof WbProgress>;
export type WbSearchHit = z.infer<typeof WbSearchHit>;
export type WbIntakeFile = z.infer<typeof WbIntakeFile>;
export type WbIntake = z.infer<typeof WbIntake>;
export type WbField = z.infer<typeof WbField>;
export type WbIntakeDoc = z.infer<typeof WbIntakeDoc>;
export type WbPersonRow = z.infer<typeof WbPersonRow>;
export type WbPersonPage = z.infer<typeof WbPersonPage>;
export type WbRule = z.infer<typeof WbRule>;
export type WbActAlone = z.infer<typeof WbActAlone>;
export type WbRulebook = z.infer<typeof WbRulebook>;
export type WbTest = z.infer<typeof WbTest>;
export type WbCaseState = z.infer<typeof WbCaseState>;
export type WbStrength = z.infer<typeof WbStrength>;
export type WbCaseCard = z.infer<typeof WbCaseCard>;
export type WbQuestion = z.infer<typeof WbQuestion>;
export type WbExplanation = z.infer<typeof WbExplanation>;
export type WbCaseFile = z.infer<typeof WbCaseFile>;
export type WbSuggestion = z.infer<typeof WbSuggestion>;
export type WbSent = z.infer<typeof WbSent>;
export type WbRequests = z.infer<typeof WbRequests>;
export type WbReturned = z.infer<typeof WbReturned>;
export type WbReportRow = z.infer<typeof WbReportRow>;
export type WbReport = z.infer<typeof WbReport>;
