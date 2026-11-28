/** The one screen: people on the left, the case on the right, proof in panels over it. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { z } from "zod";
import {
  AccusationDraft,
  ConfigResponse,
  Graph,
  Lead,
  LogResponse,
  PbcLogEntry,
  PeopleResponse,
  PersonCase,
} from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { edgeKey, relationText } from "../components/EvidenceGraph.tsx";
import { PATTERNS } from "../patterns.ts";
import {
  buildPeople,
  type CaseStatus,
  guide,
  type Person,
  rarity,
  practicedIds,
  requestedIds,
  ROLE_LABEL,
  STATUS_LABEL,
  steps,
  strength,
} from "./model.ts";
import { GuideDock } from "./Guide.tsx";
import { buildPack, downloadPack } from "./pack.ts";
import { PanelHost, usePanel } from "./panels.tsx";
import { Chip, linkBtn, MiniTrack, primaryBtn, quietBtn, Section, StatusDot, StepRail } from "./ui.tsx";

const Leads = z.array(Lead);
const Drafts = z.array(AccusationDraft);
const FILTERS: ("all" | CaseStatus)[] = ["all", "open", "suspect", "proven", "ready", "cleared"];

/** Shared data for the workspace and the top bar's "Next" button. */
export function useWorkspaceData() {
  const leads = useApi("/api/leads", Leads);
  const people = useApi("/api/people", PeopleResponse);
  const drafts = useApi("/api/drafts", Drafts);
  const log = useApi("/api/log", LogResponse);
  const list = useMemo(
    () =>
      leads.data && people.data ? buildPeople(leads.data, people.data, drafts.data ?? [], log.data?.pbc ?? []) : null,
    [leads.data, people.data, drafts.data, log.data],
  );
  const reload = () => {
    leads.reload();
    drafts.reload();
    log.reload();
  };
  return { list, error: leads.error ?? people.error, log: log.data, reload };
}

