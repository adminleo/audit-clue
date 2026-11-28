import { Link } from "react-router";
import { Brand } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";

function CasePreview() {
  const hops = [
    { k: "Person", v: "Zara K. Pemwood", s: "Department manager · p-00031" },
    { k: "owns 100 %", v: "Dorway Bearings LLC", s: "Registry REG-22900884", tag: "registry extract" },
    { k: "was paid", v: "GJ-2025-0009640", s: "5 days after invoice · terms 30", tag: "ledger" },
    { k: "keyed by", v: "Tariq S. Cromton", s: "AP specialist · doing the job", tag: "cleared", cleared: true },
  ];
  return (
    <div className="relative">
      <div
        className="absolute -inset-x-6 -inset-y-6 rounded-[28px] bg-gradient-to-b from-white to-transparent"
        aria-hidden
      />
      <div className="relative overflow-hidden rounded-2xl border border-line-2 bg-panel shadow-[0_1px_0_rgba(0,0,0,0.04),0_24px_48px_-24px_rgba(14,15,17,0.18)]">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <span className="text-[13px] font-medium">Case · supplier owned by an employee</span>
          <span className="rounded-md bg-supports-soft px-2 py-0.5 text-[11px] font-medium text-supports">
            proven · 2 documents
          </span>
        </div>
        <ol className="px-5 py-4">
          {hops.map((h, i) => (
            <li key={h.v} className="relative flex gap-4 pb-5 last:pb-0">
              {i < hops.length - 1 && <span className="absolute left-[7px] top-5 h-full w-px bg-line-2" aria-hidden />}
              <span
                className={`relative mt-1.5 h-[15px] w-[15px] shrink-0 rounded-full border-2 ${i === 0 ? "border-accent bg-accent" : h.cleared ? "border-line-2 bg-panel" : "border-ink bg-panel"}`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-muted">{h.k}</p>
                <p
                  className={`text-[15px] font-medium ${h.cleared ? "text-muted" : ""} ${h.v.startsWith("GJ") ? "num" : ""}`}
                >
                  {h.v}
                </p>
                <p className="text-[12px] text-faint">{h.s}</p>
              </div>
              {h.tag && (
                <span
                  className={`mt-1 h-fit rounded-md border px-1.5 py-0.5 text-[11px] ${h.cleared ? "border-line text-muted" : "border-line-2 text-ink-2"}`}
                >
                  {h.tag}
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="border-t border-line bg-bg/60 px-5 py-3.5">
          <p className="text-[12px] text-muted">Quote, registry extract</p>
          <p className="mt-0.5 text-[13px]">
            “Members: <mark className="rounded bg-accent-soft px-1 text-accent">Zara K. Pemwood, 100 percent</mark>,
            since May 19, 2006”
          </p>
        </div>
      </div>
    </div>
  );
}

const trail = [
  ["Ledger", "Every journal line, free. Who keyed, who approved, who is named in the memo."],
  ["Company records", "Authority limits, delegations, declared interests. Routine work is expected work."],
  ["Documents", "Paid per entry, so each request carries a reason. Read once, kept as facts with their source."],
  ["Release", "A person reviews every citation and confirms with a code on their phone."],
];

export function Landing() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-10 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div>
            <Brand />
            <PreviewRevision offerCase />
          </div>
          <nav className="flex items-center gap-6 text-[14px]">
            <a href="#trail" className="text-muted hover:text-ink">
              How it works
            </a>
            <a href="#graph" className="text-muted hover:text-ink">
              Evidence graph
            </a>
            <Link to="/signup" className="text-muted hover:text-ink">
              Request access
            </Link>
            <Link to="/login" className="rounded-lg bg-ink px-3.5 py-1.5 font-medium text-white hover:bg-ink-2">
              Log in
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid max-w-6xl items-center gap-14 px-6 pb-24 pt-20 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <h1 className="text-[44px] font-semibold leading-[1.05] tracking-[-0.035em] sm:text-[56px]">
              Find who cooked the books. Prove it in two clicks.
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-[1.6] text-muted">
              Audit Clue reads the ledger and the company’s own records, ranks the people whose activity stands out from
              colleagues in the same role, and ties every conclusion to the entry and the document behind it.
            </p>
            <div className="mt-9 flex items-center gap-5">
              <Link
                to="/login"
                className="rounded-lg bg-ink px-5 py-2.5 text-[15px] font-medium text-white hover:bg-ink-2"
              >
                Open the workbench
              </Link>
              <Link to="/admin" className="text-[15px] font-medium text-ink-2 hover:text-ink">
                Explore the data
              </Link>
              <a href="#trail" className="text-[15px] font-medium text-ink-2 hover:text-ink">
                See how it works →
              </a>
            </div>
          </div>
          <CasePreview />
        </section>

        <section id="trail" className="border-t border-line bg-panel">
          <div className="mx-auto max-w-6xl px-6 py-20">
            <h2 className="max-w-2xl text-[30px] font-semibold leading-tight tracking-[-0.025em]">
              From a ledger line to a named person, without losing the thread.
            </h2>
            <div className="mt-12 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
              {trail.map(([title, text]) => (
                <div key={title} className="bg-panel p-6">
                  <h3 className="text-[15px] font-semibold">{title}</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-muted">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="graph" className="border-t border-line">
          <div className="mx-auto grid max-w-6xl gap-12 px-6 py-20 lg:grid-cols-2">
            <div>
              <h2 className="text-[30px] font-semibold leading-tight tracking-[-0.025em]">Read once. Ask the graph.</h2>
              <p className="mt-4 text-[16px] leading-[1.65] text-muted">
                Every fact becomes a link with its source: who owns a supplier, who accepted the goods, which account
                got paid. A bank account shared by a supplier and an employee shows up by itself. Nobody reads the same
                document twice.
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line">
              {[
                ["Routine fades", "The clerk who keyed 7,000 invoices is not a suspect for keying them."],
                ["Declared is cleared", "An interest on the register turns a look-alike into a non-case."],
                ["Every unit has a reason", "Each paid request states what it should settle before it is sent."],
                ["Every claim has a source", "Entry, document field and quote, one click away."],
              ].map(([t, d]) => (
                <div key={t} className="bg-panel p-5">
                  <dt className="text-[14px] font-semibold">{t}</dt>
                  <dd className="mt-1.5 text-[13px] leading-relaxed text-muted">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-2 px-6 py-6 text-[13px] text-muted">
          <span>Big Berlin Hack 2026 · Cortea track · ClickHouse · Gemini · Vonage · Aikido</span>
          <span>Every company and person in the challenge data is fictional.</span>
        </div>
      </footer>
    </div>
  );
}
