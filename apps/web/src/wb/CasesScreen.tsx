/**
 * Cases (the main screen): case list (≈25 %), case file (≈40 %), evidence drawer docked (≈35 %, open by default).
 * Up/down moves through cases, Enter opens one, Esc closes the drawer.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { z } from "zod";
import {
  type WbCaseCard,
  type WbCaseFile,
  WbCaseCard as WbCaseCardSchema,
  WbCaseFile as WbCaseFileSchema,
  type WbExplanation,
  type WbQuestion,
  WbRequests,
  WbSent,
} from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useDecide, useWb, useWbCtx } from "./data.tsx";
import { DrawerContent, useDrawer } from "./drawer.tsx";
import { CaseGuide, caseEvidencePack, download, StoryView } from "./guide.tsx";
import { n, of, usd } from "./format.ts";
import {
  Btn,
  ConfirmDialog,
  decidedTitle,
  Dots,
  draftBorder,
  Empty,
  ErrorLine,
  Num,
  ReasonPrompt,
  SourceChip,
  STATE_LABEL,
  StatusWord,
  StrengthChip,
  Tick,
  Working,
} from "./ui.tsx";

const Cards = z.array(WbCaseCardSchema);

const GROUPS: { title: string; states: WbCaseCard["state"][]; empty: string }[] = [
  { title: "Investigating", states: ["investigating", "supported"], empty: "Nothing under investigation yet." },
  { title: "Leads", states: ["lead"], empty: "No open leads." },
  { title: "Concluded · Cleared", states: ["concluded", "cleared"], empty: "Only the auditor moves cases here" },
];

// ---- case list ------------------------------------------------------------------------------------

function CaseCard({
  c,
  selected,
  cursor,
  onOpen,
}: {
  c: WbCaseCard;
  selected: boolean;
  cursor: boolean;
  onOpen: () => void;
}) {
  const fraud = c.state === "concluded" && c.conclusion === "fraud";
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (cursor) ref.current?.scrollIntoView({ block: "nearest" });
  }, [cursor]);
  return (
    <button
      ref={ref}
      type="button"
      data-case-card
      onClick={onOpen}
      title={decidedTitle(c.decided)}
      aria-current={selected ? "true" : undefined}
      className={`flex w-full items-start gap-3 rounded-lg border bg-panel px-3.5 py-3 text-left transition ${draftBorder(c.decided)} ${
        selected
          ? "border-accent ring-1 ring-accent"
          : fraud
            ? "border-fraud"
            : c.decided
              ? "border-ink-2/35"
              : "border-line-2"
      } ${cursor && !selected ? "ring-2 ring-line-2" : ""} hover:border-ink-2/60`}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{c.name}</span>
        <span className="mt-0.5 block truncate text-[13px] text-muted">{c.reason}</span>
        {(c.state === "concluded" || c.state === "cleared") && (
          <span className={`mt-1 block text-[12px] font-medium ${fraud ? "text-fraud" : "text-muted"}`}>
            {c.state === "cleared"
              ? "Cleared"
              : fraud
                ? "Concluded · fraud"
                : `Concluded · ${c.conclusion === "error" ? "error" : "no issue"}`}
          </span>
        )}
      </span>
      <Dots strength={c.strength} className="mt-1.5" />
    </button>
  );
}

function CaseList({
  cards,
  selected,
  cursor,
  onOpen,
}: {
  cards: WbCaseCard[];
  selected?: string;
  cursor?: string;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-7">
      {GROUPS.map((g) => {
        const items = cards.filter((c) => g.states.includes(c.state));
        return (
          <section key={g.title} aria-label={g.title}>
            <h2 className="mb-2.5 flex items-baseline justify-between text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">
              {g.title}
              <span className="num font-normal normal-case tracking-normal text-faint">
                {of(items.length, cards.length)}
              </span>
            </h2>
            {items.length ? (
              <div className="flex flex-col gap-2">
                {items.map((c) => (
                  <CaseCard
                    key={c.case_id}
                    c={c}
                    selected={c.case_id === selected}
                    cursor={c.case_id === cursor}
                    onOpen={() => onOpen(c.case_id)}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-line-2 px-3 py-4 text-center text-[13px] text-muted">
                {g.empty}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** Cards in list order: group by group, money at stake first. */
