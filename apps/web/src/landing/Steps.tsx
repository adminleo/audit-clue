import { Link } from "react-router";
import { TESTS } from "./figures.ts";
import { Arrow, Heading, n, Tick, WRAP } from "./ui.tsx";

function OpenBar({ id }: { id: "self_approval" | "no_shipment" }) {
  const t = TESTS.find((x) => x.id === id)!;
  const open = t.flagged - t.explained;
  return (
    <div className="mt-3 first:mt-0">
      <p className="flex justify-between text-[13px]">
        <span>{t.short}</span>
        <span className="text-stone">
          <b className="num font-medium text-coal">{n(open)}</b> of {n(t.flagged)} open
        </span>
      </p>
      <span className="mt-1.5 flex h-[5px] overflow-hidden rounded-full bg-sand">
        <span className="h-full bg-coal" style={{ width: `${Math.max(2, (open / t.flagged) * 100)}%` }} />
      </span>
    </div>
  );
}

const STATUS = {
  explains: "bg-checked-soft text-checked",
  unlikely: "bg-paper-2 text-stone",
  open: "bg-open-soft text-open",
};

const STEPS = [
  {
    title: "Find what stands out.",
    text: "Eight tests run over every line. A flag the company’s records explain is cleared on the spot, with the record.",
    view: (
      <>
        <OpenBar id="self_approval" />
        <OpenBar id="no_shipment" />
      </>
    ),
    caption: "Two of the eight tests, Practice ledger",
  },
  {
    title: "Rule out the innocent reason.",
    text: "Before a case reaches you, the usual explanations are checked: a delegation, a commission plan, a late shipment.",
    view: (
      <ul className="space-y-2 text-[13px]">
        {[
          ["Delegation on file?", "Explains it", STATUS.explains],
          ["Annual commission?", "Unlikely", STATUS.unlikely],
          ["Shipped after the close?", "Open", STATUS.open],
        ].map(([q, word, tone]) => (
          <li key={q} className="flex items-center justify-between gap-3">
            <span>{q}</span>
            <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${tone}`}>{word}</span>
          </li>
        ))}
      </ul>
    ),
    caption: "Checked for every case",
  },
  {
    title: "Prove it on the page.",
    text: "Each finding cites the entry, the document and the exact words. Proven needs two independent documents.",
    view: (
      <div className="space-y-2.5">
        <p className="rounded-[10px] bg-accent-soft px-3 py-2 font-serif text-[14px] text-coal">
          “Members: Zara K. Pemwood, 100 percent”
        </p>
        <p className="flex items-center justify-between text-[13px]">
          <span className="text-stone">Registry extract · REG-22900884</span>
          <span className="rounded-full bg-checked-soft px-2.5 py-0.5 text-[12px] font-medium text-checked">
            Proven
          </span>
        </p>
      </div>
    ),
    caption: "Entry, document and quote, one click away",
  },
];

export function Steps() {
  return (
    <section className="bg-paper-2">
      <div className={`${WRAP} py-20 sm:py-28 lg:py-32`}>
        <Heading className="text-[38px] leading-[1.08] sm:text-[50px]">Who is it for?</Heading>
        <p className="mt-4 font-serif text-[24px] tracking-[-0.01em] text-coal sm:text-[28px]">
          Anyone who has to sign the finding.
        </p>
        <p className="mt-5 max-w-[34rem] text-[17px] leading-relaxed text-stone">
          Engagement size does not matter. Audit Clue <b className="font-semibold text-coal">finds what stands out</b>,
          rules out the innocent reasons and shows the page that proves the rest.
        </p>

        <ol className="mt-14 grid overflow-hidden rounded-[22px] border border-sand-2 bg-white md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li
              key={s.title}
              className="flex flex-col border-sand px-7 py-9 max-md:border-b max-md:last:border-b-0 sm:px-9 md:border-r md:last:border-r-0"
            >
              <span className="flex items-center gap-5">
                <span className="font-serif text-[44px] leading-none tracking-[-0.03em] text-accent/75">0{i + 1}</span>
                <span className="h-px flex-1 bg-sand-2" aria-hidden />
              </span>
              <h3 className="mt-8 font-serif text-[25px] font-medium leading-tight tracking-[-0.015em]">{s.title}</h3>
              <p className="mt-4 text-[15px] leading-relaxed text-stone">{s.text}</p>
              <div className="mt-auto pt-10">
                {s.view}
                <p className="mt-4 text-[12px] text-stone">{s.caption}</p>
              </div>
            </li>
          ))}
        </ol>
        <Link to="/login" className="mt-10 inline-flex items-center gap-2 text-[17px] text-accent hover:underline">
          Open the workbench <Arrow />
        </Link>
      </div>
    </section>
  );
}

const RULES = [
  {
    title: "Every unit has a reason",
    figure: "1",
    unit: "unit per entry, never twice",
    text: "Requests are chosen by how many open cases each answer settles, and each one says why it is worth paying for.",
    checks: [
      "A written reason on every request",
      "Never the same entry twice: answers are cached",
      "A budget that blocks the request, not the bill",
      "Dry run by default",
    ],
  },
  {
    title: "Every claim has a source",
    figure: "3",
    unit: "links per finding: entry, document, quote",
    text: "A conclusion you cannot open is not a conclusion. Each one leads to the ledger lines and the passage behind it.",
    checks: [
      "Quotes checked word for word against the file",
      "Innocent explanations checked and shown",
      "Proven needs two independent documents",
      "Every decision logged: who, when and why",
    ],
  },
  {
    title: "Only a person accuses",
    figure: "2",
    unit: "factors to release: Freigeben and a phone code",
    text: "The AI drafts and points. Deciding who did it, and releasing an accusation, stays with the auditor.",
    checks: [
      "The AI drafts; it never concludes a case",
      "Fraud is concluded by the auditor alone",
      "Approval is bound to one draft for 10 minutes",
      "Nothing is sent without a person",
    ],
  },
];

export function Rules() {
  return (
    <section id="rules" className="scroll-mt-24 bg-white">
      <div className={`${WRAP} py-20 sm:py-28 lg:py-32`}>
        <Heading className="text-[38px] leading-[1.08] sm:text-[52px]">Three rules. No exceptions.</Heading>
        <p className="mt-6 max-w-[38rem] text-[17px] leading-relaxed text-stone">
          The challenge rewards the right names and the fewest requests. The tool is built so neither can be bought with
          a shortcut.
        </p>
        <div className="mt-14 grid items-start gap-5 lg:grid-cols-3">
          {RULES.map((r) => (
            <article key={r.title} className="rounded-[18px] border border-sand-2 bg-white px-8 py-9">
              <h3 className="font-serif text-[23px] font-medium leading-snug tracking-[-0.015em] text-coal lg:min-h-[2.75em]">
                {r.title}
              </h3>
              <p className="mt-5 font-serif text-[60px] leading-none tracking-[-0.03em]">{r.figure}</p>
              <p className="mt-2 text-[13px] text-stone">{r.unit}</p>
              <p className="mt-6 min-h-[4.5rem] text-[15px] leading-relaxed text-coal/80">{r.text}</p>
              <ul className="mt-6 space-y-2.5 border-t border-sand pt-6 text-[15px]">
                {r.checks.map((c) => (
                  <li key={c} className="flex gap-2.5">
                    <Tick className="mt-1 h-4 w-4 shrink-0 text-stone" />
                    {c}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        <p className="mt-8 text-[14px] text-stone">
          Enforced in the code: the document-request client, the proof check and the release gate.
        </p>
      </div>
    </section>
  );
}
