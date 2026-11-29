/**
 * Requests: /app/requests lists the ranked suggestions (what to ask the company for, what each answer would settle)
 * and what has been sent; /app/requests/sent/:key shows the documents that came back next to the ledger lines they
 * concern, with the checks that were made between the two.
 */
import { type CSSProperties, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { WbRequests, WbReturned, WbSent, type WbSuggestion } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useLlmEnabled, useLlmNextStep } from "../components/llm.ts";
import { RequestedRecords, RequestReason } from "../components/RequestReason.tsx";
import { useDecide, useWb, useWbCtx } from "./data.tsx";
import { PdfViewer } from "../pdf/PdfViewer.tsx";
import { RowsTable } from "./drawer.tsx";
import { cap, n, of, when } from "./format.ts";
import {
  Btn,
  ConfirmDialog,
  decidedTitle,
  draftBorder,
  Empty,
  ErrorLine,
  Num,
  ReasonPrompt,
  SourceChip,
  Tick,
  Working,
} from "./ui.tsx";
import { MOVE, Reveal, rowExit } from "../motion.tsx";
import { PAGE } from "../page.ts";

const REQUESTS = "/api/wb/requests";
/** How many suggestions are shown before "Show the rest". */
const FIRST_PAGE = 8;

const MODE: Record<string, string> = {
  live: "Live",
  dry_run: "Dry run",
  blocked_repeat: "Blocked",
  blocked_budget: "Blocked",
  error: "Error",
};
const modeLabel = (mode: string) => MODE[mode] ?? cap(mode.replaceAll("_", " "));
const units = (u: number) => `${n(u)} ${u === 1 ? "unit" : "units"}`;
const sentPath = (key: string) => `/app/requests/sent/${encodeURIComponent(key)}`;

export function RequestsScreen() {
  const { key } = useParams();
  return key ? <ReturnedView requestKey={key} /> : <RequestsList />;
}

// ---- suggestions ------------------------------------------------------------------------------------

/**
 * What a request is worth: its cost (one unit per ledger entry) against the cases it can settle. A request that
 * can settle two or more people at once is the efficient kind, so it is highlighted.
 */
export function ExpectedValue({ s }: { s: Pick<WbSuggestion, "units" | "settles"> }) {
  const many = s.settles.length >= 2;
  return (
    <span
      className={`inline-flex flex-wrap items-center gap-x-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
        many ? "bg-accent text-white" : "border border-line-2 text-ink-2"
      }`}
    >
      <span className="num">{n(s.units)}</span> {s.units === 1 ? "request" : "requests"} ·{" "}
      {s.settles.length ? (
        <>
          settles <span className="num">{n(s.settles.length)}</span> {s.settles.length === 1 ? "case" : "cases"}
        </>
      ) : (
        "names who acted"
      )}
      {many && <span>· several people at once</span>}
    </span>
  );
}

/** Names that open their case; the first few, the rest on demand. */
function CaseNames({ settles }: { settles: WbSuggestion["settles"] }) {
  const [all, setAll] = useState(false);
  const shown = all ? settles : settles.slice(0, 4);
  return (
    <span>
      {shown.map((c, i) => (
        <span key={c.case_id}>
          {i > 0 && ", "}
          <Link
            to={`/app/cases/${c.case_id}`}
            className="underline decoration-line-2 underline-offset-2 hover:decoration-ink"
          >
            {c.name}
          </Link>
        </span>
      ))}
      {!all && settles.length > shown.length && (
        <button type="button" className="ml-1 text-muted hover:text-ink" onClick={() => setAll(true)}>
          +{settles.length - shown.length} more
        </button>
      )}
    </span>
  );
}

/** The entries a request asks about; each opens its ledger lines. */
function Entries({ s }: { s: WbSuggestion }) {
  const shown = s.tx_ids.slice(0, 3);
  const rest = s.tx_ids.slice(3);
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
      <span className="text-muted">{s.tx_ids.length === 1 ? "Entry" : "Entries"}</span>
      {shown.map((id) => (
        <Num key={id} source={`tx:${id}`}>
          {id}
        </Num>
      ))}
      {rest.length > 0 && (
        <span className="text-muted" title={rest.join(", ")}>
          +{rest.length}
        </span>
      )}
      <SourceChip source={s.source} />
    </p>
  );
}

