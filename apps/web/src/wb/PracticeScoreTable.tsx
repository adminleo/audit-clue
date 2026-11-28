import { n, of } from "./format.ts";

type Counts = { matched: number; reported: number };
export type ScoreStage = { stage: string; counts?: Counts };
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

function ScoreRow({ stage, counts, total }: ScoreStage & { total: number }) {
  const cell = "px-3 py-2.5 text-right tabular-nums";
  return (
    <tr className="border-t border-line">
      <th scope="row" className="py-2.5 pr-4 text-left font-medium">
        {stage}
      </th>
      {counts ? (
        <>
          <td className={cell}>{of(counts.matched, total)}</td>
          <td className={cell}>{n(total - counts.matched)}</td>
          <td className={cell}>{n(counts.reported - counts.matched)}</td>
          <td className={cell}>{counts.reported ? percent.format(counts.matched / counts.reported) : "—"}</td>
          <td className={cell}>{total ? percent.format(counts.matched / total) : "—"}</td>
        </>
      ) : (
        <td colSpan={5} className="px-3 py-2.5 text-muted">
          Score unavailable
        </td>
      )}
    </tr>
  );
}

/** Each stage compares its own set of people with the same checker-confirmed reference. */
export function ScoreTable({ label, total, stages }: { label: string; total: number; stages: ScoreStage[] }) {
  return (
    <div className="my-4 overflow-x-auto">
      <table aria-label={label} className="w-full min-w-[580px] border-b border-line text-sm">
        <thead className="text-muted">
          <tr>
            <th scope="col" className="py-2 pr-4 text-left font-medium">
              Stage
            </th>
            {["Confirmed culprits", "Missed", "Outside reference", "Precision", "Recall"].map((label) => (
              <th key={label} scope="col" className="px-3 py-2 text-right font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <ScoreRow key={s.stage} {...s} total={total} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PracticeScoreTable({ total, detection, proof }: { total: number; detection?: Counts; proof?: Counts }) {
  return (
    <>
      <p className="mt-1 text-sm text-muted">
        The Practice checker confirmed {n(total)} {total === 1 ? "person" : "people"}. Detection counts people flagged
        for investigation. Documentary proof requires records linking a person to both a benefit and its concealment or
        self-approval.
      </p>
      <ScoreTable
        label="Practice scores"
        total={total}
        stages={[
          { stage: "Detected by the investigation", counts: detection },
          { stage: "Proven from documents", counts: proof },
        ]}
      />
    </>
  );
}
