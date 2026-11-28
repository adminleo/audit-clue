import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Mark } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";
import { ALL, type TestFigure, TESTS } from "./figures.ts";
import { Arrow, Heading, n, PILL_COAL, PILL_LINE, useOnScreen, useReducedMotion, WRAP } from "./ui.tsx";

const LINKS = [
  ["Case file", "#case-file"],
  ["Red flags", "#red-flags"],
  ["Units", "#units"],
  ["Rules", "#rules"],
] as const;

export function Nav() {
  return (
    <>
      <header className={`${WRAP} relative z-20 flex h-[88px] items-center justify-between`}>
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2.5 text-coal">
            <Mark className="h-7 w-7" />
            <span className="font-serif text-[23px] font-medium tracking-[-0.02em]">Audit Clue</span>
          </Link>
          <PreviewRevision offerCase />
        </div>
        <Link
          to="/login"
          className="rounded-full border border-sand-2 bg-white px-5 py-2.5 text-[15px] font-medium hover:border-coal"
        >
          Log in
        </Link>
      </header>
      <nav
        aria-label="Sections"
        className="fixed left-1/2 top-5 z-30 hidden -translate-x-1/2 items-center gap-1 rounded-full border border-sand-2 bg-white/90 p-1.5 pl-5 shadow-[0_10px_30px_-12px_rgb(31_29_27/0.25)] backdrop-blur-md md:flex"
      >
        {LINKS.map(([label, href]) => (
          <a key={href} href={href} className="rounded-full px-3 py-2 text-[15px] text-stone hover:text-coal">
            {label}
          </a>
        ))}
        <Link
          to="/login"
          className="ml-2 inline-flex items-center gap-2 rounded-full bg-coal px-4 py-2 text-[15px] font-medium text-paper hover:bg-coal-2"
        >
          Open the workbench <Arrow className="h-3.5 w-3.5" />
        </Link>
      </nav>
    </>
  );
}

/** One test's result, laid out like a record in a feed: what it is, what it read, what it left open. */
function FindingCard({ t, top }: { t: TestFigure; top: boolean }) {
  const open = t.flagged - t.explained;
  return (
    <article
      className={`rounded-[18px] bg-white px-6 py-[18px] ${top ? "border-2 border-coal" : "border border-sand-2"}`}
      aria-hidden={!top}
    >
      <p className="flex items-center gap-2 text-[13px] text-stone">
        <span className="rounded-full border border-sand-2 px-2.5 py-0.5 text-coal">{t.family}</span>
        <span aria-hidden>·</span>
        {t.basis}
      </p>
      <p className="mt-3 text-[13px] text-stone">Practice ledger · {t.unit}</p>
      <h3 className="mt-0.5 font-serif text-[19px] font-medium leading-snug tracking-[-0.01em]">{t.title}</h3>
      <p className="mt-3 flex flex-wrap gap-1.5 text-[12px]">
        <span className="rounded-full bg-accent-soft px-2.5 py-1 text-accent">{n(t.explained)} explained</span>
        <span className="rounded-full bg-accent-soft px-2.5 py-1 text-accent">“{t.because}”</span>
      </p>
      <p className="mt-3 flex flex-wrap gap-x-4 text-[13px] text-stone">
        <span>
          Flagged <b className="font-semibold text-coal">{n(t.flagged)}</b> of {n(t.population)}
        </span>
        <span>
          Left open <b className="font-semibold text-coal">{n(open)}</b>
        </span>
      </p>
    </article>
  );
}

const SLOT_X = 30;
const SLOT_Y = 226;
const VISIBLE = 4;

function FindingStack() {
  const reduce = useReducedMotion();
  const [ref, onScreen] = useOnScreen<HTMLDivElement>();
  const [held, setHeld] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reduce || !onScreen || held) return;
    const id = setInterval(() => setTick((t) => t + 1), 4200);
    return () => clearInterval(id);
  }, [reduce, onScreen, held]);

  return (
    <div
      ref={ref}
      className="relative h-[700px] [mask-image:linear-gradient(to_bottom,black_76%,transparent)]"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      role="img"
      aria-label={`Results of Audit Clue's tests on the Practice ledger: ${TESTS.map((t) => `${t.short}, ${n(t.flagged)} flagged, ${n(t.flagged - t.explained)} left open`).join("; ")}.`}
    >
      {TESTS.map((t, i) => {
        const slot = (i + tick) % TESTS.length;
        const out = slot >= VISIBLE;
        return (
          <div
            key={t.id}
            data-slot={out ? "out" : slot}
            className="stack-card absolute left-0 top-0 w-[calc(100%-96px)]"
            style={{
              transform: out ? "translate(0, -40px) scale(0.98)" : `translate(${slot * SLOT_X}px, ${slot * SLOT_Y}px)`,
              opacity: out ? 0 : 1,
              zIndex: TESTS.length - slot,
              filter: slot === 0 ? "drop-shadow(0 18px 30px rgb(31 29 27 / 0.12))" : "none",
            }}
          >
            <FindingCard t={t} top={slot === 0} />
          </div>
        );
      })}
    </div>
  );
}

export function Hero() {
  return (
    <section className={`${WRAP} grid items-center gap-12 pb-16 pt-10 lg:grid-cols-[1.02fr_1fr] lg:pt-16`}>
      <div>
        <Heading as="h1" className="text-[46px] leading-[1.03] sm:text-[60px] lg:text-[58px] xl:text-[60px]">
          <span className="lg:block">Find who cooked</span> <span className="lg:block">the books.</span>{" "}
          <span className="relative inline-block text-accent">
            Prove
            <svg
              viewBox="0 0 120 12"
              preserveAspectRatio="none"
              className="ink-underline absolute -bottom-2 left-0 h-[0.2em] w-full"
              aria-hidden
            >
              <path
                d="M2 8 C 30 3, 70 3, 118 7"
                pathLength={1}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </span>{" "}
          it in <span className="lg:block">two clicks.</span>
        </Heading>
        <p className="mt-8 max-w-[34rem] text-[18px] leading-[1.6] text-stone">
          A year of books raises thousands of red flags: the Practice ledger alone raises{" "}
          <a href="#red-flags" className="text-accent underline decoration-accent/40 hover:decoration-accent">
            {n(ALL.flagged)}
          </a>
          . Audit Clue reads every line and the company’s own records, clears what the company allowed, and ties what is
          left to the entry and the page that prove it.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-3">
          <Link to="/login" className={PILL_COAL}>
            Open the workbench <Arrow />
          </Link>
          <Link to="/signup" className={PILL_LINE}>
            Request access
          </Link>
        </div>
        <p className="mt-5 text-[14px] text-stone">Dry run by default · a person releases every accusation</p>
      </div>
      <div className="relative hidden lg:block">
        <div
          className="pointer-events-none absolute -inset-x-20 -inset-y-10 bg-[radial-gradient(closest-side,rgb(31_29_27/0.055),transparent)]"
          aria-hidden
        />
        <FindingStack />
      </div>
      <div className="lg:hidden">
        <FindingCard t={TESTS[0]!} top />
      </div>
    </section>
  );
}

export function BuiltOn() {
  return (
    <section className={`${WRAP} pb-14`}>
      <p className="text-[14px] text-stone">Built on</p>
      <ul className="mt-5 flex flex-wrap items-center gap-x-12 gap-y-3 text-[20px] font-semibold tracking-[-0.01em] text-stone">
        <li>ClickHouse</li>
        <li>Gemini</li>
        <li>Vonage</li>
        <li>Aikido</li>
      </ul>
      <hr className="mt-14 border-sand-2" />
    </section>
  );
}
