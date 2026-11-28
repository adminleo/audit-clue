/**
 * Cases: one per person whose own act an unexplained test hit is about. Each case answers three questions
 * (Could they? Did they? Did they gain?), checks the innocent explanations, lists what was done for the
 * auditor and proposes the next call. The AI only drafts: states, strength and conclusions become solid
 * through auditor decisions, and only the auditor can conclude fraud.
 */
import type {
  EvidenceItem,
  WbCaseCard,
  WbCaseFile,
  WbCaseState,
  WbExplanation,
  WbQuestion,
  WbDecision,
  WbStrength,
} from "@audit-clue/contracts";
import type { Analysis } from "./analysis.ts";
import { type Decisions, decided } from "./decisions.ts";
import { money, month, monthShort, n, of, plural, shortTitle, usd } from "./format.ts";
import { rightsOf } from "./rules.ts";
import { caseIdOf, type SuggestionModel } from "./suggestions.ts";
import type { Hit, TestRun } from "./tests.ts";

type Found = { run: TestRun; hit: Hit };
type Profile = {
  reason: string;
  could: WbQuestion;
  did: WbQuestion;
  gain: WbQuestion;
  explanations: WbExplanation[];
  done: WbCaseFile["done"];
  default_source: string;
};

const STATE_ACTIONS = ["lead", "investigate", "support", "dismiss", "clear", "conclude"] as const;
const STATE_OF: Record<(typeof STATE_ACTIONS)[number], WbCaseState> = {
  lead: "lead",
  investigate: "investigating",
  support: "supported",
  dismiss: "cleared",
  clear: "cleared",
  conclude: "concluded",
};
const STRENGTH_RANK: Record<WbStrength, number> = { indication: 1, supported: 2, proven: 3 };

const nothing: WbQuestion = { finding: null, number: null, source: null };
const sum = (hits: Hit[]) => hits.reduce((s, h) => s + h.amount, 0);
const ref = (source_id: string, label: string) => ({ source_id, label });
const explanation = (
  id: string,
  question: string,
  status: WbExplanation["status"],
  reason: string,
  source: { source_id: string; label: string } | null = null,
): WbExplanation => ({ explanation_id: id, question, status, reason, source });

/** "Could they?" from the person's access rights and approval limit, for the rights a test is about. */
function could(a: Analysis, personId: string, wanted: RegExp, verb: string): WbQuestion {
  const { rights, limit } = rightsOf(a.facts, personId);
  const relevant = rights.filter((r) => wanted.test(r));
  const parts = [
    ...(relevant.length ? [`can ${relevant.join(", ")}`] : []),
    ...(limit && verb === "approve" ? [`approves up to ${Number.isFinite(limit) ? usd(limit) : "any amount"}`] : []),
  ];
  if (!parts.length) return nothing;
  const text = parts.join(" and ");
  return {
    finding: text[0]!.toUpperCase() + text.slice(1),
    number:
      limit && verb === "approve"
        ? Number.isFinite(limit)
          ? usd(limit)
          : "unlimited"
        : `${relevant.length} ${plural(relevant.length, "right")}`,
    source: ref(`rights:${personId}`, "2 sources"),
  };
}

// ---- one profile per kind of finding --------------------------------------------------------------

