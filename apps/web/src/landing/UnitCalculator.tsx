import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import { ALL, TESTS } from "./figures.ts";
import { type Scope, settle } from "./plan.ts";
import { Chevron, Heading, n, WRAP } from "./ui.tsx";

type Tab = Scope;
const MIN = 5;
const MAX = 150;

function compute(tab: Tab, budget: number) {
  const all = settle(tab);
  const within = settle(tab, budget);
  const t = TESTS.find((x) => x.id === tab);
  const entries = t ? t.unexplainedEntries : ALL.unexplainedEntries;
  return {
    label: t ? t.short : "All tests",
    flagged: t ? t.flagged : ALL.flagged,
    entries,
    cases: all.cases,
    planUnits: all.spent,
    planSettled: within.settled,
    // Requesting entries without a plan: assume they spread evenly over the open cases.
    naiveSettled: Math.floor(all.cases * Math.min(1, budget / entries)),
  };
}

function Bar({ value, of, tone }: { value: number; of: number; tone: "plain" | "plan" }) {
  return (
    <span className="mt-1.5 block h-[5px] rounded-full bg-sand">
      <span
        className={`calc-bar block h-full rounded-full ${tone === "plan" ? "bg-accent" : "bg-stone"}`}
        style={{ width: `${of ? Math.max(2, (value / of) * 100) : 0}%` }}
      />
    </span>
  );
}

function Row({ label, value, unit, bar }: { label: string; value: string; unit?: string; bar: ReactNode }) {
  return (
    <div className="mt-5">
      <p className="flex items-baseline justify-between gap-3 text-[14px]">
        <span className="text-stone">{label}</span>
        <span>
          <b className="num font-semibold text-coal">{value}</b>
          {unit && <span className="text-stone"> {unit}</span>}
        </span>
      </p>
      {bar}
    </div>
  );
}