function SuggestionCard({
  s,
  affordable,
  onRequest,
}: {
  s: WbSuggestion;
  affordable: boolean;
  onRequest: (s: WbSuggestion) => void;
}) {
  const decide = useDecide();
  const [skipping, setSkipping] = useState(false);
  return (
    <div
      className={`rounded-lg border border-line-2 bg-panel p-5 ${draftBorder(s.decided)}`}
      title={decidedTitle(s.decided)}
    >
      <div className="flex items-start gap-4">
        <span className="num w-7 shrink-0 pt-0.5 text-[20px] font-semibold leading-none text-faint">{s.rank}</span>
        <div className="min-w-0 flex-1 space-y-3">
          <ExpectedValue s={s} />
          <p className="text-[15px] font-medium leading-snug">{s.purpose}</p>
          {s.settles.length > 0 && (
            <p className="text-[13px] text-ink-2">
              <span className="text-muted">
                Settles <span className="num">{n(s.settles.length)}</span> {s.settles.length === 1 ? "case" : "cases"}:
              </span>{" "}
              <CaseNames settles={s.settles} />
            </p>
          )}
          {s.outcomes.length > 0 && (
            <ul className="space-y-2">
              {s.outcomes.map((o, i) => (
                <li key={i} className="grid grid-cols-[22px_minmax(0,1fr)] gap-x-1 text-[13px] leading-snug">
                  <span className="text-muted">If</span>
                  <span>{o.if}</span>
                  <span className="text-muted" aria-hidden>
                    →
                  </span>
                  <span className="text-ink-2">{o.then}</span>
                </li>
              ))}
            </ul>
          )}
          <Entries s={s} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <Btn kind="primary" onClick={() => onRequest(s)}>
            {s.label}
          </Btn>
          {!affordable && <span className="text-[12px] text-muted">Over the budget</span>}
          <Btn size="sm" kind="ghost" onClick={() => setSkipping((v) => !v)}>
            Skip…
          </Btn>
        </div>
      </div>
      <Reveal show={skipping} className="ml-11 max-w-[560px]">
        <ReasonPrompt
          label="Why skip this request?"
          placeholder="e.g. The plan is already in the file"
          confirm="Skip request"
          onCancel={() => setSkipping(false)}
          onSubmit={(reason) => {
            setSkipping(false);
            void decide(
              { target: { kind: "suggestion", id: s.suggestion_id }, action: "skip", reason },
              `Skipped “${s.label}”`,
            );
          }}
        />
      </Reveal>
    </div>
  );
}

/** Sent and skipped suggestions: settled, so collapsed and compact. */
function HandledRow({ s }: { s: WbSuggestion }) {
  return (
    <li
      className={`flex items-baseline gap-3 rounded-lg border border-ink-2/35 bg-panel px-4 py-2.5 text-[13px] ${draftBorder(s.decided)}`}
      title={decidedTitle(s.decided)}
    >
      <span className="num w-6 shrink-0 text-faint">{s.rank}</span>
      <span className="min-w-0 flex-1 text-muted">{s.purpose}</span>
      <span className="shrink-0 font-medium text-ink-2">
        {s.status === "sent" ? "Sent" : s.decided?.reason ? `Skipped: “${s.decided.reason}”` : "Skipped"}
      </span>
    </li>
  );
}

// ---- sent -------------------------------------------------------------------------------------------

const SENT_COLS = "grid grid-cols-[150px_minmax(0,1.3fr)_minmax(0,1fr)_72px_minmax(0,1.3fr)] gap-x-5";

function SentRow({ r }: { r: WbSent }) {
  const navigate = useNavigate();
  const hasDocs = r.documents.length > 0;
  const shown = r.tx_ids.slice(0, 2);
  return (
    <li
      className={`${SENT_COLS} items-start px-4 py-3 text-[13px] ${hasDocs ? "cursor-pointer hover:bg-bg" : ""}`}
      onClick={hasDocs ? () => void navigate(sentPath(r.request_key)) : undefined}
    >
      <span className="text-ink-2">{when(r.ts)}</span>
      <span className="flex flex-wrap gap-x-2 gap-y-1">
        {shown.map((id) => (
          <Num key={id} source={`tx:${id}`}>
            {id}
          </Num>
        ))}
        {r.tx_ids.length > shown.length && (
          <span className="text-muted" title={r.tx_ids.slice(shown.length).join(", ")}>
            +{r.tx_ids.length - shown.length}
          </span>
        )}
      </span>
      <span>
        <span className="font-medium">{modeLabel(r.mode)}</span>
        {r.error && <ErrorLine error={r.error} />}
      </span>
      <span className="num text-right">{n(r.units)}</span>
      <span className="min-w-0">
        {hasDocs ? (
          <>
            <Link
              to={sentPath(r.request_key)}
              className="font-medium underline decoration-line-2 underline-offset-2 hover:decoration-ink"
              onClick={(e) => e.stopPropagation()}
            >
              {n(r.documents.length)} {r.documents.length === 1 ? "document" : "documents"}
            </Link>
            <span className="block truncate text-muted">{r.documents.map((d) => d.filename).join(", ")}</span>
          </>
        ) : (
          <span className="text-muted">None</span>
        )}
      </span>
    </li>
  );
}