function payProfile(a: Analysis, personId: string, hits: Hit[]): Profile {
  const p = a.facts.people.get(personId)!;
  const h = [...hits].sort((x, y) => Number(y.meta.ratio) - Number(x.meta.ratio))[0]!;
  const ratio = Number(h.meta.ratio);
  const emp = String(h.meta.emp);
  const spiked = new Set(a.run("pay_spike").hits.flatMap((x) => x.actors));
  const rep = a.reps.get(emp);
  const sameTitleReps = [...a.reps.values()].filter(
    (r) => r.person_id && a.facts.people.get(r.person_id)?.title === p.title,
  );
  const topSeller = [...sameTitleReps].sort((x, y) => y.revenue - x.revenue)[0];
  const months = a.payMonths.get(emp) ?? 0;
  const explanations: WbExplanation[] = [];

  if (rep && topSeller?.person_id) {
    const topSpiked = spiked.has(topSeller.person_id);
    explanations.push(
      explanation(
        `${personId}:commission`,
        "Annual commission?",
        topSpiked ? "open" : "unlikely",
        topSpiked
          ? `top seller (${usd(topSeller.revenue)}) was paid one too; the plan needs checking`
          : `top seller (${usd(topSeller.revenue)}) got none`,
        ref("query:rep-revenue", "sales"),
      ),
    );
  } else {
    explanations.push(
      explanation(
        `${personId}:commission`,
        "Commission?",
        "unlikely",
        "no sales are booked in their name",
        ref("query:rep-revenue", "sales"),
      ),
    );
  }
  const people = a.facts.people.size;
  explanations.push(
    explanation(
      `${personId}:bonus`,
      "Company-wide bonus?",
      spiked.size / people < 0.1 ? "unlikely" : "open",
      `${of(spiked.size, people)} employees had a month this far above usual`,
      ref("test:pay_spike", "payroll"),
    ),
    explanation(
      `${personId}:backpay`,
      "Back pay for missed months?",
      months >= a.payrollMonths ? "unlikely" : "open",
      months >= a.payrollMonths
        ? `paid in ${of(months, a.payrollMonths)} months`
        : `paid in only ${of(months, a.payrollMonths)} months`,
      ref(`payslips:${emp}`, "payroll"),
    ),
    explanation(
      `${personId}:leaver`,
      "Final pay on leaving?",
      "unlikely",
      "still on the staff directory",
      ref(`person:${personId}`, "staff directory"),
    ),
  );

  const done: WbCaseFile["done"] = [
    {
      text: `${n(months)} monthly payslips compared with their own usual month`,
      source: ref(`payslips:${emp}`, "payroll"),
    },
    {
      text: `${n(people)} employees' pay checked for unusual months: ${n(spiked.size)} found`,
      source: ref("test:pay_spike", "payroll"),
    },
  ];
  if (rep) {
    done.push(
      {
        text: `${n(sameTitleReps.length)} ${p.title.toLowerCase()}s' sales compared`,
        source: ref("query:rep-revenue", "sales"),
      },
      {
        text: `${n(rep.invoices)} invoices checked against shipments`,
        source: ref(`query:rep-shipments:${emp}`, "ledger"),
      },
    );
  }
  done.push({
    text: `Access rights read for ${p.title.toLowerCase()}`,
    source: ref(`rights:${personId}`, "access rights"),
  });

  return {
    reason: `${monthShort(h.day)} pay ${Math.round(ratio)}×`,
    could: could(a, personId, /payroll|employee record/i, "payroll"),
    did: {
      finding: `${month(h.day)} pay ${ratio.toFixed(1)}× their usual month`,
      number: `${ratio.toFixed(1)}×`,
      source: ref(`payroll:${emp}`, "payroll"),
    },
    gain: {
      finding: `Paid ${usd(sum(hits))} above their usual month`,
      number: usd(sum(hits)),
      source: ref(`payroll:${emp}`, "payroll"),
    },
    explanations,
    done,
    default_source: `payroll:${emp}`,
  };
}

