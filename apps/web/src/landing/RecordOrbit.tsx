import { Mark } from "../components/Brand.tsx";
import { LEDGER, RECORDS } from "./figures.ts";
import { Heading, n, WRAP } from "./ui.tsx";

const SIZE = 520;
const C = SIZE / 2;
const RINGS = [82, 136, 190, 244];

/** Each pill sits on a ring at an angle (degrees, 0 = right, clockwise). */
const PILLS: { value: string; label: string; ring: number; angle: number }[] = [
  { value: n(LEDGER.lines), label: "ledger lines", ring: 3, angle: -128 },
  { value: n(RECORDS.people), label: "people", ring: 1, angle: -38 },
  { value: n(RECORDS.suppliers), label: "suppliers", ring: 2, angle: 14 },
  { value: n(RECORDS.customers), label: "customers", ring: 3, angle: 58 },
  { value: n(RECORDS.delegations), label: "delegations", ring: 2, angle: 128 },
  { value: n(RECORDS.approvalLimits), label: "approval limits", ring: 1, angle: 190 },
  { value: n(RECORDS.disclosures), label: "declared interests", ring: 3, angle: 168 },
];
const DOTS = [
  [0, 70],
  [0, 250],
  [1, 110],
  [1, 300],
  [2, -80],
  [2, 215],
  [3, -20],
  [3, 105],
  [3, 220],
] as const;

const at = (ring: number, angle: number) => {
  const r = RINGS[ring]!;
  const a = (angle * Math.PI) / 180;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
};

export function RecordOrbit() {
  return (
    <section className="on-coal bg-coal text-paper">
      <div className={`${WRAP} grid items-center gap-12 py-20 sm:gap-16 sm:py-28 lg:grid-cols-[1fr_1.05fr] lg:py-36`}>
        <div>
          <Heading className="text-[38px] leading-[1.1] text-paper sm:text-[46px]">Every record. One graph.</Heading>
          <p className="mt-7 font-serif text-[22px] leading-[1.45] tracking-[-0.01em] text-paper/85 sm:text-[25px]">
            The ledger, the staff directory, approval limits, delegations and declared interests are read once and
            linked. Every line knows who keyed it, who could approve it and who stood to gain.
          </p>
          <p className="mt-7 max-w-[34rem] text-[15px] leading-relaxed text-paper/65">
            {n(RECORDS.people)} people, {n(RECORDS.suppliers)} suppliers and {n(RECORDS.customers)} customers in the
            Practice records alone. Nobody has to remember which file says what.
          </p>
          <p className="mt-10 text-[13px] text-paper/60">
            Source: Practice dataset (Anron Manufacturing, fictional), ledger and records zip, free downloads.
          </p>
        </div>

        <div
          className="relative mx-auto hidden aspect-square w-full max-w-[520px] sm:block"
          role="img"
          aria-label={`One graph links ${PILLS.map((p) => `${p.value} ${p.label}`).join(", ")}.`}
        >
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 h-full w-full" aria-hidden>
            {RINGS.map((r) => (
              <circle
                key={r}
                cx={C}
                cy={C}
                r={r}
                fill="none"
                stroke="#f7f5f1"
                strokeOpacity="0.16"
                strokeDasharray="2 5"
              />
            ))}
            {DOTS.map(([ring, angle]) => {
              const p = at(ring, angle);
              return <circle key={`${ring}-${angle}`} cx={p.x} cy={p.y} r="3" fill="#9fb2ff" fillOpacity="0.7" />;
            })}
          </svg>
          <span className="absolute left-1/2 top-1/2 grid aspect-square w-[13%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-[26%] border border-paper/20 bg-coal-2">
            <Mark inverse className="h-[48%] w-[48%]" />
          </span>
          {PILLS.map((p) => {
            const pos = at(p.ring, p.angle);
            return (
              <span
                key={p.label}
                className="absolute flex -translate-x-1/2 -translate-y-1/2 items-baseline gap-1.5 whitespace-nowrap rounded-full border border-paper/15 bg-coal-2 px-3.5 py-1.5"
                style={{ left: `${(pos.x / SIZE) * 100}%`, top: `${(pos.y / SIZE) * 100}%` }}
              >
                <span className="font-serif text-[18px] text-paper">{p.value}</span>
                <span className="text-[13px] text-paper/70">{p.label}</span>
              </span>
            );
          })}
        </div>
        <ul className="flex flex-wrap gap-2 sm:hidden">
          {PILLS.map((p) => (
            <li
              key={p.label}
              className="flex items-baseline gap-1.5 rounded-full border border-paper/15 bg-coal-2 px-3.5 py-1.5"
            >
              <span className="font-serif text-[17px] text-paper">{p.value}</span>
              <span className="text-[13px] text-paper/70">{p.label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
