/**
 * Chat: a full-screen guide through the cases. It walks case by case (strongest money first), tells each case's
 * story with its sources (they open in the evidence drawer), and answers questions through Gemini with sources.
 * It only explains and navigates: decisions and requests stay on the case page.
 */
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { AnimatePresence, motion } from "motion/react";
import {
  countedFlags,
  flagsByPerson,
  isDetected,
  WbCaseCard,
  WbCaseFile,
  WbProgress,
  WbTest,
} from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useLlmEnabled } from "../components/llm.ts";
import { ENTER, Reveal, scrollBehavior } from "../motion.tsx";
import { useWb } from "./data.tsx";
import { DrawerContent, useDrawer } from "./drawer.tsx";
import { n, usd } from "./format.ts";
import { sourceOf, storySteps } from "./guide.tsx";
import { Btn, Dots, PageWorking, SourceChip, STATE_LABEL, STRENGTH_LABEL, useWide, Working } from "./ui.tsx";

const Cards = z.array(WbCaseCard);
const Tests = z.array(WbTest);
const ORDER: Record<string, number> = { investigating: 0, supported: 0, lead: 1, concluded: 2, cleared: 2 };
const AskSource = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
const Answer = z.object({
  sentences: z.array(z.object({ text: z.string(), sources: z.array(AskSource) })),
  dropped: z.int(),
});

type Msg =
  | { id: number; kind: "you"; text: string }
  | { id: number; kind: "case"; caseId: string }
  | { id: number; kind: "guide"; body: ReactNode; gemini?: boolean };
type NewMsg = Msg extends infer T ? (T extends Msg ? Omit<T, "id"> : never) : never;

/** A message arriving: it fades up into place. History on first render stays still (AnimatePresence initial). */
const arrive = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0, transition: ENTER } };

