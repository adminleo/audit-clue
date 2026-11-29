/**
 * How the audit was done, replayed live for one person: the red flags that pointed at them, could / did / gain,
 * the innocent explanations ruled out, what was checked, an interactive "Additional document request? Yes / No"
 * decision branch tied to the live PBC workflow & Gemini refinement, and where the case stands.
 *
 * Drawn as a path beside a legitimate one: every check either matches what a legitimate case looks like (green),
 * departs from it (red) or is not settled (amber). When the auditor answers Yes (approved through ConfirmDialog →
 * POST /api/wb/requests/:id/send) or No (skip decision → 0 units), `refresh()` reloads the case, tests, requests
 * and narrative so the audit trail updates dynamically in place — new document checks and lane changes animate live.
 */
import { type ReactNode, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { z } from "zod";
import { WbCaseFile, WbRequests, WbSent, type WbSourceRef, type WbSuggestion, WbTest } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useLlmEnabled } from "../components/llm.ts";
import { RequestedRecords, RequestReason } from "../components/RequestReason.tsx";
import { EASE_OUT } from "../motion.tsx";
import { RelatedReviews } from "../pages/ExpenseReviews.tsx";
import { useDecide, useWb, useWbCtx } from "./data.tsx";
import { n, usd } from "./format.ts";
import { Btn, ConfirmDialog, ErrorLine, Num, SourceChip, STATE_LABEL, STRENGTH_LABEL, Working } from "./ui.tsx";

const Tests = z.array(WbTest);
const STEP_MS = 900;

/** Compact subset of GET/POST /api/llm/refine relevant to one case on the live trail. */
const RefineCaseReview = z.object({
  person_id: z.string(),
  readiness: z.enum(["ready_for_human_review", "needs_documents", "hold_innocent_risk"]),
  seriousness: z.enum(["high", "medium", "low"]),
  innocent_risk_notes: z.string(),
  missing_proof: z.string().default(""),
  guards: z.array(z.string()).default([]),
});
type RefineCaseReview = z.infer<typeof RefineCaseReview>;

const RefineReportLite = z.object({
  finished_at: z.string(),
  case_reviews: z.array(RefineCaseReview).default([]),
  priority_requests: z
    .array(
      z.object({
        tx_id: z.string(),
        why_efficient: z.string(),
        ledger_amount: z.number(),
      }),
    )
    .default([]),
});

const RefineStatus = z.object({
  enabled: z.boolean(),
  latest: RefineReportLite.nullable().default(null),
});

/** sessionStorage: the cases whose replay already ran (or was skipped) in this browser session. */
const REPLAYED_KEY = "audit-clue:replayed";

function replayedCases(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(REPLAYED_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function rememberReplayed(caseId: string) {
  try {
    const ids = replayedCases();
    if (!ids.includes(caseId)) sessionStorage.setItem(REPLAYED_KEY, JSON.stringify([...ids, caseId]));
  } catch {
    // storage blocked or full: the replay just plays again next time
  }
}

/** Where a step puts the case: on the legitimate path, off it, or not settled. "same" keeps the previous lane. */
export type Lane = "legit" | "open" | "off";

type TrailWordableKind = "signs" | "could" | "did" | "gain" | "explanation" | "checked" | "stands";

export type Step = {
  kind: TrailWordableKind | "document_request";
  title: string;
  /** What was found, in words (shown unless the step has items, and what Gemini rewords for wordable kinds). */
  text: string;
  /** A list shown instead of the text: the warning signs (with their chips) or the checks run (bulleted). */
  items?: { id: string; text: string; source?: WbSourceRef }[];
  bullets?: boolean;
  /** Shown under the text, as is (interactive Yes/No document request controls or related reviews). */
  extra?: ReactNode;
  source?: WbSourceRef | null;
  lane: Lane | "same";
  /** One line comparing this check with what a legitimate case would show. */
  contrast?: string;
};

/** Gemini's wording of the trail (server: llm/trail.ts); a step it left out keeps its own words. */
const Worded = z.object({
  steps: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      what: z.string(),
      meaning: z.string(),
      items: z.array(z.object({ id: z.string(), text: z.string() })),
    }),
  ),
});
type WordedStep = z.infer<typeof Worded>["steps"][number];
/** Worded trails read this page session, by the exact steps sent. */
const wordedTrails = new Map<string, Map<string, WordedStep>>();
const NOT_WORDED = new Map<string, WordedStep>();

