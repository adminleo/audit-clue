/**
 * How the audit was done, replayed for one person: the red flags that pointed at them, could / did / gain,
 * the innocent explanations ruled out, what was checked and where it stands. Each step carries its evidence (a
 * chip that opens it beside the replay).
 *
 * Drawn as a path beside a legitimate one: every check either matches what a legitimate case looks like (the path
 * stays on the green lane), departs from it (it swings out to the red lane) or is not settled (amber, between). The
 * lane is decided here, in code, from the case file's own findings and explanation statuses. Gemini then rewords each
 * step (title, what was found, how it compares) so the trail reads as one story (`/api/llm/trail`); the server keeps a
 * rewrite only if it adds no number and judges no one, and the original words show until then or without Gemini.
 * The lanes, the evidence chips and the call stay as they are: the call is the auditor's.
 * Read-only: nothing here requests documents or records a decision.
 */
import { type ReactNode, useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { z } from "zod";
import { WbCaseFile, type WbSourceRef, WbTest } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useLlmEnabled } from "../components/llm.ts";
import { EASE_OUT } from "../motion.tsx";
import { useWb } from "./data.tsx";
import { RelatedReviews } from "../pages/ExpenseReviews.tsx";
import { usd } from "./format.ts";
import { Btn, SourceChip, STATE_LABEL, STRENGTH_LABEL, Working } from "./ui.tsx";

const Tests = z.array(WbTest);
const STEP_MS = 900;

/** sessionStorage: the cases whose replay already ran (or was skipped) in this browser session. */
const REPLAYED_KEY = "audit-clue:replayed";

function replayedCases(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(REPLAYED_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return []; // storage blocked or garbled: replay as if nothing was seen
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
type Lane = "legit" | "open" | "off";

type Step = {
  kind: "signs" | "could" | "did" | "gain" | "explanation" | "checked" | "stands";
  title: string;
  /** What was found, in words (shown unless the step has items, and what Gemini rewords). */
  text: string;
  /** A list shown instead of the text: the warning signs (with their chips) or the checks run (bulleted). */
  items?: { id: string; text: string; source?: WbSourceRef }[];
  bullets?: boolean;
  /** Shown under the text, as is. */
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

export function AuditReplay({ caseId }: { caseId: string }) {
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFile);
  const tests = useWb("/api/wb/tests", Tests);
  const f = state.data?.card.case_id === caseId ? state.data : undefined;
  // A case already replayed this session opens at the end (shown = Infinity), as if "Skip to the end" was pressed.
  const [shown, setShown] = useState(() => (replayedCases().includes(caseId) ? Infinity : 1));

  const steps: Step[] = [];
  if (f) {
    const flags = (tests.data ?? []).filter(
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
    // Could: opportunity is shared with every legitimate colleague in the role, so it never moves the path.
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
        // The title names the innocent reason; the line says what it does to the path.
        contrast:
          x.lane === "off"
            ? "This innocent reason would make it legitimate; it does not apply."
            : x.lane === "legit"
              ? "This innocent reason applies: back on the legitimate path."
              : "If this innocent reason holds, the case returns to the legitimate path.",
      });
    }
    if (f.done.length)
      steps.push({
        kind: "checked",
        text: f.done.map((d) => d.text).join("; "),
        title: "Checked for you",
        lane: "same",
        items: f.done.map((d, i) => ({ id: `done:${i}`, text: d.text })),
        bullets: true,
      });
    // Where it ends: counted from the checks above; the auditor's decision, when there is one, wins.
    const checks = steps.filter((s) => s.lane !== "same" && s.kind !== "could");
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
      extra: <RelatedReviews personId={f.card.person_id} />,
    });
  }
  // "same" continues the lane before it; the path starts on the legitimate lane.
  const lanes: Lane[] = [];
  for (const s of steps) lanes.push(s.lane === "same" ? (lanes.at(-1) ?? "legit") : s.lane);
  const reduced = useReducedMotion();

  // Gemini's wording, once the steps are final (the warning signs need the tests); one call per case and wording.
  const llm = useLlmEnabled();
  const ready = !!f && (!!tests.data || !!tests.error);
  const payload = ready
    ? JSON.stringify({
        case_id: caseId,
        person: f.card.name,
        role: `${f.role} · ${f.department}`,
        steps: steps.map((s, i) => ({
          id: `${s.kind}:${i}`,
          kind: s.kind,
          lane: lanes[i],
          title: s.title,
          what: s.text,
          meaning: s.contrast ?? "",
          items: (s.items ?? []).map(({ id, text }) => ({ id, text })),
        })),
      })
    : "";
  // The wording lives in the page-session cache; a fetched one re-renders the trail through `setArrived`.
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
        if (live) setArrived((n) => n + 1);
      },
      () => {}, // Gemini down or off: the trail keeps its own words
    );
    return () => {
      live = false;
    };
  }, [llm, payload]);

  const done = !!f && shown >= steps.length;
  useEffect(() => {
    if (done) rememberReplayed(caseId);
  }, [done, caseId]);

  // Steps appear one after another, once per case per session.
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
        {/* The legitimate path: a faint green lane the whole way down; this case's path runs over it or beside it. */}
        <span aria-hidden className="absolute -top-3 bottom-0 left-[7px] w-0.5 rounded-full bg-checked/25" />
        {steps.slice(0, shown).map((s, i) => {
          const lane = LANE[lanes[i]!];
          const from = LANE[i ? lanes[i - 1]! : "legit"];
          const last = i === Math.min(shown, steps.length) - 1;
          const w = worded.get(`${s.kind}:${i}`);
          return (
            <li key={i} className={`relative pl-14 ${shown === Infinity ? "" : "wb-tick-in"}`}>
              {/* From the previous node, through the gap above, into this one: straight on the same lane, a curve
                  where the path forks off or comes back. It draws itself as the step appears. */}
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
              {/* A field Gemini left empty (or code rejected) keeps the step's own words. */}
              <p className="text-[14px] font-semibold">
                <Words worded={!!w?.title}>{w?.title || s.title}</Words>
              </p>
              {/* Every step's chip sits in one right-aligned column, beside the first line of what it proves (the
                  warning signs carry one chip per sign, in the same column). */}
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