export function UnitCalculator() {
  const [tab, setTab] = useState<Tab>("all");
  const [budget, setBudget] = useState(30);
  const r = useMemo(() => compute(tab, budget), [tab, budget]);
  const perCase = (units: number) => (r.cases ? (units / r.cases).toFixed(1) : "0");
  const maxUnits = Math.max(r.entries, r.planUnits);

  return (
    <section id="units" className="scroll-mt-24 bg-paper-2">
      <div className={`${WRAP} py-20 sm:py-28 lg:py-32`}>
        <Heading className="max-w-[40rem] text-[38px] leading-[1.08] sm:text-[52px]">
          What would the proof cost?
        </Heading>
        <p className="mt-6 max-w-[36rem] text-[17px] leading-relaxed text-stone">
          Every document request costs a unit per ledger entry, and the fewest units rank highest.{" "}
          <b className="font-semibold text-coal">Pick a test and a budget</b> to see what asking with a plan saves.
        </p>

        <div className="mt-12 grid overflow-hidden rounded-[22px] border border-sand-2 bg-white lg:grid-cols-2">
          <div className="border-b border-sand px-7 py-8 sm:px-10 lg:border-b-0 lg:border-r">
            <p className="text-[14px] font-medium text-stone">Your engagement</p>
            <p className="mt-6 text-[15px] font-medium">Test</p>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Test">
              {(["all", ...TESTS.map((t) => t.id)] as Tab[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={tab === id}
                  onClick={() => setTab(id)}
                  className={`rounded-full border px-3.5 py-1.5 text-[14px] transition-colors ${
                    tab === id ? "border-coal bg-coal text-paper" : "border-sand-2 bg-white hover:border-coal"
                  }`}
                >
                  {id === "all" ? "All tests" : TESTS.find((t) => t.id === id)!.short}
                </button>
              ))}
            </div>
            <label className="mt-8 flex items-baseline justify-between text-[15px] font-medium" htmlFor="budget">
              Unit budget <span className="num text-[15px]">{budget}</span>
            </label>
            <input
              id="budget"
              type="range"
              min={MIN}
              max={MAX}
              step={5}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="mt-3 w-full"
              style={{ "--fill": `${((budget - MIN) / (MAX - MIN)) * 100}%` } as CSSProperties}
            />
            <p className="mt-2 text-[13px] text-stone">Fewer units rank higher on the challenge leaderboard.</p>

            <div className="mt-9 border-t border-sand pt-6">
              <p className="text-[14px] font-medium text-stone">{r.label} in short</p>
              <dl className="mt-4 grid grid-cols-3 gap-4">
                {[
                  ["Flagged lines", r.flagged],
                  ["Unexplained entries", r.entries],
                  ["Open cases", r.cases],
                ].map(([label, value]) => (
                  <div key={label as string}>
                    <dt className="text-[13px] text-stone">{label}</dt>
                    <dd className="mt-1 font-serif text-[28px] tracking-[-0.02em]">{n(value as number)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 text-[12px] text-stone">Practice ledger (Anron Manufacturing, FY2025, fictional).</p>
            </div>
          </div>

          <div className="px-7 py-8 sm:px-10" aria-live="polite">
            <p className="text-[14px] font-medium text-stone">Units to settle every open case · {r.label}</p>
            <p className="mt-3 flex items-baseline gap-3">
              <span className="font-serif text-[64px] leading-none tracking-[-0.03em]">{n(r.planUnits)}</span>
              <span className="text-[18px] text-stone">units</span>
            </p>
            <p className="mt-3 text-[14px] text-stone">
              instead of {n(r.entries)} for the entry behind every unexplained flag
            </p>

            <div className="mt-7 grid grid-cols-2 gap-8 border-t border-sand pt-6">
              <div>
                <p className="font-serif text-[18px] font-medium">Request everything</p>
                <Row label="Units" value={n(r.entries)} bar={<Bar value={r.entries} of={maxUnits} tone="plain" />} />
                <Row
                  label={`Settled with ${budget}`}
                  value={`≈ ${n(r.naiveSettled)}`}
                  unit={`of ${r.cases}`}
                  bar={<Bar value={r.naiveSettled} of={r.cases} tone="plain" />}
                />
                <Row
                  label="Units per case"
                  value={perCase(r.entries)}
                  bar={<Bar value={r.entries} of={maxUnits} tone="plain" />}
                />
              </div>
              <div>
                <p className="font-serif text-[18px] font-medium text-accent">With Audit Clue</p>
                <Row label="Units" value={n(r.planUnits)} bar={<Bar value={r.planUnits} of={maxUnits} tone="plan" />} />
                <Row
                  label={`Settled with ${budget}`}
                  value={n(r.planSettled)}
                  unit={`of ${r.cases}`}
                  bar={<Bar value={r.planSettled} of={r.cases} tone="plan" />}
                />
                <Row
                  label="Units per case"
                  value={perCase(r.planUnits)}
                  bar={<Bar value={r.planUnits} of={maxUnits} tone="plan" />}
                />
              </div>
            </div>

            <div className="mt-7 flex flex-wrap items-end justify-between gap-6 border-t border-sand pt-6">
              <div>
                <p className="text-[14px] text-stone">Units saved</p>
                <p className="mt-1 font-serif text-[40px] leading-none tracking-[-0.02em]">
                  {n(Math.max(0, r.entries - r.planUnits))}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[14px] text-stone">More cases settled with {budget}</p>
                <p className="mt-1 font-serif text-[40px] leading-none tracking-[-0.02em] text-accent">
                  + {n(Math.max(0, r.planSettled - r.naiveSettled))}
                </p>
              </div>
            </div>

            <details className="group mt-7 text-[14px] text-stone">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 text-coal">
                <Chevron className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
                The assumptions behind the numbers
              </summary>
              <ul className="mt-3 space-y-1.5 pl-5 leading-relaxed">
                <li>One unit per ledger entry in every request; asking for an entry again costs again.</li>
                <li>Request everything: the entry behind every flag the company’s records do not explain.</li>
                <li>
                  With Audit Clue: the requests it suggests, taken in order of new cases settled per unit until every
                  case is settled or the budget runs out. A request that settles nothing new is not bought.
                </li>
                <li>A case is a person with unexplained flags; it is settled once a request covers it.</li>
                <li>Without a plan, entries are assumed to spread evenly over the open cases.</li>
              </ul>
            </details>
          </div>
        </div>
      </div>
    </section>
  );
}