/** The lanes, left to right: x (px) in the 48px gutter, and their colours. */
const LANE: Record<Lane, { x: number; text: string; bg: string; word: string }> = {
  legit: { x: 8, text: "text-checked", bg: "bg-checked", word: "Legitimate path" },
  open: { x: 24, text: "text-[#b45309]", bg: "bg-[#b45309]", word: "Not settled" },
  off: { x: 40, text: "text-fraud", bg: "bg-fraud", word: "Off the legitimate path" },
};

const EXPLANATION: Record<string, { word: string; lane: Lane }> = {
  unlikely: { word: "Ruled out", lane: "off" },
  open: { word: "Still open", lane: "open" },
  explains: { word: "Explains it", lane: "legit" },
};

const READINESS_LABEL: Record<RefineCaseReview["readiness"], string> = {
  ready_for_human_review: "Ready for human review",
  needs_documents: "Needs additional documents",
  hold_innocent_risk: "Hold — innocent explanation risk",
};

const unitsLabel = (u: number) => `${n(u)} ${u === 1 ? "unit" : "units"}`;

export type CaseRequestState = {
  openSuggestion: WbSuggestion | null;
  moreOpenCount: number;
  declinedSuggestion: WbSuggestion | null;
  returnedSent: WbSent[];
};

/** Extracts the live PBC document request state relevant to one case from `/api/wb/requests`. */
export function caseRequestState(caseId: string, plan?: WbRequests): CaseRequestState {
  if (!plan) return { openSuggestion: null, moreOpenCount: 0, declinedSuggestion: null, returnedSent: [] };
  const mine = plan.suggestions.filter((s) => s.settles.some((c) => c.case_id === caseId));
  const open = mine.filter((s) => s.status === "suggested");
  const skipped = mine.filter((s) => s.status === "skipped");
  const mineTx = new Set(mine.flatMap((s) => s.tx_ids));
  const returnedSent = plan.sent.filter((r) => r.documents.length > 0 && r.tx_ids.some((tx) => mineTx.has(tx)));
  return {
    openSuggestion: open[0] ?? null,
    moreOpenCount: Math.max(0, open.length - 1),
    declinedSuggestion: open.length === 0 ? (skipped[0] ?? null) : null,
    returnedSent,
  };
}

/**
 * Pure audit-trail step builder: builds the green/amber/red lane steps from the live case file,
 * unexplained exception tests, and current PBC document-request state (open Yes/No prompt, returned docs,
 * or declined request). Exported so tests verify dynamic trail transitions deterministically.
 */
