import { useState } from "react";
import { PracticeResultsResponse } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { ProofScorecard } from "./ProofScorecard.tsx";
import { useWbCtx } from "./data.tsx";
import { when } from "./format.ts";
import { Btn, ErrorLine } from "./ui.tsx";

type Props = { result?: PracticeResultsResponse; error?: string };

export function PracticeEvaluation({ result, error }: Props) {
  const { refresh } = useWbCtx();
  const [busy, setBusy] = useState(false);
  const [runError, setRunError] = useState<string>();
  async function reevaluate() {
    setBusy(true);
    setRunError(undefined);
    try {
      await api("/api/wb/practice-results", PracticeResultsResponse, { method: "POST" });
      refresh();
    } catch (err) {
      setRunError(err instanceof Error ? err.message : "Practice re-evaluation failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mb-7" aria-labelledby="practice-evaluation">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="practice-evaluation" className="text-[22px] font-semibold tracking-[-0.02em]">
          Practice evaluation
        </h2>
        <Btn size="sm" onClick={reevaluate} disabled={busy || (!error && !result?.people.length)} aria-busy={busy}>
          {busy ? "Re-evaluating…" : "Re-evaluate Practice"}
        </Btn>
      </div>
      {runError && <ErrorLine error={runError} />}
      <PracticeMetrics result={result} error={error} />
    </section>
  );
}

/** Render proof from the current case evidence against the checked snapshot for this ledger. */
function PracticeMetrics({ result, error }: Props) {
  if (error) return <ErrorLine error={`Could not load Practice evaluation. ${error}`} />;
  if (result === undefined)
    return (
      <p className="mt-2 text-sm text-muted" role="status">
        Loading Practice results…
      </p>
    );
  if (!result?.people.length) {
    return <p className="mt-2 text-sm text-muted">A verified Practice reference is unavailable for this ledger.</p>;
  }
  if (!result.proof) {
    return (
      <p className="mt-2 text-sm text-muted">
        The verified reference is available. Current proof scores are unavailable.
      </p>
    );
  }
  const { proven_right, proven_total, proven_wrong, evaluated_at } = result.proof;
  const total = result.people.length;
  return (
    <>
      <p className="mt-1 text-sm text-muted">
        Current documentary proof compared with the verified Practice reference. Evaluated{" "}
        <time dateTime={evaluated_at}>{when(evaluated_at, true)}</time>.
      </p>
      <ProofScorecard
        proven={proven_right}
        total={total}
        missed={total - proven_right}
        incorrect={proven_wrong}
        precision={proven_total ? proven_right / proven_total : null}
        recall={proven_right / total}
      />
    </>
  );
}
