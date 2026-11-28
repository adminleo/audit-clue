/**
 * Guide mode: a chat that walks the user through the work in plain language, with the case and its proof in the
 * sidebar. Gemini words the answers when it is configured; the planner and the rules decide, and every paid
 * request is a button the user clicks.
 */
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { z } from "zod";
import { Graph, type GraphEdge, PbcLogEntry, PlannerNext } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { relationText } from "../components/EvidenceGraph.tsx";
import { useLlmEnabled } from "../components/NextStepCard.tsx";
import { PATTERNS } from "../patterns.ts";
import { guide, type Person, rarity, STATUS_LABEL, strength } from "./model.ts";
import { type PanelKind, usePanel } from "./panels.tsx";
import { Chip, GeminiTag, primaryBtn, quietBtn } from "./ui.tsx";

const NextStep = z.object({
  next: z
    .object({
      title: z.string(),
      why: z.string(),
      cost_units: z.int(),
      primary_action: z.object({ tx_ids: z.array(z.string()), lead_id: z.string().nullable(), reason: z.string() }),
    })
    .nullable(),
});
const Source = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
const Answer = z.object({
  sentences: z.array(z.object({ text: z.string(), sources: z.array(Source) })),
  dropped: z.int(),
  tools_used: z.array(z.string()),
});
type Src = z.infer<typeof Source>;

type Action = { label: string; primary?: boolean; run: () => void };
type Msg = {
  id: number;
  /** A "now on this person" message: rendered from live data, so it follows requests and status changes. */
  about?: string;
  from: "agent" | "user";
  body: ReactNode;
  by?: "gemini" | "rules";
  actions?: Action[];
};

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

function Bubble({ m }: { m: Msg }) {
  if (m.from === "user")
    return (
      <div className="flex justify-end">
        <p className="m-0 max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[15px] text-white">{m.body}</p>
      </div>
    );
  return (
    <div className="max-w-[92%]">
      <div className="text-[15px] leading-relaxed text-ink">{m.body}</div>
      {m.actions && m.actions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {m.actions.map((a) => (
            <button key={a.label} type="button" onClick={a.run} className={a.primary ? primaryBtn : quietBtn}>
              {a.label}
            </button>
          ))}
        </div>
      )}
      {m.by && (
        <p className="m-0 mt-2 text-[11px] text-muted">
          {m.by === "gemini" ? (
            <>
              <GeminiTag /> worded it · the planner and the rules decided
            </>
          ) : (
            "from the rules and the free data"
          )}
        </p>
      )}
    </div>
  );
}

function Sources({ sources, open }: { sources: Src[]; open: (k: PanelKind, v: string) => void }) {
  return (
    <>
      {sources.map((s, i) =>
        "tx_id" in s ? (
          <Chip key={i} title="Open this ledger entry" onClick={() => open("entry", s.tx_id)}>
            {s.tx_id}
          </Chip>
        ) : "zip_path" in s ? (
          <Chip key={i} title="Open this company record" onClick={() => open("zip", s.zip_path)}>
            {s.zip_path}
          </Chip>
        ) : (
          <Chip key={i} title={s.quote} onClick={() => open("doc", s.document_id)}>
            document
          </Chip>
        ),
      )}
    </>
  );
}