function payeeProfile(a: Analysis, personId: string, hits: Hit[]): Profile {
  const payees = [...new Set(hits.map((h) => String(h.meta.payee)))];
  const all = a.run("payee_not_in_master");
  const declared = payees.filter((pe) =>
    a.facts.disclosures.some((d) => d.nature.toLowerCase().includes(pe.toLowerCase())),
  );
  const lookalike = payees.filter((pe) =>
    a.facts.suppliers.some((s) => s.split(" ")[0]!.toLowerCase() === pe.split(" ")[0]!.toLowerCase()),
  );
  const selfApproved = hits.filter((h) => h.keyed.length === 0).length;
  return {
    reason: `${n(payees.length)} unlisted ${plural(payees.length, "payee")} · ${usd(sum(hits))}`,
    could: could(a, personId, /manual journals|release payment/i, "approve"),
    did: {
      finding: `Approved ${n(hits.length)} journal ${plural(hits.length, "payment")} to ${n(payees.length)} ${plural(payees.length, "payee")} not on the supplier list${selfApproved ? `, ${n(selfApproved)} of them prepared by themselves` : ""}`,
      number: usd(sum(hits)),
      source: ref(`hits:payee_not_in_master:${personId}`, "ledger"),
    },
    gain: nothing,
    explanations: [
      explanation(
        `${personId}:tax`,
        "Tax or government payment?",
        "unlikely",
        `none of the ${n(payees.length)} payees is a tax authority`,
        ref("test:payee_not_in_master", "ledger"),
      ),
      explanation(
        `${personId}:lease`,
        "Rent to a landlord on file?",
        "unlikely",
        `none is among the ${n(a.facts.lessors.size)} lessors in the rent records`,
        ref("zip-folder:rent_schedule", "rent records"),
      ),
      explanation(
        `${personId}:declared`,
        "A declared interest?",
        declared.length === payees.length ? "explains" : declared.length ? "open" : "unlikely",
        declared.length
          ? `${declared.join(", ")} ${declared.length === 1 ? "is" : "are"} declared on the disclosures register`
          : `none is on the disclosures register (${n(a.facts.disclosures.length)} entries)`,
        ref("zip:disclosures/all.csv", "disclosures"),
      ),
      explanation(
        `${personId}:alias`,
        "A listed supplier under another name?",
        lookalike.length ? "open" : "unlikely",
        lookalike.length
          ? `${lookalike.join(", ")} share a name with a listed supplier`
          : `no name close to the ${n(a.facts.suppliers.length)} listed suppliers`,
        ref("zip:company/supplier-list.csv", "supplier list"),
      ),
    ],
    done: [
      {
        text: `${of(all.hits.length, all.hits.length)} journal payments checked against ${n(a.facts.suppliers.length)} listed suppliers`,
        source: ref("test:payee_not_in_master", "ledger"),
      },
      {
        text: `${n(payees.length)} payees checked against tax authorities and ${n(a.facts.lessors.size)} lessors`,
        source: ref(`hits:payee_not_in_master:${personId}`, "ledger"),
      },
      {
        text: `${n(a.facts.disclosures.length)} declared interests read`,
        source: ref("zip:disclosures/all.csv", "disclosures"),
      },
      {
        text: `${n(a.facts.delegations.length)} delegations checked for the approval dates`,
        source: ref("zip:delegations/all.csv", "delegations"),
      },
    ],
    default_source: `hits:payee_not_in_master:${personId}`,
  };
}

function approvalProfile(a: Analysis, personId: string, testId: "self_approval" | "over_limit", hits: Hit[]): Profile {
  const run = a.run(testId);
  const mine = run.hits.filter((h) => h.actors.includes(personId));
  const covered = mine.filter((h) => h.explained).length;
  const p = a.facts.people.get(personId)!;
  const closeWeek = hits.filter((h) => Number(h.day.slice(8, 10)) >= 26 || Number(h.day.slice(8, 10)) <= 3).length;
  const ownClaims =
    testId === "self_approval" ? hits.filter((h) => h.detail.includes(`employee ${p.employee_no}`)) : [];
  const self = testId === "self_approval";
  return {
    reason: self
      ? `${n(hits.length)} self-${plural(hits.length, "approval")}`
      : `${n(hits.length)} ${plural(hits.length, "approval")} over limit`,
    could: could(a, personId, /manual journals/i, "approve"),
    did: {
      finding: self
        ? `Approved ${n(hits.length)} of their own entries with no delegation covering the day`
        : `Approved ${n(hits.length)} ${plural(hits.length, "entry", "entries")} above their ${p.title.toLowerCase()} limit`,
      number: usd(sum(hits)),
      source: ref(`hits:${testId}:${personId}`, "ledger"),
    },
    gain: ownClaims.length
      ? {
          finding: `Approved ${n(ownClaims.length)} of their own expense ${plural(ownClaims.length, "claim")} worth ${usd(sum(ownClaims))}`,
          number: usd(sum(ownClaims)),
          source: ref(`hits:${testId}:${personId}`, "ledger"),
        }
      : nothing,
    explanations: [
      explanation(
        `${personId}:${testId}:delegation`,
        "Covered by a delegation?",
        covered === mine.length ? "explains" : "unlikely",
        `${of(covered, mine.length)} covered; ${n(mine.length - covered)} not`,
        ref("zip:delegations/all.csv", "delegations"),
      ),
      explanation(
        `${personId}:${testId}:close`,
        "Period-end close?",
        closeWeek * 2 >= hits.length ? "open" : "unlikely",
        `${of(closeWeek, hits.length)} fall in the close week`,
        ref(`hits:${testId}:${personId}`, "ledger"),
      ),
    ],
    done: [
      {
        text: `${n(mine.length)} ${self ? "self-approved" : "over-limit"} entries checked against ${n(a.facts.delegations.length)} delegations`,
        source: ref(`hits:${testId}:${personId}`, "ledger"),
      },
      {
        text: `${of(run.hits.length, run.hits.length)} such entries across all approvers compared`,
        source: ref(`test:${testId}`, "ledger"),
      },
      {
        text: `Approval limit and access rights read for ${p.title.toLowerCase()}`,
        source: ref(`rights:${personId}`, "2 sources"),
      },
    ],
    default_source: `hits:${testId}:${personId}`,
  };
}