export function buildAuditTrailSteps(opts: {
  file: WbCaseFile;
  tests: WbTest[];
  requests?: WbRequests;
  documentRequestExtra?: ReactNode;
  standsExtra?: ReactNode;
}): { steps: Step[]; lanes: Lane[] } {
  const { file: f, tests, requests, documentRequestExtra, standsExtra } = opts;
  const steps: Step[] = [];

  const flags = tests.filter(
    (t) => t.unexplained > 0 && t.status !== "dismissed" && t.people.some((x) => x.person_id === f.card.person_id),
  );
  steps.push({
    kind: "signs",
    text: flags.length ? flags.map((t) => t.title).join("; ") : f.card.reason,
    title: `${flags.length || "No"} warning sign${flags.length === 1 ? "" : "s"} pointed at ${f.card.name}`,
    lane: flags.length >= 2 ? "off" : flags.length === 1 ? "open" : "legit",
    contrast:
      flags.length >= 2
        ? `A legitimate case trips one warning sign at most; this one trips ${flags.length}.`
        : flags.length === 1
          ? "One warning sign alone points neither way."
          : "No ledger warning sign, as in a legitimate case; what put them here is in the documents.",
    items: flags.map((t) => ({ id: t.test_id, text: t.title, source: t.source })),
  });
  steps.push({
    kind: "could",
    text: f.could.finding ?? "Nothing found.",
    title: "Could they do it?",
    source: f.could.source,
    lane: "legit",
    contrast: f.could.finding
      ? "A legitimate colleague in the same role could too: opportunity alone proves nothing."
      : "No opportunity found, as for most legitimate staff.",
  });
  steps.push({
    kind: "did",
    text: f.did.finding ?? "Nothing found.",
    title: "Did they do it?",
    source: f.did.source,
    lane: f.did.finding ? "off" : "legit",
    contrast: f.did.finding
      ? "A legitimate case has no entries like these."
      : "Nothing found, as in a legitimate case.",
  });
  steps.push({
    kind: "gain",
    text: f.gain.finding ?? "Nothing found.",
    title: "Did they gain from it?",
    source: f.gain.source,
    lane: f.gain.finding ? "off" : "legit",
    contrast: f.gain.finding
      ? "A legitimate case shows no personal gain."
      : "No personal gain found, as in a legitimate case.",
  });
  for (const e of f.explanations) {
    const x = EXPLANATION[e.status] ?? { word: e.status, lane: "open" as const };
    steps.push({
      kind: "explanation",
      text: e.reason.charAt(0).toUpperCase() + e.reason.slice(1),
      title: `${x.word}: ${e.question}`,
      source: e.source,
      lane: x.lane,
      contrast:
        x.lane === "off"
          ? "This innocent reason would make it legitimate; it does not apply."
          : x.lane === "legit"
            ? "This innocent reason applies: back on the legitimate path."
            : "If this innocent reason holds, the case returns to the legitimate path.",
    });
  }
  if (f.done.length) {
    steps.push({
      kind: "checked",
      text: f.done.map((d) => d.text).join("; "),
      title: "Checked for you",
      lane: "same",
      items: f.done.map((d, i) => ({ id: `done:${i}`, text: d.text })),
      bullets: true,
    });
  }

  // Interactive workflow node: additional document request (Yes / No) or returned documents / declined status.
  const reqState = caseRequestState(f.card.case_id, requests);
  if (reqState.returnedSent.length > 0) {
    const docs = reqState.returnedSent.flatMap((r) => r.documents);
    const uniqueDocs = [...new Map(docs.map((d) => [d.document_id, d])).values()];
    steps.push({
      kind: "document_request",
      title: `Additional documents received (${uniqueDocs.length})`,
      text: `Returned for ${reqState.returnedSent
        .flatMap((r) => r.tx_ids)
        .slice(0, 3)
        .join(", ")}; evidence and trail checks updated automatically.`,
      lane: "same",
      items: uniqueDocs.slice(0, 8).map((d) => ({
        id: `doc:${d.document_id}`,
        text: d.filename,
        source: { source_id: `doc:${d.document_id}`, label: "document" },
      })),
      contrast:
        "Every returned record was parsed into text, compared against ledger & master data, and reflected above.",
      extra: reqState.openSuggestion ? documentRequestExtra : undefined,
    });
  } else if (reqState.openSuggestion) {
    const s = reqState.openSuggestion;
    steps.push({
      kind: "document_request",
      title: "Additional document request? (Yes / No)",
      text: `${s.label}: ${s.purpose}`,
      lane: "open",
      contrast: `Choosing Yes requests ${s.tx_ids.join(", ")} (${unitsLabel(s.units)}) and updates this audit trail live; choosing No skips the request at 0 units.`,
      extra: documentRequestExtra,
    });
  } else if (reqState.declinedSuggestion) {
    steps.push({
      kind: "document_request",
      title: "Additional document request declined",
      text: `Skipped "${reqState.declinedSuggestion.label}" — continuing with current evidence (0 units spent).`,
      lane: "same",
      contrast: "No additional records requested. You can still revisit skipped requests from the Requests screen.",
      extra: documentRequestExtra,
    });
  } else if (documentRequestExtra) {
    steps.push({
      kind: "document_request",
      title: "Live refinement check",
      text: "No pending document request for this case.",
      lane: "same",
      extra: documentRequestExtra,
    });
  }

  const checks = steps.filter((s) => s.lane !== "same" && s.kind !== "could" && s.kind !== "document_request");
  const off = checks.filter((s) => s.lane === "off").length;
  const open = checks.filter((s) => s.lane === "open").length;
  const fraud = f.card.state === "concluded" && f.card.conclusion === "fraud";
  steps.push({
    kind: "stands",
    text: `${STATE_LABEL[f.card.state]} · ${STRENGTH_LABEL[f.card.strength].toLowerCase()} · ${usd(f.card.amount)} at stake${f.card.decided ? "" : " · placed by the AI, your call"}.`,
    title: "Where it stands",
    lane: f.card.state === "cleared" ? "legit" : fraud || off > 0 ? "off" : "open",
    contrast:
      `Off the legitimate path at ${off} of ${checks.length} checks` +
      (open ? `, ${open} not settled` : "") +
      (f.card.decided ? "." : ". The call is yours."),
    extra: standsExtra,
  });

  const lanes: Lane[] = [];
  for (const s of steps) lanes.push(s.lane === "same" ? (lanes.at(-1) ?? "legit") : s.lane);
  return { steps, lanes };
}