// ---- the list screen --------------------------------------------------------------------------------

function RequestsList() {
  const { refresh, showToast } = useWbCtx();
  const llmEnabled = useLlmEnabled();
  const [llmTick, setLlmTick] = useState(0);
  const llmNext = useLlmNextStep(llmEnabled, llmTick);
  const state = useWb(REQUESTS, WbRequests);
  const [review, setReview] = useState<{ suggestion: WbSuggestion; plan: WbRequests } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [showAll, setShowAll] = useState(false);
  const [params, setParams] = useSearchParams();
  const d = state.data;

  useEffect(() => {
    const id = params.get("review");
    if (!id || !d) return;
    const suggestion = d.suggestions.find((s) => s.suggestion_id === id && s.status === "suggested");
    if (suggestion) {
      setError(undefined);
      setReview({ suggestion, plan: d });
    } else {
      setError("This request is no longer available. Choose an open suggestion to review.");
    }
    const rest = new URLSearchParams(params);
    rest.delete("review");
    setParams(rest, { replace: true });
  }, [d, params, setParams]);

  function reviewRequest(suggestion: WbSuggestion) {
    if (!d) return;
    setError(undefined);
    setReview({ suggestion, plan: d });
  }

  async function send() {
    if (!review || busy) return;
    const { suggestion: s, plan } = review;
    if (!plan.dataset || plan.used + s.units > plan.budget) return;
    setBusy(true);
    setError(undefined);
    try {
      const sent = await api(`${REQUESTS}/${encodeURIComponent(s.suggestion_id)}/send`, WbSent, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirm: true,
          dataset: plan.dataset,
          tx_ids: s.tx_ids,
          max_units: plan.dry_run ? 0 : s.units,
          dry_run: plan.dry_run,
        }),
      });
      showToast(
        sent.mode === "dry_run"
          ? { text: "Dry run: logged, nothing sent, no units spent.", decision_id: null }
          : sent.error
            ? { text: `Not sent: ${sent.error}`, decision_id: null, error: true }
            : { text: `Request ${modeLabel(sent.mode).toLowerCase()}: ${units(sent.units)}.`, decision_id: null },
      );
      setLlmTick((t) => t + 1);
      refresh();
      setReview(null);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  const open = d?.suggestions.filter((s) => s.status === "suggested") ?? [];
  const handled = d?.suggestions.filter((s) => s.status !== "suggested") ?? [];

  // A card that is sent or skipped folds away and the ones below glide up. The gap above each card sits inside the
  // animated row, so it folds with it. The cards after the first page open and close with "Show the rest".
  const card = (s: WbSuggestion) => (
    <motion.li key={s.suggestion_id} layout="position" transition={MOVE} exit={rowExit}>
      <div className="pt-3">
        <SuggestionCard s={s} affordable={d !== undefined && d.used + s.units <= d.budget} onRequest={reviewRequest} />
      </div>
    </motion.li>
  );
  const matchedSuggestion = llmNext
    ? open.find(
        (s) =>
          s.tx_ids.length === llmNext.primary_action.tx_ids.length &&
          llmNext.primary_action.tx_ids.every((tx) => s.tx_ids.includes(tx)),
      )
    : undefined;

  return (
    <div className={PAGE}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Requests</h1>
          <p className="mt-1 max-w-[640px] text-[14px] text-muted">
            Documents to ask the company for, ranked by how many cases each answer would settle.{" "}
            <Link className="underline" to="/app/planner">
              Plan a request by ledger entry
            </Link>
            .
          </p>
        </div>
        {d && (
          <div className="text-right">
            <p className="text-[14px]">
              Requests used: <span className="num font-medium">{of(d.used, d.budget)}</span> units
            </p>
            {d.dry_run && (
              <p className="mt-0.5 text-[13px] text-muted">Dry run: nothing is sent and no units are spent</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-8">
        {state.error && !d && <ErrorLine error={state.error} />}
        {!review && error && <ErrorLine error={error} />}
        {!d && !state.error && <Working>Reading the requests and what came back…</Working>}

        {d && llmNext && (
          <section className="mb-6 rounded-lg border border-accent/35 bg-panel p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-accent">
                  Next planner step · worded by Gemini
                </p>
                <p className="text-[15px] font-medium leading-snug">{llmNext.title}</p>
                <p className="text-[13px] text-ink-2">{llmNext.why}</p>
                <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
                  <span>Entry</span>
                  {llmNext.primary_action.tx_ids.map((id) => (
                    <Num key={id} source={`tx:${id}`}>
                      {id}
                    </Num>
                  ))}
                  <span>· chosen by deterministic planner</span>
                </p>
              </div>
              <div className="shrink-0">
                {matchedSuggestion ? (
                  <Btn kind="primary" size="sm" onClick={() => reviewRequest(matchedSuggestion)}>
                    {matchedSuggestion.label}
                  </Btn>
                ) : (
                  <Link
                    to="/app/planner"
                    className="inline-flex items-center rounded-md border border-line-2 px-3 py-1.5 text-[13px] font-medium text-ink hover:border-ink-2"
                  >
                    Open in planner →
                  </Link>
                )}
              </div>
            </div>
          </section>
        )}

        {d && d.suggestions.length === 0 && d.sent.length === 0 && (
          <Empty>No requests yet. Cases that need a document will show one here.</Empty>
        )}

        {d && d.suggestions.length > 0 && (
          <section>
            <h2 className="text-[13px] font-semibold text-ink-2">
              Suggested{" "}
              <span className="num font-normal text-muted">· {of(open.length, d.suggestions.length)} still open</span>
            </h2>
            <ul>
              <AnimatePresence initial={false}>{open.slice(0, FIRST_PAGE).map(card)}</AnimatePresence>
            </ul>
            <Reveal show={showAll}>
              <ul>
                <AnimatePresence initial={false}>{open.slice(FIRST_PAGE).map(card)}</AnimatePresence>
              </ul>
            </Reveal>
            <Reveal show={open.length === 0}>
              <div className="mt-3">
                <Empty>
                  Every suggestion has been sent or skipped. New ones appear here when a case needs a document.
                </Empty>
              </div>
            </Reveal>
            {open.length > FIRST_PAGE && (
              <div className="mt-3">
                <Btn kind="secondary" size="sm" onClick={() => setShowAll((v) => !v)}>
                  {showAll
                    ? "Show the top suggestions only"
                    : `Show the other ${n(open.length - FIRST_PAGE)} of ${n(open.length)} suggestions`}
                </Btn>
              </div>
            )}
            {handled.length > 0 && (
              <details className="mt-4">
                <summary className="cursor-pointer text-[13px] text-muted hover:text-ink">
                  Sent or skipped · <span className="num">{of(handled.length, d.suggestions.length)}</span> suggestions
                </summary>
                <ul className="mt-2 space-y-1.5">
                  {handled.map((s) => (
                    <HandledRow key={s.suggestion_id} s={s} />
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}

        {d && (d.suggestions.length > 0 || d.sent.length > 0) && (
          <section className="mt-10">
            <h2 className="text-[13px] font-semibold text-ink-2">
              Sent <span className="num font-normal text-muted">· {n(d.sent.length)}</span>
            </h2>
            {d.sent.length === 0 ? (
              <div className="mt-3">
                <Empty>Nothing sent yet. A request you send is listed here, with the documents that come back.</Empty>
              </div>
            ) : (
              <div className="mt-3 overflow-hidden rounded-lg border border-line bg-panel">
                <div className={`${SENT_COLS} border-b border-line px-4 py-2 text-[11px] font-medium text-muted`}>
                  <span>Time</span>
                  <span>Entries</span>
                  <span>Mode</span>
                  <span className="text-right">Units</span>
                  <span>Documents</span>
                </div>
                <ul className="divide-y divide-line">
                  {d.sent.map((r) => (
                    <SentRow key={r.request_key} r={r} />
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}
      </div>

      <AnimatePresence>
        {review && (
          <ConfirmDialog
            title="Review document request"
            confirm={busy ? "Sending…" : review.plan.dry_run ? "Run dry run" : "Approve & request"}
            busy={busy}
            confirmDisabled={!review.plan.dataset || review.plan.used + review.suggestion.units > review.plan.budget}
            onCancel={() => {
              if (!busy) setReview(null);
            }}
            onConfirm={() => void send()}
          >
            <div className="space-y-4">
              <RequestedRecords label={review.suggestion.label} entries={review.suggestion.tx_ids} />
              <RequestReason
                request={{ suggestion_id: review.suggestion.suggestion_id, tx_ids: review.suggestion.tx_ids }}
                fallback={review.suggestion.purpose}
                enabled={llmEnabled}
              />
            </div>
            {review.suggestion.settles.length > 0 && (
              <p className="mt-2 text-ink-2">
                Related cases: <CaseNames settles={review.suggestion.settles} />
              </p>
            )}
            <p className="mt-3 font-medium">
              Estimated cost: {units(review.plan.dry_run ? 0 : review.suggestion.units)}. Budget remaining:{" "}
              {units(Math.max(0, review.plan.budget - review.plan.used))}.
            </p>
            {review.plan.dry_run && (
              <p className="mt-2 text-muted">
                A dry run logs the request locally. A live request would use {units(review.suggestion.units)}.
              </p>
            )}
            {!review.plan.dataset && (
              <p className="mt-2 text-muted">Reload the request plan to confirm the dataset before sending.</p>
            )}
            {review.plan.used + review.suggestion.units > review.plan.budget && (
              <p className="mt-2 text-muted">This request exceeds the available budget.</p>
            )}
            <div className="mt-2">
              <ErrorLine error={error} />
            </div>
          </ConfirmDialog>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---- returned documents -----------------------------------------------------------------------------

const STEP_MS = 450;
const TICK_MS = 260;

/** Amber marks: a contradiction or a question nobody has answered yet (never red). */
function Mark({ kind }: { kind: "contradiction" | "open" }) {
  return (
    <span
      className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-open text-[11px] font-bold leading-none text-white"
      aria-label={kind === "contradiction" ? "contradiction" : "open question"}
    >
      {kind === "contradiction" ? "!" : "?"}
    </span>
  );
}

const CHECK_STYLE = {
  match: { box: "border-line bg-panel", word: "text-checked", text: "Matches the ledger" },
  contradiction: { box: "border-open/50 bg-open-soft", word: "text-open", text: "Contradicts the ledger" },
  open: { box: "border-open/30 bg-panel", word: "text-open", text: "Not settled yet" },
} as const;

function ReturnedView({ requestKey }: { requestKey: string }) {
  const state = useWb(`${REQUESTS}/returned/${encodeURIComponent(requestKey)}`, WbReturned);
  const d = state.loading ? undefined : state.data;
  const total = d?.checks.length ?? 0;
  // The checks tick in one by one; "Matching…" stays until the last one has landed.
  const runKey = d ? `${requestKey}:${total}` : null;
  const [settled, setSettled] = useState<string | null>(null);
  const animating = runKey !== settled;
  const [hot, setHot] = useState<number | null>(null);

  useEffect(() => {
    if (!runKey) return;
    const timer = setTimeout(() => setSettled(runKey), Math.max(total - 1, 0) * STEP_MS + TICK_MS + 150);
    return () => clearTimeout(timer);
  }, [runKey, total]);

  const matches = d?.checks.filter((c) => c.status === "match").length ?? 0;
  const contradictions = d?.checks.filter((c) => c.status === "contradiction").length ?? 0;
  const unsettled = d?.checks.filter((c) => c.status === "open").length ?? 0;

  return (
    <div className={PAGE}>
      <Link to="/app/requests" className="text-[13px] text-muted hover:text-ink">
        ← Requests
      </Link>
      <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.02em]">Returned documents</h1>
      {d && (
        <p className="mt-1 max-w-[760px] text-[14px] text-muted">
          {d.request.reason} · sent {when(d.request.ts)} · {modeLabel(d.request.mode)} ·{" "}
          <span className="num">{units(d.request.units)}</span>
        </p>
      )}
      {state.error && !d && (
        <div className="mt-6">
          <ErrorLine error={state.error} />
        </div>
      )}
      {!d && !state.error && (
        <div className="mt-6">
          <Working>Opening the returned documents…</Working>
        </div>
      )}

      {d && (
        <>
          <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <section className="min-w-0 lg:sticky lg:top-4">
              <h2 className="text-[13px] font-semibold text-ink-2">
                Documents <span className="num font-normal text-muted">· {n(d.documents.length)}</span>
              </h2>
              <div className="mt-3 space-y-4">
                {d.documents.length === 0 && <Empty>No documents came back with this request.</Empty>}
                {d.documents.map((doc) => {
                  const pdf = doc.content_type.includes("pdf") || doc.filename.toLowerCase().endsWith(".pdf");
                  const html = doc.content_type.includes("html");
                  const mine = d.checks.filter((c) => c.document_id === doc.document_id && c.quote);
                  const hotCheck = hot === null ? null : d.checks[hot];
                  return (
                    <div key={doc.document_id} className="overflow-hidden rounded-lg border border-line bg-panel">
                      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2">
                        <span className="num min-w-0 truncate text-[13px]">{doc.filename}</span>
                        <a
                          href={doc.raw_url}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 text-[12px] text-muted underline underline-offset-2 hover:text-ink"
                        >
                          Open in a new tab
                        </a>
                      </div>
                      {pdf ? (
                        <PdfViewer
                          key={doc.raw_url}
                          url={doc.raw_url}
                          name={doc.filename}
                          highlights={mine.map((c) => c.quote!)}
                          focus={hotCheck?.document_id === doc.document_id ? hotCheck.quote : null}
                          className="h-[70vh]"
                        />
                      ) : html ? (
                        <iframe
                          src={doc.raw_url}
                          title={doc.filename}
                          sandbox=""
                          className="h-[560px] w-full bg-panel"
                        />
                      ) : (
                        <p className="px-3 py-4 text-[13px] text-muted">
                          This file cannot be shown here.{" "}
                          <a
                            href={doc.raw_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-ink underline underline-offset-2"
                          >
                            Open {doc.filename}
                          </a>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <div className="min-w-0 space-y-8">
              <section>
                <h2 className="text-[13px] font-semibold text-ink-2">
                  Checks <span className="num font-normal text-muted">· {n(total)}</span>
                </h2>
                <div className="mt-3">
                  {total === 0 ? (
                    <Empty>
                      No fields read from these documents yet. They are read when a live request returns; until then,
                      compare the document with the ledger lines below.
                    </Empty>
                  ) : (
                    <>
                      <div className="mb-3 min-h-5">
                        {animating ? (
                          <Working>Matching the document against the ledger…</Working>
                        ) : (
                          <p className="text-[13px] text-ink-2">
                            <span className="num">{of(matches, total)}</span> checks match
                            {contradictions > 0 && (
                              <>
                                {" "}
                                · <span className="font-medium text-open">{n(contradictions)} to look at</span>
                              </>
                            )}
                            {unsettled > 0 && ` · ${n(unsettled)} not settled`}
                            <span className="text-muted"> · hover a check to see it on the page</span>
                          </p>
                        )}
                      </div>
                      <ul className="space-y-2">
                        {d.checks.map((c, i) => {
                          const style = CHECK_STYLE[c.status];
                          return (
                            <li
                              key={i}
                              tabIndex={c.quote ? 0 : undefined}
                              onMouseEnter={() => setHot(i)}
                              onMouseLeave={() => setHot(null)}
                              onFocus={() => setHot(i)}
                              onBlur={() => setHot(null)}
                              className={`wb-tick-in flex items-start gap-3 rounded-lg border px-4 py-3 outline-none ${style.box} ${hot === i ? "ring-1 ring-accent/50" : ""}`}
                              style={{ "--i": i } as CSSProperties}
                            >
                              <span className="mt-0.5">
                                {c.status === "match" ? <Tick /> : <Mark kind={c.status} />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="text-[14px] font-medium">
                                  {c.label}{" "}
                                  <span className={`ml-1 text-[12px] font-medium ${style.word}`}>{style.text}</span>
                                </p>
                                <p className="mt-0.5 text-[13px] text-ink-2">{c.detail}</p>
                              </div>
                              <SourceChip source={c.source} />
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </div>
              </section>

              <section>
                <h2 className="text-[13px] font-semibold text-ink-2">
                  Ledger lines{" "}
                  <span className="num font-normal text-muted">· {of(d.ledger.rows.length, d.ledger.total)}</span>
                </h2>
                <div className="mt-3 rounded-lg border border-line bg-panel p-3">
                  {d.ledger.columns.length === 0 ? (
                    <Empty>These entries could not be read from the ledger.</Empty>
                  ) : (
                    <RowsTable rows={d.ledger} dense />
                  )}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
