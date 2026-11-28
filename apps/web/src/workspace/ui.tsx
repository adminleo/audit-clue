/** The workspace's small visual vocabulary: status dot, step rail, chips, section titles, buttons. */
import type { ReactNode } from "react";
import type { CaseStatus, StepState } from "./model.ts";

export const primaryBtn =
  "inline-flex min-h-11 items-center rounded-lg bg-ink px-4 text-[14px] font-semibold text-white transition hover:bg-ink-2 disabled:cursor-not-allowed disabled:bg-line disabled:text-muted";
export const dangerBtn =
  "inline-flex min-h-11 items-center rounded-lg bg-final px-4 text-[14px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-line disabled:text-muted";
export const quietBtn =
  "inline-flex min-h-9 items-center rounded-md border border-line-2 bg-panel px-3 text-[13px] text-ink-2 transition hover:border-ink/40";
export const linkBtn = "text-left text-accent hover:underline underline-offset-2";

export function StatusDot({ status }: { status: CaseStatus }) {
  if (status === "cleared") return <span className="w-2.5 text-[12px] leading-none text-muted">✓</span>;
  const tone: Record<Exclude<CaseStatus, "cleared">, string> = {
    open: "border-[1.5px] border-muted",
    suspect: "bg-amber-700",
    proven: "bg-ink",
    ready: "bg-ink ring-[3px] ring-accent/25",
    sent: "bg-accent",
  };
  return <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${tone[status]}`} />;
}

/** The mini track in the people list: one dot per step. */
export function MiniTrack({ states }: { states: StepState[] }) {
  return (
    <span aria-hidden className="flex gap-1">
      {states.map((s, i) => (
        <span
          key={i}
          className={`h-1.5 w-1.5 rounded-full ${s === "done" ? "bg-ink" : s === "current" ? "bg-ink/40 ring-2 ring-ink/15" : "bg-line-2"}`}
        />
      ))}
    </span>
  );
}

/** The case's step rail: where the person stands and what comes next. */
export function StepRail({ steps }: { steps: { key: string; label: string; state: StepState; note: string }[] }) {
  return (
    <ol className="m-0 flex list-none flex-wrap items-stretch gap-0 p-0" aria-label="Case progress">
      {steps.map((s, i) => (
        <li key={s.key} className="flex min-w-[150px] flex-1 items-stretch">
          <div
            aria-current={s.state === "current" ? "step" : undefined}
            className={`flex-1 border-t-2 pt-2.5 pr-4 transition-colors duration-700 ${s.state === "done" ? "border-ink" : s.state === "current" ? "border-accent" : "border-line"}`}
          >
            <p className={`text-[13px] font-semibold ${s.state === "todo" ? "text-muted" : "text-ink"}`}>
              <span className="num mr-1.5 text-[12px] font-normal text-muted">{i + 1}</span>
              {s.label}
              {s.state === "done" && <span className="ml-1.5 font-normal text-muted">✓</span>}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">{s.note || " "}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h2 className="m-0 text-[12px] font-semibold tracking-[0.06em] text-muted uppercase">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A clickable source reference (entry, document, records file). */
export function Chip({ onClick, children, title }: { onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="num mx-0.5 inline-flex items-center rounded-full border border-accent/25 bg-accent-soft px-2 py-px align-[1px] text-[12px] text-accent hover:border-accent/60"
    >
      {children}
    </button>
  );
}

export function GeminiTag() {
  return <span className="rounded bg-accent-soft px-1.5 py-px text-[11px] font-medium text-accent">Gemini</span>;
}

export function Stance({ stance }: { stance: "supports" | "refutes" | "neutral" }) {
  const t = { supports: ["+", "text-supports"], refutes: ["−", "text-refutes"], neutral: ["·", "text-muted"] }[stance];
  return <span className={`w-3 shrink-0 font-bold ${t[1]}`}>{t[0]}</span>;
}