export function AuditReplay({ caseId }: { caseId: string }) {
  const { refresh, showToast } = useWbCtx();
  const decide = useDecide();
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFile);
  const tests = useWb("/api/wb/tests", Tests);
  const requests = useWb("/api/wb/requests", WbRequests);
  const refineState = useWb("/api/llm/refine", RefineStatus);
  const llm = useLlmEnabled();

  const f = state.data?.card.case_id === caseId ? state.data : undefined;
  const reqState = caseRequestState(caseId, requests.data);

  const [shown, setShown] = useState(() => (replayedCases().includes(caseId) ? Infinity : 1));
  const [confirming, setConfirming] = useState<WbSuggestion | null>(null);
  const [sendBusy, setSendBusy] = useState(false);
  const [decideBusy, setDecideBusy] = useState(false);
  const [sendError, setSendError] = useState<string | undefined>();
  const [trailNotice, setTrailNotice] = useState<string | null>(null);
  const [refining, setRefining] = useState(false);
  const [liveRefine, setLiveRefine] = useState<z.infer<typeof RefineReportLite> | null>(null);

  const refineReport = liveRefine ?? refineState.data?.latest ?? null;
  const caseReview = f ? (refineReport?.case_reviews.find((c) => c.person_id === f.card.person_id) ?? null) : null;
  const plan = requests.data;
  const openSug = reqState.openSuggestion;
  const affordable = !!plan && !!openSug && plan.used + openSug.units <= plan.budget;

  async function approveAndSend() {
    if (!confirming || !plan || sendBusy) return;
    if (!plan.dataset || plan.used + confirming.units > plan.budget) return;
    setSendBusy(true);
    setSendError(undefined);
    try {
      const sent = await api(`/api/wb/requests/${encodeURIComponent(confirming.suggestion_id)}/send`, WbSent, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          dataset: plan.dataset,
          tx_ids: confirming.tx_ids,
          max_units: plan.dry_run ? 0 : confirming.units,
          dry_run: plan.dry_run,
        }),
      });
      setConfirming(null);
      if (sent.error) {
        showToast({ text: `Not sent: ${sent.error}`, decision_id: null, error: true });
      } else if (sent.mode === "dry_run") {
        showToast({ text: "Dry run logged — 0 units spent.", decision_id: null });
        setTrailNotice(
          "Dry run logged (no live units spent). Switch AUDIT_CLUE_DRY_RUN=0 for live document retrieval.",
        );
      } else {
        showToast({
          text: `Received ${n(sent.documents.length)} document${sent.documents.length === 1 ? "" : "s"} (${unitsLabel(sent.units)}) — updating audit trail.`,
          decision_id: null,
        });
        setTrailNotice(
          `Audit trail updated dynamically with ${n(sent.documents.length)} returned document${sent.documents.length === 1 ? "" : "s"} (${sent.tx_ids.join(", ")}).`,
        );
      }
      setShown(Infinity);
      refresh();
    } catch (err) {
      setSendError((err as Error).message);
    }
    setSendBusy(false);
  }

  async function declineSuggestion(s: WbSuggestion) {
    if (decideBusy) return;
    setDecideBusy(true);
    setSendError(undefined);
    try {
      const ok = await decide(
        {
          target: { kind: "suggestion", id: s.suggestion_id },
          action: "skip",
          reason: "Declined additional document request in audit trail",
        },
        `Declined additional document request (${s.label}) — 0 units spent.`,
      );
      if (ok) {
        setTrailNotice(`Declined "${s.label}" (0 units spent) — audit trail updated.`);
        setShown(Infinity);
      }
    } finally {
      setDecideBusy(false);
    }
  }

  async function runGeminiRefineForCase() {
    if (!f || refining) return;
    setRefining(true);
    setSendError(undefined);
    try {
      const report = await api("/api/llm/refine", RefineReportLite, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          max_iterations: 1,
          target_culprits: 20,
          focus: `Re-evaluate ${f.card.name} (${f.card.person_id}): verify proof strength, check innocent explanations, and assess whether an additional document request is needed.`,
          persist_leads: true,
        }),
      });
      setLiveRefine(report);
      showToast({ text: "Gemini refinement updated for this case.", decision_id: null });
      refresh();
    } catch (err) {
      setSendError((err as Error).message);
    }
    setRefining(false);
  }

  const documentRequestExtra =
    f && (openSug || caseReview || llm || trailNotice) ? (
      <div className="mt-2.5 space-y-2.5 rounded-lg border border-line bg-bg/60 p-3 text-[13px]">
        {trailNotice && (
          <p className="rounded-md bg-checked/10 px-2.5 py-1.5 text-[12px] font-medium text-checked" role="status">
            {trailNotice}
          </p>
        )}
        {openSug && plan && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
              <span>{openSug.tx_ids.length === 1 ? "Entry" : "Entries"}</span>
              {openSug.tx_ids.slice(0, 3).map((id) => (
                <Num key={id} source={`tx:${id}`}>
                  {id}
                </Num>
              ))}
              <span>· Cost: {unitsLabel(plan.dry_run ? 0 : openSug.units)}</span>
              <span>· Remaining: {unitsLabel(Math.max(0, plan.budget - plan.used))}</span>
              {reqState.moreOpenCount > 0 && <span>· +{reqState.moreOpenCount} more open</span>}
            </div>
            {openSug.outcomes.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-ink-2">
                {openSug.outcomes.map((o, idx) => (
                  <li key={idx}>
                    <span className="font-medium text-ink">If {o.if.toLowerCase()}:</span> {o.then}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Btn
                kind="primary"
                size="sm"
                disabled={!affordable || sendBusy || decideBusy}
                onClick={() => {
                  setSendError(undefined);
                  setConfirming(openSug);
                }}
              >
                Yes — request document ({unitsLabel(plan.dry_run ? 0 : openSug.units)})
              </Btn>
              <Btn size="sm" disabled={sendBusy || decideBusy} onClick={() => void declineSuggestion(openSug)}>
                No — skip request
              </Btn>
              {llm && (
                <Btn size="sm" disabled={refining} onClick={() => void runGeminiRefineForCase()}>
                  {refining ? "Refining with Gemini…" : "Refine with Gemini"}
                </Btn>
              )}
            </div>
            {!affordable && (
              <p className="text-[12px] text-muted">This request exceeds the remaining dataset unit budget.</p>
            )}
          </div>
        )}
        {!openSug && llm && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-muted">
              Ask Gemini to re-check proof, innocent explanations, and remaining gaps against the live data.
            </span>
            <Btn size="sm" disabled={refining} onClick={() => void runGeminiRefineForCase()}>
              {refining ? "Refining with Gemini…" : "Refine with Gemini"}
            </Btn>
          </div>
        )}
        {caseReview && (
          <div className="border-t border-line pt-2 text-[12px] text-ink-2">
            <p className="font-medium text-ink">
              Gemini refinement · {READINESS_LABEL[caseReview.readiness]} (severity: {caseReview.seriousness})
            </p>
            {caseReview.innocent_risk_notes && <p className="mt-0.5">{caseReview.innocent_risk_notes}</p>}
            {caseReview.missing_proof && <p className="mt-0.5 text-muted">Remaining gap: {caseReview.missing_proof}</p>}
            {caseReview.guards.length > 0 && (
              <p className="mt-0.5 text-[#b45309]">Proof gate: {caseReview.guards.join(" ")}</p>
            )}
          </div>
        )}
        <ErrorLine error={sendError} />
      </div>
    ) : undefined;

  const built = f
    ? buildAuditTrailSteps({
        file: f,
        tests: tests.data ?? [],
        requests: requests.data,
        documentRequestExtra,
        standsExtra: <RelatedReviews personId={f.card.person_id} />,
      })
    : { steps: [] as Step[], lanes: [] as Lane[] };
  const { steps, lanes } = built;
  const reduced = useReducedMotion();

  // Gemini's wording, once the steps are final (the warning signs need the tests); excludes interactive UI node.
  const ready = !!f && (!!tests.data || !!tests.error);
  const wordableSteps = steps
    .map((s, i) => ({ s, i, lane: lanes[i]! }))
    .filter(
      (x): x is { s: Step & { kind: TrailWordableKind }; i: number; lane: Lane } => x.s.kind !== "document_request",
    );
  const payload = ready
    ? JSON.stringify({
        case_id: caseId,
        person: f.card.name,
        role: `${f.role} · ${f.department}`,
        steps: wordableSteps.map(({ s, i, lane }) => ({
          id: `${s.kind}:${i}`,
          kind: s.kind,
          lane,
          title: s.title,
          what: s.text,
          meaning: s.contrast ?? "",
          items: (s.items ?? []).map(({ id, text }) => ({ id, text })),
        })),
      })
    : "";

  const [, setArrived] = useState(0);
  const worded = (llm && wordedTrails.get(payload)) || NOT_WORDED;
  useEffect(() => {
    if (!llm || !payload || wordedTrails.has(payload)) return;
    let live = true;
    api("/api/llm/trail", Worded, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    }).then(
      (r) => {
        wordedTrails.set(payload, new Map(r.steps.map((s) => [s.id, s])));
        if (live) setArrived((v) => v + 1);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [llm, payload]);

  const done = !!f && shown >= steps.length;
  useEffect(() => {
    if (done) rememberReplayed(caseId);
  }, [done, caseId]);

  useEffect(() => {
    if (!f || shown >= steps.length) return;
    const t = setTimeout(() => setShown((s) => s + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [f, shown, steps.length]);

  if (state.error) return <p className="text-[14px] text-ink-2">{state.error}</p>;
  if (!f) return <Working>Replaying how the audit was done…</Working>;
  return (
    <section aria-label="How the audit was done">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">How the audit was done</p>
          <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">{f.card.name}</h1>
          <p className="mt-0.5 text-[14px] text-muted">
            {f.role} · {f.department}
            {f.manager ? ` · reports to ${f.manager}` : ""}
          </p>
        </div>
        {!done && (
          <Btn size="sm" onClick={() => setShown(steps.length)}>
            Skip to the end
          </Btn>
        )}
      </div>
      <p className="mt-5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
        {(["legit", "off", "open"] as const).map((l) => (
          <span key={l} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={`h-2 w-2 rounded-full ${LANE[l].bg}`} />
            {LANE[l].word}
          </span>
        ))}
        {worded.size > 0 && (
          <span className="ml-auto" title="The lanes come from the audit's own checks; Gemini only words them">
            Worded by Gemini
          </span>
        )}
      </p>
      <ol className="relative mt-4 space-y-5">
        <span aria-hidden className="absolute -top-3 bottom-0 left-[7px] w-0.5 rounded-full bg-checked/25" />
        {steps.slice(0, shown).map((s, i) => {
          const lane = LANE[lanes[i]!];
          const from = LANE[i ? lanes[i - 1]! : "legit"];
          const last = i === Math.min(shown, steps.length) - 1;
          const w = worded.get(`${s.kind}:${i}`);
          return (
            <li
              key={`${s.kind}:${i}:${s.title}`}
              className={`relative pl-14 ${shown === Infinity ? "" : "wb-tick-in"}`}
            >
              <svg
                aria-hidden
                viewBox="0 0 48 30"
                className={`absolute -top-5 left-0 h-[30px] w-12 overflow-visible ${lane.text}`}
              >
                <motion.path
                  d={`M${from.x} 0 C${from.x} 15 ${lane.x} 15 ${lane.x} 30`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  initial={shown === Infinity || reduced ? false : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.3, ease: EASE_OUT }}
                />
              </svg>
              <span
                aria-hidden
                style={{ left: lane.x - 6 }}
                className={`absolute top-1 h-3 w-3 rounded-full border-2 border-panel ${lane.bg} ${last && !done ? "wb-pulse" : ""}`}
              />
              {!last && (
                <span
                  aria-hidden
                  style={{ left: lane.x - 1 }}
                  className={`absolute bottom-0 top-2.5 w-0.5 ${lane.bg}`}
                />
              )}
              <p className="text-[14px] font-semibold">
                <Words worded={!!w?.title}>{w?.title || s.title}</Words>
              </p>
              <div className="mt-0.5 flex items-baseline justify-between gap-4">
                <div className="min-w-0 flex-1 text-[14px] leading-relaxed text-ink-2">
                  {s.items?.length ? (
                    <ul className={s.bullets ? "mt-1 list-disc space-y-0.5 pl-4" : "mt-1 space-y-1"}>
                      {s.items.map((it) => {
                        const said = w?.items.find((x) => x.id === it.id)?.text;
                        return (
                          <li key={it.id} className={it.source ? "flex items-baseline justify-between gap-4" : ""}>
                            <span className="min-w-0">
                              <Words worded={!!said}>{said || it.text}</Words>
                            </span>
                            {it.source && <SourceChip source={it.source} />}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <Words worded={!!w?.what}>{w?.what || s.text}</Words>
                  )}
                  {s.extra}
                </div>
                {s.source && <SourceChip source={s.source} />}
              </div>
              {(w?.meaning || s.contrast) && (
                <p className={`mt-1 text-[13px] ${lane.text}`}>
                  <Words worded={!!w?.meaning}>{w?.meaning || s.contrast}</Words>
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {!done && (
        <p className="mt-4 text-[13px] text-muted">Tap any evidence chip to see the rows or document behind it.</p>
      )}

      <AnimatePresence>
        {confirming && plan && (
          <ConfirmDialog
            title="Review additional document request"
            confirm={sendBusy ? "Sending…" : plan.dry_run ? "Run dry run" : "Approve & request"}
            busy={sendBusy}
            confirmDisabled={!plan.dataset || plan.used + confirming.units > plan.budget}
            onCancel={() => {
              if (!sendBusy) setConfirming(null);
            }}
            onConfirm={() => void approveAndSend()}
          >
            <div className="space-y-4">
              <RequestedRecords label={confirming.label} entries={confirming.tx_ids} />
              <RequestReason
                request={{ suggestion_id: confirming.suggestion_id, tx_ids: confirming.tx_ids }}
                fallback={confirming.purpose}
                enabled={llm}
              />
            </div>
            <p className="mt-3 font-medium">
              Estimated cost: {unitsLabel(plan.dry_run ? 0 : confirming.units)}. Budget remaining:{" "}
              {unitsLabel(Math.max(0, plan.budget - plan.used))}.
            </p>
            {plan.dry_run && (
              <p className="mt-2 text-muted">
                A dry run logs the request locally. A live request would use {unitsLabel(confirming.units)}.
              </p>
            )}
            <div className="mt-2">
              <ErrorLine error={sendError} />
            </div>
          </ConfirmDialog>
        )}
      </AnimatePresence>
    </section>
  );
}

/** Text that fades in when Gemini's wording replaces the original (the original shows at once). */
function Words({ worded, children }: { worded: boolean; children: ReactNode }) {
  return (
    <motion.span
      key={worded ? "worded" : "own"}
      initial={worded ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.25, ease: EASE_OUT }}
    >
      {children}
    </motion.span>
  );
}
