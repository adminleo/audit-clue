import type { PracticeResultsResponse } from "@audit-clue/contracts";
import { PracticeScoreTable } from "./PracticeScoreTable.tsx";
import { when } from "./format.ts";
import { ErrorLine } from "./ui.tsx";

type Props = { result?: PracticeResultsResponse; error?: string; detection?: { matched: number; reported: number } };

export function PracticeEvaluation(props: Props) {
  return (
    <section className="mb-7" aria-labelledby="practice-evaluation">
      <h2 id="practice-evaluation" className="text-[22px] font-semibold tracking-[-0.02em]">
        Practice evaluation
      </h2>
      <PracticeMetrics {...props} />
    </section>
  );
}

/** Render proof from the current case evidence against the checked snapshot for this ledger. */
function PracticeMetrics({ result, error, detection }: Props) {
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
  const proof = result.proof;
  return (
    <>
      <PracticeScoreTable
        total={result.people.length}
        detection={detection}
        proof={proof && { matched: proof.proven_right, reported: proof.proven_total }}
      />
      {proof && (
        <p className="text-sm text-muted">
          Proof evaluated <time dateTime={proof.evaluated_at}>{when(proof.evaluated_at, true)}</time>.
        </p>
      )}
    </>
  );
}
