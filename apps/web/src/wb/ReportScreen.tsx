/**
 * Report (/app/report): every case with its conclusion, the money at stake, how strong the evidence is and how many
 * requests it took, plus the two exports. An export is logged as a decision, so the screen refreshes after one.
 */
import { Link } from "react-router";
import { WbReport, type WbReportRow } from "@audit-clue/contracts";
import { AccusationList } from "./AccusationsScreen.tsx";
import { useWb, useWbCtx } from "./data.tsx";
import { money, n } from "./format.ts";
import { decidedTitle, Dots, draftBorder, Empty, ErrorLine, STRENGTH_LABEL, Working } from "./ui.tsx";

const COLS = "grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.7fr)_88px_136px_140px_96px] items-center gap-x-5";

const SEVERITY: Record<WbReportRow["severity"], string> = { high: "High", medium: "Medium", low: "Low" };

const EXPORT_LINK =
  "rounded-md border border-line-2 bg-panel px-4 py-2 text-[14px] font-medium text-ink transition hover:border-ink-2";

function ReportLine({ r }: { r: WbReportRow }) {
  // Red is reserved for a case the auditor concluded is fraud.
  const fraud = r.state === "concluded" && r.conclusion === "Fraud";
  return (
    <li
      title={decidedTitle(r.decided)}
      className={`${COLS} rounded-lg border bg-panel px-4 py-3 text-[14px] ${draftBorder(r.decided)} ${
        fraud ? "border-fraud" : r.decided ? "border-ink-2/35" : "border-line-2"
      }`}
    >
      <Link
        to={`/app/cases/${r.case_id}`}
        className="min-w-0 truncate font-medium underline decoration-line-2 underline-offset-2 hover:decoration-ink"
      >
        {r.person}
      </Link>
      <span className={`min-w-0 ${fraud ? "font-semibold text-fraud" : "text-ink-2"}`}>{r.conclusion}</span>
      <span className="text-ink-2">{SEVERITY[r.severity]}</span>
      <span className="num text-right">{money(r.amount)}</span>
      <span className="flex items-center gap-2 text-ink-2">
        <Dots strength={r.strength} />
        {STRENGTH_LABEL[r.strength]}
      </span>
      <span className="num text-right">{n(r.requests_used)}</span>
    </li>
  );
}

export function ReportScreen() {
  const { refresh } = useWbCtx();
  const state = useWb("/api/wb/report", WbReport);
  const d = state.data;

  // The server logs the export when it serves the file; refresh once it has had time to.
  const exported = () => {
    setTimeout(refresh, 800);
  };

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Report</h1>
          <p className="mt-1 max-w-[640px] text-[14px] text-muted">
            Every case with where it stands. Dashed rows are still the AI&rsquo;s draft; solid rows carry your decision.
          </p>
        </div>
        <div className="flex gap-2">
          <a href="/api/wb/report/workpaper.html" download onClick={exported} className={EXPORT_LINK}>
            Export workpaper
          </a>
          <a href="/api/wb/report/decisions.csv" download onClick={exported} className={EXPORT_LINK}>
            Export decision log
          </a>
        </div>
      </div>

      <div className="mt-6">
        {state.error && !d && <ErrorLine error={state.error} />}
        {!d && !state.error && <Working>Putting the report together from the cases and the decision log…</Working>}
        {d && (
          <>
            <p className="mb-3 text-[13px] text-ink-2">
              <span className="num">{n(d.rows.length)}</span> {d.rows.length === 1 ? "case" : "cases"} ·{" "}
              <span className="num">{n(d.requests_used)}</span> requests used ·{" "}
              <span className="num">{n(d.decisions)}</span> decisions logged
            </p>
            {d.rows.length === 0 ? (
              <Empty>No cases yet. Pursue a test or open a lead and it will be listed here.</Empty>
            ) : (
              <>
                <div className={`${COLS} px-4 pb-2 text-[11px] font-medium text-muted`}>
                  <span>Person</span>
                  <span>Conclusion</span>
                  <span>Severity</span>
                  <span className="text-right">Amount</span>
                  <span>Evidence</span>
                  <span className="text-right">Requests used</span>
                </div>
                <ul className="space-y-2">
                  {d.rows.map((r) => (
                    <ReportLine key={r.case_id} r={r} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      <AccusationList />
    </div>
  );
}