function expenseProfile(a: Analysis, personId: string, hits: Hit[]): Profile {
  const h = hits[0]!;
  const near = Number(h.meta.near);
  const claims = Number(h.meta.claims);
  const limit = Number(h.meta.limit);
  const run = a.run("expense_near_limit");
  const others = run.hits.filter((x) => !x.actors.includes(personId));
  const claimants = new Set(run.hits.flatMap((x) => x.actors)).size;
  const amounts = hits.map((x) => x.amount.toFixed(2));
  const repeats = amounts.length - new Set(amounts).size;
  return {
    reason: `${of(near, claims)} claims near ${usd(limit)}`,
    could: could(a, personId, /expense/i, "claims"),
    did: {
      finding: `${of(near, claims)} claims kept just under the ${usd(limit)} second-approval limit`,
      number: of(near, claims),
      source: ref(`hits:expense_near_limit:${personId}`, "ledger"),
    },
    gain: {
      finding: `Reimbursed ${usd(sum(hits))} in those claims`,
      number: usd(sum(hits)),
      source: ref(`hits:expense_near_limit:${personId}`, "ledger"),
    },
    explanations: [
      explanation(
        `${personId}:exp:peers`,
        "Others claim the same?",
        "unlikely",
        `${Math.round((near / claims) * 100)} % of their claims sit just under the limit; the other ${n(claimants - 1)} claimants with such claims average ${n(Math.round(others.length / Math.max(claimants - 1, 1)))}`,
        ref("test:expense_near_limit", "ledger"),
      ),
      explanation(
        `${personId}:exp:allowance`,
        "A fixed daily allowance?",
        repeats >= near / 2 ? "open" : "unlikely",
        `${of(repeats, near)} amounts repeat exactly`,
        ref(`hits:expense_near_limit:${personId}`, "ledger"),
      ),
    ],
    done: [
      {
        text: `${n(claims)} of their claims compared with the ${usd(limit)} limit`,
        source: ref(`hits:expense_near_limit:${personId}`, "ledger"),
      },
      {
        text: `${n(claimants)} claimants with claims in the same band compared`,
        source: ref("test:expense_near_limit", "ledger"),
      },
      { text: `${n(run.population)} expense claim lines read`, source: ref("test:expense_near_limit", "ledger") },
    ],
    default_source: `hits:expense_near_limit:${personId}`,
  };
}

