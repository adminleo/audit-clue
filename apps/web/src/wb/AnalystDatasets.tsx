import { type ReactNode, useState } from "react";
import { useSearchParams } from "react-router";
import { ConfigResponse, SyntheticDataset, SyntheticEvaluation, WbProgress } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { n, when } from "./format.ts";
import { ProofScorecard } from "./ProofScorecard.tsx";
import { AnalystColumnLabels } from "./AnalystPersonRow.tsx";
import { SyntheticRow, syntheticOrder } from "./SyntheticCase.tsx";
import { ErrorLine, PageWorking } from "./ui.tsx";
import { PAGE } from "../page.ts";

const catalog = SyntheticDataset.array();

/**
 * The one line under the heading, from the live investigation only: what was read, what was spent of the request
 * budget, and how many people a proof check has proven (with requests per proven person once there is one).
 */
function LiveSubline() {
  const { data: p } = useApi("/api/wb/progress", WbProgress);
  if (!p) return null;
  const per = p.proven_people && p.requests_used ? p.requests_used / p.proven_people : null;
  return (
    <p className="mt-1 text-[14px] text-muted">
      Read {n(p.ledger_lines)} ledger lines and {n(p.record_files)} record files · {n(p.requests_used)} of{" "}
      {n(p.request_budget)} requests used · {n(p.proven_people)} {p.proven_people === 1 ? "person" : "people"} proven
      {per !== null && <> · {per.toFixed(per % 1 ? 1 : 0)} requests per proven person</>}
    </p>
  );
}

export function AnalystDatasets({ children }: { children: (dataset: string | undefined) => ReactNode }) {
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
  const selected = options.data?.find((option) => option.id === id);
  const unknown = id !== "" && !!options.data && !selected;
  const current = !id ? liveName : (selected?.company_name ?? (unknown ? "Unknown example" : "Selected example"));
  function choose(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("example", value);
    else next.delete("example");
    setParams(next);
  }
  return (
    <div className={PAGE}>
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold tracking-[-0.02em]">Analyst</h1>
          {!id && <LiveSubline />}
        </div>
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
            {id && !selected && <option value={id}>{unknown ? "Unknown example" : "Selected example"}</option>}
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
        children(config.data?.dataset)
      ) : unknown ? (
        <p role="alert">This synthetic company is unavailable. Choose a dataset above.</p>
      ) : selected ? (
        <BenchmarkResults key={id} company={selected} />
      ) : (
        !options.error && <PageWorking>Loading datasets…</PageWorking>
      )}
    </div>
  );
}

function BenchmarkResults({ company }: { company: SyntheticDataset }) {
  const path = `/api/benchmarks/synthetic/${encodeURIComponent(company.id)}`;
  const { data, error } = useApi(path, SyntheticEvaluation);
  return (
    <section aria-label="Synthetic evaluation">
      <h2 className="text-[22px] font-semibold tracking-[-0.02em]">{company.company_name}</h2>
      <p className="mt-1 text-sm text-muted">
        Each run regenerates this company from seed {company.seed} and scores the current investigator against the
        planted cases.
      </p>
      <p aria-live="polite" className="mt-1 text-sm text-muted">
        {data?.evaluated_at && (
          <>
            Last evaluated <time dateTime={data.evaluated_at}>{when(data.evaluated_at, true)}</time>
          </>
        )}
      </p>
      <ErrorLine error={error} />
      {data ? (
        <BenchmarkReport data={data} />
      ) : (
        !error && <PageWorking>Evaluating the synthetic ledger and its documents…</PageWorking>
      )}
    </section>
  );
}

function BenchmarkReport({ data }: { data: SyntheticEvaluation }) {
  const { metrics, people, staff_count, ledger_lines, budget } = data;
  const { scored, others: otherLeads } = syntheticOrder(people);
  const [showOthers, setShowOthers] = useState(false);
  return (
    <>
      <p className="mt-1 text-sm text-muted">
        {n(staff_count)} employees · {n(ledger_lines)} ledger lines
      </p>
      <ProofScorecard
        proven={metrics.proven}
        total={metrics.planted}
        missed={metrics.missed}
        incorrect={metrics.false_positives}
        precision={metrics.precision}
        recall={metrics.recall}
      />
      <p className="mb-5 text-sm text-ink-2">
        The investigator used {n(metrics.simulated_units)} of {n(budget)} simulated request units. A correct attribution
        needs documentary proof naming the person and a cited entry from their planted scheme.
      </p>
      <h3 className="text-base font-semibold">Results by person</h3>
      <div className="mt-2 border-t border-line">
        <AnalystColumnLabels />
        {scored.map((person) => (
          <SyntheticRow key={person.person_id} company={data.dataset.id} person={person} />
        ))}
      </div>
      {otherLeads.length > 0 && (
        <section className="mt-6" aria-label="Also flagged">
          <button
            type="button"
            aria-expanded={showOthers}
            onClick={() => setShowOthers((v) => !v)}
            className="px-4 text-[13px] font-medium text-accent hover:underline"
          >
            {showOthers ? "Hide" : "Show"} the other {n(otherLeads.length)} flagged{" "}
            {otherLeads.length === 1 ? "person" : "people"}
          </button>
          {showOthers && (
            <div className="mt-2 border-t border-line opacity-80">
              {otherLeads.map((person) => (
                <SyntheticRow key={person.person_id} company={data.dataset.id} person={person} />
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}