function PeopleList({ list, selected }: { list: Person[]; selected: string | null }) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const shown = list.filter((p) => filter === "all" || p.status === filter);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable]") || e.metaKey || e.ctrlKey) return;
      const fwd = e.key === "j" || e.key === "n" || e.key === "ArrowRight";
      if (!fwd && e.key !== "k" && e.key !== "ArrowLeft") return;
      if (document.querySelector("[data-panel]")) return;
      const i = shown.findIndex((p) => p.person_id === selected);
      const next = shown[Math.min(shown.length - 1, Math.max(0, i + (fwd ? 1 : -1)))];
      if (next) void navigate(`/app/person/${next.person_id}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, selected, navigate]);

  return (
    <nav
      aria-label="People"
      className="flex min-h-0 w-[300px] shrink-0 flex-col border-r border-line bg-panel max-md:max-h-[40vh] max-md:w-full max-md:border-r-0 max-md:border-b"
    >
      <div className="flex flex-wrap gap-1.5 px-4 pt-4">
        {FILTERS.map((f) => {
          const n = f === "all" ? list.length : list.filter((p) => p.status === f).length;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`min-h-7 rounded-md border px-2 text-[12px] transition ${filter === f ? "border-ink bg-ink text-white" : "border-line-2 text-ink-2 hover:border-ink/40"}`}
            >
              {f === "all" ? "All" : STATUS_LABEL[f]} <span className="num opacity-60">{n}</span>
            </button>
          );
        })}
      </div>
      <p className="m-0 px-4 pt-3 pb-2 text-[12px] text-muted">Most promising first · j / k to move</p>
      <div ref={ref} className="min-h-0 flex-1 overflow-y-auto">
        {shown.map((p) => {
          const active = p.person_id === selected;
          return (
            <button
              key={p.person_id}
              type="button"
              onClick={() => navigate(`/app/person/${p.person_id}`)}
              aria-current={active ? "true" : undefined}
              className={`flex w-full items-center gap-3 border-t border-line/70 border-l-[3px] px-4 py-2.5 text-left transition ${active ? "border-l-ink bg-bg" : "border-l-transparent hover:bg-bg/60"}`}
            >
              <StatusDot status={p.status} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">{p.name}</span>
                <span className="block truncate text-[12px] text-muted">{p.title}</span>
              </span>
              <span className="flex flex-col items-end gap-1">
                <MiniTrack states={steps(p).map((s) => s.state)} />
                <span className="text-[11px] text-muted">{STATUS_LABEL[p.status]}</span>
              </span>
            </button>
          );
        })}
        {shown.length === 0 && (
          <p className="px-4 py-6 text-[13px] text-muted">
            Nobody is “{filter === "all" ? "All" : STATUS_LABEL[filter]}” right now.
          </p>
        )}
      </div>
    </nav>
  );
}

/**
 * Keys that appeared after the first load (e.g. graph links from documents that just arrived). They stay
 * marked for a few seconds, then fade into the rest.
 */
function useFresh(keys: string[], ready: boolean): Set<string> {
  const [known, setKnown] = useState<Set<string> | null>(null);
  if (ready && known === null) setKnown(new Set(keys));
  const fresh = new Set(known ? keys.filter((k) => !known.has(k)) : []);
  const sig = [...fresh].join("|");
  useEffect(() => {
    if (!sig) return;
    const t = setTimeout(() => setKnown((k) => new Set([...(k ?? []), ...sig.split("|")])), 4000);
    return () => clearTimeout(t);
  }, [sig]);
  return fresh;
}

export function CaseView({
  person,
  requested,
  practiced,
  onChanged,
}: {
  person: Person;
  requested: Set<string>;
  practiced: Set<string>;
  onChanged: (toast: string) => void;
}) {
  const state = useApi(`/api/persons/${person.person_id}`, PersonCase);
  const graph = useApi(`/api/graph/person/${encodeURIComponent(person.person_id)}`, Graph);
  const { open } = usePanel();
  const [busy, setBusy] = useState(false);
  const rail = steps(person);
  const lead = person.leads[0];
  const candidates = person.leads.flatMap((l) =>
    l.candidate_tx.filter((c) => !requested.has(c.tx_id)).map((c) => ({ ...c, lead: l })),
  );
  const next = [...candidates].sort((a, b) => b.expected_value - a.expected_value)[0];
  const canRequest = (person.status === "open" || person.status === "suspect") && !!next;
  const now = guide(person, canRequest);
  const practicedAll = person.leads.flatMap((l) => l.candidate_tx).filter((c) => practiced.has(c.tx_id)).length;

  async function request() {
    if (!next) return;
    setBusy(true);
    try {
      const r = await api("/api/pbc", PbcLogEntry, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tx_ids: [next.tx_id], reason: next.reason, lead_id: next.lead.lead_id }),
      });
      onChanged(
        r.mode === "dry_run"
          ? `Practice run: getting the documents for ${next.tx_id} would use 1 request. Nothing was sent.`
          : r.mode === "live"
            ? `${r.document_ids.length} document(s) received for ${next.tx_id} · 1 request used`
            : `${next.tx_id}: ${r.mode.replace("_", " ")}${r.error ? ` · ${r.error}` : ""}`,
      );
      // New documents become evidence and graph links: reload so they can arrive on screen.
      graph.reload();
      state.reload();
    } catch (err) {
      onChanged((err as Error).message);
    }
    setBusy(false);
  }

  async function exportPack() {
    try {
      const [log, cfg] = await Promise.all([api("/api/log", LogResponse), api("/api/config", ConfigResponse)]);
      const g = graph.data ?? { nodes: [], edges: [] };
      downloadPack(buildPack(person, g, state.data?.entries ?? [], log.pbc, cfg.dataset), person);
    } catch (err) {
      onChanged(`Evidence pack failed: ${(err as Error).message}`);
    }
  }

  const primary: { label: string; hint: string; run?: () => void } | null =
    person.status === "ready" && person.draft
      ? {
          label: "Review and send",
          hint: "Read it, approve with Freigeben and the code from your phone.",
          run: () => open("release", person.draft!.draft_id),
        }
      : person.status === "sent"
        ? {
            label: "Show what was sent",
            hint: "Every sentence with its proof.",
            run: () => open("release", person.draft!.draft_id),
          }
        : person.status === "proven"
          ? {
              label: "Draft the accusation",
              hint: "Written from the proof only. Not wired in this build yet.",
            }
          : canRequest
            ? {
                label: "Get documents · 1 request",
                hint: `${practicedAll > 0 ? `${practicedAll} practised · next: ` : "For "}entry ${next.tx_id}: ${next.reason}`,
                run: () => void request(),
              }
            : person.status === "cleared"
              ? null
              : practicedAll > 0
                ? {
                    label: "Practice done ✓",
                    hint: `You practised all ${practicedAll} entries for this person. Nothing was sent; on the real run they would use ${practicedAll} requests.`,
                  }
                : {
                    label: "Get documents · 1 request",
                    hint: "No entry left that is worth a request.",
                  };

  // Keyboard autopilot: Enter / Space runs the primary action. A request waits 3 s so it can be undone (Esc).
  const [countdown, setCountdown] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const disarm = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setCountdown(null);
  };
  const arm = () => {
    if (timer.current || busy) return;
    let left = 3;
    setCountdown(left);
    timer.current = setInterval(() => {
      left -= 1;
      if (left > 0) return setCountdown(left);
      disarm();
      void request();
    }, 1000);
  };
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );
  useEffect(() => {
    const onPrimary = () => (canRequest ? arm() : primary?.run?.());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && timer.current) {
        e.stopImmediatePropagation();
        disarm();
      }
    };
    window.addEventListener("case:primary", onPrimary);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("case:primary", onPrimary);
      window.removeEventListener("keydown", onKey, true);
    };
  });

  const fresh = useFresh((graph.data?.edges ?? []).map(edgeKey), !!graph.data);
  const personEdges = (graph.data?.edges ?? []).filter(
    (e) => e.source === person.person_id || e.target === person.person_id,
  );
  const label = (id: string) => graph.data?.nodes.find((n) => n.id === id)?.label ?? id;
  const neighbours = person.leads.flatMap((l) => l.neighbours);

  return (
    <div className="mx-auto max-w-[860px] px-10 pt-8 pb-16 max-md:px-5">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="min-w-0">
          <p className="m-0 text-[13px] text-muted">
            {person.title}
            {person.department && ` · ${person.department}`} · <span className="num">{person.person_id}</span>
          </p>
          <h1 className="m-0 mt-1 text-[30px] font-semibold tracking-[-0.03em]">{person.name}</h1>
          <p className="m-0 mt-1.5 flex items-center gap-2 text-[14px] text-ink-2">
            <StatusDot status={person.status} /> {STATUS_LABEL[person.status]} ·{" "}
            {person.units === 0
              ? "no requests used yet"
              : `${person.units} request${person.units === 1 ? "" : "s"} used`}
            {lead && ` · ${PATTERNS[lead.pattern_id] ?? lead.pattern_id}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void exportPack()}
            title="A self-contained page for an auditor: claim, entry, document, quote, who was cleared, what it cost"
            className={quietBtn}
          >
            Evidence pack ↓
          </button>
          {primary && (
            <button
              type="button"
              disabled={busy || !primary.run || countdown !== null}
              onClick={primary.run}
              className={primaryBtn}
            >
              {busy ? "Getting documents…" : primary.label}
            </button>
          )}
        </div>
      </div>
      {countdown !== null && next ? (
        <p role="status" className="m-0 mt-2 text-right text-[13px] text-ink max-md:text-left">
          Getting documents for <span className="num">{next.tx_id}</span> in <span className="num">{countdown}</span> s
          ·{" "}
          <button type="button" onClick={disarm} className={linkBtn}>
            Undo (Esc)
          </button>
        </p>
      ) : (
        primary && (
          <p className="m-0 mt-2 text-right text-[13px] text-muted max-md:text-left">
            {primary.hint}
            {primary.run && <span className="ml-2 text-[12px] text-muted">· Enter</span>}
          </p>
        )
      )}

      <div className="mt-8">
        <StepRail steps={rail} />
      </div>
      <div className="mt-4 rounded-lg bg-accent-soft px-4 py-3 text-[14px] text-ink-2">
        <span className="font-semibold text-accent">Now · {now.step}</span> <span>{now.text}</span>
      </div>

      <Section title="Why this person">
        {person.leads.map((l) => (
          <div key={l.lead_id} className="border-t border-line py-3 first:border-t-0">
            <p className="m-0 text-[15px]">{l.signals[0]?.summary ?? l.hypothesis}</p>
            <p className="m-0 mt-1 text-[13px] text-muted">
              {PATTERNS[l.pattern_id] ?? l.pattern_id} · {rarity(l.signals[0]?.base_rate ?? 0)} ·{" "}
              {strength(l.suspicion_score)}
            </p>
            <p className="m-0 mt-1.5">
              {l.signals
                .flatMap((s) => s.tx_ids)
                .slice(0, 4)
                .map((t) => (
                  <Chip key={t} title="Open this ledger entry" onClick={() => open("entry", t)}>
                    {t}
                  </Chip>
                ))}
              {l.signals
                .flatMap((s) => s.zip_paths)
                .slice(0, 2)
                .map((z) => (
                  <Chip key={z} title="Open this company record" onClick={() => open("zip", z)}>
                    {z}
                  </Chip>
                ))}
            </p>
          </div>
        ))}
      </Section>

      {candidates.length > 1 && canRequest && (
        <Section title="Other entries worth checking">
          {candidates
            .filter((c) => c.tx_id !== next?.tx_id)
            .map((c) => (
              <p key={c.tx_id} className="m-0 border-t border-line py-2.5 text-[14px] first:border-t-0">
                <Chip onClick={() => open("entry", c.tx_id)}>{c.tx_id}</Chip>{" "}
                <span className="text-ink-2">{c.reason}</span>
              </p>
            ))}
        </Section>
      )}

      {neighbours.length > 0 && (
        <Section title="Why not the people around them">
          {neighbours.map((n) => (
            <p key={n.person_id} className="m-0 flex gap-3 border-t border-line py-2.5 text-[14px] first:border-t-0">
              <span className="text-muted">✓</span>
              <span>
                <span className="num font-medium">{n.person_id}</span>{" "}
                <span className="text-muted">({n.relation})</span>{" "}
                <span className="text-ink-2">{n.why_not_to_blame}</span>
              </span>
            </p>
          ))}
        </Section>
      )}

      {personEdges.length > 0 && (
        <Section
          title="Connections"
          aside={
            <button type="button" onClick={() => open("graph")} className={`${linkBtn} text-[14px]`}>
              Show as graph · g
            </button>
          }
        >
          {personEdges.slice(0, 8).map((e, i) => {
            const other = e.source === person.person_id ? e.target : e.source;
            return (
              <p
                key={`${edgeKey(e)}-${i}`}
                className={`m-0 flex flex-wrap items-baseline gap-x-2 border-t border-line py-2.5 text-[14px] transition-colors duration-[1500ms] first:border-t-0 ${fresh.has(edgeKey(e)) ? "bg-supports-soft" : ""}`}
              >
                {fresh.has(edgeKey(e)) && <span className="text-[11px] font-semibold text-supports">new</span>}
                {e.source === person.person_id ? (
                  <>
                    <span className={e.stance === "refutes" ? "text-supports" : "text-ink-2"}>{relationText(e)}</span>
                    <span className="font-medium">{label(other)}</span>
                  </>
                ) : (
                  <>
                    <span className="font-medium">{label(other)}</span>
                    <span className={e.stance === "refutes" ? "text-supports" : "text-ink-2"}>
                      {relationText(e)} {person.name.split(" ")[0]}
                    </span>
                  </>
                )}
                {e.count != null && <span className="num text-[12px] text-muted">{e.count}×</span>}
                {e.document_id && <Chip onClick={() => open("doc", e.document_id!)}>document</Chip>}
                {e.zip_path && <Chip onClick={() => open("zip", e.zip_path!)}>{e.zip_path}</Chip>}
                {(e.tx_ids ?? (e.tx_id ? [e.tx_id] : [])).slice(0, 2).map((t) => (
                  <Chip key={t} onClick={() => open("entry", t)}>
                    {t}
                  </Chip>
                ))}
              </p>
            );
          })}
        </Section>
      )}

      {state.data && state.data.entries.length > 0 && (
        <Section title={`Ledger entries · ${state.data.entries.length}`}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="text-left text-[12px] text-muted">
                  <th className="py-1.5 pr-2 font-medium">Entry</th>
                  <th className="px-2 py-1.5 font-medium">Date</th>
                  <th className="px-2 py-1.5 font-medium">Memo</th>
                  <th className="py-1.5 pl-2 font-medium">Their part</th>
                </tr>
              </thead>
              <tbody>
                {state.data.entries.slice(0, 25).map((e) => (
                  <tr key={e.tx_id} className="border-t border-line align-top">
                    <td className="py-2 pr-2">
                      <button
                        type="button"
                        onClick={() => open("entry", e.tx_id)}
                        className={`num text-[13px] ${linkBtn}`}
                      >
                        {e.tx_id}
                      </button>
                    </td>
                    <td className="num px-2 py-2 text-[13px]">{e.posting_date}</td>
                    <td className="px-2 py-2 text-ink-2">{e.memo}</td>
                    <td className="py-2 pl-2 text-muted">
                      {e.persons
                        .filter((p) => p.person_id === person.person_id)
                        .map((p) => ROLE_LABEL[p.relation] ?? p.relation)
                        .join(", ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <p className="m-0 mt-12 text-[13px] text-muted">
        <button type="button" onClick={() => window.dispatchEvent(new Event("guide:focus"))} className={linkBtn}>
          Ask the case
        </button>{" "}
        · ask a question, every answer links to its proof
      </p>
    </div>
  );
}

export function Workspace() {
  const { personId } = useParams();
  const navigate = useNavigate();
  const { list, error, log, reload } = useWorkspaceData();
  const config = useApi("/api/config", ConfigResponse);
  const [toastFor, setToast] = useState<{ personId: string; text: string } | null>(null);
  const toast = toastFor && toastFor.personId === personId ? toastFor.text : null;
  const { open, kind } = usePanel();
  // Docked on wide screens; on phones and tablets it opens on demand over the case.
  const [guideOpen, setGuideOpen] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const requested = useMemo(() => requestedIds(log?.pbc ?? []), [log]);
  const practiced = useMemo(() => practicedIds(log?.pbc ?? []), [log]);
  const person = list?.find((p) => p.person_id === personId) ?? null;

  useEffect(() => {
    const first = list?.[0];
    if (!personId && first) void navigate(`/app/person/${first.person_id}`, { replace: true });
  }, [personId, list, navigate]);
  useEffect(() => {
    const onFocus = () => {
      setGuideOpen(true);
      setTimeout(() => document.getElementById("guide-input")?.focus(), 50);
    };
    window.addEventListener("guide:focus", onFocus);
    return () => window.removeEventListener("guide:focus", onFocus);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable]") || e.metaKey || e.ctrlKey || kind) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        window.dispatchEvent(new Event("case:primary"));
      }
      if (e.key === "g") open("graph");
      if (e.key === "a" || e.key === "/") {
        e.preventDefault();
        window.dispatchEvent(new Event("guide:focus"));
      }
      if (e.key === "l") open("log");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, kind]);

  if (error) return <p className="p-10 text-refutes">{error}</p>;
  if (!list) return <p className="p-10 text-muted">Loading…</p>;
  if (!list.length)
    return (
      <p className="p-10 text-muted">
        No leads yet. Run <span className="num">bun run detect</span> to write state/&lt;dataset&gt;/leads.json.
      </p>
    );

  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col">
      <PeopleList list={list} selected={personId ?? null} />
      <main className="relative min-h-[70vh] min-w-0 flex-1">
        <div className="absolute inset-0 overflow-y-auto">
          {toast && (
            <p
              role="status"
              className="m-0 border-b border-line bg-supports-soft px-10 py-2.5 text-[14px] text-supports max-md:px-5"
            >
              {toast}
            </p>
          )}
          {person ? (
            <CaseView
              key={person.person_id}
              person={person}
              requested={requested}
              practiced={practiced}
              onChanged={(t) => {
                setToast({ personId: person.person_id, text: t });
                reload();
                config.reload();
              }}
            />
          ) : (
            <p className="p-10 text-muted">No case for {personId}.</p>
          )}
        </div>
        <PanelHost personId={personId ?? null} final={config.data?.dataset === "final"} />
      </main>
      {guideOpen ? (
        <aside className="w-[400px] shrink-0 border-l border-line max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-[min(400px,100vw)] max-lg:shadow-2xl">
          <GuideDock
            list={list}
            person={person}
            requested={requested}
            used={config.data?.budget.used ?? 0}
            limit={config.data?.budget.limit ?? 0}
            onChanged={() => {
              reload();
              config.reload();
            }}
            onHide={() => setGuideOpen(false)}
            ready={!!log && !!config.data}
          />
        </aside>
      ) : (
        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          className="fixed right-5 bottom-5 z-40 inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-5 text-[14px] font-semibold text-white shadow-xl"
        >
          Guide <span className="num text-[12px] font-normal text-white/70">/</span>
        </button>
      )}
    </div>
  );
}