function shipmentProfile(a: Analysis, personId: string, hits: Hit[]): Profile {
  const emp = a.facts.people.get(personId)?.employee_no ?? "";
  const rep = a.reps.get(emp);
  const nearEnd = hits.filter((h) => (Date.parse(a.lastDay) - Date.parse(h.day)) / 86_400_000 <= 15).length;
  return {
    reason: `${n(hits.length)} ${plural(hits.length, "invoice")}, no shipment`,
    could: could(a, personId, /billing hold/i, "sales"),
    did: {
      finding: `${n(hits.length)} goods ${plural(hits.length, "invoice")} in their name with no shipment`,
      number: usd(sum(hits)),
      source: ref(`hits:no_shipment:${personId}`, "ledger"),
    },
    gain: nothing,
    explanations: [
      explanation(
        `${personId}:ship:service`,
        "A service with nothing to ship?",
        "unlikely",
        "booked to product sales, not service revenue",
        ref(`hits:no_shipment:${personId}`, "ledger"),
      ),
      explanation(
        `${personId}:ship:late`,
        "Shipped after the books close?",
        nearEnd ? "open" : "unlikely",
        nearEnd
          ? `${of(nearEnd, hits.length)} invoiced in the last 15 days of the ledger`
          : "invoiced well before the last posting date",
        ref(`hits:no_shipment:${personId}`, "ledger"),
      ),
      explanation(
        `${personId}:ship:hold`,
        "Bill and hold agreement?",
        "open",
        "only the signed customer agreement can say",
        null,
      ),
    ],
    done: rep
      ? [
          {
            text: `${n(rep.invoices)} invoices checked against shipments: ${of(rep.shipped, rep.invoices)} shipped`,
            source: ref(`query:rep-shipments:${emp}`, "ledger"),
          },
          { text: `Service invoices set aside: nothing to ship`, source: ref("test:no_shipment", "ledger") },
          {
            text: `Access rights read for ${a.facts.people.get(personId)?.title.toLowerCase()}`,
            source: ref(`rights:${personId}`, "access rights"),
          },
        ]
      : [
          {
            text: `${n(hits.length)} invoices checked against shipments`,
            source: ref(`hits:no_shipment:${personId}`, "ledger"),
          },
        ],
    default_source: `hits:no_shipment:${personId}`,
  };
}

function duplicateProfile(a: Analysis, personId: string, hits: Hit[]): Profile {
  const run = a.run("duplicate_invoice");
  const rekeyed = run.hits.filter((h) => Number(h.meta.rekeyed) && !h.explained);
  const mine = rekeyed.filter((h) => h.actors.includes(personId)).length;
  const share = Math.round((mine / Math.max(rekeyed.length, 1)) * 100);
  return {
    reason: `${n(hits.length)} re-keyed ${plural(hits.length, "duplicate")}`,
    could: could(a, personId, /supplier invoices|duplicate check|bank details|supplier master/i, "payables"),
    did: {
      finding: `Keyed ${n(hits.length)} re-numbered duplicate ${plural(hits.length, "invoice")}, both paid`,
      number: usd(sum(hits)),
      source: ref(`hits:duplicate_invoice:${personId}`, "ledger"),
    },
    gain: nothing,
    explanations: [
      explanation(
        `${personId}:dup:credit`,
        "A credit note reversed it?",
        "unlikely",
        "no credit for the same supplier and amount",
        ref(`hits:duplicate_invoice:${personId}`, "ledger"),
      ),
      explanation(
        `${personId}:dup:share`,
        "They just key most invoices?",
        "unlikely",
        `keyed ${of(mine, rekeyed.length)} re-numbered duplicates (${share} %)`,
        ref("test:duplicate_invoice", "ledger"),
      ),
      explanation(
        `${personId}:dup:twice`,
        "Two real deliveries?",
        "open",
        "only the two invoices and their goods receipts can say",
        null,
      ),
    ],
    done: [
      {
        text: `${n(run.population)} payables lines compared by supplier and amount`,
        source: ref("test:duplicate_invoice", "ledger"),
      },
      {
        text: `${n(run.hits.length)} same-amount pairs matched to their payments`,
        source: ref("test:duplicate_invoice", "ledger"),
      },
      { text: `Recurring fixed fees set aside as explained`, source: ref("test:duplicate_invoice", "ledger") },
    ],
    default_source: `hits:duplicate_invoice:${personId}`,
  };
}

