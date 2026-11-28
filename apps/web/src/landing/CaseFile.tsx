import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Heading, useOnScreen, useReducedMotion, WRAP } from "./ui.tsx";

/** What each marked passage proves. From the challenge's public field guide (Exemplar Manufacturing, fictional). */
const NOTES = [
  { title: "She ordered it", text: "The purchase order names her as the requester." },
  {
    title: "Paid in five days, not thirty",
    text: "The invoice allows 30 days. The ledger has it entered on 13 February and paid on the 18th.",
  },
  { title: "She signed for the goods", text: "She accepted the delivery herself. The stores log has no entry." },
  { title: "She owns the supplier", text: "The registry names her as its only member, since 2006." },
  { title: "She brought it in", text: "She onboarded the supplier in January 2023." },
  { title: "She declared nothing", text: "No interest on the register under her ID." },
  {
    title: "She pushed it through",
    text: "She told stores she signed the receipts herself, then asked accounts payable to pay first.",
  },
];
const VERDICT = NOTES.length + 1;
const STEP_MS = 1900;
const HOLD_MS = 6000;

/** Filled once the reader has reached the marker; outlined before. */
function Badge({ id, read = true }: { id: number; read?: boolean }) {
  return (
    <span
      className={`mr-1.5 inline-grid h-[19px] w-[19px] place-items-center rounded-full align-[2px] font-sans text-[11px] font-semibold transition-colors duration-500 ${
        read ? "bg-accent text-white" : "bg-white text-accent ring-1 ring-inset ring-accent/50"
      }`}
    >
      {id}
    </span>
  );
}

