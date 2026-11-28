import { Link } from "react-router";
import { DAILY, LEDGER } from "./figures.ts";
import { Arrow, Heading, n, PILL_COAL, WRAP } from "./ui.tsx";

const CELL = 14;
const GAP = 3;
const LEFT = 64;
const TOP = 22;
const MONTHS = Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(2025, i, 1)));
const byDay = new Map(DAILY);
const MAX = Math.max(...DAILY.map(([, v]) => v));
const YEAR_END = "2025-12-31";

const mix = (a: [number, number, number], b: [number, number, number], t: number) =>
  `rgb(${a.map((x, i) => Math.round(x + (b[i]! - x) * t)).join(" ")})`;
const SAND: [number, number, number] = [230, 224, 215];
const COAL: [number, number, number] = [31, 29, 27];
const MIST: [number, number, number] = [214, 222, 250];
const INK: [number, number, number] = [37, 71, 208];

type Cell = { iso: string; day: number; v: number; after: boolean; fill: string };

function cellsOf(m: Date): Cell[] {
  const days = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0)).getUTCDate();
  return Array.from({ length: days }, (_, i) => {
    const iso = `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`;
    const v = byDay.get(iso) ?? 0;
    const after = iso > YEAR_END;
    const t = v ? 0.12 + 0.88 * Math.sqrt(v / MAX) : 0;
    const fill = !v ? "rgb(255 255 255 / 0.7)" : after ? mix(MIST, INK, t) : mix(SAND, COAL, t);
    return { iso, day: i + 1, v, after, fill };
  });
}

const tip = (c: Cell) =>
  `${c.iso}: ${c.v ? `${n(c.v)} entries` : "no postings"}${c.after ? " · after the year end" : ""}`;
const LABEL = `Entries posted per day, January 2025 to January 2026. ${n(LEDGER.afterYearEnd)} entries were posted after the year end.`;
const monthName = (d: Date) => d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });

/** Months as rows, days as columns: the wide layout. */
function YearRows() {
  const width = LEFT + 31 * (CELL + GAP);
  const height = TOP + MONTHS.length * (CELL + GAP);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="hidden h-auto w-full sm:block" role="img" aria-label={LABEL}>
      {[1, 10, 20, 31].map((d) => (
        <text
          key={d}
          x={LEFT + (d - 1) * (CELL + GAP) + CELL / 2}
          y={12}
          textAnchor="middle"
          className="fill-stone text-[10px]"
        >
          {d}
        </text>
      ))}
      {MONTHS.map((m, row) => {
        const y = TOP + row * (CELL + GAP);
        return (
          <g key={m.toISOString()}>
            <text x={0} y={y + CELL - 3} className="fill-stone text-[11px]">
              {monthName(m)}
              {row === 0 || row === 12 ? ` ${m.getUTCFullYear()}` : ""}
            </text>
            {cellsOf(m).map((c) => (
              <rect
                key={c.iso}
                x={LEFT + (c.day - 1) * (CELL + GAP)}
                y={y}
                width={CELL}
                height={CELL}
                rx={3}
                fill={c.fill}
              >
                <title>{tip(c)}</title>
              </rect>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/** Months as columns, days as rows: the same year, narrow enough for a phone. */
function YearColumns() {
  const left = 22;
  const top = 20;
  const width = left + MONTHS.length * (CELL + GAP);
  const height = top + 31 * (CELL + GAP);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full max-w-[290px] sm:hidden"
      role="img"
      aria-label={LABEL}
    >
      {[1, 10, 20, 31].map((d) => (
        <text key={d} x={0} y={top + (d - 1) * (CELL + GAP) + CELL - 3} className="fill-stone text-[10px]">
          {d}
        </text>
      ))}
      {MONTHS.map((m, col) => {
        const x = left + col * (CELL + GAP);
        return (
          <g key={m.toISOString()}>
            <text
              x={x + CELL / 2}
              y={12}
              textAnchor="middle"
              className={`text-[10px] ${col === 12 ? "fill-accent" : "fill-stone"}`}
            >
              {monthName(m)[0]}
            </text>
            {cellsOf(m).map((c) => (
              <rect
                key={c.iso}
                x={x}
                y={top + (c.day - 1) * (CELL + GAP)}
                width={CELL}
                height={CELL}
                rx={3}
                fill={c.fill}
              >
                <title>{tip(c)}</title>
              </rect>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

export function LedgerYear() {
  return (
    <section className="bg-accent-soft">
      <div className={`${WRAP} grid items-center gap-14 py-20 sm:py-28 lg:grid-cols-[1fr_1.1fr] lg:py-32`}>
        <div>
          <Heading className="text-[38px] leading-[1.08] sm:text-[50px]">The whole year, open.</Heading>
          <p className="mt-6 max-w-[34rem] text-[17px] leading-relaxed text-stone">
            Every posting from January 2025 to the close, day by day: the darker the day, the more entries. The month
            after the year end is where cut-off checks start, because revenue moved across the line shows up there.
          </p>
          <dl className="mt-10 grid grid-cols-2 gap-x-10 gap-y-7 sm:w-fit sm:grid-cols-[repeat(4,auto)]">
            {[
              [n(LEDGER.lines), "ledger lines"],
              [n(LEDGER.entries), "entries"],
              [String(LEDGER.sources), "sources"],
              [n(LEDGER.afterYearEnd), "after the year end"],
            ].map(([value, text]) => (
              <div key={text}>
                <dd className="font-serif text-[32px] leading-none tracking-[-0.025em]">{value}</dd>
                <dt className="mt-2 text-[13px] text-stone">{text}</dt>
              </div>
            ))}
          </dl>
          <div className="mt-10">
            <Link to="/app/intake" className={PILL_COAL}>
              Explore the data <Arrow />
            </Link>
          </div>
          <p className="mt-4 text-[14px] text-stone">
            The ledger and the records are free: reading them spends no units.
          </p>
        </div>

        <div>
          <YearRows />
          <YearColumns />
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 pl-1 text-[13px] text-stone">
            <span className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-[3px] bg-coal" aria-hidden />
              Entries per day, 2025
            </span>
            <span className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-[3px] bg-accent" aria-hidden />
              After the year end
            </span>
            <span className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-[3px] bg-white/70 ring-1 ring-sand-2" aria-hidden />
              No postings
            </span>
          </div>
          <p className="mt-3 pl-1 text-[13px] text-stone">
            Source: Practice ledger (Anron Manufacturing, FY2025, fictional), free download.
          </p>
        </div>
      </div>
    </section>
  );
}