function profile(a: Analysis, personId: string, testId: string, hits: Hit[]): Profile {
  switch (testId) {
    case "pay_spike":
      return payProfile(a, personId, hits);
    case "payee_not_in_master":
      return payeeProfile(a, personId, hits);
    case "self_approval":
    case "over_limit":
      return approvalProfile(a, personId, testId, hits);
    case "expense_near_limit":
      return expenseProfile(a, personId, hits);
    case "no_shipment":
      return shipmentProfile(a, personId, hits);
    case "duplicate_invoice":
      return duplicateProfile(a, personId, hits);
    default: {
      const run = a.run(testId);
      return {
        // Detector findings carry their own one-line why: show it rather than a count.
        reason: run.title,
        could: nothing,
        did: {
          finding: hits[0]?.detail
            ? `${hits[0].detail}${hits.length > 1 ? ` (and ${n(hits.length - 1)} more)` : ""}`
            : `${n(hits.length)} hits: ${run.title.toLowerCase()}`,
          number: usd(sum(hits)),
          source: ref(`hits:${testId}:${personId}`, "ledger"),
        },
        gain: nothing,
        explanations: [],
        done: [{ text: `${n(run.population)} ${run.unit} checked`, source: ref(`test:${testId}`, "ledger") }],
        default_source: `hits:${testId}:${personId}`,
      };
    }
  }
}

// ---- assembling a case -------------------------------------------------------------------------

type CaseModel = {
  case_id: string;
  person_id: string;
  found: Found[];
  byTest: Map<string, Hit[]>;
  primary: string;
  amount: number;
};

/** A test dismissed by the auditor (or whose rule they rejected) no longer makes cases. */
function models(ctx: CaseContext): CaseModel[] {
  const { a, testCalls } = ctx;
  return [...a.byActor].flatMap(([personId, all]) => {
    const found = all.filter((f) => testCalls.get(f.run.test_id)?.action !== "dismiss");
    if (!found.length || !a.facts.people.has(personId)) return [];
    const byTest = new Map<string, Hit[]>();
    for (const f of found) byTest.set(f.run.test_id, [...(byTest.get(f.run.test_id) ?? []), f.hit]);
    const primary = [...byTest].sort((x, y) => sum(y[1]) - sum(x[1]))[0]![0];
    return [
      {
        case_id: caseIdOf(personId),
        person_id: personId,
        found,
        byTest,
        primary,
        amount: sum(found.map((f) => f.hit)),
      },
    ];
  });
}

export type CaseContext = {
  a: Analysis;
  decisions: Decisions;
  evidence: EvidenceItem[];
  suggestions: SuggestionModel[];
  sentTx: Set<string>;
  /** The auditor's latest call on each test: pursue or dismiss (a rejected rule counts as dismiss). */
  testCalls: Map<string, WbDecision>;
};

function strengthOf(m: CaseModel, p: Profile, evidence: EvidenceItem[]): WbStrength {
  const docs = evidence.filter((e) => e.person_id === m.person_id && e.source === "pbc");
  const supports = docs.filter((e) => e.stance === "supports").length;
  const refutes = docs.filter((e) => e.stance === "refutes").length;
  if (supports >= 2 && refutes === 0) return "proven";
  const signals = m.byTest.size + (p.gain.finding ? 1 : 0) + (supports ? 1 : 0);
  return signals >= 2 ? "supported" : "indication";
}

function build(ctx: CaseContext, m: CaseModel) {
  const { a, decisions } = ctx;
  const live = decisions.live();
  const target = { kind: "case" as const, id: m.case_id };
  const primary = profile(a, m.person_id, m.primary, m.byTest.get(m.primary)!);
  const others = [...m.byTest].filter(([t]) => t !== m.primary).map(([t, hits]) => profile(a, m.person_id, t, hits));
  const strength = strengthOf(m, primary, ctx.evidence);
  const stateDecision = decisions.latest(target, STATE_ACTIONS, live);
  // Pursuing a test is the auditor acting on every case it makes: they move to Investigating, drawn solid.
  const pursued = [...m.byTest.keys()].map((t) => ctx.testCalls.get(t)).find((d) => d?.action === "pursue") ?? null;
  const aiState: WbCaseState = pursued || STRENGTH_RANK[strength] >= 2 ? "investigating" : "lead";
  const state = stateDecision ? STATE_OF[stateDecision.action as (typeof STATE_ACTIONS)[number]] : aiState;
  const p = a.facts.people.get(m.person_id)!;
  const explanations = [...primary.explanations, ...others.flatMap((o) => o.explanations)];
  // An auditor can rule on each explanation; their call replaces the drafted status.
  const ruled = explanations.map((e) => {
    const d = decisions.latest({ kind: "explanation", id: e.explanation_id }, ["unlikely", "open", "explains"], live);
    return d ? { ...e, status: d.action as WbExplanation["status"], reason: d.reason ?? e.reason } : e;
  });
  const conclusion = state === "concluded" ? ((stateDecision?.value as WbCaseCard["conclusion"]) ?? null) : null;
  const card: WbCaseCard = {
    case_id: m.case_id,
    person_id: m.person_id,
    name: p.name,
    reason: `${shortTitle(p.title)} · ${primary.reason}`,
    strength,
    state,
    amount: money(m.amount),
    conclusion,
    decided: decided(decisions.latest(target, undefined, live) ?? pursued),
  };
  return { m, card, primary, others, explanations: ruled, live };
}