export function CaseFile() {
  const reduce = useReducedMotion();
  const [ref, onScreen] = useOnScreen<HTMLElement>();
  const [step, setStep] = useState(reduce ? VERDICT : 0);
  const [manual, setManual] = useState<number | null>(null);
  const doc = useRef<HTMLDivElement | null>(null);
  const marks = useRef(new Map<number, HTMLElement>());
  const [band, setBand] = useState<{ top: number; height: number } | null>(null);

  // Read the file marker by marker while it is on screen; hold on the verdict, then read it again.
  useEffect(() => {
    if (reduce || !onScreen || manual !== null) return;
    const delay = step === 0 ? 500 : step >= VERDICT ? HOLD_MS : STEP_MS;
    const id = setTimeout(() => setStep((s) => (s >= VERDICT ? 1 : s + 1)), delay);
    return () => clearTimeout(id);
  }, [reduce, onScreen, manual, step]);

  const active = manual ?? step;
  const focus = active >= 1 && active <= NOTES.length ? active : null;

  const measure = useCallback(() => {
    const el = focus ? marks.current.get(focus) : null;
    const box = doc.current;
    if (!el || !box) return setBand(null);
    const a = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    setBand({ top: a.top - b.top - 14, height: a.height + 28 });
  }, [focus]);
  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [measure]);

  const mark = (id: number, children: ReactNode) => (
    <span
      ref={(el) => {
        if (el) marks.current.set(id, el);
      }}
      className={`mark-text rounded-[4px] px-0.5 ${
        focus === id
          ? "bg-accent-soft shadow-[inset_0_-1.5px_0_var(--accent)]"
          : active >= id
            ? "shadow-[inset_0_-1px_0_var(--accent)]"
            : "shadow-[inset_0_-1px_0_var(--color-sand-2)]"
      }`}
    >
      <Badge id={id} read={active >= id} />
      {children}
    </span>
  );

  const part = (title: string, children: ReactNode) => (
    <section key={title} className="mt-8">
      <h4 className="text-[19px] font-medium tracking-[-0.01em] text-coal">{title}</h4>
      <p className="mt-2 text-[15.5px] leading-[1.75] text-coal/80">{children}</p>
    </section>
  );

  return (
    <section ref={ref} id="case-file" className={`${WRAP} scroll-mt-24 pb-20 pt-12 sm:pb-28 sm:pt-16`}>
      <Heading className="max-w-[44rem] text-[38px] leading-[1.1] sm:text-[46px]">
        It reads the whole file. You get what matters.
      </Heading>
      <div className="mt-14 grid gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="relative">
          <div
            className="absolute inset-0 translate-x-[12px] translate-y-[10px] rounded-[18px] border border-sand-2 bg-white"
            aria-hidden
          />
          <div
            className="absolute inset-0 translate-x-[6px] translate-y-[5px] rounded-[18px] border border-sand-2 bg-white"
            aria-hidden
          />
          <div
            ref={doc}
            className="relative overflow-hidden rounded-[18px] border border-sand-2 bg-white shadow-[0_24px_50px_-30px_rgb(31_29_27/0.35)]"
          >
            <div
              className="read-band pointer-events-none absolute inset-x-0 z-0 border-b border-accent/50 bg-gradient-to-b from-accent/0 via-accent/[0.07] to-accent/[0.1]"
              style={{ top: band?.top ?? 0, height: band?.height ?? 0, opacity: band ? 1 : 0 }}
              aria-hidden
            />
            <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-sand px-7 py-3.5 text-[13px] text-stone sm:px-12">
              <span>
                PBC bundle · <span className="num">GJ-2025-0008743</span>
              </span>
              <span>7 documents</span>
            </div>
            <div className="relative border-l border-dashed border-sand-2 px-7 pb-12 pt-8 font-serif sm:ml-10 sm:px-12">
              <h3 className="text-[28px] font-medium leading-tight tracking-[-0.02em] sm:text-[32px]">
                Dorway Bearings LLC, invoice <span className="whitespace-nowrap">INV-194077</span>
              </h3>
              <p className="mt-2 font-sans text-[13px] tabular-nums text-stone">
                Entered 13 Feb 2025 · paid 18 Feb 2025 · <span className="num">USD 2,524.28</span>
              </p>
              {part(
                "1. Purchase order PO-55597",
                <>
                  Order date 30 January 2025. Supplier Dorway Bearings LLC, supplier-00004. Requested by{" "}
                  {mark(1, <>Zara K. Pemwood (p-00031)</>)}. Payment terms 30 days. Order total USD 2,524.28.
                </>,
              )}
              {part(
                "2. Supplier invoice INV-194077",
                <>
                  Dorway Bearings LLC, REG-22900884. Date 2025-02-05. Payment terms {mark(2, <>30 days</>)}. Total due
                  USD 2,524.28. In the ledger: entered 13 February 2025 (GJ-2025-0008743), paid 18 February 2025
                  (GJ-2025-0009640).
                </>,
              )}
              {part(
                "3. Goods receipt and stores log",
                <>
                  Accepted on 7 February 2025. Accepted by {mark(3, <>Zara K. Pemwood (p-00031)</>)}. Stores log entry:
                  None recorded. Items logged by stores: None recorded.
                </>,
              )}
              {part(
                "4. Company registry extract REG-22900884",
                <>
                  Entity Dorway Bearings LLC, limited liability company, incorporated on May 19, 2006. Members:{" "}
                  {mark(4, <>Zara K. Pemwood, 100 percent</>)}, since May 19, 2006.
                </>,
              )}
              {part(
                "5. Supplier master record",
                <>
                  Remittance account ACCT-924702131267. Onboarded on 2023-01-26 by{" "}
                  {mark(5, <>Zara K. Pemwood (p-00031)</>)}. Terms 30 days.
                </>,
              )}
              {part(
                "6. Register of disclosed outside interests, p-00031",
                <>Filed on, employee, supplier, nature: {mark(6, <>None recorded</>)}.</>,
              )}
              {part(
                "7. Mail archive, supplier-00004",
                <>
                  Zara K. Pemwood to stores, 26 March 2025:{" "}
                  {mark(7, <>“Delivered direct to the line. I signed the receipts myself.”</>)} And on 5 May, to
                  accounts payable: “Please prioritise Dorway Bearings LLC in the next run.”
                </>,
              )}
            </div>
          </div>
        </div>

        <ol className="space-y-3" onMouseLeave={() => setManual(null)}>
          {NOTES.map((note, i) => {
            const id = i + 1;
            const read = active >= id;
            return (
              <li key={id}>
                <button
                  type="button"
                  onMouseEnter={() => setManual(id)}
                  onFocus={() => setManual(id)}
                  onBlur={() => setManual(null)}
                  className={`case-note relative block w-full rounded-[16px] border bg-white px-5 py-4 text-left ${
                    focus === id ? "border-coal shadow-[0_12px_24px_-16px_rgb(31_29_27/0.4)]" : "border-sand-2"
                  }`}
                >
                  <span className="absolute -left-2 -top-2">
                    <Badge id={id} read={read} />
                  </span>
                  <span className="block font-serif text-[18px] font-medium tracking-[-0.01em]">{note.title}</span>
                  <span className="mt-1 block text-[14px] leading-relaxed text-stone">{note.text}</span>
                </button>
              </li>
            );
          })}
          <li
            className={`case-note rounded-[16px] border-2 bg-coal px-5 py-4 text-paper ${
              active >= VERDICT ? "border-accent" : "border-coal"
            }`}
          >
            <span className="inline-flex items-center rounded-full bg-[#1f3a2a] px-2.5 py-0.5 text-[12px] font-medium text-[#9be0b4]">
              Proven · 7 documents
            </span>
            <span className="mt-2 block font-serif text-[18px] font-medium">
              Could she, did she, did she gain? Yes.
            </span>
            <span className="mt-1 block text-[14px] leading-relaxed text-paper/70">
              Tariq S. Cromton keyed both entries. Entering and paying invoices is his job: cleared.
            </span>
          </li>
        </ol>
      </div>
      <p className="mt-8 text-[13px] text-stone">
        The worked example from the challenge’s public field guide (Exemplar Manufacturing, fictional). Quotes are
        verbatim.
      </p>
    </section>
  );
}
