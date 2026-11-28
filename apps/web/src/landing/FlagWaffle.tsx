import { type ReactNode, useState } from "react";
import { ALL, type TestId, TESTS } from "./figures.ts";
import { type Scope, settle } from "./plan.ts";
import { Heading, n, pct, WRAP } from "./ui.tsx";

type Tab = Scope;

/** The headline for each tab: [before the figure, the figure, after it]. Figures are computed, words are fixed. */
const HEADLINE: Record<Tab, (p: number) => [string, string, string]> = {
  all: (p) => ["", `${p} %`, " of the red flags are routine."],
  self_approval: (p) => ["", `${p} %`, " of self-approvals had a written delegation."],
  over_limit: (p) => ["", `${p} %`, " of approvals over the limit were covered upstream."],
  no_shipment: (p) => ["", `${p} %`, " of sales with no shipment were services."],
  expense_near_limit: (p) => ["", `${p} %`, " of claims just under the limit fit the claimant’s usual pattern."],
  duplicate_invoice: (p) => ["", `${p} %`, " of double bills were paid once or recur by contract."],
  payee_not_in_master: (p) => ["Only ", `${p} %`, " of payments to unlisted payees have a routine reason."],
  pay_spike: () => ["", "None", " of the pay spikes has a routine reason."],
};

const ORDER: TestId[] = [
  "self_approval",
  "over_limit",
  "no_shipment",
  "expense_near_limit",
  "duplicate_invoice",
  "payee_not_in_master",
  "pay_spike",
];

function figuresOf(tab: Tab) {
  const t = TESTS.find((x) => x.id === tab);
  const flagged = t ? t.flagged : ALL.flagged;
  const explained = t ? t.explained : ALL.explained;
  return { label: t ? t.short : "All eight tests", flagged, explained, requested: settle(tab).spent };
}

function Swatch({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className={`h-3 w-3 rounded-[3px] ${className}`} aria-hidden />
      {children}
    </span>
  );
}

export function FlagWaffle() {
  const [tab, setTab] = useState<Tab>("all");
  const f = figuresOf(tab);
  const p = pct(f.explained, f.flagged);
  const light = Math.round((f.explained / f.flagged) * 100);
  const dark = 100 - light;
  const [before, figure, after] = HEADLINE[tab](p);

  return (
    <section id="red-flags" className={`${WRAP} scroll-mt-24 py-20 sm:py-28 lg:py-36`}>
      <div className="grid items-start gap-14 lg:grid-cols-[1fr_1.05fr]">
        <div className="lg:sticky lg:top-28">
          <Heading className="text-[44px] leading-[1.04] sm:text-[58px]">
            {before}
            <span className="text-accent">{figure}</span>
            {after}
          </Heading>
          <p className="mt-7 max-w-[32rem] text-[17px] leading-relaxed text-stone">
            Most exceptions have an innocent reason in the company’s own records: a delegation, a contract, a credit
            note. Audit Clue clears those with the record that allows them,{" "}
            <b className="font-semibold text-coal">so you only pay to look at the rest.</b>
          </p>
          <p className="mt-6 text-[14px] text-stone">
            {f.label} · {n(f.flagged)} flagged lines · {n(f.explained)} explained · {n(f.requested)} entries worth
            requesting
          </p>
        </div>

        <div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Test">
            {(["all", ...ORDER] as Tab[]).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={tab === id}
                onClick={() => setTab(id)}
                className={`rounded-full border px-4 py-2 text-[14px] transition-colors ${
                  tab === id ? "border-coal bg-coal text-paper" : "border-sand-2 bg-white text-coal hover:border-coal"
                }`}
              >
                {id === "all" ? "All tests" : TESTS.find((t) => t.id === id)!.short}
              </button>
            ))}
          </div>
          <div
            className="mt-7 grid max-w-[460px] grid-cols-10 gap-[5px]"
            role="img"
            aria-label={`${f.label}: of ${n(f.flagged)} flagged lines, ${n(f.explained)} are explained by the company's records and ${n(f.flagged - f.explained)} are not; ${n(f.requested)} entries are worth requesting.`}
          >
            {Array.from({ length: 100 }, (_, i) => {
              const requested = dark > 0 && i === dark - 1;
              return (
                <span
                  key={i}
                  className={`waffle-cell aspect-square rounded-[4px] ${
                    requested
                      ? "bg-accent ring-2 ring-accent ring-offset-2 ring-offset-paper"
                      : i < dark
                        ? "bg-coal"
                        : "bg-sand"
                  }`}
                  style={{ transitionDelay: `${i * 4}ms` }}
                />
              );
            })}
          </div>
          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-stone">
            <Swatch className="bg-coal">Not explained</Swatch>
            <Swatch className="bg-sand">Explained by the company’s records</Swatch>
            <Swatch className="bg-accent">
              <span className="text-accent">Requested · {n(f.requested)} entries</span>
            </Swatch>
          </div>
          <p className="mt-3 text-[13px] text-stone">Each square is one percent of the flagged lines.</p>
        </div>
      </div>

      <p className="mt-16 text-[13px] text-stone">
        Lines flagged by Audit Clue’s eight tests on the Practice ledger (Anron Manufacturing, FY2025, fictional).
        Requested entries: the fewest of Audit Clue’s suggested requests that settle every open case.
      </p>
    </section>
  );
}