export function caseCards(ctx: CaseContext): WbCaseCard[] {
  return models(ctx).map((m) => build(ctx, m).card);
}

export function caseFile(ctx: CaseContext, caseId: string): WbCaseFile | null {
  const m = models(ctx).find((x) => x.case_id === caseId);
  if (!m) return null;
  const { card, primary, others, explanations, live } = build(ctx, m);
  const p = ctx.a.facts.people.get(m.person_id)!;
  const manager = ctx.a.facts.people.get(p.manager);
  const suggestion = ctx.suggestions.find(
    (s) =>
      s.settles.includes(caseId) &&
      !s.tx_ids.every((t) => ctx.sentTx.has(t)) &&
      !ctx.decisions.latest({ kind: "suggestion", id: s.suggestion_id }, ["skip"], live),
  );
  const explains = explanations.find((e) => e.status === "explains");
  const yourCall: WbCaseFile["your_call"] = suggestion
    ? {
        label: suggestion.label,
        consequence: `settles ${n(suggestion.settles.length)} ${plural(suggestion.settles.length, "case")} · ${n(suggestion.tx_ids.length)} ${plural(suggestion.tx_ids.length, "request")}`,
        kind: "request",
        suggestion_id: suggestion.suggestion_id,
      }
    : explains
      ? { label: "Clear case", consequence: `explained: ${explains.reason}`, kind: "clear", suggestion_id: null }
      : {
          label: "Conclude…",
          consequence: "records your conclusion · fraud asks you to confirm",
          kind: "conclude",
          suggestion_id: null,
        };
  // Two findings of the same kind would repeat; other tests add their "did" as a second fact.
  const did: WbQuestion = others.length
    ? {
        ...primary.did,
        finding: `${primary.did.finding}; also ${others[0]!.did.finding!.replace(/^./, (c) => c.toLowerCase())}`,
      }
    : primary.did;
  const gain = primary.gain.finding ? primary.gain : (others.find((o) => o.gain.finding)?.gain ?? primary.gain);
  const couldQ = primary.could.finding ? primary.could : (others.find((o) => o.could.finding)?.could ?? primary.could);
  return {
    card,
    role: p.title,
    department: p.department,
    manager: manager ? `${manager.name}, ${manager.title.toLowerCase()}` : null,
    strength_decided: decided(
      ctx.decisions.latest({ kind: "case", id: caseId }, ["confirm_strength", "support"], live),
    ),
    could: couldQ,
    did,
    gain,
    explanations,
    suggest_clear: Boolean(explains),
    done: [...primary.done, ...others.flatMap((o) => o.done)].slice(0, 5),
    your_call: yourCall,
    default_source: primary.default_source,
    tests: [...m.byTest.keys()],
  };
}

/** Units spent on requests whose entries belong to the case. */
export function caseRequestsUsed(ctx: CaseContext, caseId: string, liveTx: Map<string, number>): number {
  const m = models(ctx).find((x) => x.case_id === caseId);
  if (!m) return 0;
  const tx = new Set(m.found.flatMap((f) => f.hit.tx_ids));
  return [...tx].reduce((s, t) => s + (liveTx.get(t) ?? 0), 0);
}