/** The guide docked next to the case: talks in plain language, proposes, never spends on its own. */
export function GuideDock({
  list,
  person,
  requested,
  used,
  limit,
  onChanged,
  onHide,
  ready: dataReady,
}: {
  list: Person[];
  person: Person | null;
  requested: Set<string>;
  used: number;
  limit: number;
  onChanged: () => void;
  onHide: () => void;
  /** False until leads, log and budget are loaded; the guide waits so it never suggests a stale entry. */
  ready: boolean;
}) {
  const navigate = useNavigate();
  const gemini = useLlmEnabled();
  const { open } = usePanel();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [secs, setSecs] = useState(0);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setSecs((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);
  const work = (on: boolean) => {
    setBusy(on);
    if (on) setSecs(0);
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs.length]);

  const say = (m: Omit<Msg, "id">) => setMsgs((xs) => [...xs, { ...m, id: xs.length + 1 }]);

  /** The best entry for this person that was neither requested nor practised yet. */
  const localNext = (p: Person) =>
    p.leads
      .flatMap((l) => l.candidate_tx.filter((c) => !requested.has(c.tx_id)).map((c) => ({ ...c, leadId: l.lead_id })))
      .sort((a, b) => b.expected_value - a.expected_value)[0] ?? null;
  const nextPerson = (p: Person) =>
    list
      .filter((x) => x.person_id !== p.person_id && (x.status === "open" || x.status === "suspect") && x.worth > 0)
      .sort((a, b) => b.worth - a.worth)[0] ?? null;
  const focus = (p: Person) => void navigate(`/app/person/${p.person_id}`);

  /** Edges that tell the case best: documents first (they carry quotes), then records, then the busiest ledger links. */
  function storyEdges(g: Graph, pid: string): GraphEdge[] {
    const rank = (e: GraphEdge) => (e.document_id ? 0 : e.zip_path && e.stance === "refutes" ? 1 : e.zip_path ? 3 : 2);
    return g.edges
      .filter((e) => e.source === pid || e.target === pid)
      .sort((a, b) => rank(a) - rank(b) || (b.count ?? 0) - (a.count ?? 0))
      .slice(0, 3);
  }

  const storyRef = useRef(0);
  const [telling, setTelling] = useState(false);
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** "Tell me the story": the case hop by hop, each hop with its proof opened next to the chat. */
  async function story(p: Person) {
    const run = ++storyRef.current;
    const alive = () => storyRef.current === run;
    setTelling(true);
    const first = p.name.split(" ")[0];
    const l = p.leads[0];
    say({ from: "user", body: `Tell me ${first}'s story` });
    let g: Graph = { nodes: [], edges: [] };
    try {
      g = await api(`/api/graph/person/${encodeURIComponent(p.person_id)}`, Graph);
    } catch {
      // the story still works from the leads alone
    }
    const label = (id: string) => g.nodes.find((n) => n.id === id)?.label ?? id;
    const hops: { body: ReactNode; proof?: [PanelKind, string] }[] = [];
    const tx = l?.signals.flatMap((s) => s.tx_ids)[0];
    hops.push({
      body: (
        <>
          <span className="num mr-1.5 text-muted">1</span>
          It starts in the free ledger: {l?.signals[0]?.summary ?? l?.hypothesis}, and{" "}
          {rarity(l?.signals[0]?.base_rate ?? 0)}.
        </>
      ),
      proof: tx ? ["entry", tx] : undefined,
    });
    for (const e of storyEdges(g, p.person_id)) {
      // Edges point from actor to object: "Emil approved claims of Kenji" when Kenji is the target.
      const outgoing = e.source === p.person_id;
      const other = label(outgoing ? e.target : e.source);
      const proof: [PanelKind, string] | undefined = e.document_id
        ? ["doc", e.document_id]
        : e.zip_path
          ? ["zip", e.zip_path]
          : (e.tx_ids?.[0] ?? e.tx_id)
            ? ["entry", (e.tx_ids?.[0] ?? e.tx_id)!]
            : undefined;
      hops.push({
        body: (
          <>
            <span className="num mr-1.5 text-muted">{hops.length + 1}</span>
            {e.stance === "refutes" ? "In their favour: " : ""}
            {outgoing ? (
              <>
                {first} {relationText(e)} <span className="font-semibold">{other}</span>
              </>
            ) : (
              <>
                <span className="font-semibold">{other}</span> {relationText(e)} {first}
              </>
            )}
            {e.count != null && e.count > 1 ? ` (${e.count} times)` : ""}
            {e.quote ? <q className="ml-1 text-ink-2">{e.quote}</q> : null}.
          </>
        ),
        proof,
      });
    }
    const evidence = p.leads.reduce((n, x) => n + x.evidence_ids.length, 0);
    const neighbours = p.leads.flatMap((x) => x.neighbours);
    hops.push({
      body: (
        <>
          <span className="num mr-1.5 text-muted">{hops.length + 1}</span>
          Proof so far: {evidence === 0 ? "no documents yet, only the free data" : `${evidence} of 2 documents`}.{" "}
          {neighbours.length
            ? `Cleared around ${first}: ${neighbours.map((n) => `${n.person_id} (${n.why_not_to_blame})`).join("; ")}.`
            : "Nobody around them is involved so far."}
        </>
      ),
    });
    for (const h of hops) {
      if (!alive()) return;
      say({ from: "agent", body: h.body });
      if (h.proof) open(h.proof[0], h.proof[1]);
      await pause(1800);
    }
    if (!alive()) return;
    setTelling(false);
    say({ from: "agent", body: null, about: p.person_id });
  }

  function stopStory() {
    storyRef.current++;
    setTelling(false);
  }

  function whyPerson(p: Person) {
    const l = p.leads[0];
    say({
      from: "agent",
      by: "rules",
      body: (
        <>
          <p className="m-0">
            <span className="font-semibold">{p.name}</span> ({p.title}) stands out:{" "}
            {l?.signals[0]?.summary ?? l?.hypothesis}. That is {rarity(l?.signals[0]?.base_rate ?? 0)}, a{" "}
            {strength(l?.suspicion_score ?? 0)} for “{PATTERNS[l?.pattern_id ?? "PX"]}”.
          </p>
          <p className="m-0 mt-2">
            Examples:{" "}
            {(l?.signals.flatMap((s) => s.tx_ids) ?? []).slice(0, 3).map((t) => (
              <Chip key={t} title="Open this ledger entry" onClick={() => open("entry", t)}>
                {t}
              </Chip>
            ))}
          </p>
          <p className="m-0 mt-2 text-ink-2">{guide(p, true).text}</p>
        </>
      ),
      actions: [{ label: "What should I request?", primary: true, run: () => void nextStep(p) }],
    });
  }

  async function request(tx: string, reason: string, leadId: string | null) {
    say({ from: "user", body: `Get the documents for ${tx}` });
    try {
      const r = await api("/api/pbc", PbcLogEntry, post({ tx_ids: [tx], reason, lead_id: leadId }));
      onChanged();
      say({
        from: "agent",
        by: "rules",
        body:
          r.mode === "dry_run"
            ? `Practice run: nothing was sent. On the real run this would fetch the paperwork for ${tx} and use 1 of our ${limit} requests.`
            : r.mode === "live"
              ? `${r.document_ids.length} document(s) arrived for ${tx}. I read them and updated the evidence on the right.`
              : `${tx}: ${r.mode.replaceAll("_", " ")}${r.error ? ` (${r.error})` : ""}.`,
        actions: r.document_ids.map((d) => ({ label: `Open ${d}`, run: () => open("doc", d) })),
      });
    } catch (err) {
      say({ from: "agent", by: "rules", body: `That did not work: ${(err as Error).message}` });
    }
  }

  async function nextStep(p?: Person) {
    work(true);
    const leadId = p?.leads.find((l) => l.candidate_tx.some((c) => !requested.has(c.tx_id)))?.lead_id;
    try {
      if (gemini) {
        const { next } = await api("/api/llm/next-step", NextStep, post(leadId ? { lead_id: leadId } : {}));
        const local = p ? localNext(p) : null;
        if (next && requested.has(next.primary_action.tx_ids[0] ?? "") && local)
          say({
            from: "agent",
            by: "rules",
            body: `${next.primary_action.tx_ids[0]} was already tried. The next entry is ${local.tx_id}: ${local.reason}.`,
            actions: [
              {
                label: "Get documents · 1 request",
                primary: true,
                run: () => void request(local.tx_id, local.reason, local.leadId),
              },
            ],
          });
        else if (!next || requested.has(next.primary_action.tx_ids[0] ?? ""))
          say({ from: "agent", by: "rules", body: "Nothing left is worth a request for this person." });
        else {
          const tx = next.primary_action.tx_ids[0] ?? "";
          say({
            from: "agent",
            by: "gemini",
            body: (
              <>
                <p className="m-0 font-semibold">{next.title}</p>
                <p className="m-0 mt-1">{next.why}</p>
                <p className="m-0 mt-2 text-[13px] text-muted">
                  Entry <Chip onClick={() => open("entry", tx)}>{tx}</Chip> · costs {next.cost_units} of our{" "}
                  {limit - used} remaining requests
                </p>
              </>
            ),
            actions: [
              {
                label: `Get documents · ${next.cost_units} request`,
                primary: true,
                run: () => void request(tx, next.primary_action.reason, next.primary_action.lead_id),
              },
              { label: "Not now", run: () => say({ from: "agent", body: "Fine. Ask me anything about the case." }) },
            ],
          });
        }
      } else {
        const n = await api("/api/planner/next", PlannerNext.nullable());
        if (!n) say({ from: "agent", by: "rules", body: "Nothing left is worth a request right now." });
        else {
          const tx = n.tx_ids[0] ?? "";
          say({
            from: "agent",
            by: "rules",
            body: `Next I would get the documents for ${tx}: ${n.reason}. It costs ${n.units} request.`,
            actions: [
              {
                label: `Get documents · ${n.units} request`,
                primary: true,
                run: () => void request(tx, n.reason, n.lead_id),
              },
            ],
          });
        }
      }
    } catch (err) {
      say({ from: "agent", by: "rules", body: `I could not work out the next step: ${(err as Error).message}` });
    }
    work(false);
  }

  async function ask(q: string) {
    if (!gemini) {
      say({
        from: "agent",
        by: "rules",
        body: "Free questions need Gemini, which is not configured on this server. I can still show the next request or explain why a person was flagged.",
      });
      return;
    }
    work(true);
    try {
      const a = await api(
        "/api/llm/ask",
        Answer,
        post(person ? { question: q, person_id: person.person_id } : { question: q }),
      );
      say({
        from: "agent",
        by: "gemini",
        body: a.sentences.length ? (
          <>
            {a.sentences.map((s, i) => (
              <p key={i} className="m-0 mt-1.5 first:mt-0">
                {s.text} <Sources sources={s.sources} open={open} />
              </p>
            ))}
            {a.dropped > 0 && (
              <p className="m-0 mt-2 text-[12px] text-muted">
                {a.dropped} sentence{a.dropped === 1 ? "" : "s"} without a source removed.
              </p>
            )}
          </>
        ) : (
          "Nothing in our data answers that with a source."
        ),
      });
    } catch (err) {
      say({ from: "agent", by: "rules", body: `Gemini did not answer: ${(err as Error).message}` });
    }
    work(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = text.trim();
    if (!q || busy) return;
    setText("");
    run(q);
  }

  function run(q: string) {
    if (/^tell me (the|.*'s) story/i.test(q) && person) {
      void story(person);
      return;
    }
    say({ from: "user", body: q });
    if (/^(next|what now|what next|what should i do)/i.test(q)) void nextStep(person ?? undefined);
    else if (/^why\b/i.test(q) && person) whyPerson(person);
    else void ask(q);
  }

  const top = list.find((p) => p.status === "open" || p.status === "suspect");
  const ready = list.filter((p) => p.status === "ready");
  const counts = (s: Person["status"]) => list.filter((p) => p.status === s).length;
  const greeting: Msg = {
    id: 0,
    from: "agent",
    by: "rules",
    body: (
      <>
        <p className="m-0">
          From the free data I flagged <span className="font-semibold">{list.length} people</span>:{" "}
          {(["open", "suspect", "proven", "ready", "sent", "cleared"] as const)
            .filter((s) => counts(s) > 0)
            .map((s) => `${counts(s)} ${STATUS_LABEL[s].toLowerCase()}`)
            .join(", ")}
          . We have used <span className="num">{used}</span> of <span className="num">{limit}</span> requests.
        </p>
        {ready.length > 0 ? (
          <p className="m-0 mt-2">
            {ready.length} accusation{ready.length === 1 ? " is" : "s are"} ready for your approval.
          </p>
        ) : top ? (
          <p className="m-0 mt-2">
            The most promising is <span className="font-semibold">{top.name}</span>, {top.title.toLowerCase()}:{" "}
            {top.leads[0]?.signals[0]?.summary}.
          </p>
        ) : null}
        <p className="m-0 mt-2 text-ink-2">
          I suggest the next step, you decide. Every request that costs something is a button you click.
        </p>
      </>
    ),
    actions: ready.map((p) => ({
      label: `Review ${p.name}`,
      run: () => (focus(p), open("release", p.draft!.draft_id)),
    })),
  };

  const suggestions = person
    ? [
        "Tell me the story",
        `Why ${person.name.split(" ")[0]}?`,
        "What next?",
        `Who approved ${person.name.split(" ")[0]}'s entries?`,
      ]
    : ["What next?", "Who is most suspicious?"];

  if (dataReady && person && person.person_id !== seen) {
    setSeen(person.person_id);
    say({ from: "agent", body: null, about: person.person_id });
  }

  function contextFor(p: Person): Omit<Msg, "id"> {
    const l = p.leads[0];
    const first = p.name.split(" ")[0];
    const n = localNext(p);
    const other = nextPerson(p);
    const flagged = (
      <p className="m-0">
        Now on <span className="font-semibold">{p.name}</span>, {p.title.toLowerCase()}. Flagged for:{" "}
        {l?.signals[0]?.summary ?? l?.hypothesis} ({rarity(l?.signals[0]?.base_rate ?? 0)},{" "}
        {strength(l?.suspicion_score ?? 0)}).
      </p>
    );
    const goOther = other ? [{ label: `Go to ${other.name.split(" ")[0]}`, run: () => focus(other) }] : [];
    if (p.status === "ready" && p.draft)
      return {
        from: "agent",
        by: "rules",
        body: (
          <>
            {flagged}
            <p className="m-0 mt-2">
              The accusation is drafted. Read it, then approve with Freigeben and your phone code.
            </p>
          </>
        ),
        actions: [{ label: "Review and send", primary: true, run: () => open("release", p.draft!.draft_id) }],
      };
    if (p.status === "proven")
      return {
        from: "agent",
        by: "rules",
        body: (
          <>
            {flagged}
            <p className="m-0 mt-2">
              Two documents support it and nothing speaks against it. Check the people around {first}, then draft the
              accusation.
            </p>
          </>
        ),
      };
    if (p.status === "cleared" || p.status === "sent")
      return {
        from: "agent",
        by: "rules",
        body: (
          <>
            {flagged}
            <p className="m-0 mt-2">
              {p.status === "sent" ? "Already sent." : "Cleared: the documents explain it."} Nothing more to do here.
            </p>
          </>
        ),
        actions: goOther,
      };
    if (!n)
      return {
        from: "agent",
        by: "rules",
        body: (
          <>
            {flagged}
            <p className="m-0 mt-2">
              Every entry worth checking for {first} has been tried already.
              {other ? ` The most promising next person is ${other.name}.` : ""}
            </p>
          </>
        ),
        actions: goOther.map((a) => ({ ...a, primary: true })),
      };
    return {
      from: "agent",
      by: "rules",
      body: (
        <>
          {flagged}
          <p className="m-0 mt-2">
            Next: get the paperwork for <Chip onClick={() => open("entry", n.tx_id)}>{n.tx_id}</Chip>, {n.reason}. It
            uses 1 of our {limit - used} remaining requests.
          </p>
        </>
      ),
      actions: [
        { label: "Get documents · 1 request", primary: true, run: () => void request(n.tx_id, n.reason, n.leadId) },
        { label: "Tell me the story", run: () => void story(p) },
        { label: `Why ${first}?`, run: () => whyPerson(p) },
        ...(gemini ? [{ label: "Explain with Gemini", run: () => void nextStep(p) }] : []),
      ],
    };
  }

  return (
    <section aria-label="Guide" className="flex h-full min-h-0 flex-col bg-panel">
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <p className="m-0 text-[13px] font-semibold">
          Guide{" "}
          <span className="font-normal text-muted">{person ? `· talking about ${person.name}` : "· all cases"}</span>
        </p>
        <button type="button" onClick={onHide} className="text-[13px] text-muted hover:text-ink">
          Hide
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
        <div className="flex flex-col gap-6">
          <Bubble m={greeting} />
          {msgs.map((m) => {
            const p = m.about ? list.find((x) => x.person_id === m.about) : undefined;
            return <Bubble key={m.id} m={p ? { id: m.id, ...contextFor(p) } : m} />;
          })}
          {telling && (
            <p className="m-0 flex items-center gap-3 text-[14px] text-muted">
              Telling the story, proof opens on the left…
              <button type="button" onClick={stopStory} className="text-accent hover:underline">
                Stop
              </button>
            </p>
          )}
          {busy && (
            <p className="m-0 text-[14px] text-muted">
              Reading the ledger and the graph… <span className="num">{secs}</span> s
              {secs >= 5 && " · Gemini checks every sentence against a source, this can take up to 30 s"}
            </p>
          )}
          <div ref={endRef} />
        </div>
      </div>
      <form onSubmit={submit} className="border-t border-line px-5 py-4">
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              disabled={busy}
              onClick={() => run(s)}
              className="rounded-full border border-line-2 px-3 py-1 text-[13px] text-ink-2 hover:border-ink/40 disabled:opacity-40"
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            id="guide-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            aria-label="Message the guide"
            placeholder={person ? `Ask about ${person.name.split(" ")[0]}…` : "Ask anything, or “what next”"}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-2 bg-panel px-4 text-[15px] outline-none focus:border-ink"
          />
          <button type="submit" disabled={busy || !text.trim()} className={primaryBtn}>
            Send
          </button>
        </div>
        <p className="m-0 mt-2 text-[11px] text-muted">
          {gemini
            ? "Worded by Gemini · only sentences with a source are kept · it never spends a request"
            : "Gemini is off: rule-based guidance only."}
        </p>
      </form>
    </section>
  );
}
