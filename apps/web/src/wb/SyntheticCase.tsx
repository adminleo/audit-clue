/**
 * A synthetic company's people, shown like the live cases: Analyst rows in the same grid, and one person per case
 * card at /app/cases/x-<company>~<person> with the same frame, breadcrumbs, previous/next and keys as a Practice case.
 * The card tells how the investigator did: what was planted, what it found, whether the proof held, and the entries
 * and documents it cited (generated inside the benchmark company, so they are listed, not opened).
 */
import { useEffect, useMemo } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { SyntheticEvaluation } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { ROW_GRID } from "./AnalystPersonRow.tsx";
import { ExplanationTag } from "./tags.tsx";
import { Btn, ErrorLine, PageWorking } from "./ui.tsx";
import { CARD_FRAME } from "../page.ts";

export type SyntheticPerson = SyntheticEvaluation["people"][number];

/** The case id of a synthetic person, and back. */
export const syntheticCaseId = (company: string, person: string) => `x-${company}~${person}`;
export function parseSyntheticCaseId(caseId: string): { company: string; person: string } | null {
  const m = caseId.match(/^x-(.+)~([^~]+)$/);
  return m ? { company: m[1]!, person: m[2]! } : null;
}

export function verdictOf(p: SyntheticPerson): { word: string; tone: string; why: string } {
  if (p.false_positive)
    return {
      word: "Incorrect attribution",
      tone: "bg-fraud-soft text-fraud",
      why: "The proposal named someone innocent or cited no entry from a planted scheme.",
    };
  if (p.proven)
    return {
      word: "Proven",
      tone: "bg-checked-soft text-checked",
      why: "Documents name this person and the proposal cites an entry from their planted scheme.",
    };
  if (p.planted)
    return {
      word: "Missed at proof stage",
      tone: "bg-open-soft text-open",
      why: "A scheme was planted for this person, but no proof-gated proposal named them.",
    };
  return {
    word: "Flagged for review",
    tone: "bg-bg text-ink-2",
    why: "A lead named this person; nothing was planted for them.",
  };
}

/** The people a company report lists, in the order the overview shows them: scored first, then other leads. */
export function syntheticOrder(people: SyntheticPerson[]) {
  const scored = people.filter((p) => p.planted || p.false_positive);
  const others = people.filter((p) => p.detected && !p.planted && !p.false_positive);
  return { scored, others, all: [...scored, ...others] };
}