function ordered(cards: WbCaseCard[]) {
  return GROUPS.flatMap((g) =>
    cards.filter((c) => g.states.includes(c.state)).sort((a, b) => Number(b.amount) - Number(a.amount)),
  );
}

// ---- case file ------------------------------------------------------------------------------------

/** Makes the key number of a sentence open the rows behind it: `number` when the sentence contains it, else the
 * first count or amount (years and dates are skipped). */
function WithNumber({
  text,
  source,
  number = null,
}: {
  text: string;
  source: { source_id: string; label: string } | null;
  number?: string | null;
}) {
  if (!source) return <>{text}</>;
  let at = number ? text.indexOf(number) : -1;
  let hit = number ?? "";
  if (at < 0) {
    const m = [...text.matchAll(/[$−-]?\d[\d,.]*[×%MK]?/g)].find((x) => !/^(19|20)\d\d$/.test(x[0]));
    if (!m || m.index === undefined) return <>{text}</>;
    [at, hit] = [m.index, m[0]];
  }
  return (
    <>
      {text.slice(0, at)}
      <Num source={source} className="font-medium text-ink">
        {hit}
      </Num>
      {text.slice(at + hit.length)}
    </>
  );
}

function QuestionBox({ label, q }: { label: string; q: WbQuestion }) {
  return (
    <div
      className={`relative rounded-lg border bg-panel px-3.5 pb-3.5 pt-3 ${q.finding ? "border-line" : "border-dashed border-line-2"}`}
    >
      <div className="flex min-h-[24px] flex-wrap items-center justify-between gap-1.5">
        <p className="whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-[0.07em] text-muted">{label}</p>
        <SourceChip source={q.source} className="ml-auto px-1.5 text-[11px]" />
      </div>
      <p className={`mt-2 text-[13.5px] leading-snug ${q.finding ? "text-ink" : "text-muted"}`}>
        {q.finding ? <WithNumber text={q.finding} source={q.source} number={q.number} /> : "Nothing found"}
      </p>
    </div>
  );
}

function ExplanationLine({ e }: { e: WbExplanation }) {
  const decide = useDecide();
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <li className="py-2">
      <div className="flex items-start gap-3 text-[14px] leading-snug">
        <p className="min-w-0 flex-1">
          <span className="text-ink">{e.question}</span>{" "}
          <button
            type="button"
            onClick={() => setMenu((m) => !m)}
            className="rounded hover:bg-bg"
            title="Change your call on this explanation"
          >
            <StatusWord status={e.status} />
          </button>
          <span className="text-muted">: {e.reason}</span>
        </p>
        <SourceChip source={e.source} className="mt-px" />
      </div>
      {menu && !asking && (
        <div className="mt-1.5 flex gap-1.5 pl-1 text-[12px]">
          {(["unlikely", "open"] as const).map((s) => (
            <Btn
              key={s}
              size="sm"
              kind="secondary"
              onClick={() => {
                setMenu(false);
                void decide(
                  { target: { kind: "explanation", id: e.explanation_id }, action: s },
                  `“${e.question}” marked ${s}`,
                );
              }}
            >
              {s === "open" ? "Open" : "Unlikely"}
            </Btn>
          ))}
          <Btn size="sm" kind="secondary" onClick={() => setAsking(true)}>
            Explains it…
          </Btn>
        </div>
      )}
      {asking && (
        <ReasonPrompt
          label="What explains it?"
          placeholder="e.g. the 2025 sales commission plan pays these amounts in January"
          confirm="Explains it"
          onCancel={() => {
            setAsking(false);
            setMenu(false);
          }}
          onSubmit={(reason) => {
            setAsking(false);
            setMenu(false);
            void decide(
              { target: { kind: "explanation", id: e.explanation_id }, action: "explains", reason },
              `“${e.question}” explains it: the case is suggested for clearing`,
            );
          }}
        />
      )}
    </li>
  );
}

