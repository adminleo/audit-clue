import { n, of } from "./format.ts";

type Counts = { matched: number; reported: number };
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

const cell = "px-3 py-2.5 text-right tabular-nums";

export function PracticeScoreTable({ total, detection }: { total: number; detection?: Counts }) {
  return (
    <>
      <p className="mt-1 text-sm text-muted">
        The Practice checker confirmed {n(total)} {total === 1 ? "person" : "people"}. Detection counts people flagged
        for investigation.
      </p>
      <div className="my-4 overflow-x-auto">
        <table aria-label="Practice scores" className="w-full min-w-[580px] border-b border-line text-sm">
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
            <tr className="border-t border-line">
              <th scope="row" className="py-2.5 pr-4 text-left font-medium">
                Detected by the investigation
              </th>
              {detection ? (
                <>
                  <td className={cell}>{of(detection.matched, total)}</td>
                  <td className={cell}>{n(total - detection.matched)}</td>
                  <td className={cell}>{n(detection.reported - detection.matched)}</td>
                  <td className={cell}>
                    {detection.reported ? percent.format(detection.matched / detection.reported) : "—"}
                  </td>
                  <td className={cell}>{total ? percent.format(detection.matched / total) : "—"}</td>
                </>
              ) : (
                <td colSpan={5} className="px-3 py-2.5 text-muted">
                  Score unavailable
                </td>
              )}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
