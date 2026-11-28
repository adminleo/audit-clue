import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ConfigResponse, SyntheticDataset, SyntheticEvaluation } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { n } from "./format.ts";
import { ExplanationTag } from "./tags.tsx";
import { ErrorLine, PageWorking } from "./ui.tsx";

const catalog = SyntheticDataset.array();
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const score = (v: number | null) => (v === null ? "—" : percent.format(v));

export function AnalystDatasets({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const id = params.get("example") ?? "";
  const config = useApi("/api/config", ConfigResponse);
  const options = useApi("/api/benchmarks/synthetic", catalog);
  const liveName =
    config.data?.dataset === "final"
      ? "Final"
      : config.data?.dataset === "practice"
        ? "Practice"
        : "Current investigation";
  const unknown = id !== "" && !!options.data && !options.data.some((option) => option.id === id);
  const current = !id
    ? liveName
    : (options.data?.find((option) => option.id === id)?.company_name ??
      (unknown ? "Unknown example" : "Selected example"));
  function choose(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("example", value);
    else next.delete("example");
    setParams(next);
  }
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-8">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <h1 className="text-[26px] font-semibold tracking-[-0.02em]">Analyst</h1>
        {/* One control like the app's buttons, as wide as its value: "Dataset", the value and a chevron are drawn; the
            native select lies transparent over all of it, so any click opens it and keyboard and screen readers get the
            real control. Focus darkens the border with a faint halo (like the text fields), no heavy ring: Chrome counts
            a mouse-picked select as focus-visible, so a ring would linger after every choice. */}
        <label className="relative inline-flex h-9 max-w-full items-center gap-2 rounded-md border border-line-2 bg-panel pl-3 pr-2.5 text-[13px] transition-[border-color,box-shadow] duration-150 hover:border-ink-2 has-[select:focus-visible]:border-ink-2 has-[select:focus-visible]:shadow-[0_0_0_3px_rgba(14,15,17,0.07)]">
          <span className="text-muted">Dataset</span>
          <span className="truncate font-medium text-ink">{current}</span>
          <svg
            aria-hidden
            viewBox="0 0 12 12"
            className="h-3 w-3 shrink-0 text-muted"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 4.5 6 7.5 9 4.5" />
          </svg>
          <select
            aria-label="Dataset"
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
            value={id}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="">{liveName}</option>
            {id && !options.data?.some((option) => option.id === id) && (
              <option value={id}>{unknown ? "Unknown example" : "Selected example"}</option>
            )}
            <optgroup label="Synthetic companies">
              {options.data?.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.company_name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </header>
      {options.error && <ErrorLine error={`Could not load synthetic datasets. ${options.error}`} />}
      {!id ? (
        children
      ) : unknown ? (
        <p role="alert">This synthetic company is unavailable. Choose a dataset above.</p>
      ) : options.data ? (
        <BenchmarkResults key={id} id={id} />
      ) : (
        !options.error && <PageWorking>Loading datasets…</PageWorking>
      )}
    </div>
  );
}

type ResultPerson = SyntheticEvaluation["people"][number];

function PersonResult({ person }: { person: ResultPerson }) {
  const verdict = person.false_positive
    ? "Incorrect attribution"
    : person.proven
      ? "Proven"
      : person.planted
        ? "Missed at proof stage"
        : "Flagged for review";
  const verdictStyle =
    verdict === "Proven" ? "border-checked bg-checked-soft text-checked" : "border-open bg-open-soft text-open";
  return (
    <details className="group border-b border-line py-3">
      <summary className="cursor-pointer text-[15px]">
        <span className="font-semibold">{person.name}</span>
        <span className="ml-2 text-sm text-muted">{person.title}</span>
        <span className="mt-1.5 flex flex-wrap gap-1.5 pl-4">
          <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${verdictStyle}`}>{verdict}</span>
          {person.tags.map((tag) => (
            <ExplanationTag key={tag} label={tag} />
          ))}
        </span>
      </summary>
      <div className="mt-3 space-y-3 pl-4 text-sm text-ink-2">
        {person.schemes.length > 0 && (
          <div>
            <p className="font-semibold">What was planted</p>
            {person.schemes.map((reason) => (
              <p key={reason}>{reason}</p>
            ))}
          </div>
        )}
        <div>
          <p className="font-semibold">What the investigator found</p>
          {person.findings.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5">
              {person.findings.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p>
              {person.detected ? "A lead named this person." : "The investigator found no lead naming this person."}
            </p>
          )}
        </div>
        {person.cited_entries.length > 0 && (
          <p>
            <strong>Cited entries</strong> · {person.cited_entries.join(", ")}
          </p>
        )}
        {person.document_ids.length > 0 && (
          <p className="break-words">
            <strong>Supporting documents</strong> · {person.document_ids.join(", ")}
          </p>
        )}
      </div>
    </details>
  );
}

function BenchmarkResults({ id }: { id: string }) {
  const report = useApi(`/api/benchmarks/synthetic/${encodeURIComponent(id)}`, SyntheticEvaluation);
  if (report.error) return <ErrorLine error={report.error} />;
  if (!report.data) return <PageWorking>Evaluating the synthetic ledger and its documents…</PageWorking>;
  const { dataset, metrics, people, staff_count, ledger_lines, budget } = report.data;
  const scored = people.filter((p) => p.planted || p.false_positive);
  const otherLeads = people.filter((p) => p.detected && !p.planted && !p.false_positive);
  const figures = [
    ["Culprits proven", `${metrics.proven} of ${metrics.planted}`],
    ["Missed", n(metrics.missed)],
    ["Incorrect attributions", n(metrics.false_positives)],
    ["Precision", score(metrics.precision)],
    ["Recall", score(metrics.recall)],
  ];
  return (
    <section aria-label="Synthetic evaluation">
      <h2 className="text-[22px] font-semibold tracking-[-0.02em]">{dataset.company_name}</h2>
      <p className="mt-1 text-sm text-muted">
        Synthetic evaluation · Seed {dataset.seed} · {n(staff_count)} employees · {n(ledger_lines)} ledger lines
      </p>
      <dl className="my-6 grid grid-cols-2 gap-4 border-y border-line py-4 sm:grid-cols-3 lg:grid-cols-5">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="num mt-1 text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mb-5 text-sm text-ink-2">
        The investigator used {n(metrics.simulated_units)} of {n(budget)} simulated request units. A correct attribution
        needs documentary proof naming the person and a cited entry from their planted scheme.
      </p>
      <h3 className="text-base font-semibold">Results by person</h3>
      {scored.map((person) => (
        <PersonResult key={person.person_id} person={person} />
      ))}
      {otherLeads.length > 0 && (
        <details className="mt-5">
          <summary className="cursor-pointer text-sm font-medium text-accent">
            Other people flagged for review ({n(otherLeads.length)})
          </summary>
          {otherLeads.map((person) => (
            <PersonResult key={person.person_id} person={person} />
          ))}
        </details>
      )}
    </section>
  );
}