/** One case, introduced in plain words, read live from its case file. */
function CaseIntro({
  caseId,
  pos,
  total,
  scope,
  onStory,
  onNext,
}: {
  caseId: string;
  pos: number;
  total: number;
  /** "for this red flag" in a red-flag walk. */
  scope?: string;
  onStory: () => void;
  onNext: (() => void) | null;
}) {
  const state = useWb(`/api/wb/cases/${caseId}`, WbCaseFile);
  const f = state.data?.card.case_id === caseId ? state.data : undefined;
  if (!f) return <Working>Reading the case file…</Working>;
  const c = f.card;
  const open = f.explanations.filter((e) => e.status === "open").length;
  return (
    <div className="rounded-xl border border-line bg-panel p-4 md:p-5">
      <p className="num text-[12px] text-faint">
        {scope ? `Person ${pos} of ${total} ${scope}` : `Case ${pos} of ${total}`}
      </p>
      <div className="mt-1 flex items-start justify-between gap-4">
        <div>
          <p className="text-[18px] font-semibold">{c.name}</p>
          <p className="text-[13px] text-muted">
            {f.role} · {STATE_LABEL[c.state]} · {STRENGTH_LABEL[c.strength].toLowerCase()} · {usd(c.amount)} at stake
          </p>
        </div>
        <Dots strength={c.strength} className="mt-2" />
      </div>
      <ul className="mt-3 space-y-1.5 text-[14px]">
        {(
          [
            ["Could they?", f.could],
            ["Did they?", f.did],
            ["Did they gain?", f.gain],
          ] as const
        ).map(([label, q]) => (
          <li key={label} className="flex items-baseline gap-2">
            <span className="w-[84px] shrink-0 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted md:w-[104px] md:text-[12px]">
              {label}
            </span>
            <span className={q.finding ? "text-ink" : "text-muted"}>{q.finding ?? "Nothing found"}</span>
            {q.source && <SourceChip source={q.source} className="ml-auto shrink-0" />}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[14px] text-ink-2">
        {f.explanations.length
          ? `${f.explanations.length} innocent explanation${f.explanations.length === 1 ? "" : "s"} checked${open ? `, ${open} still open` : ", none fits"}.`
          : "No innocent explanation applies."}{" "}
        Next: <span className="font-medium text-ink">{f.your_call.label}</span>. {f.your_call.consequence}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Btn size="sm" kind="primary" onClick={onStory}>
          Tell me the story
        </Btn>
        <Link
          to={`/app/cases/${caseId}`}
          className="rounded-md border border-line-2 px-2.5 py-1 text-[13px] font-medium text-ink hover:border-ink-2"
        >
          Open the case
        </Link>
        {onNext && (
          <Btn size="sm" onClick={onNext}>
            Next case →
          </Btn>
        )}
      </div>
    </div>
  );
}

export function ChatScreen() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const llm = useLlmEnabled();
  const { open, stack, setDocked, close } = useDrawer();
  const wide = useWide();
  const cards = useWb("/api/wb/cases", Cards);
  const tests = useWb("/api/wb/tests", Tests);
  // Which red flags caught each person: the guide always says who is flagged and why.
  const flagsOf = useMemo(() => flagsByPerson(tests.data ?? []), [tests.data]);
  /** When the walk follows one red flag (?flag=…), only its people, in case order. */
  const [walk, setWalk] = useState<string[] | null>(null);
  const progress = useWb("/api/wb/progress", WbProgress);
  const list = useMemo(
    () =>
      [...(cards.data ?? [])].sort(
        (a, b) => (ORDER[a.state] ?? 3) - (ORDER[b.state] ?? 3) || Number(b.amount) - Number(a.amount),
      ),
    [cards.data],
  );
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const [started, setStarted] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const storyRun = useRef(0);
  const add = (m: NewMsg) => setMsgs((xs) => [...xs, { ...m, id: xs.length + 1 }]);

  // Opened from a case page (?case=…): start the walk there.
  // Opened from a red flag (Investigate / Explain in Chat): explain the flag, then walk its people.
  const fromFlag = params.get("flag");
  const flag = tests.data?.find((t) => t.test_id === fromFlag);
  if (fromFlag && flag && list.length && started !== `flag:${fromFlag}`) {
    const ids = new Set(flag.people.map((p) => p.person_id));
    const people = list.filter((c) => ids.has(c.person_id)).map((c) => c.case_id);
    setStarted(`flag:${fromFlag}`);
    setWalk(people);
    setCurrent(people[0] ?? null);
    add({
      kind: "guide",
      body: (
        <div>
          <p>
            <span className="font-semibold">Red flag: {flag.title}.</span> It ran over{" "}
            <span className="num">{n(flag.population.total)}</span> {flag.population.unit} and{" "}
            <span className="num">{n(flag.unexplained)}</span> lines have no innocent reason in the data
            {flag.explained
              ? ` (${n(flag.explained)} more are explained${flag.explanation ? `: ${flag.explanation}` : ""})`
              : ""}
            .
          </p>
          <p className="mt-2 text-ink-2">
            It points at {people.length === 1 ? "one person" : `${people.length} people`}:{" "}
            {flag.people.map((p) => p.name).join(", ")}. I take them one by one; their proof opens beside the chat.
          </p>
        </div>
      ),
    });
    if (people[0]) add({ kind: "case", caseId: people[0] });
  }
  const fromCase = params.get("case");
  if (fromCase && list.length && started !== fromCase) {
    setStarted(fromCase);
    // From the evidence panel ("Ask about this in Chat"): the question is filled in, the auditor sends it.
    const ask = params.get("ask");
    if (ask) setText(ask.slice(0, 500));
    setCurrent(fromCase);
    add({ kind: "case", caseId: fromCase });
  }

  // Evidence opens as a column beside the conversation (never over it); the chat is full width otherwise.
  useEffect(() => {
    setDocked(true);
    // Leaving the page closes its evidence, so it does not float over the next screen.
    return () => {
      setDocked(false);
      close();
    };
  }, [setDocked, close]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: scrollBehavior() });
  }, [msgs.length, busy]);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  const showCase = (id: string) => {
    storyRun.current++; // a running story stops when you move on
    setCurrent(id);
    add({ kind: "case", caseId: id });
  };
  const nextOf = (id: string) => {
    if (walk) {
      const i = walk.indexOf(id);
      const nx = i >= 0 ? walk[i + 1] : undefined;
      return nx ? list.find((c) => c.case_id === nx) : undefined;
    }
    const i = list.findIndex((c) => c.case_id === id);
    return i >= 0 ? list[i + 1] : undefined;
  };

  async function story(id: string) {
    const run = ++storyRun.current;
    let f: z.infer<typeof WbCaseFile>;
    try {
      f = await api(`/api/wb/cases/${id}`, WbCaseFile);
    } catch (err) {
      add({ kind: "guide", body: `Could not read the case: ${(err as Error).message}` });
      return;
    }
    add({ kind: "you", text: `Tell me ${f.card.name.split(" ")[0]}'s story` });
    for (const [i, s] of storySteps(f).entries()) {
      if (storyRun.current !== run) return;
      add({
        kind: "guide",
        body: (
          <p>
            <span className="num mr-2 text-faint">{i + 1}</span>
            <span className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted">{s.title}</span> {s.text}{" "}
            {s.source && <SourceChip source={s.source} className="mx-0.5" />}
          </p>
        ),
      });
      if (s.source) open(s.source.source_id);
      await new Promise((r) => setTimeout(r, 1600));
    }
  }

  async function ask(q: string) {
    add({ kind: "you", text: q });
    if (!llm) {
      add({ kind: "guide", body: "Free questions need Gemini, which is not configured on this server." });
      return;
    }
    const person = list.find((c) => c.case_id === current)?.person_id;
    setSecs(0);
    setBusy(true);
    try {
      const a = await api("/api/llm/ask", Answer, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(person ? { question: q, person_id: person } : { question: q }),
      });
      add({
        kind: "guide",
        gemini: true,
        body: a.sentences.length ? (
          <>
            {a.sentences.map((s, i) => (
              <p key={i} className="mt-1.5 first:mt-0">
                {s.text}{" "}
                {s.sources.map((src, j) => (
                  <SourceChip key={j} source={sourceOf(src)} className="mx-0.5" />
                ))}
              </p>
            ))}
            {a.dropped > 0 && (
              <p className="mt-2 text-[12px] text-muted">
                {a.dropped} sentence{a.dropped === 1 ? "" : "s"} without a source removed.
              </p>
            )}
          </>
        ) : (
          "Nothing in our data answers that with a source."
        ),
      });
    } catch (err) {
      add({ kind: "guide", body: `Gemini did not answer: ${(err as Error).message}` });
    }
    setBusy(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = text.trim();
    if (!q || busy) return;
    setText("");
    if (/^next\b/i.test(q) && current) {
      const nx = nextOf(current);
      if (nx) showCase(nx.case_id);
      return;
    }
    if (/story/i.test(q) && current) {
      void story(current);
      return;
    }
    void ask(q);
  }

  if (cards.error) return <p className="p-8 text-[14px] text-ink-2">{cards.error}</p>;
  if (!cards.data) return <PageWorking>Weighing the test results into cases…</PageWorking>;

  const p = progress.data;
  // The same people as the Detected page: two or more warning signs, proof, or the auditor's call.
  const detected = list.filter((c) => isDetected(c, countedFlags(flagsOf.get(c.person_id))));
  const first = detected[0] ?? list[0];
  const name = (id: string | null) => list.find((c) => c.case_id === id)?.name.split(" ")[0];
  const suggestions = current
    ? [`Tell me ${name(current)}'s story`, `Who approved ${name(current)}'s entries?`, "Next case"]
    : ["Who is most likely to have done it?", "Which cases are explained innocently?"];

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[760px] flex-col gap-5 px-4 py-6 md:px-6 md:py-8">
            <div className="text-[15px] leading-relaxed text-ink">
              <p>
                The evidence points at <span className="font-semibold">{detected.length} people</span>; another{" "}
                {list.length - detected.length} touched only one warning sign.
                {p && (
                  <>
                    {" "}
                    We have used <span className="num">{n(p.requests_used)}</span> of{" "}
                    <span className="num">{n(p.request_budget)}</span> requests.
                  </>
                )}
              </p>
              {!fromFlag && (
                <p className="mt-2 text-ink-2">
                  Here they are, with what points at them. Pick one, or I walk you through them strongest first. Each
                  case shows its proof next to the chat; you decide on the case page.
                </p>
              )}
              <Reveal show={!current}>
                <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-panel">
                  {detected.map((c) => (
                    <li key={c.case_id}>
                      <button
                        type="button"
                        onClick={() => showCase(c.case_id)}
                        className="w-full px-4 py-2.5 text-left hover:bg-bg"
                      >
                        <span className="font-medium">{c.name}</span> <span className="text-ink-2">· {c.reason}</span>
                        {(flagsOf.get(c.person_id) ?? []).length > 0 && (
                          <span className="mt-0.5 block text-[12px] text-muted">
                            Warning signs: {(flagsOf.get(c.person_id) ?? []).map((f) => f.tag).join(" · ")}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
                {first && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Btn size="sm" kind="primary" onClick={() => showCase(first.case_id)}>
                      Start with {first.name}
                    </Btn>
                    <Btn size="sm" onClick={() => void navigate("/app/cases")}>
                      Show all cases
                    </Btn>
                  </div>
                )}
              </Reveal>
            </div>

            <AnimatePresence initial={false}>
              {msgs.map((m) => {
                if (m.kind === "you")
                  return (
                    <motion.p
                      key={m.id}
                      {...arrive}
                      className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[15px] text-white"
                    >
                      {m.text}
                    </motion.p>
                  );
                if (m.kind === "case") {
                  // In a red-flag walk the count is within that flag's people.
                  const i = walk ? walk.indexOf(m.caseId) : list.findIndex((c) => c.case_id === m.caseId);
                  const nx = nextOf(m.caseId);
                  return (
                    <motion.div key={m.id} {...arrive}>
                      <CaseIntro
                        caseId={m.caseId}
                        pos={i + 1}
                        total={walk ? walk.length : list.length}
                        scope={walk ? "for this red flag" : undefined}
                        onStory={() => void story(m.caseId)}
                        onNext={nx ? () => showCase(nx.case_id) : null}
                      />
                    </motion.div>
                  );
                }
                return (
                  <motion.div key={m.id} {...arrive} className="text-[15px] leading-relaxed text-ink">
                    {m.body}
                    {m.gemini && (
                      <p className="mt-1.5 text-[11px] text-faint">
                        Worded by Gemini · only sentences with a source are kept
                      </p>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
            {busy && (
              <p className="text-[14px] text-muted">
                Reading the cases and the ledger… <span className="num">{secs}</span> s
                {secs >= 5 && " · this can take up to 30 s"}
              </p>
            )}
            <div ref={end} />
          </div>
        </div>
        <form onSubmit={submit} className="border-t border-line bg-panel">
          <div className="mx-auto max-w-[760px] px-4 py-3 md:px-6 md:py-4">
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={busy}
                  onClick={() => setText(s)}
                  className="rounded-full border border-line-2 px-3 py-1 text-[13px] text-ink-2 hover:border-ink-2 disabled:opacity-50"
                >
                  {s}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={500}
                aria-label="Message the guide"
                placeholder={current ? `Ask about ${name(current)}, or “next case”…` : "Ask about the cases…"}
                className="min-w-0 flex-1 rounded-xl border border-line-2 bg-panel px-4 py-2.5 text-[15px] outline-none focus:border-ink-2"
              />
              <Btn kind="primary" type="submit" disabled={busy || !text.trim()}>
                Send
              </Btn>
            </div>
            <p className="mt-2 text-[11px] text-faint">
              The guide explains and points to sources. It never decides a case or sends a request.
            </p>
          </div>
        </form>
      </div>
      {wide && stack.length > 0 && (
        <aside className="w-[40%] min-w-[380px] shrink-0 border-l border-line bg-panel" aria-label="Evidence">
          <DrawerContent docked />
        </aside>
      )}
    </div>
  );
}