function YourCall({ file, onRequested }: { file: WbCaseFile; onRequested: () => void }) {
  const decide = useDecide();
  const { refresh, showToast } = useWbCtx();
  const requests = useWb("/api/wb/requests", WbRequests);
  const [mode, setMode] = useState<null | "dismiss" | "clear" | "conclude">(null);
  const [conclusion, setConclusion] = useState<"fraud" | "error" | "no_issue">("error");
  const [confirm, setConfirm] = useState<null | "request" | { reason: string }>(null);
  const [busy, setBusy] = useState(false);
  const call = file.your_call;
  const target = { kind: "case" as const, id: file.card.case_id };
  const suggestion = requests.data?.suggestions.find((s) => s.suggestion_id === call.suggestion_id);

  async function send() {
    if (!call.suggestion_id) return;
    setBusy(true);
    try {
      const sent = await api(`/api/wb/requests/${call.suggestion_id}/send`, WbSent, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      showToast({
        text:
          sent.mode === "dry_run"
            ? "Dry run: logged, nothing sent, no units spent."
            : `Request ${sent.mode}: ${n(sent.units)} unit(s).`,
        decision_id: null,
      });
      refresh();
      onRequested();
    } catch (err) {
      showToast({ text: (err as Error).message, decision_id: null, error: true });
    }
    setBusy(false);
    setConfirm(null);
  }

  function primary() {
    if (call.kind === "request") setConfirm("request");
    else if (call.kind === "clear") setMode("clear");
    else setMode("conclude");
  }

  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Your call</h3>
      <div className="mt-3">
        <Btn kind="primary" className="w-full" onClick={primary}>
          {call.label}
        </Btn>
        <p className="mt-1.5 text-center text-[12px] text-muted">{call.consequence}</p>
      </div>
      <div className="mt-3 flex gap-2">
        <Btn
          size="sm"
          kind="secondary"
          className="flex-1"
          disabled={file.card.state === "supported"}
          onClick={() => void decide({ target, action: "support" }, `${file.card.name}: marked Supported`)}
        >
          Mark supported
        </Btn>
        <Btn size="sm" kind="secondary" className="flex-1" onClick={() => setMode("dismiss")}>
          Dismiss…
        </Btn>
      </div>
      {mode === "dismiss" && (
        <ReasonPrompt
          label="Why dismiss this case?"
          placeholder="e.g. covered by a delegation the register missed"
          confirm="Dismiss"
          onCancel={() => setMode(null)}
          onSubmit={(reason) => {
            setMode(null);
            void decide({ target, action: "dismiss", reason }, `${file.card.name}: dismissed`);
          }}
        />
      )}
      {mode === "clear" && (
        <ReasonPrompt
          label="Clear the case because…"
          placeholder={call.consequence}
          confirm="Clear case"
          onCancel={() => setMode(null)}
          onSubmit={(reason) => {
            setMode(null);
            void decide({ target, action: "clear", reason }, `${file.card.name}: cleared`);
          }}
        />
      )}
      {mode === "conclude" && (
        <div className="mt-2 rounded-lg border border-line-2 bg-panel p-3">
          <p className="text-[12px] font-medium text-ink-2">Conclusion</p>
          <div className="mt-1.5 flex flex-wrap gap-3 text-[13px]">
            {(
              [
                ["error", "Error, no intent"],
                ["no_issue", "No issue"],
                ["fraud", "Fraud"],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex items-center gap-1.5">
                <input type="radio" name="conclusion" checked={conclusion === v} onChange={() => setConclusion(v)} />
                {label}
              </label>
            ))}
          </div>
          <ReasonPrompt
            label="Why?"
            placeholder="The evidence chain in one or two sentences"
            confirm={conclusion === "fraud" ? "Conclude fraud…" : "Conclude"}
            onCancel={() => setMode(null)}
            onSubmit={(reason) => {
              if (conclusion === "fraud") return setConfirm({ reason });
              setMode(null);
              void decide({ target, action: "conclude", value: conclusion, reason }, `${file.card.name}: concluded`);
            }}
          />
        </div>
      )}
      {confirm === "request" && (
        <ConfirmDialog
          title={call.label}
          confirm={busy ? "Sending…" : "Send request"}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void send()}
        >
          <p>{suggestion?.purpose ?? call.consequence}</p>
          {suggestion && (
            <p className="mt-3">
              Entries: <span className="num">{suggestion.tx_ids.join(", ")}</span>
            </p>
          )}
          {requests.data && suggestion && (
            <p className="mt-3 font-medium">
              Requests used: <span className="num">{n(requests.data.used)}</span> →{" "}
              <span className="num">{n(requests.data.used + (requests.data.dry_run ? 0 : suggestion.units))}</span> of{" "}
              <span className="num">{n(requests.data.budget)}</span>
            </p>
          )}
          {requests.data?.dry_run && suggestion && (
            <p className="mt-2 text-muted">
              Dry run: it is logged, nothing is sent and no units are spent. Sent live it would use{" "}
              {n(suggestion.units)} {suggestion.units === 1 ? "unit" : "units"}.
            </p>
          )}
        </ConfirmDialog>
      )}
      {confirm && typeof confirm === "object" && (
        <ConfirmDialog
          title={`Conclude fraud for ${file.card.name}?`}
          confirm="Conclude fraud"
          danger
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const reason = confirm.reason;
            setConfirm(null);
            setMode(null);
            void decide({ target, action: "conclude", value: "fraud", reason }, `${file.card.name}: concluded fraud`);
          }}
        >
          <p>
            This records your conclusion that {file.card.name} committed fraud. It goes into the report and the decision
            log under your name.
          </p>
          <p className="mt-2 text-muted">You can undo it from the decision log; nothing is sent to anyone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function CaseFileView({ caseId, story, onStory }: { caseId: string; story: boolean; onStory: (on: boolean) => void }) {
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFileSchema);
  const [packing, setPacking] = useState(false);
  const decide = useDecide();
  const { open } = useDrawer();
  const file = state.data?.card.case_id === caseId ? state.data : undefined;
  const opened = useRef<string | null>(null);
  useEffect(() => {
    // The drawer opens on the main evidence each time a different case is opened.
    if (file && opened.current !== caseId) {
      opened.current = caseId;
      open(file.default_source);
    }
  }, [file, caseId, open]);
  if (state.error) return <ErrorLine error={state.error} />;
  if (!file) return <Working>Opening the case file…</Working>;
  if (story) return <StoryView file={file} onDone={() => onStory(false)} />;
  const c = file.card;
  async function pack() {
    setPacking(true);
    download(await caseEvidencePack(file!), file!.card.name);
    setPacking(false);
  }
  return (
    <article className="flex flex-col gap-7">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[24px] font-semibold tracking-[-0.02em]">{c.name}</h1>
          <p className="mt-1 text-[14px] text-muted">
            {file.role} · {file.department}
            {file.manager ? ` · reports to ${file.manager}` : ""}
          </p>
          <p className="mt-2 text-[13px] text-ink-2" title={decidedTitle(c.decided)}>
            {STATE_LABEL[c.state]}
            {c.state === "concluded" && c.conclusion && (
              <span className={c.conclusion === "fraud" ? "font-medium text-fraud" : ""}>
                {" "}
                · {c.conclusion === "fraud" ? "fraud" : c.conclusion === "error" ? "error, no intent" : "no issue"}
              </span>
            )}{" "}
            · <Num source={file.default_source}>{usd(c.amount)}</Num> at stake
            {!c.decided && <span className="text-faint"> · placed by the AI</span>}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <div className="flex gap-1.5">
            <Btn size="sm" onClick={() => onStory(true)}>
              Tell me the story
            </Btn>
            <Btn
              size="sm"
              disabled={packing}
              onClick={() => void pack()}
              title="One page for an auditor: each claim with the rows or passage behind it"
            >
              {packing ? "Packing…" : "Evidence pack ↓"}
            </Btn>
          </div>
          <StrengthChip
            strength={c.strength}
            decided={file.strength_decided}
            onConfirm={() =>
              void decide(
                { target: { kind: "case", id: c.case_id }, action: "confirm_strength" },
                `Evidence strength confirmed for ${c.name}`,
              )
            }
          />
        </div>
      </header>

      <div className="grid grid-cols-3 gap-3">
        <QuestionBox label="Could they?" q={file.could} />
        <QuestionBox label="Did they?" q={file.did} />
        <QuestionBox label="Did they gain?" q={file.gain} />
      </div>

      <section>
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
          Innocent explanations checked
        </h3>
        {file.suggest_clear && (
          <p className="mt-2 rounded-md bg-checked-soft px-3 py-2 text-[13px] text-checked">
            An explanation explains it: this case is suggested for clearing.
          </p>
        )}
        {file.explanations.length ? (
          <ul className="mt-1 divide-y divide-line">
            {file.explanations.map((e) => (
              <ExplanationLine key={e.explanation_id} e={e} />
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[13px] text-muted">No innocent explanation applies to this kind of finding.</p>
        )}
      </section>

      <section className="grid grid-cols-[1.25fr_1fr] gap-6 border-t border-line pt-6">
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Done for you</h3>
          <ul className="mt-3 space-y-2.5">
            {file.done.map((d, i) => (
              <li key={i} className="flex items-start gap-2 text-[14px] text-ink-2">
                <Tick className="mt-0.5" />
                <span>
                  <WithNumber text={d.text} source={d.source} />
                </span>
              </li>
            ))}
          </ul>
        </div>
        <YourCall file={file} onRequested={() => state.reload()} />
      </section>
    </article>
  );
}

// ---- the screen -----------------------------------------------------------------------------------

export function CasesScreen() {
  const { caseId } = useParams();
  const navigate = useNavigate();
  const { setDocked, stack } = useDrawer();
  const cards = useWb("/api/wb/cases", Cards);
  const file = useWb(caseId ? `/api/wb/cases/${caseId}` : null, WbCaseFileSchema);
  // Drawer tabs: the evidence behind a claim, or the Guide. Opening a source shows the evidence again.
  const [tab, setTab] = useState<"evidence" | "guide">("evidence");
  const [seenStack, setSeenStack] = useState(stack);
  if (seenStack !== stack) {
    setSeenStack(stack);
    if (stack.length) setTab("evidence");
  }
  const [storyFor, setStoryFor] = useState<string | null>(null);
  const list = useMemo(() => ordered(cards.data ?? []), [cards.data]);
  // The keyboard cursor follows the open case until the arrows move it.
  const [moved, setMoved] = useState<{ from: string | undefined; to: string } | null>(null);
  const cursor = moved && moved.from === caseId ? moved.to : caseId;

  useEffect(() => {
    setDocked(true);
    return () => setDocked(false);
  }, [setDocked]);

  // No case in the URL: open the first one.
  useEffect(() => {
    if (!caseId && list[0]) void navigate(`/app/cases/${list[0].case_id}`, { replace: true });
  }, [caseId, list, navigate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
      const i = list.findIndex((c) => c.case_id === cursor);
      if (e.key === "Enter") {
        const onCard = !t.closest("button, a") || t.closest("[data-case-card]");
        if (cursor && cursor !== caseId && onCard) void navigate(`/app/cases/${cursor}`);
        return;
      }
      e.preventDefault();
      const next = list[Math.min(Math.max(i + (e.key === "ArrowDown" ? 1 : -1), 0), list.length - 1)];
      if (next) setMoved({ from: caseId, to: next.case_id });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list, cursor, caseId, navigate]);

  return (
    <div className="grid h-full min-h-0 flex-1 grid-cols-[25fr_40fr_35fr]">
      <Column className="border-r border-line bg-bg">
        <div className="mb-5 flex items-baseline justify-between">
          <h1 className="text-[18px] font-semibold tracking-[-0.01em]">Cases</h1>
          <span className="text-[12px] text-faint">↑ ↓ move · Enter opens</span>
        </div>
        {cards.error && <ErrorLine error={cards.error} />}
        {!cards.data && !cards.error && <Working>Weighing the test results into cases…</Working>}
        {cards.data &&
          (cards.data.length ? (
            <CaseList
              cards={list}
              selected={caseId}
              cursor={cursor}
              onOpen={(id) => void navigate(`/app/cases/${id}`)}
            />
          ) : (
            <Empty>No cases yet. Pursue an exception group on Tests and its people show up here.</Empty>
          ))}
      </Column>
      <Column className="bg-panel">
        {caseId ? (
          <CaseFileView caseId={caseId} story={storyFor === caseId} onStory={(on) => setStoryFor(on ? caseId : null)} />
        ) : (
          <Working>Opening the first case…</Working>
        )}
      </Column>
      <aside
        className="flex min-h-0 flex-col overflow-hidden border-l border-line bg-panel"
        aria-label="Evidence and Guide"
      >
        <div role="tablist" className="flex gap-1 border-b border-line px-4 pt-2">
          {(["evidence", "guide"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`-mb-px border-b-2 px-3 py-1.5 text-[13px] ${tab === t ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
            >
              {t === "evidence" ? "Evidence" : "Guide"}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1">
          {tab === "evidence" ? (
            <DrawerContent docked />
          ) : (
            <CaseGuide
              file={file.data?.card.case_id === caseId ? file.data : undefined}
              onStory={() => caseId && setStoryFor(caseId)}
            />
          )}
        </div>
      </aside>
    </div>
  );
}

function Column({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`min-h-0 overflow-y-auto px-7 py-6 ${className}`}>{children}</div>;
}