/** One synthetic person as an Analyst row (same grid as the live rows); it opens their case card. */
export function SyntheticRow({ company, person }: { company: string; person: SyntheticPerson }) {
  const v = verdictOf(person);
  return (
    <Link
      to={`/app/cases/${encodeURIComponent(syntheticCaseId(company, person.person_id))}`}
      aria-label={person.name}
      className={`${ROW_GRID} items-start border-b border-line py-3.5 text-left transition hover:bg-panel focus-visible:outline-accent`}
    >
      <span className="col-start-1 row-start-1 min-w-0">
        <span className="block text-[15px] font-semibold">{person.name}</span>
        <span className="block text-[13px] text-muted">{person.title}</span>
      </span>
      <span className="col-span-full row-start-2 flex min-w-0 flex-wrap items-center gap-1.5 md:col-span-1 md:col-start-2 md:row-start-1">
        {person.tags.map((tag) => (
          <ExplanationTag key={tag} label={tag} />
        ))}
      </span>
      <span className="col-start-2 row-start-1 md:col-start-3">
        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-medium ${v.tone}`}>{v.word}</span>
      </span>
      <span aria-hidden className="col-start-3 row-start-1 text-faint md:col-start-4">
        ›
      </span>
    </Link>
  );
}

type Step = { title: string; body: React.ReactNode; tone: "flag" | "clear" | "open" | null };

const DOT: Record<string, string> = { flag: "bg-fraud", clear: "bg-checked", open: "bg-[#b45309]" };

/** A synthetic person's case card: same frame and navigation as a Practice case page. */
export function SyntheticCase({ caseId }: { caseId: string }) {
  const ref = parseSyntheticCaseId(caseId)!;
  const navigate = useNavigate();
  const dir = (useLocation().state as { dir?: "prev" | "next" } | null)?.dir;
  const { data, error } = useApi(`/api/benchmarks/synthetic/${encodeURIComponent(ref.company)}`, SyntheticEvaluation);
  const list = useMemo(() => (data ? syntheticOrder(data.people).all : []), [data]);
  const i = list.findIndex((p) => p.person_id === ref.person);
  const person = list[i];
  const prev = i > 0 ? list[i - 1] : undefined;
  const next = i >= 0 ? list[i + 1] : undefined;
  const back = `/app/cases?example=${encodeURIComponent(ref.company)}`;
  const to = (p: SyntheticPerson) => `/app/cases/${encodeURIComponent(syntheticCaseId(ref.company, p.person_id))}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (e.key === "ArrowLeft" && prev) void navigate(to(prev), { state: { dir: "prev" } });
      if (e.key === "ArrowRight" && next) void navigate(to(next), { state: { dir: "next" } });
      if (e.key === "Backspace") void navigate(back);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prev, next, navigate, back]);

  const steps: Step[] = [];
  if (data && person) {
    const v = verdictOf(person);
    steps.push({
      title: `Generated ${data.dataset.company_name}`,
      tone: null,
      body: `${data.staff_count} employees and ${data.ledger_lines.toLocaleString("en-US")} ledger lines from seed ${data.dataset.seed}; the investigator sees only the free data and the documents it requests.`,
    });
    steps.push({
      title: person.schemes.length ? "What was planted" : "Nothing was planted for this person",
      tone: person.schemes.length ? "flag" : "clear",
      body: person.schemes.length ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {person.schemes.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      ) : (
        "They are in the company as an innocent, possibly a look-alike."
      ),
    });
    steps.push({
      title: "What the investigator found",
      tone: person.detected ? "flag" : "open",
      body: person.findings.length ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {person.findings.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      ) : person.detected ? (
        "A lead named this person."
      ) : (
        "No lead named this person."
      ),
    });
    steps.push({
      title: v.word,
      tone: person.false_positive ? "flag" : person.proven ? "clear" : "open",
      body: v.why,
    });
    if (person.cited_entries.length || person.document_ids.length)
      steps.push({
        title: "What it cited",
        tone: null,
        body: (
          <div className="mt-1 space-y-2">
            {person.cited_entries.length > 0 && (
              <p className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Entries</span>
                {person.cited_entries.map((t) => (
                  <span key={t} className="num rounded-md border border-line-2 px-2 py-0.5 text-[12px]">
                    {t}
                  </span>
                ))}
              </p>
            )}
            {person.document_ids.length > 0 && (
              <p className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Documents</span>
                {person.document_ids.map((d) => (
                  <span key={d} className="num rounded-md border border-line-2 px-2 py-0.5 text-[12px]">
                    {d}
                  </span>
                ))}
              </p>
            )}
            <p className="text-[12px] text-muted">Generated inside the benchmark company: listed here, not opened.</p>
          </div>
        ),
      });
  }

  return (
    <div
      className={`${CARD_FRAME} mb-3 -mt-[62px] flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-panel ${dir === "next" ? "wb-page-next" : dir === "prev" ? "wb-page-prev" : ""}`}
    >
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-2 border-b border-line bg-panel px-4 pb-2.5 pt-[74px] text-[14px] md:gap-3 md:px-8"
      >
        <Link to={back} className="text-[18px] leading-none text-muted hover:text-ink" aria-label="Back to Analyst">
          ←
        </Link>
        <Link to={back} className="hidden text-muted hover:text-ink sm:inline">
          {data?.dataset.company_name ?? "Analyst"}
        </Link>
        <span className="hidden text-faint sm:inline">/</span>
        <span className="min-w-0 truncate font-medium">{person?.name ?? "Case"}</span>
        {i >= 0 && (
          <span className="num hidden whitespace-nowrap text-[12px] text-faint sm:inline">
            {i + 1} of {list.length}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5">
          <Btn size="sm" disabled={!prev} onClick={() => prev && void navigate(to(prev), { state: { dir: "prev" } })}>
            ‹<span className="hidden md:inline"> Previous</span>
          </Btn>
          <Btn size="sm" disabled={!next} onClick={() => next && void navigate(to(next), { state: { dir: "next" } })}>
            <span className="hidden md:inline">Next </span>›
          </Btn>
        </span>
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto bg-panel px-4 py-5 md:px-10 md:py-7">
        <div className="mx-auto max-w-[760px]">
          <ErrorLine error={error} />
          {!data && !error && <PageWorking>Evaluating the synthetic ledger and its documents…</PageWorking>}
          {data && !person && <p className="text-[14px] text-ink-2">This person is not in the company's report.</p>}
          {person && (
            <section aria-label="How the audit was done">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">How the audit was done</p>
              <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.02em]">{person.name}</h1>
              <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[14px] text-muted">
                <span>
                  {person.title} · {data!.dataset.company_name} (synthetic)
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${verdictOf(person).tone}`}>
                  {verdictOf(person).word}
                </span>
              </p>
              {person.tags.length > 0 && (
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {person.tags.map((tag) => (
                    <ExplanationTag key={tag} label={tag} />
                  ))}
                </p>
              )}
              <ol className="relative mt-6 space-y-5 border-l-2 border-line pl-6">
                {steps.map((s) => (
                  <li key={s.title} className="relative">
                    <span
                      aria-hidden
                      className={`absolute -left-[31px] top-1 h-3 w-3 rounded-full border-2 border-panel ${s.tone ? DOT[s.tone] : "bg-ink-2"}`}
                    />
                    <p className="text-[14px] font-semibold">{s.title}</p>
                    <div className="mt-0.5 text-[14px] leading-relaxed text-ink-2">{s.body}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
